// 대화 연결(명세 6절 B-2). 진짜 프로세스로 띄운 가짜 ACP 서버로 시험한다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLinks } = require('../main/links/links.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { codexProvider } = require('../main/links/codex.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-acp.cjs');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end;) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('기다렸지만 오지 않음: ' + what);
}
async function setup(t, { mode = '', ...options } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-links-')), log = path.join(folder, 'log'), events = [], registry = createRuntime();
  const provider = { version: 2, capabilities: codexProvider({ find: null }).capabilities, command: async () => ({ file: process.execPath, args: [fake], env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_MODE: mode } }) };
  const links = await createLinks({ providers: { codex: provider }, registry, emit: event => events.push(event), graceMs: 300, ...options });
  const lines = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  const view = id => links.snapshot(id);
  t.after(async () => {
    await links.shutdown();
    assert.deepEqual(lines().flatMap(line => [line.start, line.child]).filter(pid => pid && alive(pid)), [], '남은 프로세스');
    assert.deepEqual(registry.inspect().executions, [], '남은 실행');
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { links, registry, events, lines, view, provider, folder,
    starts: () => lines().filter(line => line.start), sent: method => lines().filter(line => line.method === method),
    reach: (id, state) => until(() => view(id)?.now.state === state && view(id), id + ' → ' + state) };
}
const open = (links, id, extra = {}) => links.open({ id, provider: 'codex', cwd: os.tmpdir(), project: 'p', ...extra });

test('열기만 해서는 아무 프로세스도 뜨지 않고, 보내면 떠서 끝까지 간다', async t => {
  const { links, registry, starts, view, reach, events } = await setup(t);
  open(links, 'a');
  assert.deepEqual([view('a').now.state, view('a').capabilities], ['idle', null], '붙기 전에는 무엇을 할 수 있는지 모른다');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(starts().length, 0);
  const sending = links.send('a', '답');
  assert.deepEqual(registry.inspect().executions.map(e => [e.kind, e.id, e.project]), [['chat', 'a', 'p']], '찾는 동안에도 자리를 잡는다');
  await sending;
  const { state } = await reach('a', 'done');
  assert.deepEqual(state.items.map(i => [i.type, i.text]), [['user', '답'], ['agent', '네']]);
  assert.equal(state.title, '먼저 온 제목', '대화 번호를 알기 전에 온 메시지도 잃지 않는다');
  assert.deepEqual(registry.inspect().executions, []);
  assert.match(view('a').session, /^[0-9a-f-]{36}$/);
  assert.deepEqual(events.map(e => e.seq), events.map((e, i) => i + 1));
});

test('여러 대화가 서버 하나를 나눠 쓰고, 서로의 사건이 섞이지 않는다', async t => {
  const { links, starts, reach, view } = await setup(t);
  for (const id of ['a', 'b', 'c']) open(links, id);
  await Promise.all([links.send('a', '답'), links.send('b', '묻기'), links.send('c', '줄')]);
  await Promise.all([reach('a', 'done'), reach('b', 'approval'), reach('c', 'done')]);
  assert.equal(starts().length, 1);
  assert.equal(view('c').state.items.at(-1).text, '앞\u2028뒤', '줄 바꿈처럼 보이는 글자에서 메시지를 자르지 않는다');
  assert.equal(view('a').state.asks.length, 0);
});

test('승인을 스스로 답하지 않는다. 취소하면 기다리던 요청에 취소로 답한다', async t => {
  const { links, lines, reach, registry } = await setup(t);
  open(links, 'a');
  await links.send('a', '묻기');
  await reach('a', 'approval');
  assert.equal(lines().filter(line => line.method === undefined && line.id !== undefined).length, 0);
  await assert.rejects(links.send('a', '또'), /이미/);
  links.cancel('a');
  const { state } = await reach('a', 'aborted');
  assert.deepEqual([state.turn.end, state.asks[0].status], [{ reason: 'cancelled', by: 'user' }, 'expired']);
  await until(() => lines().some(line => line.id === 0 && line.result?.outcome?.outcome === 'cancelled'), '취소 답');
  assert.deepEqual(registry.inspect().executions, []);
});

// ── 답하기(B-3)
const replies = lines => lines().filter(line => line.method === undefined && line.id !== undefined);
const refused = code => error => error.code === code;
const ALLOW = { optionId: 'allow_once' };

test('승인에 답하면 그 요청에 한 번만 간다. 두 곳에서 눌러도 둘째는 이미 답한 것이다', async t => {
  const { links, lines, reach, view } = await setup(t);
  open(links, 'a'); open(links, 'b');
  await links.send('a', '묻기'); const first = (await reach('a', 'approval')).now.ask.id;
  await links.send('b', '묻기'); const other = (await reach('b', 'approval')).now.ask.id;
  assert.throws(() => links.answer('a', first, { optionId: 'nope' }), refused('CHOICE'));
  assert.throws(() => links.answer('a', other, ALLOW), refused('MISSING'), '다른 대화의 요청에는 답할 수 없다');
  assert.equal(replies(lines).length, 0, '보낼 수 없는 답은 보내지 않는다');
  links.answer('a', first, ALLOW);
  assert.throws(() => links.answer('a', first, { optionId: 'cancel' }), refused('ANSWERED'));
  const { state } = await reach('a', 'done');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice], ['answered', ALLOW]);
  assert.throws(() => links.answer('a', first, ALLOW), refused('ANSWERED'));
  assert.deepEqual(replies(lines).map(line => [line.id, line.result]), [[0, { outcome: { outcome: 'selected', optionId: 'allow_once' } }]]);
  assert.equal(view('b').now.state, 'approval', '다른 대화의 요청은 그대로 기다린다');
  links.cancel('b'); await reach('b', 'aborted');
});

