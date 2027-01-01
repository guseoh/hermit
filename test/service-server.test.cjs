// T21·T22·T23: 실행 서비스(가짜 PTY). 단일 인스턴스, hello 인증·협상, 다중 관찰자, 단일 입력 소유권, 범위 검사,
// 중복 실행 방지, 재연결 재생·gap, GUI 없을 때 훅 보관, 장애·재부팅·손상 복구, 유휴 종료, GUI 전용 명령 분리.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createService, paths } = require('../main/service/server.cjs');
const client = require('../main/service/client.cjs');

function fakePty() {
  const made = [];
  const factory = (file, args, opts) => {
    const p = {
      pid: 40000 + made.length, file, args, opts, writes: [], dataCbs: [], exitCbs: [], paused: false, size: [opts.cols, opts.rows],
      onData(cb) { this.dataCbs.push(cb); }, onExit(cb) { this.exitCbs.push(cb); }, write(t) { this.writes.push(t); },
      resize(c, r) { this.size = [c, r]; }, pause() { this.paused = true; }, resume() { this.paused = false; },
      kill() { setImmediate(() => this.exitCbs.forEach(cb => cb({ exitCode: 0 }))); },
      emit(t) { this.dataCbs.forEach(cb => cb(t)); }, exit(code = 0) { this.exitCbs.forEach(cb => cb({ exitCode: code })); }
    };
    made.push(p);
    return p;
  };
  return { factory, made };
}
const wait = (cond, ms = 3000) => new Promise((resolve, reject) => {
  const start = Date.now();
  // 조건이 Promise를 돌려주면 기다린다(비동기 조건이 곧바로 참으로 보이지 않게).
  const tick = async () => { const v = await cond(); if (v) return resolve(v); if (Date.now() - start > ms) return reject(new Error('timeout')); setTimeout(tick, 10); };
  tick();
});
const repo = 'C:\\Work\\Repo';
const scope = { project: repo };

async function boot(extra = {}) {
  const root = extra.root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-'));
  const pty = extra.pty ?? fakePty();
  const exits = [], attention = [], hooks = {};
  const service = createService({
    root, appVersion: '1.2.3', ptyFactory: pty.factory, onExit: r => exits.push(r), onAttention: d => attention.push(d), checkpointDelay: 5,
    hookFactory: ({ onEvent }) => { hooks.fire = onEvent; return { env: id => ({ WORKBENCH_HOOK_PIPE: 'svc-hooks', WORKBENCH_PANE: id }), close() {} }; },
    ...extra.options
  });
  const started = await service.start();
  return { root, pty, service, exits, attention, hooks, started };
}
async function open(root, kind = 'gui', events = []) {
  const info = client.locate(root);
  return client.connect(info, { kind, version: '1.2.3', onEvent: (ev, data) => events.push([ev, data]) });
}
const cleanup = ({ service, root }) => { service.stop('test'); setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 200); };

test('단일 인스턴스: 같은 데이터 폴더에 둘째 서비스는 시작하지 않는다. 연결 정보는 세대와 소유자가 맞아야 찾는다', async () => {
  const a = await boot();
  try {
    assert.equal(a.started, true);
    const b = createService({ root: a.root, ptyFactory: fakePty().factory });
    assert.equal(await b.start(), false);
    const info = client.locate(a.root);
    assert.equal(info.epoch, a.service.info.epoch);
    assert.equal(info.pid, process.pid);
  } finally { cleanup(a); }
});

test('hello: 토큰이 틀리면 거절, 공통 버전이 없으면 거절, 첫 요청이 hello가 아니면 거절', async () => {
  const a = await boot();
  try {
    const info = client.locate(a.root);
    await assert.rejects(client.connect({ ...info, token: 'x'.repeat(64) }), e => e.code === 'unauthorized');
    const ok = await open(a.root);
    assert.equal(ok.hello.version, 2);
    assert.equal(ok.hello.serviceVersion, '1.2.3');
    assert.equal(ok.hello.sameVersion, true);
    ok.close();
  } finally { cleanup(a); }
});

test('PTY 시작·출력: GUI와 CLI 관찰자 둘이 같은 오프셋으로 받고, 훅 환경이 붙는다', async () => {
  const a = await boot();
  try {
    const guiEvents = [], cliEvents = [];
    const gui = await open(a.root, 'gui', guiEvents);
    const cli = await open(a.root, 'cli', cliEvents);
    const spawned = await gui.request('pty-spawn', { id: 'p1', file: 'pwsh.exe', args: ['-NoLogo'], cwd: repo, cols: 100, rows: 30, meta: { historyId: 'h1' } }, { scope });
    assert.equal(spawned.cols, 100);
    assert.deepEqual(spawned.meta, { historyId: 'h1' });
    assert.equal(a.pty.made[0].opts.env.WORKBENCH_HOOK_PIPE, 'svc-hooks');
    await gui.request('subscribe', { executions: true, output: ['p1'] });
    await cli.request('subscribe', { output: '*' });
    a.pty.made[0].emit('hello');
    await wait(() => guiEvents.some(([ev, d]) => ev === 'output' && d.text.includes('hello')) && cliEvents.some(([ev, d]) => ev === 'output' && d.text.includes('hello')));
    const g = guiEvents.find(([ev]) => ev === 'output')[1], c = cliEvents.find(([ev]) => ev === 'output')[1];
    assert.equal(g.from, 0); assert.equal(c.from, 0); assert.equal(g.to, 5);
    gui.close(); cli.close();
  } finally { cleanup(a); }
});

