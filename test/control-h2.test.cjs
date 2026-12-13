// T24-b2: 범위 토큰(H2)이 서비스·공통 API·CLI에서 권한·프로젝트를 좁히고, 제어가 감사 기록에 남는다.
// 파이프라인 제어(순차·DAG)와 focus -Open은 창 상태 파이프로 간다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const client = require('../main/service/client.cjs');
const { createLocalApi } = require('../main/local-api.cjs');
const { createControlStore } = require('../main/control-store.cjs');
const { createTokenStore } = require('../main/token-store.cjs');
const { createStatusServer } = require('../main/status-pipe.cjs');
const audit = require('../main/control-audit.cjs');
const cli = require('../hermit-cli.cjs');
const { bootService } = require('./helpers/service-fixture.cjs');

const VERSION = require('../package.json').version;
const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
async function runCli(root, argv, env = {}) {
  const lines = [];
  const code = await cli.main(['--root', root, '--json', ...argv], { write: line => lines.push(line), env });
  return { code, value: JSON.parse(lines.at(-1)) };
}

test('서비스: 범위 토큰 연결은 허용·프로젝트 밖을 거절하고, 목록·사건을 거르며, 감사 기록에 토큰 이름이 남는다', async () => {
  const svc = await bootService();
  const projA = tmp('hermit-h2-a-'), projB = tmp('hermit-h2-b-');
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  for (const [id, cwd] of [['a1', projA], ['b1', projB]]) {
    await gui.request('pty-spawn', { id, file: 'x.exe', cwd, meta: { launcher: 'shell' } }, { scope: { project: cwd } });
    await gui.request('release', { id }, { scope: { project: cwd } });
  }
  createControlStore(svc.root).set({ input: true, start: true });
  const { secret } = createTokenStore(svc.root).create({ name: 'script-a', project: projA, allow: ['read', 'input'] });
  const info = client.locate(svc.root);
  await assert.rejects(client.connect(info, { kind: 'cli', scoped: 'hmt_00000000_' + 'x'.repeat(43) }), e => e.code === 'token-denied');
  const events = [];
  const conn = await client.connect(info, { kind: 'cli', scoped: secret, onEvent: (ev, data) => events.push([ev, data.id ?? data.pane]) });
  try {
    assert.deepEqual((await conn.request('live')).executions.map(e => e.id), ['a1'], '토큰 프로젝트 안만 보인다');
    await assert.rejects(conn.request('inspect', { id: 'b1' }), e => e.code === 'token-denied');
    await assert.rejects(conn.request('output-read', { id: 'b1' }), e => e.code === 'token-denied');
    await assert.rejects(conn.request('subscribe', { output: '*' }), e => e.code === 'token-denied');
    await assert.rejects(conn.request('pty-launch', { launcher: 'shell', cwd: projA }, { scope: { project: projA } }), e => e.code === 'token-denied', 'start 허용 없음');
    await assert.rejects(conn.request('jobs-state', {}), e => e.code === 'token-denied', '목록 밖 명령');
    await assert.rejects(conn.request('claim', { id: 'b1' }, { scope: { project: projB } }), e => e.code === 'token-denied');
    await conn.request('subscribe', { executions: true, output: ['a1'] });
    await conn.request('claim', { id: 'a1' }, { scope: { project: projA } });
    await conn.request('pty-input', { id: 'a1', text: 'echo hi\r' }, { scope: { project: projA } });
    await conn.request('release', { id: 'a1' }, { scope: { project: projA } });
    assert.deepEqual(svc.pty.made[0].writes, ['echo hi\r']);
    svc.pty.made[1].emit('secret-b');
    svc.pty.made[0].emit('visible-a');
    svc.pty.made[1].exit(0);
    await new Promise(r => setTimeout(r, 150));
    assert.ok(events.some(([ev, id]) => ev === 'output' && id === 'a1'));
    assert.ok(!events.some(([, id]) => id === 'b1'), '프로젝트 밖 실행의 출력·종료 사건은 오지 않는다');
    const lines = audit.read(svc.root);
    assert.ok(lines.some(e => e.op === 'pty-input' && e.token === 'script-a' && e.ok));
    assert.ok(lines.some(e => e.op === 'claim' && e.target === 'b1' && e.code === 'token-denied'));
  } finally { conn.close(); gui.close(); svc.stop(); }
});

