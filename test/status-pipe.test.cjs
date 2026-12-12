// 상태 파이프: 토큰 인증, 읽기와 제어 권한 구분, 외부 실행 등록과 같은 셸 pid 중복 방지, 셸이 사라진 실행 정리.
// 실제 이름 있는 파이프에 PowerShell(hermit.ps1)로 묻는 것까지 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { createRunStore } = require('../main/runs.cjs');
const { createStatusServer } = require('../main/status-pipe.cjs');

function setup({ executionRuntime, setTimer, control = false, alive = () => true, agentPanes = [] } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-status-'));
  const runs = createRunStore({});
  const inputs = [];
  const closed = [];
  let enabled = control;
  let agentsAllowed = false;
  const agentSet = new Set(agentPanes);
  const server = createStatusServer({
    folder, runs, executionRuntime, setTimer, isAlive: pid => alive(pid),
    snapshot: () => ({ terminals: [{ id: 'pane-1', agent: 'Claude', state: 'waiting', text: '입력 대기', project: 'demo', branch: 'main', since: Date.now() - 90000 }], pipelines: [] }),
    control: {
      enabled: () => enabled, isPane: id => id === 'pane-1' || agentSet.has(id), isAgentPane: id => agentSet.has(id), agentsAllowed: () => agentsAllowed,
      input: (id, text) => inputs.push([id, text]), close: id => closed.push(id)
    }
  });
  return { folder, runs, server, inputs, closed, setControl: value => { enabled = value; }, setAgents: value => { agentsAllowed = value; } };
}

const ask = (server, message) => new Promise((resolve, reject) => {
  const socket = net.connect(server.pipe);
  let data = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => { data += chunk; });
  socket.on('end', () => {
    try { resolve(JSON.parse(data)); }
    catch (err) { reject(new Error(err.message + ' (raw=' + JSON.stringify(data) + ')')); }
  });
  socket.on('error', reject);
  // Windows 이름 있는 파이프는 half-close를 지원하지 않으므로 write로 보내고 서버가 응답 후 닫기를 기다린다(hermit.ps1과 동일).
  socket.write(JSON.stringify(message) + '\n');
});

