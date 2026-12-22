// PowerShell 스크립트 검사. Windows PowerShell 5.1은 BOM이 없는 UTF-8 파일의 한글을 잘못 읽으므로 BOM을 확인하고,
// 5.1 파서로 구문 오류가 없는지 확인한다.
const { test } = require('node:test');
// Hermit 터미널 안에서 테스트를 돌려도 바깥 실행 ID·훅 설정이 새어 들지 않게 한다.
for (const name of Object.keys(process.env)) if (/^(HERMIT_|WORKBENCH_)/i.test(name)) delete process.env[name];
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const scripts = fs.readdirSync(root).filter(name => name.endsWith('.ps1'));
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const windows = process.platform === 'win32' && fs.existsSync(powershell);

test('모든 .ps1 파일이 UTF-8 BOM으로 시작한다', () => {
  assert.ok(scripts.length > 0);
  for (const name of scripts) {
    const head = fs.readFileSync(path.join(root, name)).subarray(0, 3);
    assert.deepEqual([...head], [0xef, 0xbb, 0xbf], name + '에 BOM이 없습니다');
  }
});

test('Windows PowerShell 5.1 파서에서 구문 오류가 없다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  // 파일 목록은 환경 변수로 넘긴다. -Command 뒤에 경로를 붙이면 스크립트가 실행되어 버린다.
  const command = '$ErrorActionPreference = "Stop"; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
    'foreach ($file in $env:WORKBENCH_TEST_SCRIPTS -split "\\|") { $errors = $null; ' +
    '[void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors); ' +
    'foreach ($e in $errors) { "{0}:{1}: {2}" -f (Split-Path $file -Leaf), $e.Extent.StartLineNumber, $e.Message } }';
  const output = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', windowsHide: true,
    env: { ...process.env, WORKBENCH_TEST_SCRIPTS: scripts.map(name => path.join(root, name)).join('|') }
  });
  assert.equal(output.trim(), '', output);
});

test('프롬프트에서 직접 친 에이전트 CLI를 started;<이름>으로 알리고, 프롬프트로 돌아오면 returned를 보낸다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  // 실제 CLI 대신 같은 이름의 함수를 둔다. Get-Date 같은 다른 명령은 알리지 않는다.
  const command = '. .\\prompt.ps1; function claude { "fake:$env:HERMIT_RUN_ID" }; Get-Date | Out-Null; $seen = claude; claude | Out-Null; ' +
    '[Console]::Write("|SEEN|$seen|PROMPT|"); [Console]::Write((prompt)); [Console]::Write("|ENV|$env:HERMIT_RUN_ID|AGAIN|"); [Console]::Write((prompt))';
  const output = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    cwd: root, encoding: 'utf8', windowsHide: true
  });
  const [head, rest] = output.split('|PROMPT|');
  const [before, seen] = head.split('|SEEN|');
  const [first, afterFirst] = rest.split('|ENV|');
  const [environment, second] = afterFirst.split('|AGAIN|');
  // 한 번 시작한 동안에는 다시 알리지 않는다(두 번째 claude는 같은 실행 중으로 본다). 시작 마커에 실행 ID가 실린다.
  const markers = before.match(/\x1b\]777;workbench-agent;[^\x07]*\x07/g);
  assert.equal(markers.length, 1);
  const [, runId] = markers[0].match(/^\x1b\]777;workbench-agent;started;claude;([0-9a-f-]{36})\x07$/) ?? [];
  assert.ok(runId, JSON.stringify(markers[0]));
  // CLI는 같은 실행 ID를 HERMIT_RUN_ID로 받는다(훅이 그대로 돌려준다).
  assert.equal(seen, 'fake:' + runId);
  // 프롬프트로 돌아오면 returned;<종료 코드>를 보내고 실행 ID를 지운다.
  assert.match(first, /^\x1b\]777;workbench-agent;returned;[^\x07]*\x07/, JSON.stringify(first));
  assert.equal(environment, '');
  assert.doesNotMatch(second, /workbench-agent/);
});