test('공통 API·CLI: HERMIT_TOKEN이면 목록을 거르고 프로젝트 밖·허용 밖·설정 바꾸기·토큰 만들기·작업을 거절한다', async () => {
  const svc = await bootService();
  const projA = tmp('hermit-h2-a-'), projB = tmp('hermit-h2-b-');
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  for (const [id, cwd] of [['a1', projA], ['b1', projB]]) {
    await gui.request('pty-spawn', { id, file: 'x.exe', cwd, meta: { launcher: 'shell' } }, { scope: { project: cwd } });
    await gui.request('release', { id }, { scope: { project: cwd } });
  }
  createControlStore(svc.root).set({ input: true, start: true });
  try {
    const made = await runCli(svc.root, ['token', 'create', '--name', 'agent', '--project', projA, '--allow', 'read,input', '--expires', '15m']);
    assert.equal(made.code, 0);
    const env = { HERMIT_TOKEN: made.value.secret };
    const api = createLocalApi({ root: svc.root, env });
    assert.deepEqual((await api.executions()).executions.map(e => e.id), ['a1']);
    assert.equal((await api.input('b1', 'x')).error.code, 'token-denied');
    assert.equal((await api.input('a1', 'dir')).ok, true);
    assert.equal((await api.start('shell', projA)).error.code, 'token-denied');
    assert.equal((await api.cancel('a1')).error.code, 'token-denied');
    assert.equal(api.control.set({ input: false }).error.code, 'token-denied');
    for (const argv of [['token', 'list'], ['job', 'list'], ['control', 'set', 'input', 'off']]) {
      const r = await runCli(svc.root, argv, env);
      assert.deepEqual([r.code, r.value.error.code], [5, 'token-denied'], argv.join(' '));
    }
    const viaCli = await runCli(svc.root, ['runs'], env);
    assert.deepEqual(viaCli.value.executions.map(e => e.id), ['a1'], 'CLI = API');
    const listed = await runCli(svc.root, ['token', 'list']);
    assert.deepEqual(listed.value.tokens.map(t => [t.name, t.status]), [['agent', 'active']]);
    assert.ok(!JSON.stringify(listed.value).includes(made.value.secret), '목록에 비밀값 없음');
    assert.equal((await runCli(svc.root, ['token', 'revoke', 'agent'])).code, 0);
    assert.equal((await api.executions()).error.code, 'token-denied', '회수 뒤 거절');
    const log = await runCli(svc.root, ['audit', '--last', '50']);
    assert.ok(log.value.entries.some(e => e.op === 'start' && e.token === 'agent' && e.code === 'token-denied' && e.via === 'local'));
    assert.ok(log.value.entries.some(e => e.op === 'pty-input' && e.token === 'agent' && e.ok));
  } finally { gui.close(); svc.stop(); }
});

function pipeServer(root, state) {
  return createStatusServer({
    folder: path.join(root, 'status'),
    runs: { list: () => [], get: () => null, report: () => null },
    audit: entry => audit.append(root, entry),
    snapshot: () => ({
      terminals: [{ id: 'p1', name: 'web', agent: '셸', state: 'idle', project: 'demo' }],
      pipelines: [
        { id: 'pipe-1', status: 'awaiting_gate', steps: [] },
        { id: 'pipe-2', status: 'interrupted', steps: [] },
        { id: 'done-1', status: 'completed', steps: [] },
        { id: 'dag-1', kind: 'dag', status: 'running', steps: [{ id: 'n1', status: 'blocked', reason: 'gate' }, { id: 'n2', status: 'running', reason: null }] }
      ]
    }),
    control: {
      enabled: () => false, hasGui: () => state.gui, isPane: id => id === 'p1', isAgentPane: () => false, agentsAllowed: () => false, paneRule: () => null,
      pipelinesAllowed: () => state.pipelines, pipeline: spec => state.sent.push(spec), focus: id => state.sent.push({ focus: id })
    }
  });
}