test('거절하면 거절로 끝난다. 사용자가 취소한 것과 다르다', async t => {
  const { links, reach } = await setup(t);
  open(links, 'a');
  await links.send('a', '묻기');
  links.answer('a', (await reach('a', 'approval')).now.ask.id, { optionId: 'cancel' });
  assert.deepEqual((await reach('a', 'aborted')).state.turn.end, { reason: 'cancelled', by: 'denied' });
});

test('질문에는 요청이 끝난 뒤에도 답한다. 비밀 값은 CLI로만 가고 상태와 사건에는 남지 않는다', async t => {
  const { links, lines, reach, events, view, registry } = await setup(t);
  open(links, 'a');
  await links.send('a', '질문');
  const { now, state } = await reach('a', 'input');
  assert.equal(state.turn.end.reason, 'end');
  const accept = content => ({ action: 'accept', content });
  assert.throws(() => links.answer('a', now.ask.id, accept({ key: 'pw' })), refused('REQUIRED'));
  assert.throws(() => links.answer('a', now.ask.id, accept({ pick: '다' })), refused('CHOICE'));
  links.answer('a', now.ask.id, accept({ pick: '나', key: 'pw-1234', note: '', 모르는칸: 1 }));
  await until(() => view('a').state.turn.n === 2 && view('a').now.state === 'done', '답이 연 새 턴');
  assert.deepEqual(replies(lines).map(line => line.result), [{ action: 'accept', content: { pick: '나', key: 'pw-1234' } }], '빈 칸과 묻지 않은 칸은 보내지 않는다');
  assert.equal(view('a').state.turn.by, 'agent');
  assert.equal(JSON.stringify([events, view('a')]).includes('pw-1234'), false);
  const { emptyConversation, foldAll } = await import('../renderer/core/conversation-events.mjs');
  assert.deepEqual(foldAll(emptyConversation(0), events.flatMap(event => event.events)), view('a').state, '사건만 받아 접은 쪽도 같은 상태가 된다');
  assert.deepEqual(registry.inspect().executions, []);
});

