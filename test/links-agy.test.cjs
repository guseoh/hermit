// Antigravity 연결(규격 v1). 진짜 프로세스로 띄운 가짜 `agy acp`(fixtures/fake-acp-v1.cjs)로 시험한다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLinks } = require('../main/links/links.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { agyProvider, agyOptions } = require('../main/links/agy.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-acp-v1.cjs'), PAST = '00000000-0000-4000-8000-000000000001';
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end;) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('기다렸지만 오지 않음: ' + what);
}
async function setup(t, { mode = '' } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agy-')), log = path.join(folder, 'log'), registry = createRuntime();
  const provider = { ...agyProvider({ find: null }), command: async () => ({ file: process.execPath, args: [fake, 'acp'], env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_MODE: mode } }) };
  const links = await createLinks({ providers: { agy: provider }, registry, graceMs: 300 });
  const lines = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  t.after(async () => {
    await links.shutdown();
    assert.deepEqual(lines().map(line => line.start).filter(pid => pid && alive(pid)), [], '남은 프로세스');
    assert.deepEqual(registry.inspect().executions, [], '남은 실행');
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const view = id => links.snapshot(id);
  return { links, lines, view, sent: method => lines().filter(line => line.method === method), open: (id, extra = {}) => links.open({ id, provider: 'agy', cwd: os.tmpdir(), project: 'p', ...extra }),
    values: id => Object.fromEntries(view(id).state.options.map(option => [option.id, option.value])),
    reach: (id, state) => until(() => view(id)?.now.state === state && view(id), id + ' → ' + state) };
}

test('v1로 인사하고, 요청의 답이 와야 끝난다', async t => {
  const { links, open, reach, sent, view } = await setup(t);
  open('a');
  await links.send('a', '답', { mode: 'plan', model: null, reasoning_effort: null });
  const { state } = await reach('a', 'done');
  assert.deepEqual(state.items.map(item => [item.type, item.text]), [['user', '답'], ['agent', '네']]);
  const [{ params }] = sent('initialize');
  assert.deepEqual([params.protocolVersion, params.clientInfo.name, params.clientCapabilities.terminal, params.capabilities], [1, 'hermit', false, undefined]);
  const { capabilities } = view('a');
  assert.deepEqual([capabilities.fork, capabilities.steer, capabilities.approval, capabilities.resume], [true, false, true, true]);
  assert.throws(() => links.steer('a', '이쪽으로'), error => error.code === 'UNSUPPORTED');
  assert.equal(sent('_session/steering').length, 0);
});

test('고른 권한을 맞춘 뒤에만 보낸다', async t => {
  const { links, open, reach, lines, values } = await setup(t);
  open('a');
  await links.send('a', '답', { mode: 'plan' });
  await reach('a', 'done');
  assert.equal(values('a').mode, 'plan');
  const order = lines().map(line => line.method).filter(Boolean);
  assert.ok(order.indexOf('session/set_config_option') < order.indexOf('session/prompt'));
  await assert.rejects(links.send('a', '답', { mode: 'yolo' }), error => error.code === 'OPTION' && /권한/.test(error.message));
  assert.equal(lines().filter(line => line.method === 'session/prompt').length, 1, '맞추지 못하면 보내지 않는다');
});

test('승인하면 고친 것이 남고, 거절해도 에이전트는 말을 잇는다', async t => {
  const { links, open, reach, view } = await setup(t);
  open('a');
  await links.send('a', '일하기');
  const { now, state } = await reach('a', 'approval');
  assert.deepEqual([now.ask.toolId, now.ask.diffs[0].after, now.ask.options.map(option => [option.id, option.allow, option.scope])],
    ['edit-1', 'if (token && !expired(token)) {\n', [['allow', true, 'once'], ['allow-always', true, 'always'], ['reject', false, 'once']]]);
  assert.equal(state.items.find(item => item.id === 'edit-1').status, 'running');
  links.answer('a', now.ask.id, { optionId: 'allow' });
  assert.equal((await reach('a', 'done')).state.items.find(item => item.id === 'edit-1').status, 'done');
  await links.send('a', '일하기');
  links.answer('a', (await reach('a', 'approval')).now.ask.id, { optionId: 'reject' });
  await reach('a', 'done');
  assert.equal(view('a').state.items.at(-1).text, '고치지 않았습니다.');
});

test('멈추면 멈춘 것으로 끝나고, 기다리던 승인에는 취소로 답한다', async t => {
  const { links, open, reach, lines } = await setup(t);
  open('a');
  await links.send('a', '멈춤');
  links.cancel('a');
  assert.deepEqual((await reach('a', 'aborted')).state.turn.end, { reason: 'cancelled', by: 'user' });
  await links.send('a', '일하기');
  await reach('a', 'approval');
  links.cancel('a');
  assert.equal((await reach('a', 'aborted')).state.asks[0].status, 'expired');
  await until(() => lines().some(line => line.method === undefined && line.result?.outcome?.outcome === 'cancelled'), '취소 답');
});

test('지난 글이 필요하면 session/load, 이미 있으면 session/resume으로 붙는다', async t => {
  const { links, open, reach, sent, view } = await setup(t);
  open('a', { session: PAST });
  await links.load('a');
  assert.deepEqual([view('a').now.state, view('a').state.items.map(item => item.text)], ['idle', ['지난 요청', '지난 요청의 답']]);
  assert.deepEqual([sent('session/load').length, sent('session/resume').length], [1, 0]);
  assert.equal(sent('session/load')[0].params.replayFrom, undefined);
  await links.close('a');
  open('b', { session: PAST, known: true });
  await links.send('b', '답');
  assert.deepEqual((await reach('b', 'done')).state.items.map(item => item.text), ['답', '네'], '가진 글을 두 번 보이지 않는다');
  assert.deepEqual([sent('session/load').length, sent('session/resume').length], [1, 1]);
});

test('복사하면 원래 대화는 그대로 두고 지난 글까지 읽는다', async t => {
  const { links, open, reach, view } = await setup(t);
  open('a');
  await links.send('a', '답');
  const source = (await reach('a', 'done')).session;
  open('b', { fork: source });
  await links.load('b');
  assert.notEqual(view('b').session, source);
  assert.deepEqual(view('b').state.items.map(item => item.text), ['답', '답의 답']);
});

test('추론 수준이 붙은 모델 이름은 나눠 보낸다', async t => {
  assert.deepEqual(agyOptions({ mode: 'plan', model: 'gemini-4-carbon-low', reasoning_effort: null }), { mode: 'plan', model: 'gemini-4-carbon', thought_level: 'low' });
  assert.throws(() => agyOptions({ model: 'gemini-4-carbon-low', reasoning_effort: 'high' }), /다릅니다/, '둘이 다르면 하나를 버리지 않고 멈춘다');
  assert.deepEqual(agyOptions({ model: 'gemini-4-carbon-low', reasoning_effort: 'low' }), { model: 'gemini-4-carbon', thought_level: 'low' }, '이름에 든 수준이 먼저다(모델 칸의 안내와 같다)');
  assert.deepEqual(agyOptions({ model: 'gemini-pro-orchestrator-neon', reasoning_effort: null }), { model: 'gemini-pro-orchestrator-neon', thought_level: null });
  assert.deepEqual(agyOptions({ model: null, reasoning_effort: 'low' }), { model: null, thought_level: 'low' });
  assert.deepEqual(agyOptions({ mode: 'plan' }), { mode: 'plan' }, '말하지 않은 것은 보태지 않는다');
  const { links, open, reach, values } = await setup(t);
  open('a');
  await links.send('a', '답', { mode: 'default', model: 'gemini-4-carbon-low', reasoning_effort: null });
  await reach('a', 'done');
  assert.deepEqual(values('a'), { model: 'gemini-4-carbon', thought_level: 'low', mode: 'default' });
  await links.send('a', '답', { mode: 'default', model: null, reasoning_effort: null });
  await reach('a', 'done');
  assert.deepEqual(values('a'), { model: 'gemini-4-neon', thought_level: 'high', mode: 'default' }, '기본으로 돌리면 처음 값으로');
});

test('추론 수준이 없는 모델도 쓰고, 그 모델에 없는 수준을 고르면 보내지 않는다', async t => {
  const { links, open, reach, values, sent } = await setup(t);
  open('a');
  await links.send('a', '답', { model: 'gemini-pro-orchestrator', reasoning_effort: null });
  await reach('a', 'done');
  assert.deepEqual(values('a'), { model: 'gemini-pro-orchestrator', mode: 'default' });
  await links.send('a', '답', { model: 'gemini-4-neon', reasoning_effort: 'xhigh' });
  await reach('a', 'done');
  await assert.rejects(links.send('a', '답', { model: 'gemini-4-carbon', reasoning_effort: 'xhigh' }), error => error.code === 'OPTION' && /추론 수준/.test(error.message));
  await assert.rejects(links.send('a', '답', { model: 'gemini-pro-orchestrator', reasoning_effort: 'high' }), error => error.code === 'OPTION');
  assert.equal(sent('session/prompt').length, 2);
});

test('사용자가 설치한 agy.exe만 띄우고, 앱의 열쇠는 물려주지 않는다', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agy-exe-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const exe = path.join(folder, 'agy.exe'), script = path.join(folder, 'only.ps1');
  fs.writeFileSync(exe, ''); fs.writeFileSync(script, '');
  const asked = [], env = { PATH: 'x', HERMIT_CAP: 'secret', HERMIT_PANE_ID: 'p', HERMIT_STATUS_FILE: 'f', ELECTRON_RUN_AS_NODE: '1' };
  const provider = file => agyProvider({ env, find: async chosen => { asked.push(chosen); return file; } });
  const spec = await provider(exe).command('C:\\고른\\agy.exe');
  assert.deepEqual([spec.file, spec.args, asked], [exe, ['acp'], ['C:\\고른\\agy.exe']]);
  assert.deepEqual(Object.keys(spec.env).filter(key => env[key] && key !== 'PATH'), []);
  assert.equal(env.HERMIT_CAP, 'secret', '받은 환경은 고치지 않는다');
  await assert.rejects(provider(null).command(), error => error.code === 'START' && /찾지 못/.test(error.message));
  await assert.rejects(provider(script).command(), error => error.code === 'START' && /터미널/.test(error.message));
});