test('입력 소유권: GUI가 입력하면 잡고, CLI는 claim 없이 not-owner·GUI가 잡고 있으면 busy, GUI가 끊기면 CLI가 잡는다', async () => {
  const a = await boot();
  // 소유권 규칙만 본다: CLI 입력 제어(control.json input)는 켠다(꺼짐 거절은 아래 T24 시험).
  require('../main/control-store.cjs').createControlStore(a.root).set({ input: true });
  try {
    const gui = await open(a.root, 'gui');
    const cli = await open(a.root, 'cli');
    const { generation } = await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await gui.request('pty-input', { id: 'p1', text: 'dir\r' }, { scope, expect: { generation } });
    await assert.rejects(cli.request('pty-input', { id: 'p1', text: 'x' }, { scope }), e => e.code === 'busy');
    await assert.rejects(cli.request('claim', { id: 'p1' }, { scope }), e => e.code === 'busy');
    await assert.rejects(cli.request('claim', { id: 'p1', takeover: true }, { scope }), e => e.code === 'busy', 'CLI는 넘겨받기 불가');
    gui.close();
    await wait(() => a.service.inspect().connections === 1);
    await cli.request('claim', { id: 'p1' }, { scope });
    await cli.request('pty-input', { id: 'p1', text: 'ls\r' }, { scope });
    assert.deepEqual(a.pty.made[0].writes, ['dir\r', 'ls\r']);
    await assert.rejects(cli.request('pty-input', { id: 'p1', text: 'x' }, { scope, expect: { generation: 'old' } }), e => e.code === 'stale-target');
    cli.close();
  } finally { cleanup(a); }
});

test('범위·권한: 다른 프로젝트는 out-of-scope, CLI는 PTY를 시작할 수 없다. 거절은 PTY 호출 0회', async () => {
  const a = await boot();
  try {
    const gui = await open(a.root, 'gui');
    const cli = await open(a.root, 'cli');
    await assert.rejects(gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: 'C:\\Other' }, { scope }), e => e.code === 'out-of-scope');
    await assert.rejects(cli.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope }), e => e.code === 'cap-denied');
    await assert.rejects(gui.request('pty-input', { id: 'p1', text: 'x' }), e => e.code === 'invalid', '범위 없는 실행 명령');
    assert.equal(a.pty.made.length, 0);
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await assert.rejects(gui.request('pty-input', { id: 'p1', text: 'x' }, { scope: { project: 'C:\\Other' } }), e => e.code === 'out-of-scope');
    assert.deepEqual(a.pty.made[0].writes, []);
    gui.close(); cli.close();
  } finally { cleanup(a); }
});

test('중복 실행 방지: 같은 ID는 duplicate, 같은 요청 ID를 다시 보내면 다시 실행하지 않고 같은 응답', async () => {
  const a = await boot();
  try {
    const gui = await open(a.root, 'gui');
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const first = await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope, id });
    const again = await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope, id });
    assert.deepEqual(again, first);
    assert.equal(a.pty.made.length, 1);
    await assert.rejects(gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope }), e => e.code === 'duplicate');
    assert.equal(a.pty.made.length, 1);
    gui.close();
  } finally { cleanup(a); }
});

test('재연결: GUI가 끊긴 동안 실행은 계속되고, 다시 붙으면 마지막 오프셋 뒤부터 재생된다. GUI 없는 동안 흐름 제어로 멈추지 않는다', async () => {
  const a = await boot();
  try {
    const events1 = [];
    const gui = await open(a.root, 'gui', events1);
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await gui.request('subscribe', { output: ['p1'] });
    a.pty.made[0].emit('before|');
    await wait(() => events1.some(([ev]) => ev === 'output'));
    const seen = events1.filter(([ev]) => ev === 'output').at(-1)[1].to;
    gui.destroy();
    await wait(() => a.service.inspect().connections === 0);
    a.pty.made[0].emit('x'.repeat(700 * 1024));   // 흐름 제어 상한(512 KB)보다 많이
    a.pty.made[0].emit('|after');
    await new Promise(r => setTimeout(r, 50));
    assert.equal(a.pty.made[0].paused, false, 'GUI가 없으면 멈추지 않는다');
    const events2 = [];
    const gui2 = await open(a.root, 'gui', events2);
    const live = await gui2.request('live');
    assert.equal(live.executions[0].id, 'p1');
    await gui2.request('subscribe', { output: ['p1'], after: { offsets: { p1: seen } } });
    await wait(() => events2.filter(([ev]) => ev === 'output').map(([, d]) => d.text).join('').endsWith('|after'));
    const replay = events2.filter(([ev]) => ev === 'output').map(([, d]) => d);
    assert.equal(replay[0].from, seen);
    assert.ok(!replay.map(d => d.text).join('').includes('before'));
    gui2.close();
  } finally { cleanup(a); }
});

