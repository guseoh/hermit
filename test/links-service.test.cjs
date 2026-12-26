// 대화를 창에서 돌리든 실행 서비스에서 돌리든 답은 같은 길로 간다(명세 6절 B-3). 서비스와 연결은 진짜, CLI는 가짜 ACP 서버다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLinks } = require('../main/links/links.cjs');
const { createLinkRoute } = require('../main/links/route.cjs');
const { codexProvider } = require('../main/links/codex.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { createServiceHost } = require('../main/service/host.cjs');
const client = require('../main/service/client.cjs');
const { bootService } = require('./helpers/service-fixture.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-acp.cjs'), cwd = os.tmpdir(), ALLOW = { optionId: 'allow_once' };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end;) { const value = await check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('기다렸지만 오지 않음: ' + what);
}
const refused = code => error => error.code === code;

/** 창 하나: 받은 사건만으로 대화를 접는다. 화면이 할 일과 같다. */
async function setup(t, { serviceOptions = {}, linked = true, mode = '' } = {}) {
  const { emptyConversation, foldAll, conversationState } = await import('../renderer/core/conversation-events.mjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-route-')), root = path.join(folder, 'root'), log = path.join(folder, 'log');
  const provider = { version: 2, capabilities: codexProvider({ find: null }).capabilities, command: async () => ({ file: process.execPath, args: [fake], env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_MODE: mode } }) };
  const make = ({ emit }) => createLinks({ providers: { codex: provider }, registry: createRuntime(), emit, graceMs: 300 });
  const services = [], windows = [];
  const ensureImpl = async () => {
    if (!client.locate(root)) services.push(await bootService({ root, appVersion: '1.0.0', options: { ...(linked ? { linksFactory: make } : {}), ...serviceOptions } }));
    return { info: client.locate(root) };
  };
  function openWindow({ service = true } = {}) {
    const views = new Map(), seen = [];
    const emit = data => {
      seen.push(data);
      if (data.snapshot) { views.set(data.id, data.snapshot.state); return; }
      views.set(data.id, foldAll(views.get(data.id) ?? emptyConversation(0), data.events));
    };
    const host = service ? createServiceHost({ root, appVersion: '1.0.0', ensureImpl, retryMs: [20], onLink: data => route.receive(data), onLinkLost: () => route.lost() }) : null;
    const route = createLinkRoute({ createLocal: make, service: () => host, emit });
    const view = id => views.has(id) ? { state: views.get(id), now: conversationState(views.get(id)) } : null;
    const made = { route, host, seen, view, reach: (id, state) => until(() => view(id)?.now.state === state && view(id), id + ' → ' + state) };
    windows.push(made);
    return made;
  }
  const lines = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  t.after(async () => {
    for (const window of windows) { window.host?.stop(); await window.route.shutdown(); }
    for (const { service } of services) service.stop('test');
    await until(() => !client.locate(root), '서비스가 끝남');
    assert.deepEqual(lines().map(line => line.start).filter(pid => pid && alive(pid)), [], '남은 프로세스');
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { openWindow, services, lines, root, starts: () => lines().filter(line => line.start), replies: () => lines().filter(line => line.method === undefined && line.id !== undefined) };
}
const spec = (id, extra = {}) => ({ id, provider: 'codex', cwd, ...extra });

for (const service of [false, true]) test(`${service ? '서비스' : '창'}에서 도는 대화: 승인과 질문에 한 번씩 답하고, 거절된 답은 같은 까닭을 알린다`, async t => {
  const { openWindow, replies, services } = await setup(t);
  const { route, reach, view, seen } = openWindow({ service });
  assert.equal((await route.open(spec('a'))).now.state, 'idle');
  await assert.rejects(route.open(spec('a')), refused('BUSY'));
  await route.send('a', '묻기');
  const { now } = await reach('a', 'approval');
  await assert.rejects(route.answer('a', now.ask.id, { optionId: 'nope' }), refused('CHOICE'));
  const results = await Promise.allSettled([route.answer('a', now.ask.id, ALLOW), route.answer('a', now.ask.id, ALLOW)]);
  assert.deepEqual(results.map(result => result.reason?.code ?? 'ok'), ['ok', 'ANSWERED']);
  await reach('a', 'done');
  await route.send('a', '질문');
  const asked = (await reach('a', 'input')).now.ask.id;
  await assert.rejects(route.answer('a', asked, { action: 'accept', content: {} }), refused('REQUIRED'));
  await route.answer('a', asked, { action: 'accept', content: { pick: '가', key: 'pw-1234' } });
  await until(() => view('a').state.turn.n === 3 && view('a').now.state === 'done', '답이 연 턴');
  assert.deepEqual(replies().map(line => line.result), [{ outcome: { outcome: 'selected', optionId: 'allow_once' } }, { action: 'accept', content: { pick: '가', key: 'pw-1234' } }]);
  assert.equal(JSON.stringify(seen).includes('pw-1234'), false, '비밀 값은 창으로 돌아오지 않는다');
  assert.deepEqual((await route.snapshot('a')).state, view('a').state);
  assert.equal(services.length, service ? 1 : 0);
  await route.close('a');
  await assert.rejects(route.answer('a', asked, { action: 'cancel' }), refused('MISSING'));
});

test('창을 닫아도 서비스가 요청을 들고 기다리고, 다시 켠 창에서 답한다', async t => {
  const { openWindow, services, starts } = await setup(t, { serviceOptions: { idleMs: 150 } });
  const first = openWindow();
  await first.route.open(spec('a'));
  await first.route.send('a', '묻기'); await first.reach('a', 'approval');
  first.host.stop();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(alive(starts()[0].start), true, '답을 기다리는 동안 서비스는 유휴로 끝나지 않는다');
  const second = openWindow();
  await second.host.start();
  const { now } = await second.reach('a', 'approval');
  assert.equal(now.ask.command, 'git status');
  await second.route.answer('a', now.ask.id, ALLOW);
  await second.reach('a', 'done');
  assert.deepEqual([services.length, starts().length], [1, 1]);
});

for (const service of [false, true]) test(`${service ? '서비스' : '창'}에서 도는 요청에 글을 끼워 넣는다`, async t => {
  const { openWindow } = await setup(t);
  const { route, reach } = openWindow({ service });
  await route.open(spec('a'));
  await route.send('a', '멈춤'); await reach('a', 'working');
  await route.steer('a', '이것도');
  assert.deepEqual((await reach('a', 'done')).state.items.map(i => i.text), ['멈춤', '이것도', '받음: 이것도']);
  await assert.rejects(route.steer('a', '늦음'), refused('IDLE'));
});

test('창이 없을 때만 답할 것과 실패를 알린다', async t => {
  const called = [];
  const { openWindow } = await setup(t, { serviceOptions: { onAttention: data => called.push(data) } });
  const { route, reach, host } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '묻기'); await reach('a', 'approval');
  assert.deepEqual(called, [], '창이 보고 있다');
  await route.answer('a', (await reach('a', 'approval')).now.ask.id, ALLOW); await reach('a', 'done');
  await route.send('a', '나중에묻기'); await reach('a', 'working');
  host.stop();
  await until(() => called.length, '알림');
  assert.deepEqual(called.map(data => [data.id, data.state]), [['a', 'approval']], '한 요청에 한 번');
});