// ── 끼워 넣기(B-4)
test('하던 요청에 글을 끼워 넣는다. 새 요청을 열지 않고, 들어갔는지는 상태로 안다', async t => {
  const { links, sent, reach, view } = await setup(t);
  open(links, 'a');
  assert.throws(() => links.steer('a', '이것도'), refused('IDLE'), '붙기 전');
  await links.send('a', '멈춤'); await reach('a', 'working');
  links.steer('a', '못넣기');
  await until(() => view('a').state.items.at(-1).steer === 'failed', '못 넣은 글');
  links.steer('a', '이것도');
  const { state } = await reach('a', 'done');
  assert.deepEqual(state.items.map(i => [i.text, i.steer ?? null]), [['멈춤', null], ['못넣기', 'failed'], ['이것도', 'sent'], ['받음: 이것도', null]]);
  assert.deepEqual([state.turn.n, sent('session/prompt').length], [1, 1]);
  assert.throws(() => links.steer('a', '늦음'), refused('IDLE'), '끝난 요청');
  assert.deepEqual(sent('_session/steering').map(line => line.params._meta), Array(2).fill({ steering: { idleBehavior: 'promptRequired' } }), '그 사이 끝났으면 몰래 새 요청을 열지 말라고 한다');
});

test('끼워 넣을 줄 모르는 CLI와 멈추는 중인 요청에는 보내지 않는다', async t => {
  const plain = await setup(t, { mode: 'no-steer' });
  open(plain.links, 'a');
  await plain.links.send('a', '멈춤'); await plain.reach('a', 'working');
  assert.throws(() => plain.links.steer('a', '이것도'), refused('UNSUPPORTED'));
  const hung = await setup(t, { mode: 'hung' });
  open(hung.links, 'b');
  await hung.links.send('b', '멈춤'); await hung.reach('b', 'working');
  hung.links.cancel('b');
  assert.throws(() => hung.links.steer('b', '이것도'), refused('IDLE'));
  assert.equal(plain.sent('_session/steering').length + hung.sent('_session/steering').length, 0);
});

test('보낼 때 준 권한과 모델을 맞춘 뒤에 보낸다. 맞추지 못하면 보내지 않고, 다음 요청을 막지 않는다', async t => {
  const { links, lines, sent, reach, view } = await setup(t);
  open(links, 'a');
  await links.send('a', '답', { mode: 'agent' }); await reach('a', 'done');
  await links.send('a', '답', { mode: 'agent', model: 'b' }); await reach('a', 'done');
  const methods = lines().map(line => [line.method, line.params?.configId, line.params?.value].filter(Boolean).join(' ')).filter(m => /^session/.test(m));
  assert.deepEqual(methods, ['session/new', 'session/set_config_option mode agent', 'session/prompt', 'session/set_config_option model b', 'session/prompt'], '같은 값은 다시 보내지 않는다');
  await assert.rejects(links.send('a', '답', { 없는것: 'x' }), refused('OPTION'));
  assert.equal(sent('session/prompt').length, 2);
  await links.send('a', '답'); await reach('a', 'done');
  assert.deepEqual(view('a').state.options.map(o => o.value), ['agent', 'b']);
});

test("고른 모델을 '기본'으로 되돌리면 CLI가 처음에 쓰던 값으로 돌아간다. 보내면 대화 번호를 알려 준다", async t => {
  const { links, view, reach } = await setup(t);
  open(links, 'a');
  const { session, capabilities } = await links.send('a', '답', { mode: 'agent', model: 'b' }); await reach('a', 'done');
  assert.deepEqual([session, capabilities.steer], [links.snapshot('a').session, true]);
  const values = () => Object.fromEntries(view('a').state.options.map(option => [option.id, option.value]));
  assert.deepEqual(values(), { mode: 'agent', model: 'b' });
  await links.send('a', '답', { mode: 'agent', model: null, reasoning_effort: null }); await reach('a', 'done');
  assert.deepEqual(values(), { mode: 'agent', model: 'a' }, '이 CLI에 없는 항목의 기본값은 맞출 것이 없다');
});