test('프로그램 상태(OSC 7501): 서비스가 받는 즉시 답하고, 다시 붙은 창에는 마지막 상태만 준다. 옛 물음에는 다시 답하지 않는다', async () => {
  const a = await boot();
  const b64 = text => Buffer.from(text).toString('base64');
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    const made = a.pty.made[0];
    made.emit('\x1b]7501;?\x1b\\');
    assert.equal(made.writes.length, 1, '창을 거치지 않고 바로 답한다');
    const told = [], watcher = await open(a.root, 'gui', told);
    await watcher.request('subscribe', { executions: true });
    made.emit('\x1b]7501;state=blocked:kind=permission:app=codex:msg=' + b64('비밀 명령') + '\x1b\\');
    await wait(() => told.some(([ev]) => ev === 'program'));
    const { at: toldAt, ...signal } = told.find(([ev]) => ev === 'program')[1];
    assert.deepEqual(signal, { id: 'p1', state: 'blocked', kind: 'permission', app: 'codex' }, '바뀔 때 창에 알린다');
    assert.ok(Number.isFinite(toldAt));
    watcher.destroy();
    gui.destroy();
    await wait(() => a.service.inspect().connections === 0);
    const events = [], gui2 = await open(a.root, 'gui', events);
    const live = await gui2.request('live');
    const { at, ...program } = live.executions[0].program;
    assert.deepEqual(program, { state: 'blocked', kind: 'permission', app: 'codex' }, '설명 글은 싣지 않는다');
    assert.ok(Number.isFinite(at));
    await gui2.request('subscribe', { output: ['p1'], after: { offsets: { p1: 0 } } });
    await wait(() => events.some(([ev, d]) => ev === 'output' && d.text.includes('7501;?')));
    assert.equal(made.writes.length, 1, '재생된 물음에는 답하지 않는다');
    made.emit('\x1b]7501;state=clear\x1b\\');
    assert.equal((await gui2.request('live')).executions[0].program, null);
    gui2.close();
  } finally { cleanup(a); }
});

test('상태 물음에 답한 터미널은 창이 보낸 Esc를 키 입력 형식으로 쓴다(ConPTY가 홀로 온 ESC를 붙잡는다)', { skip: process.platform !== 'win32' && 'Windows 전용' }, async () => {
  const a = await boot();
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    const made = a.pty.made[0], press = text => gui.request('pty-input', { id: 'p1', text }, { scope });
    await press('\x1b');
    assert.deepEqual(made.writes, ['\x1b']);
    made.emit('\x1b]7501;?\x1b\\');
    made.writes.length = 0;
    await press('\x1b');
    await press('\x1b[C');
    assert.deepEqual(made.writes, ['\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_', '\x1b[C']);
    gui.close();
  } finally { cleanup(a); }
});

test('잘린 출력: 버퍼 상한을 넘은 앞부분부터 재생하면 gap을 먼저 받는다', async () => {
  const a = await boot();
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    gui.close();
    for (let i = 0; i < 3; i++) a.pty.made[0].emit(String(i).repeat(1024 * 1024));
    await new Promise(r => setTimeout(r, 50));
    const events = [];
    const gui2 = await open(a.root, 'gui', events);
    await gui2.request('subscribe', { output: ['p1'], after: { offsets: { p1: 0 } } });
    await wait(() => events.some(([ev]) => ev === 'output'));
    assert.equal(events[0][0], 'gap');
    assert.equal(events[0][1].from, 0);
    assert.ok(events[0][1].to >= 1024 * 1024);
    gui2.close();
  } finally { cleanup(a); }
});

test('GUI가 없을 때 훅: 쌓아 두고 다시 붙은 GUI에 넘기며, 대기·실패면 알림(트레이 전용 창) 요청', async () => {
  const a = await boot();
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    gui.close();
    await wait(() => a.service.inspect().connections === 0);
    a.hooks.fire('p1', 'working', 'claude-start');
    a.hooks.fire('p1', 'waiting', 'claude-notification', undefined, undefined, { kind: 'permission' });
    assert.equal(a.service.inspect().hookQueue, 2);
    assert.equal(a.attention.length, 1);
    assert.equal(a.attention[0].state, 'waiting');
    const events = [];
    const gui2 = await open(a.root, 'gui', events);
    assert.equal(gui2.hello.hooksQueued, 2);
    await gui2.request('subscribe', { executions: true });
    await wait(() => events.filter(([ev]) => ev === 'hook').length === 2);
    assert.deepEqual(events.filter(([ev]) => ev === 'hook').map(([, d]) => d.state), ['working', 'waiting']);
    assert.equal(a.service.inspect().hookQueue, 0);
    gui2.close();
  } finally { cleanup(a); }
});