test('상태 파이프 pipeline-control: 제어·창·상태를 확인하고 실행기에 넘긴다, 감사 기록', () => {
  const root = tmp('hermit-pipe-ctl-');
  const state = { gui: true, pipelines: false, sent: [] };
  const server = pipeServer(root, state);
  const ask = message => server.answer({ token: server.token, op: 'pipeline-control', ...message });
  try {
    assert.equal(ask({ id: 'pipe-1', action: 'approve' }).error, 'control-disabled');
    state.pipelines = true;
    assert.deepEqual(ask({ id: 'pipe-1', action: 'approve' }), { ok: true, pipeline: 'pipe-1', kind: 'pipeline', action: 'approve', accepted: true });
    assert.equal(ask({ id: 'pipe-1', action: 'resume' }).error, 'not-ready');
    assert.equal(ask({ id: 'pipe-2', action: 'resume' }).ok, true);
    assert.equal(ask({ id: 'done-1', action: 'cancel' }).error, 'not-ready');
    assert.equal(ask({ id: 'pipe', action: 'cancel' }).error, 'ambiguous');
    assert.equal(ask({ id: 'zzz', action: 'cancel' }).error, 'unknown-pipeline');
    assert.equal(ask({ id: 'pipe-1', action: 'pause' }).error, 'unsupported');
    assert.equal(ask({ id: 'dag', action: 'approve', node: 'n1' }).kind, 'dag');
    assert.equal(ask({ id: 'dag-1', action: 'resume' }).error, 'unsupported');
    assert.equal(ask({ id: 'pipe-1', action: 'explode' }).error, 'invalid');
    state.gui = false;
    assert.equal(ask({ id: 'pipe-1', action: 'cancel' }).error, 'no-gui');
    assert.deepEqual(state.sent, [
      { id: 'pipe-1', kind: 'pipeline', action: 'approve', node: null },
      { id: 'pipe-2', kind: 'pipeline', action: 'resume', node: null },
      { id: 'dag-1', kind: 'dag', action: 'approve', node: 'n1' }]);
    // 포커스는 읽기 권한(입력 제어가 꺼져 있어도 된다).
    state.gui = true;
    assert.equal(server.answer({ token: server.token, op: 'focus', pane: 'p1' }).ok, true);
  } finally { server.close(); }
});

test('공통 API·CLI pipeline·focus -Open: 창 길로 넘기고, 창이 없으면 띄운 뒤 다시 해 본다', async () => {
  const root = tmp('hermit-pipe-api-');
  const state = { gui: false, pipelines: false, sent: [] };
  const server = pipeServer(root, state);
  try {
    let r = await runCli(root, ['pipeline', 'approve', 'pipe-1']);
    assert.deepEqual([r.code, r.value.error.code], [5, 'control-off']);
    createControlStore(root).set({ pipelines: true });
    state.pipelines = true;  // 실제 앱에서는 창도 같은 control.json을 읽는다
    r = await runCli(root, ['pipeline', 'approve', 'pipe-1']);
    assert.deepEqual([r.code, r.value.error.code], [4, 'no-gui']);
    state.gui = true;
    r = await runCli(root, ['pipeline', 'approve', 'pipe-1']);
    assert.equal(r.code, 0);
    assert.deepEqual([r.value.via, r.value.accepted], ['gui', true]);
    r = await runCli(root, ['pipeline', 'pause', 'pipe-1']);
    assert.deepEqual([r.code, r.value.error.code], [2, 'unsupported']);
    r = await runCli(root, ['pipeline', 'cancel', 'done-1']);
    assert.deepEqual([r.code, r.value.error.code], [6, 'not-ready']);
    // focus -Open: 창이 없으면 spawnGui를 부르고, 창이 뜨면 대상을 보인다.
    state.gui = false;
    let launched = 0;
    const api = createLocalApi({ root, env: {}, spawnGui: () => { launched++; setTimeout(() => { state.gui = true; }, 300); return { ok: true }; }, sleep: ms => new Promise(res => setTimeout(res, Math.min(ms, 100))) });
    assert.equal((await api.focus('web')).error.code, 'no-gui');
    const opened = await api.focus('web', { open: true, waitMs: 5000 });
    assert.deepEqual([opened.ok, opened.opened, opened.target, launched], [true, true, 'p1', 1]);
    const lines = audit.read(root);
    assert.ok(lines.some(e => e.op === 'pipeline-control' && e.via === 'gui' && e.ok), '창 길은 상태 파이프가 남긴다');
    assert.ok(lines.some(e => e.op === 'pipeline-approve' && e.via === 'local' && e.code === 'control-off'), '로컬 거절은 공통 API가 남긴다');
  } finally { server.close(); }
});