test('연결만 끊겼다 다시 붙으면 그 사이 온 요청을 받는다. 다른 프로그램이나 CLI는 대신 답할 수 없다', async t => {
  const { openWindow, root, replies } = await setup(t);
  const { route, reach, host, view } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '묻기');
  const { now } = await reach('a', 'approval');
  const cli = await client.connect(client.locate(root), { kind: 'cli' });
  const scope = { project: cwd };
  for (const [op, args] of [['link-answer', ['a', now.ask.id, ALLOW]], ['link-send', ['a', '답']], ['link-snapshot', ['a']]])
    await assert.rejects(cli.request(op, { args }, { scope }), refused('cap-denied'), op);
  const events = [];
  const watcher = await client.connect(client.locate(root), { kind: 'cli', onEvent: ev => events.push(ev) });
  await watcher.request('subscribe', { links: true, chat: true, executions: true });
  const gui = await client.connect(client.locate(root), { kind: 'gui' });
  await assert.rejects(gui.request('link-answer', { args: ['a', now.ask.id, ALLOW] }, { scope: { project: 'C:\\Other' } }), refused('out-of-scope'));
  assert.equal(replies().length, 0);
  // 다른 창 연결이 답해도 이 창에 보인다.
  await gui.request('link-answer', { args: ['a', now.ask.id, ALLOW] }, { scope });
  await reach('a', 'done');
  assert.equal(view('a').state.asks[0].status, 'answered');
  assert.equal(events.includes('link'), false, '대화 내용은 창에만 간다');
  assert.equal(host.state, 'connected');
  cli.close(); watcher.close(); gui.close();
});

test('서비스가 죽으면 기다리던 요청은 만료되고, 늦은 답은 보내지 않는다', async t => {
  const { openWindow, services, replies } = await setup(t);
  const { route, reach, view, host } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '묻기');
  const { now } = await reach('a', 'approval');
  const before = host.epoch;
  services[0].service.stop('crash-sim');
  await reach('a', 'disconnected');
  await until(() => host.state === 'connected' && host.epoch !== before, '새 서비스');
  assert.deepEqual([view('a').state.asks[0].status, view('a').state.asks[0].choice], ['expired', null]);
  await assert.rejects(route.answer('a', now.ask.id, ALLOW), refused('MISSING'));
  assert.equal(replies().some(line => line.result?.outcome?.outcome === 'selected'), false);
  await route.open(spec('a')); // 다시 열 수 있다
});

