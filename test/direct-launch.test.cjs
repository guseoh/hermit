// 설계 v3 §7.2: CLI 인자 규칙 한 곳(terminal-launch)과 셸 없는 직접 실행 대상(cli-executable).
const { test } = require('node:test');
for (const name of Object.keys(process.env)) if (/^(HERMIT_|WORKBENCH_)/i.test(name)) delete process.env[name];
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const launch = require('../main/terminal-launch.cjs');
const { directTarget, spawnable, nativeCodex } = require('../main/cli-executable.cjs');

const root = path.join(__dirname, '..');
const windows = process.platform === 'win32';
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const id = 'ec33ebf9-0cba-4100-8142-c61503f6c587';
const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit 직접 실행-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const put = (file, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

test('모델·추론·권한은 허용한 값만 CLI별 인자가 된다', () => {
  const args = (agent, options) => launch.agentArgs(agent, { scriptDir: root, ...options });
  assert.deepEqual(args('claude', { model: 'opus', effort: 'high', permission: 'plan' }), ['--model', 'opus', '--effort', 'high', '--permission-mode', 'plan']);
  assert.deepEqual(args('codex', { model: 'gpt-5.4', effort: 'high', permission: 'acceptEdits' }), ['-m', 'gpt-5.4', '-c', 'model_reasoning_effort=high', '--sandbox', 'workspace-write']);
  assert.deepEqual(args('codex', { permission: 'plan' }), ['--sandbox', 'read-only']);
  assert.deepEqual(args('codex', { effort: 'ultra' }), ['-c', 'model_reasoning_effort=ultra'], '터미널 Codex에는 --effort가 없다');
  assert.deepEqual(args('agy', { model: 'gemini-3-pro', effort: 'none', permission: 'plan' }), ['--model', 'gemini-3-pro', '--effort', 'none']);
  for (const bad of ['bypassPermissions', 'danger-full-access', 'plan; calc', 'PLAN', 'default']) assert.deepEqual(args('claude', { permission: bad }), [], bad);
  assert.deepEqual(args('claude', { model: 'opus; calc', effort: 'ultra' }), []);
  assert.deepEqual(args('claude', { effort: 'none' }), [], 'none은 agy만 받는다');
});

test('재개 인자는 맨 뒤에 붙고, Claude의 새 대화는 --session-id로 ID를 정한다', () => {
  assert.deepEqual(launch.agentArgs('claude', { sessionId: id, model: 'opus', scriptDir: root }), ['--model', 'opus', '--resume', id]);
  assert.deepEqual(launch.agentArgs('claude', { sessionId: id, newSession: true, scriptDir: root }), ['--session-id', id]);
  assert.deepEqual(launch.agentArgs('codex', { sessionId: id, scriptDir: root }), ['resume', id]);
  assert.deepEqual(launch.agentArgs('claude', { sessionId: 'x --dangerously-skip-permissions', newSession: true, scriptDir: root }), []);
});

test('훅 파이프가 없으면 상태 알림 인자를 붙이지 않는다', () => {
  for (const agent of ['claude', 'codex', 'agy']) assert.deepEqual(launch.agentArgs(agent, { hookPipe: false, hookSettingsFile: 'C:\\h.json', scriptDir: root }), []);
});

test('작은따옴표가 든 경로면 Codex notify만 빼고 실행한다', () => {
  const args = launch.agentArgs('codex', { hookPipe: true, wheel: 'cli', scriptDir: "C:\\it's" });
  assert.deepEqual(args, []);
});

// 사용자가 셸에서 직접 친 CLI에는 prompt.ps1의 WorkbenchHookArgs가 붙인다. 앱이 띄울 때(JS)와 같아야 한다.
test('훅·상태줄·휠 인자가 prompt.ps1과 같다', { skip: !windows && 'Windows 전용' }, t => {
  const dir = temp(t);
  const settings = put(path.join(dir, 'claude-hooks.json'), '{}');
  put(path.join(dir, 'claude-hooks-wheel.json'), '{}');
  // HTTP 훅이 열린 앱에는 상태줄용 짝 파일이 더 있다.
  const http = put(path.join(dir, 'http', 'claude-hooks.json'), '{}');
  for (const name of ['-wheel', '-status', '-status-wheel']) put(http.replace('.json', name + '.json'), '{}');
  const studio = path.join(dir, '상태줄');
  for (const agent of ['claude', 'codex', 'agy']) put(path.join(studio, agent + '.json'), '{"enabled":true}');
  put(path.join(studio, 'claude-settings-wheel.json'), '{}');
  const cases = [];
  for (const file of [settings, http]) for (const wheel of ['hermit', 'cli']) for (const statusDir of ['', studio]) for (const agent of ['claude', 'codex', 'agy']) cases.push({ file, wheel, statusDir, agent });
  const command = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; . .\\prompt.ps1 -WorkbenchHookSettings $env:TEST_SETTINGS; ' +
    'foreach ($c in ($env:TEST_CASES | ConvertFrom-Json)) { $global:WorkbenchHookSettings = $c.file; $env:HERMIT_AGENT_WHEEL = $c.wheel; $env:HERMIT_STATUS_DIR = $c.statusDir; ' +
    "Write-Output ('CASE:' + (ConvertTo-Json -Compress -InputObject @(WorkbenchHookArgs $c.agent))) }";
  const out = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, WORKBENCH_HOOK_PIPE: 'test', TEST_SETTINGS: settings, TEST_CASES: JSON.stringify(cases) } });
  const lines = out.split(/\r?\n/).filter(line => line.startsWith('CASE:')).map(line => JSON.parse(line.slice(5)).filter(value => value !== null));
  assert.equal(lines.length, cases.length);
  cases.forEach((item, index) => assert.deepEqual(
    launch.agentArgs(item.agent, { hookPipe: true, hookSettingsFile: item.file, statusDir: item.statusDir || null, wheel: item.wheel, scriptDir: root }), lines[index], JSON.stringify(item)));
  assert.deepEqual(cases.map((item, index) => item.agent === 'claude' && lines[index][1]).filter(Boolean).map(file => path.relative(dir, file).replace(/\\/g, '/')),
    ['claude-hooks-wheel.json', '상태줄/claude-settings-wheel.json', 'claude-hooks.json', '상태줄/claude-settings.json',
      'http/claude-hooks-wheel.json', 'http/claude-hooks-status-wheel.json', 'http/claude-hooks.json', 'http/claude-hooks-status.json']);
});

