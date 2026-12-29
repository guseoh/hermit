// T22 GUI 쪽 서비스 어댑터: 시작·입력·출력, 연결이 끊겨도 실행 유지·이어 받기, 다시 켠 창의 attach, 서비스 교체 시 끝남 처리,
// 누락 구간 표시, 버전이 다를 때 실행이 없으면 새 서비스로 바꾼다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../main/service/server.cjs');
const { createServiceHost, gapLine } = require('../main/service/host.cjs');
const client = require('../main/service/client.cjs');
const { createHookServer } = require('../agent-hooks.cjs');

function fakePty() {
  const made = [];
  return {
    made,
    factory: (file, args, opts) => {
      const p = { pid: 50000 + made.length, opts, writes: [], dataCbs: [], exitCbs: [], size: [opts.cols, opts.rows],
        onData(cb) { this.dataCbs.push(cb); }, onExit(cb) { this.exitCbs.push(cb); }, write(t) { this.writes.push(t); },
        resize(c, r) { this.size = [c, r]; }, pause() {}, resume() {}, kill() { setImmediate(() => this.exitCbs.forEach(cb => cb({ exitCode: 0 }))); },
        emit(t) { this.dataCbs.forEach(cb => cb(t)); } };
      made.push(p);
      return p;
    }
  };
}
const wait = (cond, ms = 4000) => new Promise((resolve, reject) => {
  const start = Date.now();
  const tick = () => { const v = cond(); if (v) return resolve(v); if (Date.now() - start > ms) return reject(new Error('timeout')); setTimeout(tick, 10); };
  tick();
});
const repo = 'C:\\Work\\Repo';

function world(appVersion = '1.0.0') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-host-'));
  const pty = fakePty();
  const services = [];
  const ensureImpl = async ({ root: r, appVersion: v }) => {
    let info = client.locate(r);
    if (!info) {
      const service = createService({ root: r, appVersion: v, ptyFactory: pty.factory, checkpointDelay: 5 });
      services.push(service);
      await service.start();
      info = client.locate(r);
    }
    return { info };
  };
  const hosts = [];
  const host = (extra = {}) => {
    const out = new Map(), exits = [], states = [];
    const h = track(createServiceHost({ root, appVersion, ensureImpl, retryMs: [20], onOutput: (id, t) => out.set(id, (out.get(id) ?? '') + t),
      onExit: (id, info) => exits.push([id, info]), onState: s => states.push(s), ...extra }));
    return { h, out, exits, states };
  };
  // 시험이 실패해도 창 쪽 연결부터 닫는다(안 닫으면 서비스를 끈 뒤 재연결이 서비스를 다시 띄운다).
  function track(h) { hosts.push(h); return h; }
  const cleanup = () => { for (const h of hosts) h.stop(); for (const s of services) s.stop('test'); setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 200); };
  return { root, pty, services, host, track, cleanup, ensureImpl };
}

test('시작·입력·크기·출력·종료가 서비스를 거쳐 오간다', async () => {
  const w = world();
  try {
    const { h, out, exits } = w.host();
    await h.start();
    const d = await h.spawn({ id: 'p1', file: 'pwsh.exe', args: [], cwd: repo, cols: 90, rows: 20, meta: { historyId: 'h1', launcher: 'shell' } });
    assert.equal(d.pid, 50000);
    h.input('p1', 'dir\r');
    await h.resize('p1', 100, 30);
    await wait(() => w.pty.made[0].writes.length === 1);
    assert.deepEqual(w.pty.made[0].size, [100, 30]);
    w.pty.made[0].emit('hello');
    await wait(() => out.get('p1') === 'hello');
    await h.close('p1');
    await wait(() => exits.length === 1);
    assert.equal(exits[0][1].state, 'cancelled');
    h.stop();
  } finally { w.cleanup(); }
});

test('연결이 끊겨도 실행은 계속되고, 다시 붙으면 끊긴 동안의 출력을 이어 받는다(중복 없음)', async () => {
  const w = world();
  try {
    const conns = [];
    const connectImpl = (info, options) => client.connect(info, options).then(c => { conns.push(c); return c; });
    const { h, out, states } = w.host({ connectImpl });
    await h.start();
    await h.spawn({ id: 'p1', file: 'x.exe', cwd: repo });
    w.pty.made[0].emit('A');
    await wait(() => out.get('p1') === 'A');
    const epoch = h.epoch;
    // 연결만 끊는다(서비스·PTY는 그대로). 끊긴 동안 나온 출력을 다시 붙은 뒤 이어 받는다.
    conns[0].destroy();
    await wait(() => states.some(s => s.state === 'reconnecting'));
    w.pty.made[0].emit('B');
    await wait(() => conns.length === 2 && h.state === 'connected');
    await wait(() => out.get('p1') === 'AB');
    w.pty.made[0].emit('C');
    await wait(() => out.get('p1') === 'ABC');
    assert.equal(h.epoch, epoch, '같은 서비스');
    assert.equal(w.services.length, 1);
    h.stop();
  } finally { w.cleanup(); }
});