test('토큰이 틀리면 거절, 맞으면 목록을 읽는다. 연결 파일에는 파이프 이름과 토큰이 있다', async () => {
  const { server, folder } = setup();
  try {
    const connection = JSON.parse(fs.readFileSync(server.file, 'utf8'));
    assert.equal(connection.pipe, server.name);
    assert.equal(connection.token.length, 48);
    assert.deepEqual(await ask(server, { token: 'x', op: 'status' }), { ok: false, error: 'unauthorized' });
    const status = await ask(server, { token: server.token, op: 'status' });
    assert.equal(status.ok, true);
    assert.equal(status.terminals[0].text, '입력 대기');
    assert.equal(status.control, false);
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('제어(입력·닫기)는 설정에서 켰을 때만, 열린 터미널에만', async () => {
  const { server, folder, inputs, closed, setControl } = setup();
  try {
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'pane-1', text: 'hi' })).error, 'control-disabled');
    setControl(true);
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'nope', text: 'hi' })).error, 'unknown-pane');
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'pane-1', text: 'hi\r' })).ok, true);
    assert.equal((await ask(server, { token: server.token, op: 'close', pane: 'pane-1' })).ok, true);
    assert.deepEqual(inputs, [['pane-1', 'hi\r']]);
    assert.deepEqual(closed, ['pane-1']);
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('외부 실행: 실행 ID·셸 pid로 등록, 같은 pid는 다시 등록하지 않고, 셸이 사라지면 끝낸다', async () => {
  let shellAlive = true;
  const { server, folder, runs } = setup({ alive: () => shellAlive });
  try {
    const runId = '11111111-2222-3333-4444-555555555555';
    const first = await ask(server, { token: server.token, op: 'run-start', runId, agent: 'claude', cwd: 'C:\\repo', shellPid: 4242 });
    assert.deepEqual(first, { ok: true, runId, duplicate: false });
    assert.equal(runs.get(runId).source, 'shell');
    const again = await ask(server, { token: server.token, op: 'run-start', runId: '99999999-2222-3333-4444-555555555555', agent: 'codex', shellPid: 4242 });
    assert.deepEqual(again, { ok: true, runId, duplicate: true });
    assert.equal((await ask(server, { token: server.token, op: 'status' })).external.length, 1);
    shellAlive = false;
    assert.equal((await ask(server, { token: server.token, op: 'status' })).external.length, 0, '셸이 사라진 실행은 끝낸다');
    assert.equal(runs.get(runId).status, 'ended');
    // 앱 터미널의 실행은 외부에서 끝낼 수 없다.
    runs.report({ kind: 'run-start', paneId: 'pane-1', agent: 'claude', runId: 'aaaaaaaa-2222-3333-4444-555555555555' });
    assert.equal((await ask(server, { token: server.token, op: 'run-end', runId: 'aaaaaaaa-2222-3333-4444-555555555555' })).error, 'unknown-run');
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('hermit.ps1: status를 글로, -Json으로, 앱이 없으면 꺼짐 안내', { timeout: 90000 }, async () => {
  const { server, folder, setControl, inputs } = setup();
  const script = path.join(__dirname, '..', 'hermit.ps1');
  // 파이프 서버가 이 프로세스에 있으므로 PowerShell은 비동기로 돌린다(동기로 돌리면 서버가 답하지 못한다).
  const run = async (args, env = {}) => (await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & "' + script + '" ' + args + ' *>&1 | Out-String -Width 200'],
  { encoding: 'utf8', env: { ...process.env, HERMIT_STATUS_FILE: server.file, ...env } }).catch(error => error)).stdout; // 거절은 종료 코드 1
  try {
    const text = await run('status');
    assert.match(text, /Hermit · 터미널 1/);
    assert.match(text, /\? Claude {2}입력 대기 {2}1m/);
    assert.match(text, /demo · main {3}\[pane-1\]/);
    const json = JSON.parse(await run('status -Json'));
    assert.equal(json.terminals[0].id, 'pane-1');
    assert.match(await run('send pane-1 hello'), /외부 제어가 꺼져 있습니다/);
    setControl(true);
    await run('send pane-1 hello world');
    assert.deepEqual(inputs, [['pane-1', 'hello world\r']], '켠 뒤에는 글과 Enter를 보낸다');
    assert.match(await run('status', { HERMIT_STATUS_FILE: path.join(folder, 'missing.json') }), /실행 중이 아니거나/);
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('에이전트 터미널은 따로 허용해야 입력·닫기를 받는다. 판정 함수가 없으면 막는다', async () => {
  const { server, folder, inputs, closed, setControl, setAgents } = setup({ agentPanes: ['agent-1'] });
  try {
    setControl(true);
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'agent-1', text: 'y\r' })).error, 'agent-pane');
    assert.equal((await ask(server, { token: server.token, op: 'close', pane: 'agent-1' })).error, 'agent-pane');
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'pane-1', text: 'ls\r' })).ok, true, '셸 터미널은 그대로');
    setAgents(true);
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'agent-1', text: 'y\r' })).ok, true);
    assert.deepEqual(inputs, [['pane-1', 'ls\r'], ['agent-1', 'y\r']]);
    assert.deepEqual(closed, []);
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }

  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-status-'));
  const plain = createStatusServer({
    folder: bare, runs: createRunStore({}), snapshot: () => ({}),
    control: { enabled: () => true, isPane: () => true, input: () => assert.fail('보내면 안 된다'), close: () => assert.fail('닫으면 안 된다') }
  });
  try {
    assert.equal((await ask(plain, { token: plain.token, op: 'input', pane: 'x', text: 'y' })).error, 'agent-pane');
  } finally { plain.close(); fs.rmSync(bare, { recursive: true, force: true }); }
});

