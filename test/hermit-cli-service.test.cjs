// T24-b 창 없이(실제): 실제 실행 서비스(Electron Node 모드·node-pty)에 실제 PowerShell hermit.ps1로 셸을 띄우고
// 입력 → 출력 확인 → 끝내기. 창은 없다. 제어는 control.json으로 켠다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const client = require('../main/service/client.cjs');
const { createControlStore } = require('../main/control-store.cjs');

const repo = path.join(__dirname, '..');
const electron = path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
const wait = (cond, ms = 30000) => new Promise((resolve, reject) => {
  const start = Date.now();
  const tick = async () => { const v = await cond(); if (v) return resolve(v); if (Date.now() - start > ms) return reject(new Error('timeout')); setTimeout(tick, 300); };
  tick();
});
function hermit(root, args) {
  return new Promise(resolve => {
    const env = { ...process.env, HERMIT_ROOT: root };
    delete env.HERMIT_STATUS_FILE; delete env.HERMIT_CAP; delete env.ELECTRON_RUN_AS_NODE; delete env.HERMIT_PANE_ID; delete env.HERMIT_ENV;
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'hermit.ps1'), ...args],
      { encoding: 'utf8', env, timeout: 60000, windowsHide: true }, (error, stdout, stderr) => {
        let value = null;
        try { value = JSON.parse(stdout.trim().split('\n').at(-1)); } catch {}
        resolve({ code: error ? error.code : 0, out: stdout, err: stderr, value });
      });
  });
}

test('창 없이 hermit.ps1로 Hermit 터미널 시작·입력·출력·끝내기(실제 서비스·실제 PowerShell)', { skip: process.platform !== 'win32' || !fs.existsSync(electron), timeout: 170000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-headless-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-headless-cwd-'));
  let info;
  try {
    ({ info } = await client.ensure({ root, appDir: repo, execPath: electron, appVersion: require('../package.json').version,
      env: { ...process.env, HERMIT_SERVICE_IDLE_MS: '600000', HERMIT_SERVICE_ATTENTION: '0', HERMIT_SERVICE_CHAT: '0', HERMIT_SERVICE_JOBS: '0' } }));
    let r = await hermit(root, ['run', 'start', 'shell', '-Cwd', cwd, '-Json']);
    assert.equal(r.code, 5, '제어 끔이면 거절: ' + r.out);
    createControlStore(root).set({ start: true, input: true }, 'test');
    r = await hermit(root, ['run', 'start', 'shell', '-Cwd', cwd, '-Json']);
    assert.equal(r.code, 0, r.out + r.err);
    const id = r.value.execution.id;
    assert.equal(r.value.via, 'service');
    // PowerShell + prompt.ps1이 뜰 때까지(프롬프트가 출력에 보일 때까지).
    await wait(async () => { const o = await hermit(root, ['run', 'output', id, '-Json']); return o.value?.text?.length > 0; }, 60000);
    r = await hermit(root, ['run', 'input', id, 'echo HEADLESS-$((6*7))', '-Json']);
    assert.equal(r.code, 3, '세션 보호: 외부 셸은 -External 필요');
    r = await hermit(root, ['run', 'input', id, 'echo HEADLESS-$((6*7))', '-External', '-Json']);
    assert.equal(r.code, 0, r.out + r.err);
    await wait(async () => { const o = await hermit(root, ['run', 'output', id, '-Json']); return /HEADLESS-42/.test(o.value?.text ?? ''); }, 30000);
    // 따옴표와 옵션처럼 생긴 말이 도중에 바뀌지 않는다.
    const said = 'Write-Output "a  b" --json | Out-String -Width 80 # --follow';
    r = await hermit(root, ['run', 'input', id, said, '-External', '-Json']);
    assert.equal(r.value?.bytes, Buffer.byteLength(said), r.out + r.err);
    const runs = await hermit(root, ['runs', '-Json']);
    assert.ok(runs.value.executions.some(e => e.id === id && e.meta.initiator === 'cli'));
    r = await hermit(root, ['run', 'cancel', id, '-External', '-Json']);
    assert.equal(r.code, 0, r.out + r.err);
    r = await hermit(root, ['run', 'wait', id, '-Until', 'exit', '-Timeout', '20', '-Json']);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.value.state, 'cancelled');
    const audit = fs.readFileSync(path.join(root, 'runs', 'control-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    // 서비스가 남긴 실행 명령 + 공통 API가 로컬에서 거절한 첫 시작(control-off).
    assert.deepEqual([...new Set(audit.filter(a => a.via === 'service').map(a => a.op))].sort(), ['claim', 'pty-close', 'pty-input', 'pty-launch', 'release'].sort());
    assert.deepEqual(audit.filter(a => a.via === 'local').map(a => [a.op, a.code]), [['start', 'control-off']]);
    assert.ok(audit.every(a => a.origin === 'cli'));
    // 실행이 모두 끝났으니 if-idle 종료가 받아들여진다(유휴 시간에 기대면 부하가 클 때 중간에 꺼진다).
    const gui = await client.connect(client.locate(root), { kind: 'gui', version: require('../package.json').version });
    await gui.request('shutdown', { mode: 'if-idle' });
    gui.close();
    await wait(() => client.locate(root) === null, 30000);
  } finally {
    if (info?.pid) { try { process.kill(info.pid); } catch {} }
    setTimeout(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(cwd, { recursive: true, force: true }); }, 1000);
  }
});
