// PowerShell 스크립트 검사. Windows PowerShell 5.1은 BOM이 없는 UTF-8 파일의 한글을 잘못 읽으므로 BOM을 확인하고,
// 5.1 파서로 구문 오류가 없는지 확인한다.
const { test } = require('node:test');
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
  // 터미널: 인자 배열을 만든 뒤 -File prompt.ps1을 붙인다.
  assert.match(read('main.cjs'), /const args = \['-NoLogo', '-ExecutionPolicy', 'Bypass'\];/);
  // 에이전트 확인·Codex 서버: -File 바로 앞(같은 인자 배열)에 Bypass가 있어야 한다.
  const source = read('agent.cjs');
  const launches = [...source.matchAll(/'-File'/g)];
  assert.equal(launches.length, 2);
  for (const launch of launches) {
    const before = source.slice(Math.max(0, launch.index - 160), launch.index);
    assert.match(before, /'-ExecutionPolicy', 'Bypass',\s*$/, before.trim());
  }
});