test('지난 글을 이미 가진 대화는 이어 열 때 다시 읽지 않는다', async t => {
  const { links, sent, reach } = await setup(t);
  open(links, 'a', { session: 's-old', known: true });
  await links.send('a', '답');
  const { state } = await reach('a', 'done');
  assert.deepEqual([sent('session/resume')[0].params.replayFrom, state.items.map(i => i.text)], [undefined, ['답', '네']]);
});

test('거두거나 취소하거나 끊긴 요청은 만료다. 늦은 답은 보내지 않는다', async t => {
  const { links, lines, reach, view } = await setup(t);
  open(links, 'a');
  const late = async (text, end) => {
    await links.send('a', text);
    const { id } = await until(() => view('a').state.asks.findLast(ask => ask.turn === view('a').state.turn.n), '요청');
    await end(id);
    assert.throws(() => links.answer('a', id, ALLOW), refused('EXPIRED'), text);
    const ask = view('a').state.asks.find(item => item.id === id);
    assert.deepEqual([ask.status, ask.choice], ['expired', null], '허락으로도 거절로도 적지 않는다');
  };
  await late('거두기', () => reach('a', 'done'));
  await late('묻기', async () => { links.cancel('a'); await reach('a', 'aborted'); });
  await late('묻기', async () => { process.kill(lines().find(line => line.start).start); await reach('a', 'disconnected'); });
  assert.equal(replies(lines).some(line => line.result?.outcome?.outcome === 'selected'), false);
});

test('이미 죽은 서버에 답한 것은 전해지지 않았다. 허락한 것으로 남기지 않는다', async t => {
  const { links, starts, reach } = await setup(t);
  open(links, 'a');
  await links.send('a', '묻기');
  const { now } = await reach('a', 'approval');
  process.kill(starts()[0].start);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); // 죽었지만 아직 그 소식을 듣지 못한 때
  links.answer('a', now.ask.id, ALLOW);
  const { state } = await reach('a', 'disconnected');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice], ['expired', null]);
});

test('서버가 죽으면 결과를 모르는 것으로 두고, 다음 요청 때 같은 대화에 다시 붙는다', async t => {
  const { links, starts, sent, reach, view } = await setup(t);
  open(links, 'a'); open(links, 'b');
  await links.send('b', '답'); await reach('b', 'done');
  await links.send('a', '죽기');
  const lost = await reach('a', 'disconnected');
  assert.equal(lost.state.link, 'lost');
  assert.deepEqual([view('b').now.state, view('b').state.link], ['done', 'lost'], '끝난 대화의 결과는 그대로다');
  const session = lost.session;
  await links.send('a', '답');
  const { state } = await reach('a', 'done');
  assert.deepEqual([starts().length, state.generation, state.link, sent('session/prompt').length], [2, 2, 'on', 3], '죽은 요청을 다시 보내지 않는다');
  assert.deepEqual(sent('session/resume').map(m => [m.params.sessionId, m.params.replayFrom]), [[session, undefined]]);
  assert.deepEqual(state.items.map(i => i.text), ['죽기', '하다가', '답', '네'], '지난 글을 두 번 그리지 않는다');
});

test('다시 붙으면 권한 모드가 풀린다. 전에 고른 값을 되돌린 뒤에 보낸다', async t => {
  const { links, lines, reach, view } = await setup(t);
  open(links, 'a', { options: { mode: 'agent' } });
  await links.send('a', '답'); await reach('a', 'done');
  assert.equal(view('a').state.options.find(o => o.id === 'mode').value, 'agent');
  await links.set('a', 'model', 'b');
  await links.send('a', '죽기'); await reach('a', 'disconnected');
  await links.send('a', '답'); await reach('a', 'done');
  const methods = lines().slice(lines().findLastIndex(line => line.start)).map(line => [line.method, line.params?.configId, line.params?.value].filter(Boolean).join(' '));
  assert.deepEqual(methods.filter(m => /^session/.test(m)), ['session/resume', 'session/set_config_option mode agent', 'session/set_config_option model b', 'session/prompt']);
  assert.deepEqual(view('a').state.options.map(o => o.value), ['agent', 'b']);
});