test('직접 실행 대상: exe, npm Codex의 codex.exe, npm 진입점(js는 진짜 node.exe로)', t => {
  const dir = temp(t);
  const exe = put(path.join(dir, 'a', 'claude.exe'));
  assert.deepEqual(directTarget('claude', exe), { file: exe, prefix: [], env: {} });
  const codex = put(path.join(dir, 'b', 'codex.ps1'));
  const native = put(path.join(dir, 'b', 'node_modules', '@openai', 'codex', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'));
  assert.equal(directTarget('codex', codex, { arch: 'x64' }).file, native);
  assert.equal(directTarget('codex', codex, { arch: 'x64' }).env.CODEX_MANAGED_BY_NPM, '1');
  assert.equal(nativeCodex(codex, 'arm64'), null);
  const claude = put(path.join(dir, 'c', 'claude.cmd'));
  const pack = path.join(dir, 'c', 'node_modules', '@anthropic-ai', 'claude-code');
  put(path.join(pack, 'package.json'), JSON.stringify({ bin: { claude: 'cli.js' } }));
  const cli = put(path.join(pack, 'cli.js'));
  assert.deepEqual(directTarget('claude', claude, { node: 'C:\\node.exe' }), { file: 'C:\\node.exe', prefix: [cli], env: {} });
  assert.match(directTarget('claude', claude, { node: null }).reason, /Node/);
  // package.json이 폴더 밖을 가리키면 쓰지 않는다.
  put(path.join(pack, 'package.json'), JSON.stringify({ bin: { claude: '../../claude.exe' } }));
  put(path.join(dir, 'c', 'node_modules', 'claude.exe'));
  assert.equal(directTarget('claude', claude, { node: 'C:\\node.exe' }).file, undefined);
});

test('배치·스크립트 래퍼와 없는 파일은 까닭을 알리고 PowerShell에 맡긴다', t => {
  const dir = temp(t);
  assert.match(directTarget('agy', put(path.join(dir, 'agy.cmd'))).reason, /래퍼/);
  assert.match(directTarget('claude', path.join(dir, 'none.exe')).reason, /찾지 못/);
  assert.match(directTarget('claude', null).reason, /찾지 못/);
  assert.equal(spawnable(put(path.join(dir, 'x.ps1'))), null);
});

// 한글 Windows의 콘솔은 949로 시작한다. PowerShell을 거치면 prompt.ps1이 UTF-8로 바꾸므로, 직접 실행도 같아야 에이전트가 돌린 명령의 한글이 깨지지 않는다.
test('직접 실행한 CLI의 콘솔도 UTF-8이고, 인자와 종료 코드는 그대로다', { skip: !windows && 'Windows 전용' }, async t => {
  const dir = temp(t), pty = require('node-pty');
  put(path.join(dir, '한글 파일.txt'));
  const cli = put(path.join(dir, 'cli.js'), "const { spawnSync } = require('node:child_process');\n" +
    "const out = spawnSync('cmd.exe', ['/d', '/c', 'dir /b *.txt']).stdout.toString('utf8').trim();\n" +
    "require('node:fs').writeFileSync('out.json', JSON.stringify({ out, args: process.argv.slice(2) })); process.exit(7);\n");
  const args = ['-c', "notify=['powershell.exe','-File','C:/a b/x.ps1','codex-turn']", 'claude-x[1m]', '한글 & 인자 (괄호) ^ |', '--a=b;c,d', ''];
  const wrapped = launch.utf8Console(process.execPath, [cli, ...args]);
  const session = pty.spawn(wrapped.file, wrapped.args, { cwd: dir, cols: 80, rows: 24, env: process.env });
  session.onData(() => {});
  const code = await new Promise(resolve => session.onExit(event => resolve(event.exitCode)));
  try { session.kill(); } catch {} // 끝난 뒤에도 놓아주어야 시험이 끝난다
  assert.equal(code, 7);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8')), { out: '한글 파일.txt', args });
});

test('cmd가 다르게 읽을 글자가 있으면 직접 실행하지 않는다', () => {
  for (const bad of ['C:\\100%\\x.json', 'a"b', 'a&b', 'a\nb', 'x^y', 'a|b', 'a>b']) assert.match(launch.utf8Console('C:\\claude.exe', ['--settings', bad]).reason, /PowerShell/, bad);
  assert.match(launch.utf8Console('C:\\R&D\\claude.exe', []).reason, /PowerShell/);
  assert.match(launch.utf8Console('C:\\a;b\\claude.exe', []).reason, /PowerShell/, '띄어쓰기 없는 실행 파일 경로의 ;는 cmd가 자른다');
  assert.equal(launch.utf8Console('C:\\R & D\\claude.exe', ['a & b']).reason, undefined, '띄어쓰기가 있으면 따옴표로 묶인다');
  // 작업 폴더에 있는 같은 이름의 파일을 부르지 않게 전체 경로로 부른다
  const { file, args } = launch.utf8Console('C:\\claude.exe', []);
  assert.ok(path.win32.isAbsolute(file) && args.some(arg => /^[a-z]:.*\\System32\\chcp\.com$/i.test(arg)));
});

test('시작 전 실패가 확실할 때만 대체 실행한다', () => {
  assert.equal(launch.notStarted(Object.assign(Error('File not found'), { notStarted: true })), true);
  assert.equal(launch.notStarted(Object.assign(Error('x'), { code: 'failed' })), true);
  for (const code of ['disconnected', 'timeout', 'duplicate', undefined]) assert.equal(launch.notStarted(Object.assign(Error('x'), { code })), false, String(code));
});