test('창을 다시 켜면: 살아 있는 터미널 목록을 받고 attach하면 처음부터 재생, 입력이 다시 된다', async () => {
  const w = world();
  try {
    const first = w.host();
    await first.h.start();
    await first.h.spawn({ id: 'p1', file: 'x.exe', cwd: repo, meta: { historyId: 'h1' } });
    w.pty.made[0].emit('before-restart');
    await wait(() => first.out.get('p1') === 'before-restart');
    first.h.stop();
    w.pty.made[0].emit('|while-closed');
    const second = w.host();
    await second.h.start();
    const live = await second.h.live();
    assert.deepEqual(live.map(e => [e.id, e.meta.historyId]), [['p1', 'h1']]);
    await second.h.attach('p1');
    await wait(() => second.out.get('p1') === 'before-restart|while-closed');
    second.h.input('p1', 'x');
    await wait(() => w.pty.made[0].writes.includes('x'));
    assert.deepEqual(await second.h.live(), [], '붙은 터미널은 목록에서 빠진다');
    await assert.rejects(second.h.attach('nope'), e => e.code === 'unknown-target');
    second.h.stop();
  } finally { w.cleanup(); }
});

test('서비스가 바뀌면(장애·재시작) 붙어 있던 터미널은 끝난 것으로 알리고 다시 실행하지 않는다', async () => {
  const w = world();
  try {
    const { h, exits } = w.host();
    await h.start();
    await h.spawn({ id: 'p1', file: 'x.exe', cwd: repo });
    const before = h.epoch;
    w.services[0].stop('crash-sim');
    await wait(() => exits.length === 1 && h.state === 'connected' && h.epoch !== before, 6000);
    assert.equal(exits[0][1].reason, 'service-lost');
    assert.equal(w.pty.made.length, 1, '다시 실행하지 않음');
    h.stop();
  } finally { w.cleanup(); }
});

test('누락 구간 줄: 크기와 이유를 보인다', () => {
  assert.match(gapLine({ from: 0, to: 3 * 1024 * 1024, reason: 'trimmed' }), /출력 3\.0 MB 누락 \(보관 상한 초과\)/);
  assert.match(gapLine({ from: 0, to: 10, reason: 'slow-observer' }), /출력 1 KB 누락 \(표시가 밀림\)/);
});

test('버전이 다르면: 실행이 없을 때 옛 서비스를 끝내고 새 버전으로, 실행이 있으면 붙은 채 알린다', async () => {
  const w = world('1.0.0');
  try {
    const old = w.host();
    await old.h.start();
    old.h.stop();
    const fresh = w.track(createServiceHost({ root: w.root, appVersion: '2.0.0', ensureImpl: w.ensureImpl, retryMs: [20] }));
    const hello = await fresh.start();
    assert.equal(hello.serviceVersion, '2.0.0');
    assert.equal(fresh.mismatch, null);
    await fresh.spawn({ id: 'p1', file: 'x.exe', cwd: repo });
    fresh.stop();
    const older = w.track(createServiceHost({ root: w.root, appVersion: '1.5.0', ensureImpl: w.ensureImpl, retryMs: [20] }));
    await older.start();
    assert.equal(older.mismatch, '2.0.0', '실행이 있으면 바꾸지 않고 알린다');
    older.stop();
  } finally { w.cleanup(); }
});