test('고른 값이 정말로 바뀌지 않았으면 보내지 않는다', async t => {
  const { links, sent, registry, view } = await setup(t, { mode: 'deaf' });
  open(links, 'a', { options: { mode: 'agent' } });
  await assert.rejects(links.send('a', '답'), /mode/);
  assert.deepEqual([sent('session/prompt').length, registry.inspect().executions, view('a').state.items], [0, [], []]);
});

test('10분 쉬면 내린다. 도는 요청, 답을 기다리는 요청, 뒤에서 도는 일이 있으면 내리지 않는다', async t => {
  const { links, starts, reach, view } = await setup(t, { idleMs: 150 });
  open(links, 'a');
  for (const [text, state] of [['묻기', 'approval'], ['멈춤', 'working']]) {
    await links.send('a', text); await reach('a', state);
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(alive(starts()[0].start), true, text);
    links.cancel('a'); await reach('a', 'aborted');
  }
  await links.send('a', '뒤에서'); await reach('a', 'done');
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(alive(starts()[0].start), true, '뒤에서 도는 일');
  await links.send('a', '답'); await reach('a', 'done');
  await until(() => !alive(starts()[0].start), '쉰 서버가 내려감');
  await until(() => view('a').state.link === 'off', '쉬는 연결');
  assert.equal(view('a').now.state, 'done', '쉬어서 내린 것은 끊긴 것이 아니다');
  await links.send('a', '답'); await reach('a', 'done');
  assert.equal(starts().length, 2);
});

test('대화를 닫으면 자리를 비우고, 마지막 대화였으면 서버도 바로 내린다', async t => {
  const { links, starts, sent, reach, view, registry } = await setup(t);
  open(links, 'a'); open(links, 'b');
  await links.send('a', '멈춤'); await links.send('b', '답'); await reach('b', 'done');
  await links.close('a');
  assert.deepEqual([view('a'), registry.inspect().executions, sent('session/close').length], [null, [], 1]);
  assert.equal(alive(starts()[0].start), true);
  await links.close('b');
  assert.equal(alive(starts()[0].start), false);
});

test('닫지 못했으면 일이 남아 돌 수 있다. 서버를 내려서라도 끝낸다', async t => {
  const { links, starts, reach } = await setup(t, { mode: 'close-fails' });
  open(links, 'a'); open(links, 'b');
  await links.send('b', '답'); await reach('b', 'done');
  await links.send('a', '멈춤');
  await links.close('a');
  assert.equal(alive(starts()[0].start), false);
});

test('닫아도 끝나지 않는 서버는 자식까지 끝낸다', async t => {
  const { links, lines, reach } = await setup(t, { mode: 'stubborn' });
  open(links, 'a');
  await links.send('a', '답'); await reach('a', 'done');
  const pids = [lines().find(line => line.start).start, lines().find(line => line.child).child];
  assert.deepEqual(pids.map(alive), [true, true]);
  await links.shutdown();
  await until(() => !pids.some(alive), '자식까지 끝남');
  await assert.rejects(links.send('a', '답'), /끝/);
});

test('시작하지 못하면 까닭을 알리고 보내지 않은 것으로 둔다. 다시 해 볼 수 있다', async t => {
  const { links, view, registry, provider } = await setup(t, { mode: 'die-at-start' });
  open(links, 'a');
  await assert.rejects(links.send('a', '답'), /설정 파일을 읽지 못했습니다/);
  assert.deepEqual([view('a').now.state, view('a').state.items, registry.inspect().executions], ['idle', [], []]);
  const command = provider.command;
  provider.command = async () => { const spec = await command(); return { ...spec, env: { ...spec.env, FAKE_ACP_MODE: '' } }; };
  await links.send('a', '답');
  await until(() => view('a').now.state === 'done', '다시 해 봄');
});