test('동등성: 창 길에서 예전 runtime(v1)과 새 hermit runs가 같은 실행·상태를 보인다', async () => {
  const root = tmp('hermit-equiv-');
  const executions = [
    { kind: 'pty', id: 'p1', project: 'C:\\demo', generation: 'g1', state: 'alive', startedAt: 1, phase: 'idle', pid: 10, seq: 3 },
    { kind: 'chat', id: 'c1', project: null, generation: 'g2', state: 'alive', startedAt: 2, phase: 'streaming', pid: null, seq: 4 }
  ];
  const server = createStatusServer({
    folder: path.join(root, 'status'),
    runs: { list: () => [], get: () => null, report: () => null },
    snapshot: () => ({ terminals: [], pipelines: [] }),
    executionSnapshot: () => ({ seq: 4, executions }),
    control: { enabled: () => false, isPane: () => false, isAgentPane: () => false, agentsAllowed: () => false, paneRule: () => null }
  });
  try {
    const old = server.answer({ token: server.token, op: 'runtime' });
    const viaApi = await createLocalApi({ root, env: {} }).executions();
    const viaCli = await runCli(root, ['runs']);
    assert.equal(viaApi.via, 'gui');
    const shape = list => list.map(e => [e.id, e.kind, e.state, e.project ?? null]);
    assert.deepEqual(shape(viaApi.executions), shape(old.executions));
    assert.deepEqual(viaCli.value, viaApi, 'CLI JSON = API');
  } finally { server.close(); }
});

test('검토 수정: 구독 응답도 프로젝트 밖을 거름, cancel 토큰으로 끝내기, 회수하면 열린 연결도 막힘, 범위 토큰 events', async () => {
  const svc = await bootService();
  const projA = tmp('hermit-h2r-a-'), projB = tmp('hermit-h2r-b-');
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  for (const [id, cwd] of [['a1', projA], ['b1', projB]]) {
    await gui.request('pty-spawn', { id, file: 'x.exe', cwd, meta: { launcher: 'shell' } }, { scope: { project: cwd } });
    await gui.request('release', { id }, { scope: { project: cwd } });
  }
  createControlStore(svc.root).set({ input: true });
  const tokens = createTokenStore(svc.root);
  const reader = tokens.create({ name: 'reader-a', project: projA, allow: ['read'] });
  const info = client.locate(svc.root);
  const conn = await client.connect(info, { kind: 'cli', scoped: reader.secret });
  let closed = false;
  try {
    const sub = await conn.request('subscribe', { executions: true, output: ['a1'] });
    assert.deepEqual(sub.executions.map(e => e.id), ['a1'], '구독 응답에도 프로젝트 밖 실행 없음');
    assert.ok(!(sub.events ?? []).some(e => e.id === 'b1'), '구독 재생 사건에도 프로젝트 밖 없음');
    // 범위 토큰으로 hermit events(기본: 채팅 포함·출력 전체) → 거절되지 않고 프로젝트 안 실행만.
    const api = createLocalApi({ root: svc.root, env: { HERMIT_TOKEN: reader.secret } });
    const controller = new AbortController();
    const seen = [];
    const done = api.events({ output: true, signal: controller.signal, onEvent: e => seen.push(e) });
    await new Promise(r => setTimeout(r, 200));
    svc.pty.made[0].emit('from-a');
    svc.pty.made[1].emit('from-b');
    await new Promise(r => setTimeout(r, 200));
    controller.abort();
    const result = await done;
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(seen.some(e => e.id === 'a1' && e.type === 'output'));
    assert.ok(!seen.some(e => e.id === 'b1'));
    // 회수: 이미 열린 연결의 다음 요청이 거절되고 연결이 닫힌다.
    tokens.revoke(reader.id ?? tokens.list().find(t => t.name === 'reader-a').id);
    await assert.rejects(conn.request('live'), e => e.code === 'token-denied' || /closed|닫|lost/i.test(e.message));
  } finally { if (!closed) conn.close(); }
  // cancel만 허용한 토큰으로 끝내기(claim → pty-close).
  const killer = tokens.create({ name: 'killer-a', project: projA, allow: ['read', 'cancel'] });
  const api2 = createLocalApi({ root: svc.root, env: { HERMIT_TOKEN: killer.secret } });
  const r = await api2.cancel('a1');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await api2.input('a1', 'x')).ok, false, 'cancel 토큰으로 입력은 안 됨');
  gui.close(); svc.stop();
});