test('장애 복구: 체크포인트에 실행이 남은 채 서비스가 사라지면 다음 서비스가 recovered로 알리고 자동 재실행하지 않는다. 재부팅·손상 구분', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-'));
  const files = paths(root);
  fs.mkdirSync(files.folder, { recursive: true });
  const savedAt = Date.now() - 1000;
  fs.writeFileSync(files.state, JSON.stringify({ version: 1, epoch: 'old', pid: 999999, savedAt, executions: [{ id: 'p9', generation: 'g9', pid: 999998, cwd: repo, meta: { historyId: 'h9' }, startedAt: 1 }] }));
  fs.writeFileSync(files.owner, JSON.stringify({ pid: 999999, epoch: '11111111-2222-3333-4444-555555555555' }));
  const a = await boot({ root });
  try {
    assert.equal(a.started, true, '죽은 소유자를 정리하고 시작');
    const gui = await open(root, 'gui');
    assert.equal(gui.hello.recovered, 1);
    const { recovered } = await gui.request('recovered', { clear: true });
    assert.equal(recovered[0].id, 'p9');
    assert.equal(recovered[0].reason, 'service-stopped');
    assert.deepEqual(recovered[0].meta, { historyId: 'h9' });
    assert.equal(a.pty.made.length, 0, '자동 재실행 없음');
    assert.deepEqual((await gui.request('recovered')).recovered, [], '확인하면 비운다');
    gui.close();
  } finally { cleanup(a); }

  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-'));
  const files2 = paths(root2);
  fs.mkdirSync(files2.folder, { recursive: true });
  fs.writeFileSync(files2.state, JSON.stringify({ version: 1, savedAt: 5, executions: [{ id: 'p1', cwd: repo }] }));
  const b = await boot({ root: root2, options: { bootTime: () => 10 } });
  try { assert.equal(b.service.inspect().recovered[0].reason, 'reboot'); } finally { cleanup(b); }

  const root3 = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-'));
  const files3 = paths(root3);
  fs.mkdirSync(files3.folder, { recursive: true });
  fs.writeFileSync(files3.state, '{broken');
  fs.writeFileSync(files3.state + '.previous', JSON.stringify({ version: 1, savedAt: Date.now(), executions: [{ id: 'p2', cwd: repo }] }));
  const c = await boot({ root: root3 });
  try {
    const list = c.service.inspect().recovered;
    assert.equal(list[0].reason, 'corrupt');
    assert.equal(list[1].id, 'p2', '.previous에서 복원');
    assert.ok(fs.readdirSync(files3.folder).some(f => f.startsWith('state.json.corrupt-')), '손상 파일 보관');
  } finally { cleanup(c); }
});

test('정상 종료는 체크포인트를 비워 다음 시작에서 recovered로 잡지 않는다', async () => {
  const a = await boot();
  const gui = await open(a.root, 'gui');
  await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
  gui.close();
  a.service.stop('signal');
  await wait(() => a.exits.length);
  const b = await boot({ root: a.root });
  try { assert.deepEqual(b.service.inspect().recovered, []); } finally { cleanup(b); }
});

test('유휴 종료: 실행·GUI가 없으면 끝나고 연결 정보를 지운다. 실행이 있으면 끝나지 않는다', async () => {
  const a = await boot({ options: { idleMs: 80 } });
  const gui = await open(a.root, 'gui');
  await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
  gui.close();
  await new Promise(r => setTimeout(r, 250));
  assert.deepEqual(a.exits, [], '실행 중에는 유지');
  a.pty.made[0].exit(0);
  await wait(() => a.exits.length, 3000);
  assert.deepEqual(a.exits, ['idle']);
  assert.equal(client.locate(a.root), null);
  fs.rmSync(a.root, { recursive: true, force: true });
});

test('유휴 시간은 붙을 수 있게 된 때부터 센다: 시작이 오래 걸려도 창이 붙기 전에 끝나지 않는다', async () => {
  let clock = Date.now();
  const a = await boot({ options: { idleMs: 1000, now: () => clock, hookFactory: () => { clock += 60000; return { env: () => ({}), close() {} }; } } });
  try {
    await new Promise(r => setTimeout(r, 600)); // 유휴 검사(0.25초마다)가 돈다
    assert.deepEqual(a.exits, []);
    clock += 1000;
    await wait(() => a.exits.length);
    assert.deepEqual(a.exits, ['idle']);
  } finally { cleanup(a); }
});