test('실행 파일이 없거나 규격의 판이 다르면 시작 전에 막는다', async t => {
  const old = await setup(t, { mode: 'old' });
  open(old.links, 'a');
  await assert.rejects(old.links.send('a', '답'), /규격/);
  const none = await setup(t);
  none.provider.command = async () => ({ file: path.join(none.folder, 'none.exe'), args: [], env: process.env });
  open(none.links, 'a');
  await assert.rejects(none.links.send('a', '답'), /ENOENT|실행하지 못했습니다/);
});

test('찾는 동안 취소하거나 닫으면 보내지 않는다', async t => {
  const { links, sent, registry } = await setup(t);
  open(links, 'a'); open(links, 'b');
  const first = links.send('a', '답'), second = links.send('b', '답');
  links.cancel('a');
  const closing = links.close('b');
  await assert.rejects(first, /취소/); await assert.rejects(second, /취소/); await closing;
  assert.deepEqual([sent('session/prompt').length, registry.inspect().executions], [0, []]);
});

test('지난 대화를 열면 글을 되살린다. 없는 대화면 새로 만들지 않고 알린다', async t => {
  const { links, view, sent, reach } = await setup(t);
  open(links, 'a', { session: 'old-1' });
  await links.load('a');
  assert.deepEqual([view('a').state.items.map(i => i.text), view('a').now.state], [['지난 요청', '지난 답'], 'idle']);
  await links.load('a');
  assert.equal(sent('session/resume').length, 1, '이미 읽었으면 다시 읽지 않는다');
  await links.send('a', '답'); await reach('a', 'done');
  open(links, 'b', { session: 'gone' });
  await assert.rejects(links.send('b', '답'), error => error.code === 'NO_SESSION');
  // 밖에서 연 CLI가 붙잡고 있는 대화다. 무엇을 닫아야 하는지 말한다.
  open(links, 'c', { session: 'held' });
  await assert.rejects(links.send('c', '답'), error => error.code === 'IN_USE' && /다른 곳에서 열려 있/.test(error.message));
  assert.equal(sent('session/new').length, 0);
});

test('대화를 복사해서 연다. 원래 대화는 그대로 기다리고, 복사본은 지난 글을 읽고 제 번호로 이어 간다', async t => {
  const { links, sent, reach, view } = await setup(t);
  open(links, 'a');
  await links.send('a', '묻기');
  await reach('a', 'approval');
  const source = view('a').session;
  open(links, 'b', { fork: source });
  const { session } = await links.load('b');
  assert.ok(session && session !== source);
  assert.deepEqual(view('b').state.items.map(item => [item.type, item.text]), [['user', '지난 요청'], ['agent', '지난 답'], ['user', '묻기']], '하던 요청의 글까지 담기고 답은 없다');
  assert.equal(view('b').now.state, 'idle');
  await links.send('b', '답', { mode: 'agent' });
  await reach('b', 'done');
  assert.deepEqual([view('a').now.state, view('a').session], ['approval', source]);
  assert.deepEqual([sent('session/fork').map(line => line.params.sessionId), sent('session/prompt').map(line => line.params.sessionId)], [[source], [source, session]]);
  await links.load('b');
  assert.equal(sent('session/fork').length, 1, '이미 복사했다');
});

