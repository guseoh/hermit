// T24-b 공통 API로 실행 다루기(가짜 PTY 서비스): 목록·조회·출력·따라가기·대기·입력·시작·취소·사건. CLI 결과 = API 결과.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const client = require('../main/service/client.cjs');
const { createLocalApi } = require('../main/local-api.cjs');
const { createControlStore } = require('../main/control-store.cjs');
const schema = require('../main/api-schema.cjs');
const cli = require('../hermit-cli.cjs');
const { bootService, wait } = require('./helpers/service-fixture.cjs');

const VERSION = require('../package.json').version;
async function withGuiPty(svc, id, cwd, meta = null) {
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  await gui.request('pty-spawn', { id, file: 'x.exe', cwd, meta }, { scope: { project: cwd } });
  await gui.request('release', { id }, { scope: { project: cwd } });
  return gui;
}
async function runCli(root, argv) {
  const lines = [];
  const code = await cli.main(['--root', root, '--json', ...argv], { write: line => lines.push(line), env: {} });
  return { code, value: JSON.parse(lines.at(-1)) };
}

test('목록·조회·출력: 서비스 경로, 스키마 통과, CLI JSON과 같다', async () => {
  const svc = await bootService();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cwd-'));
  const gui = await withGuiPty(svc, 'p1', cwd, { launcher: 'shell' });
  try {
    svc.pty.made[0].emit('hello ');
    svc.pty.made[0].emit('world');
    const api = createLocalApi({ root: svc.root, env: {} });
    const list = await api.executions();
    assert.equal(list.via, 'service');
    assert.deepEqual(schema.checkResult('executions', list), []);
    assert.deepEqual(list.executions.map(e => [e.id, e.kind, e.owner, e.label]), [['p1', 'pty', 'service', 'shell']]);
    const cliList = await runCli(svc.root, ['runs']);
    assert.equal(cliList.code, 0);
    assert.deepEqual(cliList.value.executions.map(e => e.id), ['p1'], 'CLI = API');
    const one = await api.inspect('p1');
    assert.deepEqual(schema.checkResult('inspect', one), []);
    await wait(async () => (await api.output('p1')).text === 'hello world');
    const out = await api.output('p1', { after: 6 });
    assert.deepEqual(schema.checkResult('output', out), []);
    assert.deepEqual([out.from, out.text, out.done], [6, 'world', false]);
    assert.deepEqual((await runCli(svc.root, ['run', 'output', 'p1', '--after', '6'])).value.text, 'world');
    const missing = await runCli(svc.root, ['run', 'nope']);
    assert.equal(missing.code, 1);
    assert.equal(missing.value.error.code, 'unknown-target');
  } finally { gui.close(); svc.stop(); }
});

test('입력: 제어 끔이면 거절(5), 켜면 claim → 입력 → 놓기. 에이전트는 붙여넣기 묶음 + Enter. 자기 자신은 거절', async () => {
  const svc = await bootService();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cwd-'));
  const gui = await withGuiPty(svc, 'sh1', cwd, { launcher: 'shell' });
  await gui.request('pty-spawn', { id: 'ag1', file: 'x.exe', cwd, meta: { launcher: 'codex' } }, { scope: { project: cwd } });
  await gui.request('release', { id: 'ag1' }, { scope: { project: cwd } });
  try {
    const api = createLocalApi({ root: svc.root, env: {} });
    let r = await api.input('sh1', 'dir');
    assert.equal(r.error.code, 'control-off');
    assert.equal(r.error.exit, 5);
    createControlStore(svc.root).set({ input: true });
    r = await api.input('sh1', 'dir');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(svc.pty.made[0].writes, ['dir\r']);
    r = await api.input('ag1', 'fix it');
    assert.equal(r.error.code, 'pane-denied', '에이전트 터미널은 agentPanes도');
    createControlStore(svc.root).set({ agentPanes: true });
    r = await api.input('ag1', 'fix it');
    assert.equal(r.ok, true);
    assert.deepEqual(svc.pty.made[1].writes, ['\x1b[200~fix it\x1b[201~', '\r']);
    r = await createLocalApi({ root: svc.root, env: { HERMIT_PANE_ID: 'sh1' } }).input('sh1', 'x');
    assert.equal(r.error.code, 'pane-denied');
    // 놓은 뒤라 창이 다시 바로 입력할 수 있다.
    await gui.request('pty-input', { id: 'sh1', text: 'gui\r' }, { scope: { project: cwd } });
  } finally { gui.close(); svc.stop(); }
});