test('앱이 스크립트를 실행하는 PowerShell에는 -ExecutionPolicy Bypass가 붙는다', () => {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  // 터미널: 인자 배열을 만든 뒤 -File prompt.ps1을 붙인다(main과 실행 서비스가 같이 쓰는 main/terminal-launch.cjs).
  assert.match(read('main/terminal-launch.cjs'), /const args = \['-NoLogo', '-ExecutionPolicy', 'Bypass'\];/);
  assert.match(read('main.cjs'), /require\('\.\/main\/terminal-launch\.cjs'\)\.promptArgs\(/);
  const { promptArgs } = require('../main/terminal-launch.cjs');
  for (const launcher of ['shell', 'claude', 'claude-login']) {
    const args = promptArgs({ launcher, promptScript: 'C:\\app\\prompt.ps1' });
    assert.deepEqual(args.slice(0, 3), ['-NoLogo', '-ExecutionPolicy', 'Bypass'], launcher);
    assert.ok(args.indexOf('-File') > 2);
  }
  // 에이전트 확인·Codex 서버: -File 바로 앞(같은 인자 배열)에 Bypass가 있어야 한다.
  const source = read('agent.cjs');
  const launches = [...source.matchAll(/'-File'/g)];
  assert.equal(launches.length, 2);
  for (const launch of launches) {
    const before = source.slice(Math.max(0, launch.index - 160), launch.index);
    assert.match(before, /'-ExecutionPolicy', 'Bypass',\s*$/, before.trim());
  }
});

// 가짜 claude·codex(.cmd)를 둔 폴더만 PATH에 두고 prompt.ps1을 읽는다. 각 CLI는 받은 인자를 출력한다.
function withFakeAgents(body, env = {}) {
  const os = require('node:os');
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-fake-agents-'));
  for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(bin, name + '.cmd'), '@echo ' + name + ' ARGS:%*\r\n');
  // agy는 곧바로 실패하는 CLI다.
  fs.writeFileSync(path.join(bin, 'agy.cmd'), '@exit /b 1\r\n');
  const command = '$env:PATH = $env:FAKE_BIN + ";" + $env:SystemRoot + "\\System32"; ' + body;
  try {
    return execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, HERMIT_AGENT_WHEEL: '', FAKE_BIN: bin, ...env }
    });
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
}

test('앱 셸에서 직접 친 claude·codex에 상태 알림 인자를 붙인다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const output = withFakeAgents(". .\\prompt.ps1 -WorkbenchHookSettings 'C:\\hooks\\claude-hooks.json'; " +
    'claude --resume abc; claude mcp list; claude --settings mine.json; codex resume t1; codex -c "notify=[]"; "piped" | claude -p',
  { WORKBENCH_HOOK_PIPE: 'test-pipe' });
  // 시작 마커(OSC 777)는 걷어 내고 CLI가 받은 인자만 본다.
  const lines = output.replace(/\x1b\][^\x07]*\x07/g, '').split(/\r?\n/).filter(line => /ARGS:/.test(line));
  assert.equal(lines[0], 'claude ARGS:--settings C:\\hooks\\claude-hooks.json --resume abc');
  assert.equal(lines[1], 'claude ARGS:mcp list', '하위 명령에는 붙이지 않는다');
  assert.equal(lines[2], 'claude ARGS:--settings mine.json', '사용자가 넘긴 설정을 덮지 않는다');
  assert.match(lines[3], /^codex ARGS:-c notify=\['powershell\.exe',.*agent-hook\.ps1','codex-turn'\] resume t1$/);
  assert.equal(lines[4], 'codex ARGS:-c notify=[]', '사용자가 넘긴 notify를 덮지 않는다');
  assert.equal(lines[5], 'claude ARGS:--settings C:\\hooks\\claude-hooks.json -p', '파이프 입력도 그대로 넘긴다');
});

test('휠 맞춤(HERMIT_AGENT_WHEEL=hermit): Codex는 칸당 3줄, Claude는 가속을 끈 설정 파일. 사용자가 넘긴 값은 덮지 않는다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-wheel-'));
  const settings = path.join(directory, 'claude-hooks.json');
  for (const file of [settings, path.join(directory, 'claude-hooks-wheel.json')]) fs.writeFileSync(file, '{}');
  const run = wheel => withFakeAgents(`. .\\prompt.ps1 -WorkbenchHookSettings '${settings}'; ` +
    'claude -c; claude --settings mine.json; codex resume t1; codex -c "tui.mouse_scroll_speed=9"; codex -c "notify=[]"', { WORKBENCH_HOOK_PIPE: 'test-pipe', HERMIT_AGENT_WHEEL: wheel })
    .replace(/\x1b\][^\x07]*\x07/g, '').split(/\r?\n/).filter(line => /ARGS:/.test(line));
  try {
    const on = run('hermit');
    assert.match(on[0], /^claude ARGS:--settings .*claude-hooks-wheel\.json -c$/);
    assert.equal(on[1], 'claude ARGS:--settings mine.json');
    assert.match(on[2], /^codex ARGS:-c tui\.mouse_scroll_speed=3 -c notify=\[.*\] resume t1$/);
    assert.match(on[3], /^codex ARGS:-c notify=\[.*\] -c tui\.mouse_scroll_speed=9$/, '사용자가 넘긴 속도를 덮지 않는다');
    assert.equal(on[4], 'codex ARGS:-c tui.mouse_scroll_speed=3 -c notify=[]');
    const off = run('cli');
    assert.match(off[0], /^claude ARGS:--settings .*claude-hooks\.json -c$/);
    assert.doesNotMatch(off.slice(0, 3).join('\n'), /mouse_scroll_speed/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('훅 파이프가 없거나 같은 이름의 사용자 함수가 있으면 래퍼를 만들지 않는다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const plain = withFakeAgents(". .\\prompt.ps1 -WorkbenchHookSettings 'C:\\h.json'; claude --resume abc", { WORKBENCH_HOOK_PIPE: '' });
  assert.match(plain, /claude ARGS:--resume abc/);
  const mine = withFakeAgents("function claude { 'mine ' + ($args -join ' ') }; . .\\prompt.ps1 -WorkbenchHookSettings 'C:\\h.json'; claude --resume abc",
    { WORKBENCH_HOOK_PIPE: 'test-pipe' });
  assert.match(mine, /mine --resume abc/);
});

test('직접 친 에이전트 CLI가 곧바로 실패하면 missing을 알린다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  // 실제 셸처럼 명령 바로 다음에 prompt를 부른다($?가 그 명령의 결과다).
  const output = withFakeAgents('. .\\prompt.ps1; agy; $rendered = prompt; [Console]::Write("|PROMPT|" + $rendered)');
  const after = output.split('|PROMPT|')[1];
  assert.ok(after.startsWith('\x1b]777;workbench-agent;missing\x07'), JSON.stringify(after.slice(0, 60)));
});

