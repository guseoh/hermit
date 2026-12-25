// 터미널 에이전트 상태 알림(agent-hooks.cjs + agent-hook.ps1) 테스트. 실제 PowerShell 스크립트로 파이프에 보낸다.
const { test, before, after } = require('node:test');
// Hermit 터미널 안에서 테스트를 돌려도 바깥 실행 ID·훅 설정이 새어 들지 않게 한다.
for (const name of Object.keys(process.env)) if (/^(HERMIT_|WORKBENCH_)/i.test(name)) delete process.env[name];
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHookServer, claudeSettings, wheelSettingsFile, sanitizeNotificationMeta } = require('../agent-hooks.cjs');

const script = path.join(__dirname, '..', 'agent-hook.ps1');
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const windows = process.platform === 'win32' && fs.existsSync(powershell);
let directory;
let server;
const received = [];
const open = new Set(['pane-1']);

before(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-hooks-'));
  server = createHookServer({ directory, script, isPane: id => open.has(id), onEvent: (...args) => received.push(args) });
});
after(() => { server.close(); fs.rmSync(directory, { recursive: true, force: true }); });

// 바쁜 CI에서는 첫 PowerShell을 띄우는 데 20초를 넘기도 한다. 시간이 넘어 끊긴 것은 정상 종료(0)와 구별한다.
function runHook(event, env, extra = []) {
  return new Promise(resolve => execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, event, ...extra],
    { env: { ...process.env, ...env }, windowsHide: true, timeout: 60000 }, (error, stdout) => resolve({ code: error ? error.code ?? error.signal ?? 'killed' : 0, stdout })));
}
const until = async (check, limit = 4000) => { const start = Date.now(); while (!check() && Date.now() - start < limit) await new Promise(r => setTimeout(r, 50)); return check(); };

// 여기서는 명령 훅(HTTP를 열지 못했을 때, Codex, agy)을 본다. Claude의 HTTP 훅은 agent-hooks-http.test.cjs.
test('Claude 설정 파일에 세 가지 hook이 들어가고, 작업 폴더가 아니라 앱 데이터 폴더에 만든다', async () => {
  await server.ready;
  const settings = JSON.parse(fs.readFileSync(server.settingsFile, 'utf8'));
  assert.deepEqual(Object.keys(settings.hooks).sort(), ['Notification', 'Stop', 'UserPromptSubmit']);
  assert.equal(path.dirname(server.settingsFile), directory);
  // 휠을 맞추는 터미널용 짝 파일: 같은 훅 + 휠 가속 끔. 기본 파일은 휠을 건드리지 않는다.
  assert.deepEqual(JSON.parse(fs.readFileSync(wheelSettingsFile(server.settingsFile), 'utf8')), { ...settings, wheelScrollAccelerationEnabled: false });
  assert.equal(Object.hasOwn(settings, 'wheelScrollAccelerationEnabled'), false);
  assert.deepEqual(claudeSettings('C:\\a b\\hook.ps1').hooks.Stop[0].hooks[0].command,
    'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:/a b/hook.ps1" claude-stop');
});

test('맞는 토큰·열린 터미널의 상태만 받는다', { skip: !windows && 'Windows 전용' }, async () => {
  const result = await runHook('claude-stop', server.env('pane-1'));
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), '', 'hook은 아무것도 출력하지 않는다');
  assert.ok(await until(() => received.length === 1));
  assert.deepEqual(received[0], ['pane-1', 'done', 'claude-stop', undefined, undefined]);

  await runHook('claude-prompt', { ...server.env('pane-1'), WORKBENCH_HOOK_TOKEN: 'wrong' });
  await runHook('claude-prompt', server.env('pane-closed'));
  await runHook('unknown-event', server.env('pane-1'));
  await new Promise(r => setTimeout(r, 800));
  assert.equal(received.length, 1, '틀린 토큰·닫힌 터미널·모르는 이벤트는 무시');
});

test('Codex notify처럼 JSON 인자가 더 붙어도 받는다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  await runHook('codex-turn', server.env('pane-1'), ['{"type":"agent-turn-complete","last-assistant-message":"done"}']);
  assert.ok(await until(() => received.length === 1));
  assert.deepEqual(received[0], ['pane-1', 'done', 'codex-turn', undefined, undefined]);
});

test('Codex notify의 thread-id는 UUID일 때만 작업 세션 ID로 넘긴다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const thread = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
  await runHook('codex-turn', server.env('pane-1'), [JSON.stringify({ type: 'agent-turn-complete', 'thread-id': thread })]);
  await runHook('codex-turn', server.env('pane-1'), [JSON.stringify({ type: 'agent-turn-complete', 'thread-id': '../../evil' })]);
  assert.ok(await until(() => received.length === 2));
  assert.deepEqual(received.map(entry => entry[3]), [thread, undefined]);
});