test('GUI 전용 명령: 창이 없으면 no-gui, 있으면 창에 넘긴다. stop-all은 모든 실행을 끝낸다', async () => {
  const a = await boot();
  try {
    const cli = await open(a.root, 'cli');
    await assert.rejects(cli.request('focus', { pane: 'p1' }, { scope }), e => e.code === 'no-gui' && e.retryable);
    const guiEvents = [];
    const gui = await open(a.root, 'gui', guiEvents);
    assert.deepEqual(await cli.request('focus', { pane: 'p1' }, { scope }), { forwarded: true });
    await wait(() => guiEvents.some(([ev, d]) => ev === 'gui-request' && d.op === 'focus'));
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await gui.request('pty-spawn', { id: 'p2', file: 'x.exe', cwd: repo }, { scope });
    await assert.rejects(cli.request('shutdown', { mode: 'stop-all' }), e => e.code === 'cap-denied');
    assert.deepEqual(await gui.request('shutdown', { mode: 'stop-all' }), { stopping: 2, chats: 0 });
    await wait(() => a.service.inspect().ptys.length === 0);
    cli.close(); gui.close();
  } finally { cleanup(a); }
});

function fakeChat() {
  const runs = new Map();
  let emit;
  return {
    runs,
    factory: ({ sendEvent }) => {
      emit = sendEvent;
      return {
        send: req => { if (req.prompt === 'fail') throw new Error('공급자 없음'); runs.set(req.chatId, req); return { ok: true, chatId: req.chatId }; },
        abort: id => { if (!runs.has(id)) return false; runs.delete(id); emit({ chatId: id, type: 'aborted' }); return true; },
        shutdown() {}, activeCount: () => runs.size
      };
    },
    emit: (id, ev) => emit({ chatId: id, ...ev }),
    finish: id => { runs.delete(id); emit({ chatId: id, type: 'done', sessionId: 's1' }); }
  };
}

test('채팅: 창이 끊겨도 턴이 계속되고, 같은 서비스에 다시 붙으면 놓친 사건을, 새 창은 그 턴을 처음부터 받는다', async () => {
  const chat = fakeChat();
  const a = await boot({ options: { chatFactory: chat.factory } });
  try {
    const events1 = [];
    const gui = await open(a.root, 'gui', events1);
    assert.ok(gui.hello.features.includes('chat'));
    const sub = await gui.request('subscribe', { chat: true });
    await gui.request('chat-send', { req: { chatId: 'c1', cwd: repo, prompt: 'hi', provider: 'claude' } }, { scope });
    chat.emit('c1', { type: 'delta', text: 'A' });
    await wait(() => events1.some(([ev, d]) => ev === 'chat' && d.text === 'A'));
    const cli = await open(a.root, 'cli');
    await assert.rejects(cli.request('chat-send', { req: { chatId: 'c2', cwd: repo, prompt: 'x' } }, { scope }), e => e.code === 'cap-denied');
    await assert.rejects(gui.request('chat-send', { req: { chatId: 'c2', cwd: 'C:\\Other', prompt: 'x' } }, { scope }), e => e.code === 'out-of-scope');
    await assert.rejects(gui.request('chat-send', { req: { chatId: 'c1', cwd: repo, prompt: 'x' } }, { scope }), e => e.code === 'duplicate', '진행 중인 채팅에 두 번째 턴 없음');
    await assert.rejects(gui.request('chat-send', { req: { chatId: 'c3', cwd: repo, prompt: 'fail' } }, { scope }), e => e.code === 'failed' && /공급자 없음/.test(e.message));
    assert.deepEqual(chat.runs.size, 1);
    gui.destroy();
    await wait(() => a.service.inspect().connections === 1);
    chat.emit('c1', { type: 'delta', text: 'B' });
    // 같은 서비스에 다시 붙음: 마지막 순번 뒤만.
    const lastSeq = 1;   // A가 1, B가 2
    const events2 = [];
    const gui2 = await open(a.root, 'gui', events2);
    await gui2.request('subscribe', { chat: true, after: { chatSeq: lastSeq } });
    await wait(() => events2.some(([ev, d]) => ev === 'chat' && d.text === 'B'));
    assert.deepEqual(events2.filter(([ev]) => ev === 'chat').map(([, d]) => d.text), ['B']);
    // 새 창: 목록과 재생(턴 처음부터).
    const { chats } = await gui2.request('chat-live');
    assert.deepEqual(chats.map(c => [c.chatId, c.active]), [['c1', true]], '실패한 시작(c3)은 진행 중으로 남지 않는다');
    const replay = await gui2.request('chat-replay', { chatId: 'c1' });
    assert.deepEqual(replay.events.map(e => e.text), ['A', 'B']);
    assert.equal(replay.active, true);
    // 턴이 진행 중이면 유휴 종료·if-idle 종료를 막는다.
    await assert.rejects(gui2.request('shutdown', { mode: 'if-idle' }), e => e.code === 'busy');
    chat.finish('c1');
    await wait(() => events2.some(([ev, d]) => ev === 'chat' && d.type === 'done'));
    const ended = await gui2.request('chat-replay', { chatId: 'c1' });
    assert.equal(ended.active, false, '끝난 턴도 잠시 남아 다시 켠 창이 결과를 받는다');
    assert.equal(ended.events.at(-1).type, 'done');
    // 다음 턴은 지난 턴 기록을 비운다.
    await gui2.request('chat-send', { req: { chatId: 'c1', cwd: repo, prompt: 'again' } }, { scope });
    assert.deepEqual((await gui2.request('chat-replay', { chatId: 'c1' })).events, []);
    assert.deepEqual(await gui2.request('chat-abort', { chatId: 'c1' }, { scope }), { aborted: true });
    assert.equal(sub.chatSeq, 0);
    gui2.close(); cli.close();
  } finally { cleanup(a); }
});