test('agent-hook.ps1이 PowerShell 5.1에서 claude-notification stdin JSON을 종류별(kind·detail)로 판정한다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const hookScript = path.join(root, 'agent-hook.ps1');
  const runDry = payload => {
    const out = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', hookScript, 'claude-notification', '-DryRun'], {
      cwd: root,
      input: JSON.stringify(payload),
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, WORKBENCH_HOOK_TOKEN: 'tok', WORKBENCH_PANE: 'p1' }
    });
    return JSON.parse(out.trim());
  };

  assert.equal(runDry({ notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }).kind, 'permission');
  assert.equal(runDry({ notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }).kind, 'idle');
  assert.equal(runDry({ notification_type: 'auth_success', message: 'Signed in' }).kind, 'other');
  assert.equal(runDry({ notification_type: 'elicitation_dialog', message: 'Pick one' }).kind, 'other');
  // 옛 버전(notification_type 없음): message 문구로 대체 판정
  assert.equal(runDry({ message: 'Claude needs your permission to edit files' }).kind, 'permission');
  assert.equal(runDry({ message: 'Claude is waiting for your input' }).kind, 'idle');
  assert.equal(runDry({ message: 'Something else happened' }).kind, 'unknown');
  // detail 120자 절단 확인
  const longMsg = 'A'.repeat(160);
  const truncated = runDry({ notification_type: 'permission_prompt', message: longMsg });
  assert.equal(truncated.detail.length, 120);
});

test('U4-B prompt.ps1: -WorkbenchModel·-WorkbenchEffort를 검증해 Claude·Codex 시작 인자에만 붙인다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const claudeOk = withFakeAgents(". .\\prompt.ps1 -WorkbenchStartup claude -WorkbenchModel 'opus' -WorkbenchEffort 'high'");
  assert.match(claudeOk, /claude ARGS:--model opus --effort high/);

  const codexOk = withFakeAgents(". .\\prompt.ps1 -WorkbenchStartup codex -WorkbenchModel 'gpt-5.4' -WorkbenchEffort 'high'");
  assert.match(codexOk, /codex ARGS:-m gpt-5\.4 -c model_reasoning_effort=high/);

  // 잘못된 모델·effort 값은 붙지 않는다(명령 주입 차단).
  const bad = withFakeAgents(". .\\prompt.ps1 -WorkbenchStartup claude -WorkbenchModel 'opus; calc' -WorkbenchEffort 'ultra'");
  const argLine = bad.replace(/\x1b\][^\x07]*\x07/g, '').split(/\r?\n/).find(l => l.includes('claude ARGS:'));
  assert.equal(argLine.trim(), 'claude ARGS:', '잘못된 모델과 effort는 인자에 붙지 않는다');
});

test('U6-B prompt.ps1: -WorkbenchPermission은 허용 목록만 CLI별 인수로 바꾼다', { skip: !windows && 'Windows PowerShell 5.1이 없습니다' }, () => {
  const argsOf = (output, agent) => output.replace(/\x1b\][^\x07]*\x07/g, '').split(/\r?\n/).find(l => l.includes(agent + ' ARGS:')).trim();
  const start = (agent, permission) => withFakeAgents(". .\\prompt.ps1 -WorkbenchStartup " + agent + " -WorkbenchPermission '" + permission + "'");
  assert.equal(argsOf(start('claude', 'plan'), 'claude'), 'claude ARGS:--permission-mode plan');
  assert.equal(argsOf(start('codex', 'plan'), 'codex'), 'codex ARGS:--sandbox read-only');
  assert.equal(argsOf(start('codex', 'acceptEdits'), 'codex'), 'codex ARGS:--sandbox workspace-write');
  for (const bad of ['bypassPermissions', 'danger-full-access', 'plan; calc', 'PLAN', 'default']) {
    assert.equal(argsOf(start('claude', bad), 'claude'), 'claude ARGS:', bad);
  }
});