test('고른 답까지만 복사하고, 할 줄 모르거나 없는 번호면 전부 복사하지 않고 멈춘다', async t => {
  const { links, open, reach, view, sent } = await setup(t);
  open('a');
  for (const text of ['하나', '둘', '셋']) { await links.send('a', text); await reach('a', 'done'); }
  const source = view('a').session, { turnRecord } = await import('../renderer/core/talk-model.mjs'), at = turnRecord(view('a').state, 2).answerId;
  assert.ok(at, 'CLI가 붙인 번호를 안다');
  open('b', { fork: source, forkAt: at });
  await links.load('b');
  assert.deepEqual(view('b').state.items.filter(item => item.type === 'user').map(item => item.text), ['하나', '둘']);
  assert.deepEqual(view('a').state.items.filter(item => item.type === 'user').length, 3, '원래 대화는 그대로다');
  assert.deepEqual(sent('session/fork')[0].params._meta, { jetbrains: { air: { fork: { messageId: at } } } });
  open('c', { fork: source, forkAt: 'step-x' });
  await assert.rejects(links.load('c'), /messageId/);
  assert.equal(view('c').session, null);

  const old = await setup(t, { mode: 'old-fork' });
  old.open('a');
  await old.links.send('a', '하나');
  const { session, capabilities } = await old.reach('a', 'done');
  assert.deepEqual([capabilities.fork, capabilities.forkAt], [true, false]);
  old.open('b', { fork: session, forkAt: 'step-1' });
  await assert.rejects(old.links.load('b'), /고른 답까지만/);
  assert.equal(old.sent('session/fork').length, 0);
});