test('복사하지 못하면 빈 대화로 시작하지 않는다. 복사한 뒤에 읽지 못했으면 다시 복사하지 않는다', async t => {
  const { links, sent, view } = await setup(t);
  open(links, 'b', { fork: 'gone' });
  await assert.rejects(links.send('b', '답'), error => error.code === 'NO_SESSION');
  assert.deepEqual([sent('session/new').length, sent('session/prompt').length, view('b').session], [0, 0, null]);
  const old = await setup(t, { mode: 'no-fork' });
  open(old.links, 'b', { fork: 's1' });
  await assert.rejects(old.links.load('b'), error => error.code === 'UNSUPPORTED');
  assert.equal(old.sent('session/fork').length, 0);
  const once = await setup(t, { mode: 'read-fails-once' });
  open(once.links, 'b', { fork: 's1' });
  await assert.rejects(once.links.load('b'));
  const { session } = await once.links.load('b');
  assert.deepEqual([once.sent('session/fork').length, once.sent('session/resume').map(line => line.params.sessionId)], [1, [session, session]]);
  assert.equal(once.view('b').state.items.length, 2);
});

test('로그인이 필요하면 그렇게 알리고, 모르는 요청은 거절하되 턴을 막지 않는다', async t => {
  const { links, reach, lines, view, registry } = await setup(t);
  open(links, 'a');
  await links.send('a', '거부');
  assert.equal((await reach('a', 'auth')).now.detail, 'Authentication required');
  assert.deepEqual(registry.inspect().executions, []);
  await links.send('a', '모르는요청'); await reach('a', 'done');
  await until(() => lines().some(line => line.id === 'x1' && line.error?.code === -32601), '거절 답');
  assert.deepEqual(view('a').state.unknown, { 'fs/read_text_file': 1 });
});

test('같은 대화가 다른 길로 이미 돌고 있으면 보내지 않는다', async t => {
  const { links, registry, starts } = await setup(t);
  open(links, 'a');
  const lease = registry.reserve('chat', 'a');
  await assert.rejects(links.send('a', '답'), /이미/);
  lease.start(null); lease.finish('exited');
  assert.equal(starts().length, 0);
  assert.throws(() => open(links, 'a'), /이미/);
  open(links, 'b', { session: 's' });
  assert.throws(() => open(links, 'c', { session: 's' }), /이미/, 'CLI의 대화 하나에 주인은 하나다');
});

test('Codex: 설치본의 codex.exe를 어댑터에 알리고, Node로 띄운 표시와 Hermit의 열쇠는 물려주지 않는다', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-codex-')), exe = path.join(folder, 'codex.exe'), log = path.join(folder, 'log');
  fs.writeFileSync(exe, '');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const provider = codexProvider({ find: async () => exe, adapter: fake, env: { ...process.env, FAKE_ACP_LOG: log, HERMIT_CAP: 'secret', CODEX_CONFIG: '{"model":"밖에서 정한 것"}', ELECTRON_RUN_AS_NODE: '1' } });
  const links = await createLinks({ providers: { codex: provider }, registry: createRuntime(), graceMs: 300 });
  open(links, 'a', { cwd: folder });
  await links.send('a', '답');
  const started = JSON.parse(fs.readFileSync(log, 'utf8').split('\n')[0]);
  const { capabilities } = links.snapshot('a');
  assert.deepEqual([capabilities.approval, capabilities.question, capabilities.steer, capabilities.fork, capabilities.images, capabilities.tools], [true, true, true, true, true, false]);
  assert.deepEqual([started.codex, started.runAsNode, started.cap], [exe, null, null]);
  assert.deepEqual(JSON.parse(started.config), { thread_unload_delay_secs: 0 }, '닫으면 바로 대화를 놓게 하고, 밖에서 정한 설정은 받지 않는다');
  assert.notEqual(path.resolve(started.cwd).toLowerCase(), path.resolve(folder).toLowerCase(), '작업 폴더를 붙잡지 않는다');
  await links.shutdown();
  await assert.rejects(codexProvider({ find: async () => null }).command(), /Codex/);
  await assert.rejects(codexProvider({ find: async () => path.join(folder, 'wrapper.ps1') }).command(), /Codex/);
});