test('채팅 재생: 재생 중 새로 온 사건은 재생 뒤에, 같은 사건은 한 번만 넘긴다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-host-'));
  let emit, runs = new Set();
  const service = createService({ root, appVersion: '1.0.0', ptyFactory: fakePty().factory, checkpointDelay: 5,
    chatFactory: ({ sendEvent }) => { emit = sendEvent; return { send: req => { runs.add(req.chatId); return { ok: true }; }, abort: () => true, shutdown() {}, activeCount: () => runs.size }; } });
  await service.start();
  const ensureImpl = async () => ({ info: client.locate(root) });
  const got = [];
  const h = createServiceHost({ root, appVersion: '1.0.0', ensureImpl, retryMs: [20], onChat: p => got.push(p.text ?? p.type) });
  try {
    await h.start();
    await h.chatSend({ chatId: 'c1', cwd: repo, prompt: 'x' });
    emit({ chatId: 'c1', type: 'delta', text: '1' });
    await wait(() => got.length === 1);
    got.length = 0;
    // 재생을 요청하는 바로 그 틱에 새 사건이 온다: 재생(1) → 새 사건(2) 순서여야 한다.
    const replay = h.chatReplay('c1');
    emit({ chatId: 'c1', type: 'delta', text: '2' });
    const result = await replay;
    await wait(() => got.includes('2'));
    assert.deepEqual(got, ['resume', '1', '2']);
    assert.equal(result.active, true);
    assert.deepEqual((await h.chatLive()).map(c => c.chatId), ['c1']);
  } finally { h.stop(); service.stop('test'); setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 200); }
});

test('옛 버전 서비스에 붙어 있다가 실행이 모두 끝나면 새 버전 서비스로 바꾼다', async () => {
  const w = world('1.0.0');
  try {
    const old = w.host();
    await old.h.start();
    await old.h.spawn({ id: 'p1', file: 'x.exe', cwd: repo });
    old.h.stop();
    const states = [];
    const fresh = w.track(createServiceHost({ root: w.root, appVersion: '2.0.0', ensureImpl: w.ensureImpl, retryMs: [20], onState: s => states.push(s) }));
    await fresh.start();
    assert.equal(fresh.mismatch, '1.0.0');
    await fresh.attach('p1');
    w.pty.made[0].exitCbs.forEach(cb => cb({ exitCode: 0 }));
    await wait(() => fresh.state === 'connected' && fresh.mismatch === null, 6000);
    assert.equal(w.services.length, 2, '새 서비스가 떴다');
    assert.equal(client.locate(w.root).appVersion, '2.0.0');
  } finally { w.cleanup(); }
});

test('공통 프로토콜이 없는 서비스: 다시 붙지 않고 usable()=false(새 터미널은 창이 직접)', async () => {
  let calls = 0;
  const connectImpl = async () => { calls++; throw Object.assign(new Error('x'), { code: 'unsupported-version', versions: [3] }); };
  const states = [];
  const h = createServiceHost({ root: os.tmpdir(), appVersion: '1.0.0', ensureImpl: async () => ({ info: {} }), connectImpl, retryMs: [10], onState: s => states.push(s.state) });
  await assert.rejects(h.start(), e => e.code === 'unsupported-version');
  assert.equal(h.state, 'incompatible');
  assert.equal(h.usable(), false);
  await assert.rejects(h.summary(), e => e.code === 'unsupported-version');
  await new Promise(r => setTimeout(r, 100));
  assert.equal(calls, 1, '다시 시도하지 않는다');
  h.stop();
});

test('하트비트: 답이 없는 연결은 끊고 다시 붙는다', async () => {
  let made = 0;
  const conns = [];
  const connectImpl = async (info, { onClose }) => {
    made++;
    let closed = false;
    const c = {
      hello: { version: 2, epoch: 'e1', serviceVersion: '1.0.0' },
      get closed() { return closed; },
      // 첫 연결은 ping에 답하지 않는다(멈춘 서비스). 둘째부터는 답한다.
      request: (op, data, opts = {}) => op === 'ping' && made === 1
        ? new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('t'), { code: 'timeout' })), opts.timeout ?? 50))
        : Promise.resolve(op === 'subscribe' ? { chatSeq: 0 } : op === 'live' ? { executions: [] } : {}),
      notify() {}, close() { closed = true; }, destroy() { if (!closed) { closed = true; onClose(); } }
    };
    conns.push(c);
    return c;
  };
  const states = [];
  const h = createServiceHost({ root: os.tmpdir(), appVersion: '1.0.0', ensureImpl: async () => ({ info: {} }), connectImpl, retryMs: [10],
    heartbeatMs: 30, heartbeatTimeoutMs: 60, onState: s => states.push(s.state) });
  try {
    await h.start();
    await wait(() => made === 2 && h.state === 'connected', 3000);
    assert.ok(states.includes('reconnecting'));
    assert.equal(conns[0].closed, true);
  } finally { h.stop(); }
});

