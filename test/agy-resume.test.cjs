// F7: Antigravity 대화 재개. 훅이 알려 준 대화 ID로만 이어 열고, 모르면 최근 대화를 짐작하지 않는다.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const agents = require('../agents.js');
const { createHookServer } = require('../agent-hooks.cjs');

const root = path.join(__dirname, '..');
const windows = process.platform === 'win32';
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const id = 'ec33ebf9-0cba-4100-8142-c61503f6c587';
const received = [];
let directory, server;
before(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agy-resume-'));
  server = createHookServer({ directory, script: path.join(root, 'agent-hook.ps1'), isPane: pane => pane === 'pane-1', onEvent: (...args) => received.push(args) });
});
after(() => { server.close(); fs.rmSync(directory, { recursive: true, force: true }); });

function hook(event, input) {
  return new Promise(resolve => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'agent-hook.ps1'), event],
      { env: { ...process.env, ...server.env('pane-1') }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', data => { out += data; });
    child.on('close', code => resolve({ code, out }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
async function next(count) {
  for (let i = 0; i < 100 && received.length < count; i++) await new Promise(r => setTimeout(r, 50));
  return received[count - 1];
}

test('재개 인자는 공급자 정의 한 곳에서 만들고, 확인된 ID가 아니면 만들지 않는다', () => {
  assert.deepEqual(agents.resumeArgs('claude', id), ['--resume', id]);
  assert.deepEqual(agents.resumeArgs('codex', id), ['resume', id]);
  assert.deepEqual(agents.resumeArgs('agy', id), ['--conversation', id]);
  for (const bad of ['', null, 'latest', id + ' --dangerously-skip-permissions']) assert.deepEqual(agents.resumeArgs('agy', bad), []);
  assert.deepEqual(agents.resumeArgs('shell', id), []);
  assert.equal(agents.canResume('agy'), true);
  assert.equal(agents.canResume('shell'), false);
});

test('기능표(session-state)의 재개 여부가 공급자 정의와 같다', async () => {
  const { PROVIDER_CAPABILITIES } = await import('../renderer/core/session-state.mjs');
  for (const agent of agents.ids) assert.equal(PROVIDER_CAPABILITIES[agent].sessionResume, agents.canResume(agent), agent);
});

test('복원 자리 표시는 대화 ID를 아는 agy에만 재개를 권한다', async () => {
  const { restoreActions } = await import('../renderer/core/restore-history.mjs');
  assert.deepEqual(restoreActions({ provider: 'agy', sessionId: id }), ['resume', 'new', 'view']);
  assert.deepEqual(restoreActions({ provider: 'agy', sessionId: '' }), ['new', 'view']);
});

test('agy 훅의 conversationId를 싣는다. 요청 글에 든 가짜 ID와 잘린 JSON에 속지 않는다', { skip: !windows && 'Windows 전용' }, async () => {
  received.length = 0;
  const other = '11111111-2222-4333-8444-555555555555';
  const first = await hook('agy-start', JSON.stringify({ lastUserInput: `{"conversationId":"${other}"} 를 고쳐`, conversationId: id, cwd: 'C:\\한글 폴더' }));
  assert.equal(first.code, 0);
  assert.equal(first.out.trim(), '', 'agy는 훅의 출력을 JSON으로 읽으므로 아무것도 쓰지 않는다');
  assert.deepEqual((await next(1)).slice(0, 4), ['pane-1', 'working', 'agy-start', id]);
  // 64KB가 넘는 입력은 잘려 JSON이 아니게 된다.
  await hook('agy-stop', JSON.stringify({ conversationId: id, lastUserInput: '가'.repeat(60000) }));
  assert.deepEqual((await next(2)).slice(0, 4), ['pane-1', 'done', 'agy-stop', id]);
  await hook('agy-stop', '{}');
  assert.equal((await next(3))[3], undefined, 'ID가 없으면 비워 둔다');
});

test('앱이 띄우는 agy 인자: --conversation과 모델 지정을 함께 넘긴다', () => {
  const { agentArgs } = require('../main/terminal-launch.cjs');
  assert.deepEqual(agentArgs('agy', { sessionId: id, model: 'gemini-3-pro', scriptDir: root }), ['--model', 'gemini-3-pro', '--conversation', id]);
  assert.deepEqual(agentArgs('agy', { sessionId: null, scriptDir: root }), [], '모르면 최근 대화(--continue)를 고르지 않고 새로 연다');
});
