// 사용자가 등록한 ACP 에이전트(명세 7절 F-2). 진짜 프로세스로 띄운 가짜 v1 서버(fixtures/fake-acp-v1.cjs)로 시험한다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLinks } = require('../main/links/links.cjs');
const { createLinkRoute } = require('../main/links/route.cjs');
const { agentProvider } = require('../main/links/agent.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { createProviderRegistry } = require('../main/provider-adapter.cjs');
const { createProviderHost } = require('../main/provider-host.cjs');
const { validate } = require('../main/provider-store.cjs');
const talkIpc = require('../main/ipc/talk.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-acp-v1.cjs'), PAST = '00000000-0000-4000-8000-000000000001';
const spec = (extra = {}) => ({ kind: 'acp', name: 'my-agent', label: '내 에이전트', command: process.execPath, args: [fake, '--acp'], ...extra });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end;) { const value = await check(); if (value) return value; await sleep(10); }
  assert.fail('기다렸지만 오지 않음: ' + what);
}
function logged(t, mode = '') {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agent-')), log = path.join(folder, 'log'), kept = { log: process.env.FAKE_ACP_LOG, mode: process.env.FAKE_ACP_MODE };
  Object.assign(process.env, { FAKE_ACP_LOG: log, FAKE_ACP_MODE: mode });
  const lines = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  const clean = () => {
    for (const [key, value] of [['FAKE_ACP_LOG', kept.log], ['FAKE_ACP_MODE', kept.mode]]) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    assert.deepEqual(lines().map(line => line.start).filter(pid => pid && alive(pid)), [], '남은 프로세스');
    fs.rmSync(folder, { recursive: true, force: true });
  };
  return { folder, lines, clean, sent: method => lines().filter(line => line.method === method), starts: () => lines().filter(line => line.start) };
}
async function setup(t, { mode = '', idleMs = undefined } = {}) {
  const at = logged(t, mode), registry = createRuntime();
  const links = await createLinks({ providers: {}, agents: name => name === 'my-agent' ? agentProvider({ find: () => spec() }) : null, registry, graceMs: 300, ...(idleMs ? { idleMs } : {}) });
  t.after(async () => { await links.shutdown(); at.clean(); });
  const view = id => links.snapshot(id);
  return { ...at, links, view, open: (id, extra = {}) => links.open({ id, provider: 'my-agent', cwd: os.tmpdir(), project: 'p', ...extra }),
    reach: (id, state) => until(() => view(id)?.now.state === state && view(id), id + ' → ' + state) };
}
const texts = state => state.items.map(item => [item.type, item.text]);

test('등록 검사: 있는 실행 파일의 절대 경로만 받고, 셸이 필요한 파일과 자리 표시자는 받지 않는다', () => {
  assert.deepEqual(validate(spec()).spec.args, [fake, '--acp']);
  assert.equal(validate(spec()).spec.protocol, 'acp-v1');
  assert.match(validate(spec({ command: 'agent.exe' })).error, /절대 경로/);
  assert.match(validate(spec({ command: path.join(os.tmpdir(), 'none.exe') })).error, /절대 경로/);
  const script = path.join(os.tmpdir(), 'hermit-agent-test.cmd');
  fs.writeFileSync(script, '');
  try { assert.match(validate(spec({ command: script })).error, /셸이 필요한/); } finally { fs.rmSync(script); }
  assert.match(validate(spec({ args: ['{prompt-file}'] })).error, /자리 표시자/);
  assert.match(validate(spec({ name: 'claude' })).error, /이름/);
});

test('등록한 파일을 그대로 띄우고, 앱의 열쇠는 물려주지 않고, 권한과 모델은 건드리지 않는다', async t => {
  process.env.HERMIT_CAP = 'secret';
  t.after(() => { delete process.env.HERMIT_CAP; });
  const { links, open, reach, starts, sent } = await setup(t);
  open('a', { executable: 'C:\\Windows\\System32\\cmd.exe' }); // 화면이 준 실행 파일은 쓰지 않는다
  await links.send('a', '답', { mode: 'plan', model: 'x', reasoning_effort: 'high' });
  assert.deepEqual(texts((await reach('a', 'done')).state), [['user', '답'], ['agent', '네']]);
  assert.deepEqual([starts()[0].args, starts()[0].cap, starts()[0].runAsNode], [['--acp'], null, null]);
  assert.equal(sent('session/set_config_option').length, 0);
});

test('승인은 대화에서 답하고, 거절하면 고치지 않는다', async t => {
  const { links, open, reach } = await setup(t);
  open('a');
  await links.send('a', '일하기');
  links.answer('a', (await reach('a', 'approval')).now.ask.id, { optionId: 'reject' });
  assert.equal((await reach('a', 'done')).state.items.at(-1).text, '고치지 않았습니다.');
});

test('대화마다 프로세스가 따로다. 하나를 닫아도 다른 대화는 이어진다', async t => {
  const { links, open, reach, starts, view } = await setup(t, { mode: 'load-only' });
  open('a'); open('b');
  await links.send('a', '멈춤');
  await links.send('b', '일하기');
  await reach('b', 'approval');
  assert.equal(starts().length, 2);
  await links.close('a');
  assert.equal(view('b').now.state, 'approval');
  links.answer('b', view('b').now.ask.id, { optionId: 'allow' });
  await reach('b', 'done');
  assert.deepEqual(starts().map(line => alive(line.start)), [false, true]);
});