test('상태 신호(OSC 7501)는 이 창이 붙은 터미널의 것만 오고, 끊겼다 다시 붙으면 마지막 것을 읽는다', async () => {
  const w = world();
  try {
    const seen = [], conns = [];
    const connectImpl = async (info, options) => { const conn = await client.connect(info, options); conns.push(conn); return conn; };
    const { h, states } = w.host({ connectImpl, onProgram: data => seen.push([data.id, data.state]) });
    await h.start();
    await h.spawn({ id: 'p1', file: 'pwsh.exe', args: [], cwd: repo, cols: 90, rows: 20 });
    const other = w.host();
    await other.h.start();
    await other.h.spawn({ id: 'p2', file: 'pwsh.exe', args: [], cwd: repo, cols: 90, rows: 20 });
    w.pty.made[1].emit('\x1b]7501;state=working:app=codex\x07');
    w.pty.made[0].emit('\x1b]7501;state=working:app=codex\x07');
    await wait(() => seen.length === 1);
    assert.deepEqual(seen, [['p1', 'working']]);
    const connected = () => states.filter(s => s.state === 'connected').length, before = connected();
    conns[0].destroy();
    w.pty.made[0].emit('\x1b]7501;state=done:app=codex\x07');
    await wait(() => connected() > before);
    assert.deepEqual(seen, [['p1', 'working'], ['p1', 'done']]);
  } finally { w.cleanup(); }
});

// 창과 서비스는 훅 서버(포트·토큰)를 따로 연다. 서비스가 띄운 터미널의 토큰은 서비스 것이라, 설정 파일도 서비스 것이어야 한다(아니면 403).
test('서비스 터미널의 Claude 훅: 알려 준 설정 파일의 주소가 터미널의 토큰을 받는다', async () => {
  const w = world(), received = [], refused = [], open = [];
  const hookServer = (directory, onEvent, isPane = () => true, onRefused = undefined) => { const s = createHookServer({ directory, script: 'C:\\app\\agent-hook.ps1', isPane, onEvent, onRefused }); open.push(s); return s; };
  const ensureImpl = async ({ root, appVersion }) => {
    if (!w.services.length) {
      const service = createService({ root, appVersion, ptyFactory: w.pty.factory, checkpointDelay: 5,
        hookFactory: ({ directory, isPane, onEvent, onRefused }) => hookServer(directory, onEvent, isPane, onRefused) });
      w.services.push(service);
      await service.start();
    }
    return { info: client.locate(root) };
  };
  try {
    const gui = hookServer(path.join(w.root, 'agent-hooks'), () => {});
    const { h } = w.host({ ensureImpl, onHook: data => received.push(data), onHookRefused: data => refused.push(data) });
    await h.start();
    const file = await h.hookSettings();
    assert.equal(file, path.join(w.root, 'service', 'agent-hooks', 'claude-hooks.json'));
    await Promise.all(open.map(s => s.ready));
    await h.spawn({ id: 'p1', file: 'claude.exe', args: ['--settings', file], cwd: repo, cols: 80, rows: 24, env: gui.env('p1') });
    const { env } = w.pty.made[0].opts;
    const post = (settings, token = env.WORKBENCH_HOOK_TOKEN) => {
      const { url } = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.UserPromptSubmit[0].hooks[0];
      return fetch(url, { method: 'POST', body: '{}', headers: { authorization: 'Bearer ' + token, 'x-hermit-pane': env.WORKBENCH_PANE } });
    };
    assert.equal((await post(gui.settingsFile)).status, 403, '창의 설정 파일로는 거절된다');
    assert.equal((await post(file)).status, 204);
    await wait(() => received.length === 1);
    assert.equal(received[0].state, 'working');
    assert.equal((await post(file, 'wrong')).status, 403);
    await wait(() => refused.length === 1);
    assert.deepEqual([refused[0].pane, refused[0].count], ['p1', 1], '서비스가 거절한 것도 창에 알린다');
  } finally { w.cleanup(); for (const s of open) s.close(); }
});

test('훅 설정 파일: 서비스가 훅을 열지 못했으면 null, 알려 주지 않는 옛 서비스면 정해진 자리', async () => {
  const w = world();
  try {
    const { h } = w.host(); // 이 서비스는 훅 서버가 없다
    await h.start();
    assert.equal(await h.hookSettings(), null);
    const old = w.host({ connectImpl: async (...args) => { const c = await client.connect(...args); delete c.hello.hookSettings; return c; } }).h;
    await old.start();
    assert.equal(await old.hookSettings(), path.join(w.root, 'service', 'agent-hooks', 'claude-hooks.json'));
  } finally { w.cleanup(); }
});