test('작업 조정자 호스트: 서비스가 상태를 알리고, 작업이 돌면 유휴 종료하지 않는다', async () => {
  let active = true, closed = 0;
  const jobsHost = { state: () => ({ hosted: true, epoch: 'e1' }), active: () => active, close: () => { closed++; } };
  const a = await boot({ options: { jobsHost, idleMs: 80 } });
  const cli = await open(a.root, 'cli');
  assert.deepEqual(await cli.request('jobs-state'), { hosted: true, epoch: 'e1' });
  assert.ok(cli.hello.features.includes('jobs'));
  cli.close();
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(a.exits, [], '승인 대기·작업이 있으면 유지');
  active = false;
  await wait(() => a.exits.length, 3000);
  assert.equal(closed, 1, '끝날 때 조정자도 닫는다');
  fs.rmSync(a.root, { recursive: true, force: true });
});

test('창이 없을 때 받은 훅 사건은 디스크에도 남아, 서비스가 다시 시작해도 다음 창에 넘긴다', async () => {
  const a = await boot();
  const gui = await open(a.root, 'gui');
  await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
  gui.close();
  await wait(() => a.service.inspect().connections === 0);
  a.hooks.fire('p1', 'waiting', 'claude-notification', undefined, undefined, { kind: 'permission' });
  const file = paths(a.root).hooks;
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
  fs.appendFileSync(file, '{broken\n');
  a.service.stop('signal');
  await wait(() => a.exits.length);
  const b = await boot({ root: a.root });
  try {
    assert.equal(b.service.inspect().hookQueue, 1, '손상된 줄은 건너뛰고 1개');
    const events = [];
    const gui2 = await open(a.root, 'gui', events);
    await gui2.request('subscribe', { executions: true });
    await wait(() => events.some(([ev]) => ev === 'hook'));
    const hook = events.find(([ev]) => ev === 'hook')[1];
    assert.equal(hook.state, 'waiting');
    assert.equal(hook.recovered, true);
    assert.equal(fs.existsSync(file), false, '넘긴 뒤 지운다');
    gui2.close();
  } finally { cleanup(b); }
});

test('§5.6 증거: 시작 때 Git HEAD·변경 지문을 남기고, 복구 목록에 실어 지금과 대조한다', async () => {
  const evidence = require('../main/service/evidence.cjs');
  const { execFileSync } = require('node:child_process');
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-ev-'));
  const run = (...args) => execFileSync('git', ['-C', repoDir, ...args], { windowsHide: true });
  run('init', '-q'); run('config', 'user.email', 't@example.invalid'); run('config', 'user.name', 't');
  fs.writeFileSync(path.join(repoDir, 'a.txt'), '1'); run('add', '.'); run('commit', '-qm', 'init');
  const before = await evidence.capture(repoDir);
  assert.match(before.head, /^[0-9a-f]{40}$/);
  assert.equal(before.files, 0);
  assert.equal(evidence.changed(before, await evidence.capture(repoDir)), false);
  fs.writeFileSync(path.join(repoDir, 'a.txt'), '2');
  assert.equal(evidence.changed(before, await evidence.capture(repoDir)), true, '변경 파일이 생기면 다름');
  assert.equal(await evidence.capture(os.tmpdir()), null, 'Git 저장소가 아니면 null');
  assert.equal(evidence.changed(null, before), null);

  // 서비스: 증거를 체크포인트에 남기고, 정리 못 하고 끝나면 복구 목록에 싣는다.
  const a = await boot({ options: { evidence: () => ({ head: 'h1', status: 's1', files: 0 }) } });
  const gui = await open(a.root, 'gui');
  await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
  await wait(() => JSON.parse(fs.readFileSync(paths(a.root).state, 'utf8')).executions[0]?.evidence?.head === 'h1');
  gui.close();
  // 장애 흉내: 정상 종료 처리 없이 상태 파일을 남긴 채 새 서비스를 띄운다.
  const saved = fs.readFileSync(paths(a.root).state, 'utf8');
  a.service.stop('test');
  await wait(() => a.exits.length);
  fs.writeFileSync(paths(a.root).state, saved);
  const b = await boot({ root: a.root });
  try { assert.deepEqual(b.service.inspect().recovered[0].evidence, { head: 'h1', status: 's1', files: 0 }); }
  finally { cleanup(b); fs.rmSync(repoDir, { recursive: true, force: true }); }
});