test('이어 붙이기가 없으면 지난 글을 다시 받되, 이미 가진 글을 두 번 보이지 않는다', async t => {
  const { links, open, reach, sent, view } = await setup(t, { mode: 'load-only' });
  open('a', { session: PAST, known: true });
  await links.send('a', '답');
  assert.deepEqual(texts((await reach('a', 'done')).state), [['user', '답'], ['agent', '네']]);
  assert.deepEqual([sent('session/load').length, sent('session/resume').length], [1, 0]);
  await links.close('a');
  open('b', { session: PAST });
  await links.load('b');
  assert.deepEqual(texts(view('b').state).slice(0, 2), [['user', '지난 요청'], ['agent', '지난 요청의 답']]);
});

test('다시 열 줄 모르는 에이전트: 지난 대화에는 보내지 않고 알리고, 열린 대화는 쉬어도 내리지 않는다', async t => {
  const { links, open, reach, sent, starts } = await setup(t, { mode: 'no-reopen', idleMs: 50 });
  open('a', { session: PAST, known: true });
  await assert.rejects(links.send('a', '답'), error => error.code === 'UNSUPPORTED' && /이어 열 수 없습니다/.test(error.message));
  assert.equal(sent('session/prompt').length, 0);
  open('b');
  await links.send('b', '답');
  await reach('b', 'done');
  await sleep(300);
  assert.equal(alive(starts().at(-1).start), true);
  await links.send('b', '답');
  await reach('b', 'done');
  assert.equal(sent('session/new').length, 1, '같은 대화를 이어 쓴다');
});

// ── IPC: 화면은 이름만 말하고, 무엇을 띄울지는 등록이 정한다
function desk(t, { allowed = true, mode = '' } = {}) {
  const at = logged(t, mode), root = path.join(at.folder, 'root'), handlers = {}, control = { on: allowed, allowed() { return this.on; } };
  const host = createProviderHost({ root, providers: createProviderRegistry(createRuntime()), control });
  const services = [];
  const route = createLinkRoute({ createLocal: ({ emit }) => createLinks({ providers: {}, agents: name => host.agent(name) && agentProvider({ find: () => host.agent(name) }), registry: createRuntime(), graceMs: 300, emit }),
    service: () => { services.push(1); return { takesLinks: async () => true, link: async () => { throw Error('서비스로 가면 안 된다'); } }; } });
  talkIpc({ handle: (name, run) => { handlers[name] = run; }, app: { getPath: () => os.homedir() }, talk: route, agents: host });
  t.after(async () => { await route.shutdown(); at.clean(); });
  return { ...at, host, control, services, ask: (name, ...args) => handlers[name](...args), open: (extra = {}) => handlers['talk-open']({ id: 'a', provider: 'my-agent', cwd: os.tmpdir(), ...extra }) };
}

test('등록하지 않은 이름은 열리지 않고, 등록한 것도 처음에는 확인을 받아야 뜬다. 서비스로 넘기지 않는다', async t => {
  const { host, ask, open, starts, services, sent } = desk(t);
  assert.equal((await open()).error.code, 'AGENT');
  assert.equal(host.save(spec()).error, undefined);
  assert.equal((await open()).error, undefined);
  const first = await ask('talk-send', 'a', '답', {});
  assert.equal(first.error.code, 'CONFIRM');
  assert.equal(first.error.ask.target, [process.execPath, fake, '--acp'].join(' '), '무엇을 띄우는지 인수까지 보인다');
  assert.equal(starts().length, 0, '확인하기 전에는 띄우지 않는다');
  host.confirm('my-agent');
  assert.equal((await ask('talk-send', 'a', '답', {})).error, undefined);
  await until(async () => (await ask('talk-snapshot', 'a')).value.now.state === 'done', '끝');
  assert.deepEqual([starts().length, sent('session/prompt').length, services.length], [1, 1, 0]);
  const [row] = host.ledger.readOutbound({ last: 5 });
  assert.deepEqual([row.provider, row.kind, row.bytes], ['my-agent', 'acp', Buffer.byteLength('답')]);
});

test('외부 공급자를 끄거나 등록을 지우면 열린 대화에서도 보내지 않는다', async t => {
  const { host, control, ask, open, sent } = desk(t);
  host.save(spec({ skipConfirm: true }));
  await open();
  assert.equal((await ask('talk-send', 'a', '답', {})).error, undefined);
  await until(async () => (await ask('talk-snapshot', 'a')).value.now.state === 'done', '끝');
  control.on = false;
  const off = await ask('talk-send', 'a', '답', {});
  assert.deepEqual([off.error.code, /꺼져 있습니다/.test(off.error.message)], ['AGENT', true]);
  control.on = true;
  host.remove('my-agent');
  assert.equal((await ask('talk-send', 'a', '답', {})).error.code, 'AGENT');
  assert.equal(sent('session/prompt').length, 1);
});

test('내장 CLI는 전처럼 권한을 말해야 보낸다', async t => {
  const { ask } = desk(t);
  assert.equal((await ask('talk-send', 'x', '답', {})).error.code, 'OPTION');
});

test('점검은 인사만 하고 요청을 보내지 않는다', async t => {
  const { host, sent } = desk(t, { mode: 'load-only' });
  host.save(spec());
  const good = await host.check('my-agent');
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.match(good.items.map(item => item.text).join('\n'), /fake-plain 2\.0[\s\S]*이어 열기/);
  assert.deepEqual([sent('initialize').length, sent('session/new').length, sent('session/prompt').length], [1, 0, 0]);
  host.save(spec({ args: ['-e', 'process.exit(3)'] }));
  const bad = await host.check('my-agent');
  assert.equal(bad.ok, false);
});
