// 터미널 시작: spawn()이 프로세스보다 먼저 돌아오는 node-pty(1.2~)에서 시작을 확인하고 넘기는지. 창(main.cjs)과 실행 서비스가 같이 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { openPty } = require('../main/pty-start.cjs');
const { notStarted } = require('../main/terminal-launch.cjs');
const { bootService, wait } = require('./helpers/service-fixture.cjs');
const client = require('../main/service/client.cjs');

const windows = { skip: process.platform !== 'win32' };
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
function lateSession(pid = 0) {
  const data = [], exit = [];
  return { pid, writes: [], killed: 0, onData: cb => data.push(cb), onExit: cb => exit.push(cb), write(text) { this.writes.push(text); }, resize() {}, pause() {}, resume() {},
    kill() { this.killed++; setImmediate(() => this.exit(0)); }, emit: text => data.forEach(cb => cb(text)), exit: code => exit.forEach(cb => cb({ exitCode: code })) };
}

test('pid가 생긴 뒤에 넘기고, 그 전의 출력과 종료를 순서대로 흘린다', async () => {
  const session = lateSession(), got = [];
  let opened = null;
  const opening = openPty(() => session).then(value => { opened = value; });
  await tick(40);
  assert.equal(opened, null, '프로세스가 없는데 시작했다고 했다');
  session.pid = 4321;
  session.emit('첫 출력');
  await opening;
  session.emit('둘째');
  session.exit(3);
  opened.listen({ data: text => got.push(text), exit: ({ exitCode }) => got.push(exitCode) });
  assert.deepEqual(got, [], '시작했다는 답보다 출력이 먼저 나갔다');
  await tick(5);
  session.emit('끝난 뒤');
  assert.deepEqual(got, ['첫 출력', '둘째', 3, '끝난 뒤']);
  assert.equal(opened.session.pid, 4321);
});

test('출력이 없어도 pid만 생기면 넘긴다', async () => {
  const session = lateSession();
  setTimeout(() => { session.pid = 7; }, 20);
  assert.equal((await openPty(() => session)).session, session);
});

test('시작하지 못하면 notStarted로 거절한다: 던진 오류와 pid 없는 종료 모두', async () => {
  await assert.rejects(openPty(() => { throw new Error('File not found'); }), error => notStarted(error) && /File not found/.test(error.message));
  const session = lateSession();
  setImmediate(() => session.exit(267));
  await assert.rejects(openPty(() => session), error => notStarted(error) && /267/.test(error.message));
  const worker = lateSession();
  setImmediate(() => worker.exit(-1));
  await assert.rejects(openPty(() => worker), error => notStarted(error) && !/-1/.test(error.message));
});

test('실제 node-pty: 첫 출력을 잃지 않고, 없는 폴더는 시작 실패로 알린다', windows, async () => {
  const pty = require('node-pty');
  const options = { cols: 80, rows: 24, env: process.env };
  const opened = await openPty(() => pty.spawn('cmd.exe', ['/d', '/k', 'echo first-mark'], { ...options, cwd: __dirname }));
  assert.ok(opened.session.pid > 0);
  let text = '', code = null;
  opened.listen({ data: chunk => { text += chunk; }, exit: ({ exitCode }) => { code = exitCode; } });
  await wait(() => /first-mark/.test(text), 20000);
  opened.session.kill(); // 스스로 끝난 PTY는 출력 워커를 남겨 시험 프로세스가 끝나지 않는다
  await wait(() => code !== null, 20000);
  await assert.rejects(openPty(() => pty.spawn('cmd.exe', ['/d'], { ...options, cwd: path.join(__dirname, 'no-such-folder') })), error => notStarted(error) && /267/.test(error.message));
});

test('실제 node-pty: 출력 워커가 붙지 못해도 이벤트 루프가 서지 않고 시작 실패로 끝난다', windows, async t => {
  // 1.1.0은 여기서 영원히 멈췄다. 워커를 바꿔치기하므로 따로 띄운 프로세스에서 본다.
  const child = spawn(process.execPath, ['-e', `
    const threads = require('node:worker_threads'), Real = threads.Worker;
    threads.Worker = class extends Real { constructor() { super('setInterval(() => {}, 1000)', { eval: true }); } };
    const pty = require('node-pty'), { openPty } = require('./main/pty-start.cjs');
    let last = performance.now(), gap = 0;
    setInterval(() => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; }, 20);
    setTimeout(() => openPty(() => pty.spawn('cmd.exe', ['/d'], { cols: 80, rows: 24, env: process.env })).then(() => 'started', error => error)
      .then(result => { console.log(JSON.stringify({ gap, notStarted: result.notStarted === true, message: result.message ?? result })); process.exit(0); }), 100);`],
    { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'ignore'] });
  const limit = setTimeout(() => child.kill(), 30000);
  t.after(() => { clearTimeout(limit); child.kill(); });
  let out = '';
  child.stdout.on('data', chunk => { out += chunk; });
  await once(child, 'exit');
  assert.ok(out, '30초 안에 끝나지 않았다(메인이 멈춤)');
  const result = JSON.parse(out);
  assert.equal(result.notStarted, true, out);
  assert.ok(result.gap < 2000, '이벤트 루프가 ' + Math.round(result.gap) + 'ms 섰다');
});

// 실행 서비스: 시작을 기다리는 동안의 요청.
async function service(t) {
  const made = [];
  const api = await bootService({ options: { ptyFactory: () => { const session = lateSession(); made.push(session); return session; } } });
  t.after(() => api.stop());
  const gui = await client.connect(client.locate(api.root), { kind: 'gui', version: '1' });
  t.after(() => gui.destroy());
  const cwd = 'C:\\Repo';
  return { ...api, gui, made, spawn: id => gui.request('pty-spawn', { id, file: 'x.exe', cwd }, { scope: { project: cwd } }) };
}

test('서비스: 프로세스가 생긴 뒤에 답하고, 시작하지 못하면 failed로 답하고 자리를 비운다', async t => {
  const { gui, made, spawn } = await service(t);
  const first = spawn('p1');
  await wait(() => made.length === 1);
  assert.equal((await gui.request('live')).executions.length, 0, '아직 시작하지 않은 것을 실행으로 보였다');
  await assert.rejects(spawn('p1'), error => error.code === 'duplicate');
  made[0].exit(267);
  await assert.rejects(first, error => error.code === 'failed' && /267/.test(error.message));
  const second = spawn('p1');
  await wait(() => made.length === 2);
  made[1].pid = 555;
  assert.equal((await second).pid, 555);
  assert.equal((await gui.request('live')).executions.length, 1);
});

test('서비스: 시작하는 동안에는 쉬는 것으로 보지 않고, 모두 끝내기는 시작 중인 것도 끝낸다', async t => {
  const { gui, made, spawn } = await service(t);
  const opening = spawn('p1');
  await wait(() => made.length === 1);
  await assert.rejects(gui.request('shutdown', { mode: 'if-idle' }), error => error.code === 'busy');
  assert.equal((await gui.request('shutdown', { mode: 'stop-all' })).stopping, 1);
  made[0].pid = 556;
  await assert.rejects(opening, error => error.code !== 'duplicate');
  assert.equal(made[0].killed, 1, '시작한 프로세스가 주인 없이 남았다');
  assert.equal((await gui.request('live')).executions.length, 0);
});