test('§5.6 증거를 읽지 못하면 변경 없음으로 넘기지 않고 모름으로 남긴다', async () => {
  const evidence = require('../main/service/evidence.cjs');
  const fail = extra => (file, args, options, done) => done(Object.assign(Error('git'), extra), '');
  const slow = fail({ killed: true, signal: 'SIGTERM', code: null });
  assert.deepEqual(await evidence.capture('C:\\repo', { run: slow }), { unknown: true }, '시간 초과');
  const statusSlow = (file, args, options, done) => args.includes('status') ? slow(file, args, options, done) : done(null, 'h1\n');
  assert.deepEqual(await evidence.capture('C:\\repo', { run: statusSlow }), { unknown: true }, '변경 목록만 시간 초과');
  assert.equal(await evidence.capture('C:\\repo', { run: fail({ code: 128 }) }), null, '저장소가 아님');
  assert.equal(await evidence.capture('C:\\repo', { run: fail({ code: 'ENOENT' }) }), null, 'Git이 없음');
  const known = { head: 'h1', status: 's1' }, unknown = { unknown: true };
  assert.equal(evidence.changed(unknown, known), 'unknown');
  assert.equal(evidence.changed(known, unknown), 'unknown');
  assert.equal(evidence.changed(known, null), 'unknown', '있던 저장소를 지금 읽지 못함');
  assert.equal(evidence.changed(unknown, null), null, '저장소가 아니면 알릴 것이 없다');

  // 증거를 다 모으기 전에 서비스가 죽어도 모름으로 남는다. 저장소가 아니라고 밝혀지면 비운다.
  let finish;
  const a = await boot({ options: { evidence: () => new Promise(resolve => { finish = resolve; }) } });
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    const saved = () => JSON.parse(fs.readFileSync(paths(a.root).state, 'utf8')).executions[0];
    await wait(() => saved()?.evidence?.unknown === true);
    finish(null);
    await wait(() => saved()?.evidence === null);
    gui.close();
  } finally { cleanup(a); }
});

test('체크포인트 저장 실패: 실행은 계속되고 창에 경고, 다시 저장되면 경고 상태가 풀린다', async () => {
  const a = await boot();
  try {
    const events = [];
    const gui = await open(a.root, 'gui', events);
    await gui.request('subscribe', { executions: true });
    const tmp = paths(a.root).state + '.tmp';
    fs.mkdirSync(tmp);   // 임시 파일 자리에 폴더 → 쓰기 실패(저장 공간 부족 흉내)
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await wait(() => events.some(([ev]) => ev === 'warning'));
    assert.equal(events.find(([ev]) => ev === 'warning')[1].code, 'checkpoint-failed');
    assert.ok((await gui.request('ping')).disk, 'ping이 저장 실패를 알린다');
    a.pty.made[0].emit('still-running');
    assert.equal(a.service.inspect().ptys.length, 1, '실행은 끊지 않는다');
    fs.rmSync(tmp, { recursive: true, force: true });
    await gui.request('pty-resize', { id: 'p1', cols: 90, rows: 20 }, { scope });
    await gui.request('pty-spawn', { id: 'p2', file: 'x.exe', cwd: repo }, { scope });
    await wait(async () => (await gui.request('ping')).disk === null);
    gui.close();
  } finally { cleanup(a); }
});

