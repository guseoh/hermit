// 추가 터미널 프로필(main/shells.cjs)과, prompt.ps1이 Windows PowerShell 5.1과 PowerShell 7 모두에서 같은 표시를 내는지.
const { test } = require('node:test');
// Hermit 터미널 안에서 테스트를 돌려도 바깥 실행 ID·훅 설정이 새어 들지 않게 한다.
for (const name of Object.keys(process.env)) if (/^(HERMIT_|WORKBENCH_)/i.test(name)) delete process.env[name];
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const shells = require('../main/shells.cjs');

test('pwsh 후보: PATH 먼저, 그다음 MSI 위치와 Store 별칭, 중복 없이', () => {
  const list = shells.pwshCandidates({
    PATH: 'C:\\Tools;"C:\\Program Files\\PowerShell\\7";relative\\dir;;C:\\tools',
    ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local'
  });
  assert.deepEqual(list, [
    'C:\\Tools\\pwsh.exe',
    'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    'C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe',
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe'
  ]);
});

test('pwsh 버전은 7 이상만 받는다', () => {
  assert.equal(shells.parsePwshVersion('7.7.0\r\n'), '7.7.0');
  assert.equal(shells.parsePwshVersion('7.5.0-preview.3'), '7.5.0-preview.3');
  assert.equal(shells.parsePwshVersion('6.2.7'), null);
  assert.equal(shells.parsePwshVersion(null), null);
});

test('wsl --list --quiet(UTF-16LE)에서 배포판 이름만, Docker Desktop 내부 배포판은 뺀다', () => {
  const output = Buffer.from('\uFEFFUbuntu\r\ndocker-desktop\r\nDebian\r\ndocker-desktop-data\r\n\r\n', 'utf16le');
  assert.deepEqual(shells.parseWslList(output), ['Ubuntu', 'Debian']);
  assert.deepEqual(shells.parseWslList(Buffer.from('Ubuntu-22.04\n', 'utf8')), ['Ubuntu-22.04']);
  assert.deepEqual(shells.parseWslList(Buffer.from('Windows Subsystem for Linux has no installed distributions.\r\n', 'utf16le')), [], '안내 문장은 이름이 아니다');
  assert.deepEqual(shells.parseWslList(''), []);
});