test('Codex가 대화 제목을 짓느라 돌린 보조 대화의 끝은 보내지 않는다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const thread = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', turn = (id, ask, answer) => [JSON.stringify({ type: 'agent-turn-complete', 'thread-id': id, 'input-messages': [ask], 'last-assistant-message': answer })];
  const title = 'Generate a concise, single-line task title of at most 36 characters.\n\nUser prompt:\n정렬을 고쳐 줘';
  await Promise.all([
    runHook('codex-turn', server.env('pane-1'), turn('0199a1b2-0000-7e5f-8a9b-0c1d2e3f4a5b', title, '{"title":"정렬 고치기"}')),
    // 사용자가 시킨 답이 우연히 같은 꼴이거나, 제목 요청을 그대로 인용한 때는 보낸다.
    runHook('codex-turn', server.env('pane-1'), turn(thread, '{"title"} 꼴로 답해 줘', '{"title":"답"}')),
    runHook('codex-turn', server.env('pane-1'), turn(thread, title, '제목은 직접 정하세요.'))
  ]);
  assert.ok(await until(() => received.length === 2));
  await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(received.map(entry => entry[3]), [thread, thread]);
});

test('앱 밖(환경 변수 없음)에서 불리면 조용히 끝난다', { skip: !windows && 'Windows 전용' }, async () => {
  const env = { ...process.env };
  delete env.WORKBENCH_HOOK_PIPE;
  const result = await new Promise(resolve => execFile(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, 'claude-stop'],
    { env, windowsHide: true }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout })));
  assert.deepEqual(result, { code: 0, stdout: '' });
});

test('실행 ID(HERMIT_RUN_ID)는 UUID일 때만 넘긴다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const run = '7f3c2a10-5b6d-4e8f-9a0b-1c2d3e4f5a6b';
  await runHook('claude-prompt', { ...server.env('pane-1'), HERMIT_RUN_ID: run });
  await runHook('claude-prompt', { ...server.env('pane-1'), HERMIT_RUN_ID: 'not-a-run' });
  assert.ok(await until(() => received.length === 2));
  assert.deepEqual(received.map(entry => entry[4]).sort(), [run, undefined].sort());
});

test('Claude hook의 stdin JSON에서 session_id를 읽고, stdin이 닫히지 않아도 막히지 않는다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const session = '5d8e7a6b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';
  const piped = execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, 'claude-stop'],
    { env: { ...process.env, ...server.env('pane-1') }, windowsHide: true, timeout: 20000 });
  piped.stdin.end(JSON.stringify({ session_id: session, hook_event_name: 'Stop' }));
  assert.ok(await until(() => received.length === 1, 8000));
  assert.equal(received[0][3], session);

  // stdin을 열어 둔 채로: 500ms 뒤 session 없이 보낸다.
  const started = Date.now();
  const open = execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, 'claude-stop'],
    { env: { ...process.env, ...server.env('pane-1') }, windowsHide: true, timeout: 20000 });
  assert.ok(await until(() => received.length === 2, 8000));
  assert.equal(received[1][3], undefined);
  assert.ok(Date.now() - started < 8000);
  open.stdin.end();
});

test('알림 메타(kind·detail)는 화이트리스트 값과 120자 문자열만 받는다', () => {
  assert.deepEqual(sanitizeNotificationMeta({ kind: 'permission', detail: 'Claude needs your permission to use Bash' }), {
    kind: 'permission',
    detail: 'Claude needs your permission to use Bash'
  });
  assert.deepEqual(sanitizeNotificationMeta({ kind: 'idle', detail: 'waiting' }), { kind: 'idle', detail: 'waiting' });
  assert.deepEqual(sanitizeNotificationMeta({ kind: 'other' }), { kind: 'other', detail: undefined });
  assert.deepEqual(sanitizeNotificationMeta({ kind: 'unknown' }), { kind: 'unknown', detail: undefined });
  assert.equal(sanitizeNotificationMeta({ kind: 'bogus', detail: 123 }), undefined);
  const longText = '가'.repeat(150);
  assert.equal(sanitizeNotificationMeta({ kind: 'permission', detail: longText }).detail.length, 120);
  assert.equal(sanitizeNotificationMeta({ detail: 'a\nb\tc' }).detail, 'a b c');
});

test('Claude notification 훅은 kind와 detail을 함께 넘긴다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const piped = execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, 'claude-notification'],
    { env: { ...process.env, ...server.env('pane-1') }, windowsHide: true, timeout: 20000 });
  piped.stdin.end(JSON.stringify({ notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));
  assert.ok(await until(() => received.length === 1, 8000));
  assert.equal(received[0][1], 'waiting');
  assert.equal(received[0][2], 'claude-notification');
  assert.deepEqual(received[0][5], { kind: 'permission', detail: 'Claude needs your permission to use Bash' });
});