test('Phase 4: 터미널별 규칙(허용은 에이전트 터미널도, 차단은 늘 거절)과 파이프라인 읽기 조회(hermit pipeline)', { timeout: 90000 }, async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-status-'));
  const rules = new Map();
  const inputs = [];
  const pipeline = { id: 'pipe-abc123', goal: '리뷰 흐름', status: 'running', text: '2/3 · 검증 진행 중', cwd: 'C:\repo',
    steps: [{ index: 1, title: '구현', kind: 'agent', status: 'completed', who: 'codex', attempts: 1, error: '' },
      { index: 2, title: '검증', kind: 'verify', status: 'failed', who: 'npm test', attempts: 2, error: 'exit 1' }],
    events: [{ at: Date.UTC(2026, 11, 5, 3, 0, 0), text: '1.구현 시작(codex)' }] };
  const server = createStatusServer({
    folder, runs: createRunStore({}),
    snapshot: () => ({ terminals: [], pipelines: [pipeline, { ...pipeline, id: 'pipe-abd999', steps: [], events: [] }] }),
    control: { enabled: () => true, isPane: () => true, isAgentPane: id => id.startsWith('agent'), agentsAllowed: () => false,
      paneRule: id => rules.get(id) ?? null, input: (id, text) => inputs.push([id, text]), close: () => {} }
  });
  try {
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'agent-1', text: 'y' })).error, 'agent-pane');
    rules.set('agent-1', 'allow');
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'agent-1', text: 'y' })).ok, true, '이 터미널만 허용');
    rules.set('shell-1', 'deny');
    assert.equal((await ask(server, { token: server.token, op: 'input', pane: 'shell-1', text: 'ls' })).error, 'pane-denied');
    assert.deepEqual(inputs, [['agent-1', 'y']]);

    const status = await ask(server, { token: server.token, op: 'status' });
    assert.equal(status.pipelines[0].steps, undefined, '목록에는 단계·사건을 싣지 않는다');
    assert.equal((await ask(server, { token: server.token, op: 'pipeline', id: 'pipe-ab' })).error, 'ambiguous');
    assert.equal((await ask(server, { token: server.token, op: 'pipeline', id: 'pipe-zz' })).error, 'unknown-pipeline');
    const found = await ask(server, { token: server.token, op: 'pipeline', id: 'pipe-abc' });
    assert.equal(found.pipeline.steps[1].error, 'exit 1');
    assert.equal((await ask({ pipe: server.pipe }, { token: 'wrong', op: 'pipeline', id: 'pipe-abc' })).error, 'unauthorized');

    const script = path.join(__dirname, '..', 'hermit.ps1');
    const run = async args => (await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & "' + script + '" ' + args + ' *>&1 | Out-String -Width 200'],
    { encoding: 'utf8', env: { ...process.env, HERMIT_STATUS_FILE: server.file } }).catch(error => error)).stdout;
    const text = await run('pipeline pipe-abc');
    assert.match(text, /2\/3 · 검증 진행 중 {2}리뷰 흐름/);
    assert.match(text, /x 2\. 검증 \(npm test\) failed · 시도 2회/);
    assert.match(text, /1\.구현 시작\(codex\)/);
    assert.match(await run('pipelines'), /pipe-abc123 {2}2\/3/);
    assert.match(await run('pipeline pipe-ab'), /여럿입니다/);
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test('M1: 이름/별칭 대상 해석, bracketed paste prompt, send-keys, 이벤트 기반 wait', async () => {
  const { resolveTerminalTarget, resolveKeySequence, stripAnsi } = require('../main/status-pipe.cjs');
  const sample = [
    { id: '1111aaaa', name: 'backend-api', project: 'api', agent: 'Claude', agentId: 'claude', state: 'working' },
    { id: '2222bbbb', name: 'web-ui', project: 'web', agent: 'Codex', agentId: 'codex', state: 'idle' }
  ];
  assert.equal(resolveTerminalTarget(sample, 'backend-api').pane.id, '1111aaaa');
  assert.equal(resolveTerminalTarget(sample, 'api:claude').pane.id, '1111aaaa');
  assert.equal(resolveTerminalTarget(sample, 'web').pane.id, '2222bbbb');
  assert.equal(resolveKeySequence('esc'), '\x1b');
  assert.equal(resolveKeySequence('shift+tab'), '\x1b[Z');
  assert.equal(resolveKeySequence('ctrl+c'), '\x03');
  assert.equal(stripAnsi('\x1b[32mOK\x1b[0m line'), 'OK line');

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-m1-'));
  let terms = sample.map(t => ({ ...t }));
  const inputs = [];
  const renames = [];
  const server = createStatusServer({
    folder,
    runs: createRunStore({}),
    snapshot: () => ({ terminals: terms }),
    control: {
      enabled: () => true,
      isPane: id => terms.some(t => t.id === id),
      isAgentPane: () => false,
      agentsAllowed: () => true,
      input: (id, text) => inputs.push([id, text]),
      rename: (id, name) => renames.push([id, name]),
      focusDirection: dir => inputs.push(['focus-dir', dir]),
      browser: spec => inputs.push(['browser', spec.url, spec.split]),
      tail: () => '\x1b[31mERROR\x1b[0m\nline2',
      close: () => {}
    }
  });
  try {
    // 1) 이미 조건 충족된 wait는 0ms 즉시 반환
    const immediate = await ask(server, { token: server.token, op: 'wait', target: 'web:codex', until: ['idle'], timeoutMs: 2000 });
    assert.equal(immediate.ok, true);
    assert.equal(immediate.timedOut, false);
    assert.equal(immediate.matched[0].id, '2222bbbb');

    // 2) 비동기 상태 전이 시 notify()로 즉시 깨어남
    const pendingWait = ask(server, { token: server.token, op: 'wait', target: 'api:claude', until: ['done'], timeoutMs: 5000 });
    setTimeout(() => {
      terms = terms.map(t => t.id === '1111aaaa' ? { ...t, state: 'done' } : t);
      server.notify();
    }, 60);
    const woken = await pendingWait;
    assert.equal(woken.ok, true);
    assert.equal(woken.timedOut, false);
    assert.equal(woken.matched[0].state, 'done');

    // 3) 타임아웃
    const timed = await ask(server, { token: server.token, op: 'wait', target: 'api:claude', until: ['failed'], timeoutMs: 120 });
    assert.equal(timed.ok, true);
    assert.equal(timed.timedOut, true);

    // 4) bracketed paste prompt, send-keys, rename, clean tail
    const pr = await ask(server, { token: server.token, op: 'prompt', target: 'api:claude', text: 'line1\nline2', submitDelayMs: 0 });
    assert.equal(pr.ok, true);
    assert.equal(inputs[0][0], '1111aaaa');
    assert.equal(inputs[0][1], '\x1b[200~line1\nline2\x1b[201~');
    assert.equal(inputs[1][1], '\r');

    const sk = await ask(server, { token: server.token, op: 'send-keys', target: 'web-ui', keys: ['esc', 'ctrl+c'] });
    assert.equal(sk.ok, true);
    assert.equal(inputs[2][1], '\x1b\x03');

    const rn = await ask(server, { token: server.token, op: 'rename', target: 'web-ui', name: 'frontend' });
    assert.equal(rn.ok, true);
    assert.deepEqual(renames, [['2222bbbb', 'frontend']]);

    const tl = await ask(server, { token: server.token, op: 'tail', target: 'api:claude', clean: true });
    assert.equal(tl.ok, true);
    assert.equal(tl.text, 'ERROR\nline2');

    // 5) M4: focus-direction & browser open
    const fd = await ask(server, { token: server.token, op: 'focus-direction', direction: 'right' });
    assert.equal(fd.ok, true);
    const br = await ask(server, { token: server.token, op: 'browser', url: 'http://localhost:5173', split: 'right' });
    assert.equal(br.ok, true);
    const badBr = await ask(server, { token: server.token, op: 'browser', url: 'file:///C:/secret', split: 'right' });
    assert.equal(badBr.ok, false);
    assert.deepEqual(inputs.slice(-2), [['focus-dir', 'right'], ['browser', 'http://localhost:5173', 'right']]);
  } finally {
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('예약된 Enter는 같은 실행과 턴에서 제어가 허용될 때만 전송한다', async t => {
  const runtime = require('../main/execution-runtime.cjs').createRuntime();
  const start = () => {
    const lease = runtime.reserve('pty', 'pane-1', 'demo');
    lease.start(1, { input() {} });
    return lease;
  };
  let timer;
  const { server, folder, inputs, setControl } = setup({
    executionRuntime: runtime, control: true, setTimer: fn => { timer = fn; }
  });
  t.after(() => { server.close(); fs.rmSync(folder, { recursive:true, force:true }); });
  const prompt = async change => {
    inputs.length = 0;
    timer = null;
    assert.ok((await ask(server, { token:server.token, op:'prompt', target:'pane-1', text:'go' })).ok);
    change?.();
    timer();
    assert.equal(inputs.length, change ? 1 : 2);
  };
  const lease = start();
  await prompt();
  await prompt(() => setControl(false));
  setControl(true);
  await prompt(() => runtime.annotate('pty', 'pane-1', { turnId:'next' }));
  await prompt(() => { lease.finish(); start(); });
});

test('runtime pipe rejects stale, foreign and duplicate input', async t=>{
  const r=require('../main/execution-runtime.cjs').createRuntime(),seen=[];
  r.reserve('pty','pane-1','demo').start(1,{input:s=>seen.push(s)});
  const {server,folder,setControl}=setup({executionRuntime:r,control:true});
  t.after(()=>{server.close();fs.rmSync(folder,{recursive:true,force:true});});
  const [entry]=r.inspect().executions;
  const req={...entry,op:'runtime-command',token:server.token,version:1,action:'claim',owner:'1234567812345678',expectedSeq:entry.seq,expiresAt:Date.now()+20000};
  const send=fields=>ask(server,{...req,...fields});
  for(const fields of [{version:2},{project:'x'},{expiresAt:1},{expectedSeq:0},{token:'x'}]) assert.equal((await send(fields)).ok,false);
  assert.ok((await send({})).ok);
  assert.equal((await send({owner:'1234567812345679'})).error,'busy');
  const input={action:'input',data:'x',requestId:1};
  assert.ok((await send(input)).ok);
  assert.equal((await send(input)).ok,false);
  setControl(false);
  assert.equal((await send({...input,requestId:2})).ok,false);
  assert.deepEqual(seen,['x']);
  assert.equal((await send({op:'runtime-events',after:1})).events.length,1);
});