test('실행 사양: pwsh는 prompt.ps1을 Bypass로, WSL은 찾은 배포판만', () => {
  const found = { pwsh: { file: 'C:\\pwsh.exe', version: '7.7.0' }, wsl: { file: 'C:\\Windows\\System32\\wsl.exe', distros: ['Ubuntu'] } };
  assert.deepEqual(shells.launchSpec('pwsh', undefined, 'C:\\app\\prompt.ps1', found),
    { file: 'C:\\pwsh.exe', args: ['-NoLogo', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', 'C:\\app\\prompt.ps1'] });
  assert.deepEqual(shells.launchSpec('wsl', 'Ubuntu', 'x', found), { file: found.wsl.file, args: ['-d', 'Ubuntu'] });
  assert.deepEqual(shells.launchSpec('wsl', undefined, 'x', found).args, ['-d', 'Ubuntu'], '배포판을 안 주면 첫 번째');
  assert.throws(() => shells.launchSpec('wsl', 'Ubuntu; rm -rf /', 'x', found), /알 수 없는 WSL/);
  assert.throws(() => shells.launchSpec('pwsh', undefined, 'x', { pwsh: null, wsl: null }), /PowerShell 7/);
  assert.throws(() => shells.launchSpec('wsl', 'Ubuntu', 'x', { pwsh: null, wsl: null }), /WSL/);
  assert.throws(() => shells.launchSpec('cmd', undefined, 'x', found), /명령 프롬프트/);
  assert.throws(() => shells.launchSpec('fish', undefined, 'x', found), /Unknown/);
  assert.deepEqual(shells.profileEntries(found), [
    { launcher: 'pwsh', name: 'PowerShell 7', detail: '7.7.0' },
    { launcher: 'wsl', name: 'WSL · Ubuntu', detail: 'Ubuntu', option: 'Ubuntu' }
  ]);
  assert.deepEqual(shells.profileEntries({ pwsh: null, wsl: null }), []);
});

test('Git Bash 후보: PATH의 Git\\cmd 옆 bin, 설치 위치, 사용자 설치 위치. 실행 사양은 로그인 셸', () => {
  const list = shells.gitBashCandidates({ PATH: 'C:\\Tools\\Git\\cmd;C:\\other', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' });
  assert.deepEqual(list, [
    'C:\\Tools\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'
  ]);
  const found = { gitbash: { file: 'C:\\Git\\bin\\bash.exe' }, cmd: { file: 'C:\\Windows\\System32\\cmd.exe' } };
  assert.deepEqual(shells.launchSpec('gitbash', undefined, 'x', found), { file: 'C:\\Git\\bin\\bash.exe', args: ['--login', '-i'] });
  assert.deepEqual(shells.launchSpec('cmd', undefined, 'x', found), { file: 'C:\\Windows\\System32\\cmd.exe', args: [] });
  assert.deepEqual(shells.profileEntries(found).map(entry => entry.launcher), ['gitbash', 'cmd']);
});

test('사용자 정의 프로필: 있는 절대 경로의 실행 파일만, 인자·환경 변수는 개수·글자를 확인한다', () => {
  const exists = () => true;
  assert.deepEqual(shells.customSpec({ file: 'C:\\tools\\nu.exe', args: ['--login'], env: { NU_THEME: 'dark' } }, exists),
    { file: 'C:\\tools\\nu.exe', args: ['--login'], env: { NU_THEME: 'dark' } });
  assert.throws(() => shells.customSpec({ file: 'nu.exe' }, exists), /실행 파일/, '상대 경로');
  assert.throws(() => shells.customSpec({ file: 'C:\\tools\\evil.ps1' }, exists), /실행 파일/, '실행 파일 확장자가 아니다');
  assert.throws(() => shells.customSpec({ file: 'C:\\tools\\nu.exe' }, () => false), /실행 파일/, '없는 파일');
  assert.throws(() => shells.customSpec({ file: 'C:\\tools\\nu.exe', args: ['a\nb'] }, exists), /인자/);
  assert.throws(() => shells.customSpec({ file: 'C:\\tools\\nu.exe', args: Array(33).fill('x') }, exists), /인자/);
  assert.throws(() => shells.customSpec({ file: 'C:\\tools\\nu.exe', env: { 'BAD NAME': 'x' } }, exists), /환경 변수/);
});

test('pwsh 버전은 실행 파일이 그대로면 다시 묻지 않는다. 바뀌거나 새로 찾기를 누르면 묻는다', async t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hermit-shells-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const exe = path.join(dir, 'pwsh.exe'), file = path.join(dir, 'shells.json'), env = { PATH: dir, SystemRoot: dir };
  fs.writeFileSync(exe, 'MZ 1');
  let asked = 0, answer = '7.5.0';
  // 앱을 다시 켠 것처럼 모듈을 새로 읽는다(메모리의 결과를 버린다).
  const start = async options => {
    const id = require.resolve('../main/shells.cjs');
    delete require.cache[id];
    const fresh = require(id);
    fresh.useShellCache(file);
    return (await fresh.detectShells({ env, runFile: async () => { asked++; return answer; }, ...options })).pwsh?.version;
  };
  assert.equal(await start(), '7.5.0');
  assert.equal(await start(), '7.5.0');
  assert.equal(asked, 1);
  answer = '7.6.1';
  assert.equal(await start({ refresh: true }), '7.6.1');
  assert.equal(asked, 2);
  fs.writeFileSync(exe, 'MZ 22');
  answer = '7.7.0';
  assert.equal(await start(), '7.7.0', '크기가 달라졌다');
  fs.writeFileSync(file, '{깨짐');
  assert.equal(await start(), '7.7.0');
  assert.equal(asked, 4);
  answer = null;
  fs.writeFileSync(exe, 'MZ 333');
  assert.equal(await start(), undefined, '확인하지 못한 것은 기억하지 않는다');
  answer = '7.7.0';
  assert.equal(await start(), '7.7.0');
  fs.writeFileSync(exe, '');
  assert.equal(shells.shellStamp(exe), null, '알아볼 수 없는 파일은 기억하지 않는다');
});

// prompt.ps1을 불러와 명령 하나를 기록한 것처럼 만든 뒤 prompt 출력에 작업 폴더·명령 표시(OSC 777)가 있는지 본다.
const windowsPowerShell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const pwsh = process.platform === 'win32' ? shells.pwshCandidates().find(file => shells.present(file)) : undefined;
const promptCheck = '. $env:WORKBENCH_PROMPT; $null = prompt; ' +
  "Add-History -ErrorAction Ignore -InputObject ([pscustomobject]@{ CommandLine = 'echo hi'; ExecutionStatus = 'Completed'; " +
  'StartExecutionTime = (Get-Date).AddMilliseconds(-250); EndExecutionTime = (Get-Date) }); ' +
  'if (-not $?) { $global:WorkbenchLastHistoryId = 0; $null = Get-Location }; ' +
  '$text = prompt; $last = (Get-History -Count 1).CommandLine; ' +
  '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) + \' \' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($last))';
function promptOutput(exe, script = promptCheck) {
  const encoded = execFileSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, WORKBENCH_PROMPT: path.join(__dirname, '..', 'prompt.ps1') }
  }).trim().split(' ');
  return encoded.map(part => Buffer.from(part, 'base64').toString('utf8'));
}
for (const [label, exe] of [['Windows PowerShell 5.1', windowsPowerShell], ['PowerShell 7', pwsh]]) {
  test('prompt.ps1 셸 통합: ' + label, { skip: !(exe && process.platform === 'win32' && (exe === pwsh || fs.existsSync(exe))) && label + '이 없습니다' }, () => {
    // 5.1은 -Command 줄 자체도 기록에 넣으므로, 기대값은 셸이 보고한 마지막 기록이다.
    const [output, lastCommand] = promptOutput(exe);
    assert.ok(lastCommand, '기록된 명령');
    const directory = /\x1b\]777;workbench-directory;([A-Za-z0-9+/=]*)\x07/.exec(output);
    assert.ok(directory, JSON.stringify(output));
    assert.ok(Buffer.from(directory[1], 'base64').toString('utf8').length > 2, '작업 폴더');
    const marker = /\x1b\]777;workbench-prompt;([A-Za-z0-9+/=]+);([01]);(\d+)\x07/.exec(output);
    assert.ok(marker, JSON.stringify(output));
    assert.equal(Buffer.from(marker[1], 'base64').toString('utf8'), lastCommand);
    assert.equal(marker[2], '1');
    if (lastCommand === 'echo hi') assert.ok(Number(marker[3]) >= 200, '실행 시간(ms)');
    assert.match(output, /PS .*> ?$/, '원래 프롬프트가 뒤에 붙는다');
  });
  test('prompt.ps1 종료 코드: 네이티브 명령이 $LASTEXITCODE를 바꿨을 때만 붙인다: ' + label, { skip: !(exe && process.platform === 'win32' && (exe === pwsh || fs.existsSync(exe))) && label + '이 없습니다' }, () => {
    // 첫 prompt 뒤에 네이티브 명령이 종료 코드 3으로 끝난 것처럼 만든다.
    const [output] = promptOutput(exe, promptCheck.replace('$text = prompt;', '$global:LASTEXITCODE = 3; $text = prompt;'));
    const marker = /\x1b\]777;workbench-prompt;[A-Za-z0-9+/=]+;[01];\d+;(-?\d+)\x07/.exec(output);
    assert.ok(marker, JSON.stringify(output));
    assert.equal(marker[1], '3');
  });
}
