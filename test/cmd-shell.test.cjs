// S1(§10.6) `shell: true` spawn 인수: .cmd·.bat 경로는 따옴표로 감싸 공백·&에서 잘리지 않고, cmd가 펼치는 글자는 거절한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { cmdShellSpawn } = require('../main/cmd-shell.cjs');

test('cmd-shell: .cmd·.bat만 shell로, 경로는 따옴표로 감싼다', () => {
  assert.deepEqual(cmdShellSpawn('C:\\tools\\claude.exe'), { command: 'C:\\tools\\claude.exe', shell: false });
  assert.deepEqual(cmdShellSpawn('C:\\Program Files\\npm\\claude.cmd'), { command: '"C:\\Program Files\\npm\\claude.cmd"', shell: true });
  assert.deepEqual(cmdShellSpawn('C:\\a\\codex.BAT'), { command: '"C:\\a\\codex.BAT"', shell: true });
  assert.throws(() => cmdShellSpawn('C:\\%PATH%\\claude.cmd'), /쓸 수 없는 글자/);
  assert.throws(() => cmdShellSpawn('C:\\a"b\\claude.cmd'), /쓸 수 없는 글자/);
});

test('cmd-shell: 공백·&가 든 경로의 .cmd가 그대로 실행되고 인수도 그대로 간다', { skip: process.platform !== 'win32' }, () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cmd-'));
  try {
    for (const folder of ['sp ace', 'a&b']) {
      const file = path.join(base, folder, 't.cmd');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '@echo ok %*\r\n');
      const launch = cmdShellSpawn(file);
      const result = spawnSync(launch.command, ['-p', '--resume', '0b7f1c2e-1111-4222-8333-444455556666'], { shell: launch.shell, encoding: 'utf8', windowsHide: true });
      assert.equal(result.status, 0, folder + ': ' + result.stderr);
      assert.equal(result.stdout.trim(), 'ok -p --resume 0b7f1c2e-1111-4222-8333-444455556666');
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
