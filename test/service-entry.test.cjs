// T22 S0: 실제 진입점을 Electron Node 모드(ELECTRON_RUN_AS_NODE)로 띄워 실제 node-pty로 cmd.exe를 돌린다.
// 서비스는 띄운 클라이언트(시험)가 끊겨도 남고, 다시 붙으면 출력을 재생하며, 실행이 끝나면 유휴 종료한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const client = require('../main/service/client.cjs');

const electron = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const wait = (cond, ms = 15000) => new Promise((resolve, reject) => {
  const start = Date.now();
  const tick = async () => { const v = await cond(); if (v) return resolve(v); if (Date.now() - start > ms) return reject(new Error('timeout')); setTimeout(tick, 50); };
  tick();
});

// 서비스가 뜬 것을 보고 창이 붙을 때까지는 유휴다. 바쁜 PC에서는 그 사이가 0.4초를 넘어 붙기 전에 끝났다.
const IDLE_MS = '3000';

test('실제 서비스: Electron Node 모드에서 node-pty로 cmd.exe 실행, 연결이 끊겨도 유지·재생, 끝나면 유휴 종료', { skip: process.platform !== 'win32' || !fs.existsSync(electron) }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-entry-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-cwd-'));
  let info;
  try {
    ({ info } = await client.ensure({ root, appDir: path.join(__dirname, '..'), execPath: electron, appVersion: '9.9.9',
      env: { ...process.env, HERMIT_SERVICE_IDLE_MS: IDLE_MS, HERMIT_SERVICE_ATTENTION: '0' } }));
    assert.notEqual(info.pid, process.pid);
    assert.equal((await client.ensure({ root, execPath: electron })).started, false, '이미 있으면 다시 띄우지 않는다');
    const events = [];
    const gui = await client.connect(info, { kind: 'gui', version: '9.9.9', onEvent: (ev, data) => events.push([ev, data]) });
    assert.equal(gui.hello.serviceVersion, '9.9.9');
    // 출력 → 잠깐 쉼 → 출력. 첫 출력을 본 뒤 연결을 끊고, 다시 붙어 둘째 출력을 재생으로 받는다.
    await gui.request('pty-spawn', { id: 'pty-a', file: process.env.ComSpec || 'cmd.exe', args: ['/c', 'echo first-mark && ping -n 3 127.0.0.1 >nul && echo second-mark'], cwd, cols: 80, rows: 20 }, { scope: { project: cwd } });
    await gui.request('subscribe', { executions: true, output: ['pty-a'] });
    await wait(() => events.some(([ev, d]) => ev === 'output' && d.text.includes('first-mark')));
    const seen = events.filter(([ev]) => ev === 'output').at(-1)[1].to;
    gui.destroy();
    const replayed = [];
    let gui2;
    await wait(async () => {
      if (!gui2) gui2 = await client.connect(info, { kind: 'gui', version: '9.9.9', onEvent: (ev, data) => replayed.push([ev, data]) });
      return true;
    });
    await gui2.request('subscribe', { executions: true, output: ['pty-a'], after: { offsets: { 'pty-a': seen } } });
    await wait(() => replayed.some(([ev, d]) => ev === 'output' && d.text.includes('second-mark')));
    await wait(() => replayed.some(([ev, d]) => ev === 'exit' && d.id === 'pty-a'));
    assert.ok(!replayed.filter(([ev]) => ev === 'output').map(([, d]) => d.text).join('').includes('first-mark'), '본 출력은 다시 받지 않는다');
    gui2.close();
    await wait(() => client.locate(root) === null, 15000);
    assert.equal(client.locate(root), null, '실행·연결이 없으면 유휴 종료');
  } finally {
    if (info?.pid) { try { process.kill(info.pid); } catch {} }
    setTimeout(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(cwd, { recursive: true, force: true }); }, 500);
  }
});

test('실제 서비스의 대화 연결: 여는 것만으로는 아무것도 띄우지 않고, 보낼 때 앱과 같은 방법으로 설치된 Codex를 찾는다', { skip: process.platform !== 'win32' || !fs.existsSync(electron) }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-links-')), wrapper = path.join(root, 'codex.ps1');
  fs.writeFileSync(wrapper, 'exit 1');
  const stat = fs.statSync(wrapper);
  // 이미 찾아 둔 결과. 셸이 있어야 도는 설치본이라 '못 찾음'과 다른 까닭으로 막힌다.
  fs.writeFileSync(path.join(root, 'agents.json'), JSON.stringify({ 'codex|': { file: wrapper, version: '0.0.0', stamp: stat.size + ':' + Math.round(stat.mtimeMs) } }));
  let info;
  try {
    ({ info } = await client.ensure({ root, appDir: path.join(__dirname, '..'), execPath: electron, appVersion: '9.9.9',
      env: { ...process.env, HERMIT_SERVICE_IDLE_MS: IDLE_MS, HERMIT_SERVICE_ATTENTION: '0' } }));
    const gui = await client.connect(info, { kind: 'gui', version: '9.9.9' }), options = { scope: { project: root }, timeout: 30000 };
    assert.ok(gui.hello.features.includes('links-2'));
    const opened = await gui.request('link-open', { args: [{ id: 'a', provider: 'codex', cwd: root }] }, options);
    assert.deepEqual([opened.now.state, opened.capabilities], ['idle', null]);
    await assert.rejects(gui.request('link-send', { args: ['a', '안녕'] }, options), error => error.original === 'START' && /이 방식으로 설치한 Codex/.test(error.message));
    assert.equal((await gui.request('live')).chats, 0, '보내지 못한 대화는 도는 것이 아니다');
    gui.close();
    await wait(() => client.locate(root) === null, 15000);
  } finally {
    if (info?.pid) { try { process.kill(info.pid); } catch {} }
    setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 500);
  }
});

test('실제 서비스 안의 작업 조정자: 제출은 서비스가 받고, 승인하면 작업자가 Node 모드로 떠 작업이 끝난다', { skip: process.platform !== 'win32' || !fs.existsSync(electron) }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-svc-jobs-'));
  let info;
  try {
    ({ info } = await client.ensure({ root, appDir: path.join(__dirname, '..'), execPath: electron, appVersion: '9.9.9',
      env: { ...process.env, HERMIT_SERVICE_IDLE_MS: IDLE_MS, HERMIT_SERVICE_ATTENTION: '0' } }));
    const cli = await client.connect(info, { kind: 'cli' });
    const gui = await client.connect(info, { kind: 'gui', version: '9.9.9' }); // CLI 연결만으로는 서비스가 남지 않는다
    const state = await wait(async () => { const s = await cli.request('jobs-state'); return s.hosted ? s : null; });
    const jobs = require('../main/local-client.cjs').createClient(root).jobs;
    const marker = path.join(root, 'job-ok.txt');
    const record = await jobs.schedule({ id: require('node:crypto').randomUUID(), cwd: root, executable: process.execPath,
      args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'1')`] });
    assert.equal(record.service, state.epoch);
    assert.equal(record.worker, info.pid, '서비스 프로세스가 조정자');
    assert.equal((await cli.request('live')).jobs, true, '승인 대기 중이면 서비스가 바쁨');
    await jobs.approve(record.id, record.seq);
    assert.equal((await jobs.wait(record.id, 20000)).state, 'done');
    assert.equal(fs.readFileSync(marker, 'utf8'), '1');
    cli.close();
    gui.close();
    await wait(() => client.locate(root) === null, 20000);
  } finally {
    if (info?.pid) { try { process.kill(info.pid); } catch {} }
    setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 500);
  }
});