test('긴 대화도 다시 붙은 창이 통째로 받는다', async t => {
  const { openWindow, services } = await setup(t);
  const first = openWindow();
  await first.route.open(spec('a'));
  await first.route.send('a', '큰답'); await first.reach('a', 'done');
  first.host.stop();
  const second = openWindow();
  await second.host.start();
  assert.equal((await second.reach('a', 'done')).state.items.at(-1).text.length, 3 * 1024 * 1024);
  assert.deepEqual([second.host.state, services.length], ['connected', 1]);
});

test('대화를 맡을 줄 모르는 옛 서비스면 창에서 돌리고, 한 번 정한 자리를 바꾸지 않는다', async t => {
  const { openWindow, replies } = await setup(t, { linked: false });
  const { route, reach, host } = openWindow();
  await route.open(spec('a'));
  assert.equal(await host.takesLinks(), false);
  await route.send('a', '묻기');
  await route.answer('a', (await reach('a', 'approval')).now.ask.id, ALLOW);
  await reach('a', 'done');
  assert.equal(replies().length, 1);
});

test('복사는 그 일을 아는 서비스에만 맡긴다. 옛 서비스는 모르는 부탁을 버리고 빈 대화를 연다', async t => {
  const { openWindow, lines } = await setup(t), { route, view, host } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '묻기');
  const source = (await route.snapshot('a')).session;
  assert.deepEqual([await host.takesLinks(), await host.takesLinks({ fork: source })], [true, true]);
  await route.open(spec('b', { fork: source }));
  const { session } = await route.load('b');
  assert.ok(session && session !== source);
  assert.deepEqual(view('b').state.items.map(item => item.text), ['지난 요청', '지난 답', '묻기']);
  assert.equal(lines().filter(line => line.start).length, 1, '같은 서비스의 같은 CLI에서 돈다');
  const asked = [], opened = [], local = createLinkRoute({ service: () => ({ takesLinks: async ({ fork }) => { asked.push(Boolean(fork)); return !fork; }, link: async name => { opened.push('서비스 ' + name); } }), createLocal: async () => ({ open: () => opened.push('창 open') }) });
  await local.open(spec('c', { fork: source }));
  await local.open(spec('d'));
  assert.deepEqual([asked, opened], [[true, false], ['창 open', '서비스 open']]);
});

test('Antigravity 대화는 그 일을 아는 서비스에만 맡긴다. 옛 서비스는 모르는 CLI라고 거절한다', async t => {
  const { LINKS, LINK_FORK, linkFeatures } = require('../main/service/protocol.cjs'), old = [LINKS, LINK_FORK];
  const takes = spec => linkFeatures(spec).every(name => old.includes(name));
  assert.deepEqual([takes({ provider: 'codex' }), takes({ provider: 'codex', fork: 'x' }), takes({ provider: 'agy' })], [true, true, false]);
  const { host } = (await setup(t)).openWindow();
  assert.deepEqual([await host.takesLinks({ provider: 'agy' }), await host.takesLinks({ provider: 'agy', fork: 'x' })], [true, true]);
});

test('도는 대화가 있으면 서비스를 끄지 않고, 모두 끝내기는 답을 기다리는 대화도 끝낸다', async t => {
  const { openWindow, starts, root } = await setup(t);
  const { route, reach, host } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '묻기'); await reach('a', 'approval');
  assert.equal((await host.summary()).chats, 1);
  await assert.rejects(host.shutdown('if-idle'), refused('busy'));
  await host.shutdown('stop-all');
  await until(async () => (await host.summary()).chats === 0, '모두 끝남');
  await host.shutdown('if-idle');
  host.stop();
  await until(() => !client.locate(root), '서비스가 끝남');
  assert.equal(alive(starts()[0].start), false, '서비스가 끝났다고 알릴 때는 남은 프로세스가 없다');
});

test('서비스는 CLI가 자식까지 다 끝난 뒤에 끝났다고 알린다', async t => {
  const { openWindow, lines, root, services } = await setup(t, { mode: 'stubborn' });
  const { route, reach, host } = openWindow();
  await route.open(spec('a'));
  await route.send('a', '답'); await reach('a', 'done');
  const pids = lines().flatMap(line => [line.start, line.child]).filter(Boolean);
  assert.equal(pids.length, 2);
  host.stop();
  services[0].service.stop('test');
  await until(() => !client.locate(root), '서비스가 끝남');
  assert.deepEqual(pids.filter(alive), []);
});

test('모두 끝내기는 CLI가 취소와 닫기에 응하지 않아도 함께 돌던 대화를 모두 끝낸다', async t => {
  const { openWindow, starts } = await setup(t, { mode: 'hung' });
  const { route, reach, host } = openWindow();
  for (const id of ['a', 'b']) { await route.open(spec(id)); await route.send(id, '묻기'); await reach(id, 'approval'); }
  await host.shutdown('stop-all');
  await until(() => !alive(starts()[0].start), 'CLI가 끝남');
  await Promise.all(['a', 'b'].map(id => reach(id, 'disconnected'))); // 창은 결과를 모르는 것으로 둔다
  assert.equal((await host.summary()).chats, 0);
});