test('T24 CLI 제어: control.json이 꺼져 있으면 입력·시작 거절(control-off), 에이전트 터미널은 agentPanes도 필요. 감사 기록에 남는다', async () => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-app-'));
  const a = await boot({ options: { appDir, shellExe: 'C:\\fake\\powershell.exe' } });
  const { createControlStore } = require('../main/control-store.cjs');
  const store = createControlStore(a.root);
  try {
    const gui = await open(a.root, 'gui');
    await gui.request('pty-spawn', { id: 'agent1', file: 'x.exe', cwd: repo, meta: { launcher: 'claude' } }, { scope });
    await gui.request('release', { id: 'agent1' }, { scope });
    const cli = await open(a.root, 'cli');
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cwd-'));
    const launchScope = { project: cwd };
    let error = await cli.request('pty-launch', { launcher: 'shell', cwd }, { scope: launchScope }).catch(e => e);
    assert.equal(error.code, 'control-off');
    error = await cli.request('claim', { id: 'agent1' }, { scope }).catch(e => e);
    assert.equal(error.code, 'control-off');
    store.set({ input: true, start: true });
    error = await cli.request('claim', { id: 'agent1' }, { scope }).catch(e => e);
    assert.equal(error.code, 'pane-denied', '에이전트 터미널');
    store.set({ agentPanes: true });
    await cli.request('claim', { id: 'agent1' }, { scope });
    await cli.request('pty-input', { id: 'agent1', text: 'hello\r' }, { scope });
    assert.deepEqual(a.pty.made[0].writes, ['hello\r']);
    // 시작: 서비스가 실행 명세를 만든다(prompt.ps1, HERMIT_ENV, 상태 파일).
    const launched = await cli.request('pty-launch', { launcher: 'claude', cwd }, { scope: launchScope });
    assert.match(launched.id, /^cli-/);
    const made = a.pty.made[1];
    assert.equal(made.file, 'C:\\fake\\powershell.exe');
    assert.deepEqual(made.args.slice(0, 7), ['-NoLogo', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', path.join(appDir, 'prompt.ps1'), '-WorkbenchStartup']);
    assert.equal(made.opts.env.HERMIT_ENV, '1');
    assert.equal(made.opts.env.HERMIT_PANE_ID, launched.id);
    assert.equal(made.opts.env.HERMIT_STATUS_FILE, path.join(a.root, 'status', 'connection.json'));
    assert.equal(launched.meta.initiator, 'cli');
    error = await cli.request('pty-launch', { launcher: 'cmd', cwd }, { scope: launchScope }).catch(e => e);
    assert.equal(error.code, 'invalid');
    error = await cli.request('pty-launch', { launcher: 'shell', cwd }, { scope }).catch(e => e);
    assert.equal(error.code, 'out-of-scope');
    const lines = fs.readFileSync(path.join(a.root, 'runs', 'control-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines.map(l => [l.op, l.ok, l.code]).slice(0, 4), [['pty-launch', false, 'control-off'], ['claim', false, 'control-off'], ['claim', false, 'pane-denied'], ['claim', true, null]]);
    assert.ok(lines.every(l => l.origin === 'cli' && !('text' in l)), '입력 글은 남기지 않는다');
    assert.equal(lines.some(l => l.op === 'pty-spawn'), false, '창의 명령은 남기지 않는다');
    gui.close(); cli.close();
  } finally { cleanup(a); }
});

test('T24 출력 읽기·조회·끝난 실행·훅 상태·spawn 사건', async () => {
  const a = await boot();
  try {
    const events = [];
    const gui = await open(a.root, 'gui', events);
    await gui.request('subscribe', { executions: true });
    await gui.request('pty-spawn', { id: 'p1', file: 'x.exe', cwd: repo }, { scope });
    await wait(() => events.some(([ev, d]) => ev === 'spawn' && d.id === 'p1'));
    a.pty.made[0].emit('abc');
    a.pty.made[0].emit('def');
    const cli = await open(a.root, 'cli');
    await wait(async () => (await cli.request('output-read', { id: 'p1' })).text === 'abcdef');
    const part = await cli.request('output-read', { id: 'p1', after: 3, limit: 2 });
    assert.deepEqual([part.from, part.to, part.text, part.done], [3, 5, 'de', false]);
    a.hooks.fire('p1', 'waiting', 'Notification');
    assert.equal((await cli.request('inspect', { id: 'p1' })).execution.hook.state, 'waiting');
    a.pty.made[0].exit(3);
    await wait(async () => (await cli.request('inspect', { id: 'p1' })).execution.state === 'failed');
    const done = (await cli.request('inspect', { id: 'p1' })).execution;
    assert.equal(done.exitCode, 3);
    assert.equal((await cli.request('output-read', { id: 'p1' })).done, true, '끝난 뒤에도 남은 출력은 읽힌다');
    const error = await cli.request('inspect', { id: 'nope' }).catch(e => e);
    assert.equal(error.code, 'unknown-target');
    gui.close(); cli.close();
  } finally { cleanup(a); }
});

// Windows에서는 다른 프로세스가 연결 파일을 읽는 동안 그 위로 이름을 바꾸지 못한다(EPERM). 앱은 다시 붙으려고 이 파일을 자주 읽는다.
test('연결 파일을 누가 읽는 중이어도 시작한다. 끝내 못 쓰면 소유권만 쥐고 남지 않고 실패로 끝난다', { skip: process.platform !== 'win32' && 'Windows 전용' }, async t => {
  const make = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-')), file = path.join(root, 'service', 'connection.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"old":true}');
    const service = createService({ root, ptyFactory: fakePty().factory });
    t.after(() => { service.stop('test'); });
    return { file, service };
  };
  const brief = make();
  const reader = require('node:child_process').spawn(process.execPath, ['-e', `const fd = require('fs').openSync(${JSON.stringify(brief.file)}, 'r'); console.log('읽는 중'); setTimeout(() => process.exit(fd < 0 ? 1 : 0), 300)`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  await require('node:events').once(reader.stdout, 'data');
  assert.equal(await brief.service.start(), true);
  assert.equal(JSON.parse(fs.readFileSync(brief.file, 'utf8')).pid, process.pid, '새 연결 정보를 적었다');

  const held = make(), fd = fs.openSync(held.file, 'r');
  try { await assert.rejects(held.service.start(), { code: 'EPERM' }); }
  finally { fs.closeSync(fd); }
});