test('시작·대기·취소: 서비스가 Hermit 터미널을 띄우고, 훅 상태로 대기, 닫으면 결과가 남는다', async () => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-app-'));
  const svc = await bootService({ options: { appDir, shellExe: 'C:\\fake\\powershell.exe' } });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cwd-'));
  try {
    const api = createLocalApi({ root: svc.root, env: {} });
    let r = await api.start('shell', cwd);
    assert.equal(r.error.code, 'control-off');
    createControlStore(svc.root).set({ start: true, input: true });
    r = await api.start('shell', cwd);
    assert.deepEqual(schema.checkResult('start', r), []);
    const id = r.execution.id;
    assert.equal(r.execution.meta.initiator, 'cli');
    const waiting = api.wait(id, { until: ['exit'], timeoutMs: 3000 });
    setTimeout(() => svc.pty.made[0].exit(0), 100);
    const waited = await waiting;
    assert.deepEqual([waited.state, waited.timedOut], ['exited', false]);
    const res = await runCli(svc.root, ['run', 'result', id]);
    assert.equal(res.code, 0);
    assert.equal(res.value.state, 'exited');
    const timed = await runCli(svc.root, ['run', 'wait', id, '--until', 'waiting', '--timeout', '0']);
    assert.equal(timed.code, 124, '시간 초과');
    r = await api.start('shell', cwd);
    const second = r.execution.id;
    const cancelled = await api.cancel(second);
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
    await wait(async () => (await api.inspect(second)).execution.state === 'cancelled');
    assert.equal((await runCli(svc.root, ['run', 'start', 'cmd', '--cwd', cwd])).code, 2);
  } finally { svc.stop(); }
});

test('따라가기와 사건 구독: 출력·상태·종료가 공통 형식으로 온다', async () => {
  const svc = await bootService();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cwd-'));
  const gui = await withGuiPty(svc, 'f1', cwd, { launcher: 'shell' });
  try {
    const api = createLocalApi({ root: svc.root, env: {} });
    const events = [];
    const controller = new AbortController();
    const listening = api.events({ output: true, signal: controller.signal, onEvent: e => events.push(e) });
    const chunks = [];
    svc.pty.made[0].emit('old ');
    await wait(async () => (await api.output('f1')).text === 'old ');
    const following = api.follow('f1', { after: 0, onChunk: text => chunks.push(text) });
    await wait(() => chunks.join('') === 'old ');
    svc.pty.made[0].emit('new');
    svc.pty.made[0].dataCbs.length && svc.pty.made[0].emit('');
    await wait(() => chunks.join('').includes('new'));
    svc.pty.made[0].exit(0);
    const followed = await following;
    assert.equal(followed.state, 'exited');
    await wait(() => events.some(e => e.type === 'exit' && e.id === 'f1'));
    controller.abort();
    assert.equal((await listening).ok, true);
    for (const e of events) assert.deepEqual(schema.validate(schema.event, e), [], JSON.stringify(e));
    assert.ok(events.some(e => e.type === 'output' && e.data.text === 'new'));
    // 서비스가 없으면 따라가기·사건은 연결 없음(4).
    const offline = createLocalApi({ root: fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-off-')), env: {} });
    assert.equal((await offline.follow('x', { onChunk() {} })).error.exit, 4);
  } finally { gui.close(); svc.stop(); }
});
