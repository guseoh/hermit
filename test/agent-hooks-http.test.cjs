// Claude의 훅을 HTTP로 받는 길(agent-hooks.cjs). 사건마다 powershell.exe를 띄우지 않는다. 열지 못하면 지금까지의 명령 훅으로 돈다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHookServer, wheelSettingsFile, statusSettingsFile, claudePayload } = require('../agent-hooks.cjs');

const SESSION = '5d8e7a6b-1c2d-4e3f-8a9b-0c1d2e3f4a5b', RUN = '7f3c2a10-5b6d-4e8f-9a0b-1c2d3e4f5a6b';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-http-hooks-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

async function open(t, extra = {}) {
  const directory = temp(t), received = [];
  const server = createHookServer({ directory, script: 'C:\\app\\agent-hook.ps1', isPane: id => id === 'pane-1', onEvent: (...args) => received.push(args), ...extra });
  t.after(() => server.close());
  return { directory, received, server, before: read(server.settingsFile), http: await server.ready };
}
// Claude가 하는 대로: 설정에 적힌 주소로, 헤더의 변수를 터미널의 환경 변수로 바꿔 보낸다.
function send(server, name, body, { env = {}, headers = {}, method = 'POST' } = {}) {
  const hook = read(server.settingsFile).hooks[name][0].hooks[0], vars = { ...server.env('pane-1'), ...env };
  const own = Object.fromEntries(Object.entries(hook.headers).map(([key, value]) => [key, value.replace(/\$(\w+)/g, (_, v) => hook.allowedEnvVars.includes(v) ? vars[v] ?? '' : '')]));
  return fetch(hook.url, { method, headers: { 'content-type': 'application/json', ...own, ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
}

test('열리면 Claude 설정이 이 PC만 여는 HTTP 훅으로 바뀌고, 명령 훅이 남지 않는다', async t => {
  const { server, before, http } = await open(t);
  assert.match(before.hooks.Stop[0].hooks[0].command, /agent-hook\.ps1" claude-stop$/, '열리기 전에 뜬 터미널은 명령 훅을 쓴다');
  assert.equal(http, true);
  for (const file of [server.settingsFile, wheelSettingsFile(server.settingsFile)]) {
    const settings = read(file);
    assert.deepEqual(Object.keys(settings.hooks).sort(), ['Notification', 'Stop', 'UserPromptSubmit']);
    assert.doesNotMatch(JSON.stringify(settings), /powershell|"command"/);
    for (const [group] of Object.values(settings.hooks)) assert.match(group.hooks[0].url, /^http:\/\/127\.0\.0\.1:\d+\/claude-(prompt|notification|stop)$/);
    assert.ok(!JSON.stringify(settings).includes(server.token), '토큰은 파일에 적지 않는다');
  }
  assert.equal(read(wheelSettingsFile(server.settingsFile)).wheelScrollAccelerationEnabled, false);
});

test('상태, 대화 번호, 실행 번호를 받고 빈 답을 준다', async t => {
  const { server, received } = await open(t);
  const answer = await send(server, 'UserPromptSubmit', { session_id: SESSION, prompt: '안녕' }, { env: { HERMIT_RUN_ID: RUN } });
  assert.equal(answer.status, 204);
  assert.equal(await answer.text(), '', '글을 돌려주면 Claude의 대화에 섞인다');
  await send(server, 'Stop', { session_id: '../../evil' }, { env: { HERMIT_RUN_ID: 'not-a-run' } });
  await send(server, 'Notification', { session_id: SESSION, notification_type: 'permission_prompt', message: 'Claude needs your\npermission to use Bash' });
  assert.deepEqual(received, [['pane-1', 'working', 'claude-prompt', SESSION, RUN], ['pane-1', 'done', 'claude-stop', undefined, undefined],
    ['pane-1', 'waiting', 'claude-notification', SESSION, undefined, { kind: 'permission', detail: 'Claude needs your permission to use Bash' }]]);
});

test('틀린 토큰, 닫힌 터미널, 모르는 사건, POST가 아닌 것은 받지 않는다', async t => {
  const { server, received } = await open(t), origin = new URL(read(server.settingsFile).hooks.Stop[0].hooks[0].url).origin;
  const headers = { authorization: 'Bearer ' + server.token, 'x-hermit-pane': 'pane-1' };
  assert.equal((await send(server, 'Stop', {}, { env: { WORKBENCH_HOOK_TOKEN: 'wrong' } })).status, 403);
  assert.equal((await send(server, 'Stop', {}, { env: { WORKBENCH_HOOK_TOKEN: '' } })).status, 403);
  assert.equal((await send(server, 'Stop', {}, { method: 'GET' })).status, 404);
  assert.equal((await fetch(origin + '/agy-stop', { method: 'POST', headers })).status, 404, 'HTTP로는 Claude의 사건만 받는다');
  assert.equal((await fetch(origin + '/nope', { method: 'POST', headers })).status, 404);
  await send(server, 'Stop', {}, { env: { WORKBENCH_PANE: 'pane-closed' } });
  assert.deepEqual(received, []);
});

test('거절한 알림은 터미널별 횟수와 시각만 알린다(HTTP와 파이프 모두)', async t => {
  const refused = [], { server, received } = await open(t, { onRefused: (...args) => refused.push(args) });
  await send(server, 'UserPromptSubmit', { session_id: SESSION, prompt: '비밀 요청' }, { env: { WORKBENCH_HOOK_TOKEN: 'wrong-token' } });
  await send(server, 'Stop', {}, { env: { WORKBENCH_HOOK_TOKEN: 'wrong-token', WORKBENCH_PANE: 'pane-closed' } });
  assert.equal(refused.length, 1, '닫힌 터미널은 세지 않는다');
  assert.deepEqual([refused[0][0], Object.keys(refused[0][1]), refused[0][1].count], ['pane-1', ['count', 'at'], 1]);
  assert.doesNotMatch(JSON.stringify(refused), /wrong-token|비밀/);
  await new Promise(done => setTimeout(done, 1050)); // 한 터미널은 1초에 한 번만 알린다
  await new Promise((done, fail) => { const socket = require('node:net').connect(server.env('pane-1').WORKBENCH_HOOK_PIPE.replace(/^(?!\\\\)/, '\\\\.\\pipe\\'), () => socket.end(JSON.stringify({ token: 'wrong-token', pane: 'pane-1', event: 'claude-stop' }) + '\n')); socket.on('close', done); socket.on('error', fail); });
  for (let i = 0; i < 50 && refused.length < 2; i++) await new Promise(done => setTimeout(done, 20));
  assert.equal(refused[1]?.[1].count, 2);
  assert.deepEqual(received, []);
});

test('요청 글이 아주 길어도 받고, 깨진 글이면 상태만 받는다', async t => {
  const { server, received } = await open(t);
  assert.equal((await send(server, 'UserPromptSubmit', { session_id: SESSION, prompt: '가'.repeat(400000) })).status, 204);
  assert.equal((await send(server, 'Stop', '{"session_id"')).status, 204);
  assert.deepEqual(received, [['pane-1', 'working', 'claude-prompt', SESSION, undefined], ['pane-1', 'done', 'claude-stop', undefined, undefined]]);
});

test('HTTP를 열지 못하면 명령 훅으로 돈다', async t => {
  const broken = () => Object.assign(new EventEmitter(), { listen() { process.nextTick(() => this.emit('error', new Error('EACCES'))); }, close() {}, closeAllConnections() {} });
  const { server, before, http } = await open(t, { createHttp: broken });
  assert.equal(http, false);
  assert.deepEqual(read(server.settingsFile), before);
  assert.match(before.hooks.Stop[0].hooks[0].command, /^powershell\.exe /);
});

test('상태줄을 쓰는 터미널의 설정에도 HTTP 훅을 넣고, 상태줄이 바뀌면 따라간다', async t => {
  const statusDir = temp(t), studio = path.join(statusDir, 'claude-settings.json'), line = command => ({ hooks: { Stop: [] }, statusLine: { type: 'command', command } });
  fs.writeFileSync(studio, JSON.stringify(line('node a')));
  const { server } = await open(t, { statusDir }), file = statusSettingsFile(server.settingsFile), plain = read(server.settingsFile);
  assert.deepEqual(read(file), { ...plain, statusLine: { type: 'command', command: 'node a' } });
  assert.deepEqual(read(wheelSettingsFile(file)), { ...read(file), wheelScrollAccelerationEnabled: false });
  fs.writeFileSync(studio, JSON.stringify(line('node b')));
  server.env('pane-1'); // 터미널을 열 때마다 맞춘다
  assert.equal(read(file).statusLine.command, 'node b');
});

test('지난번에 쓰던 포트가 적힌 상태줄 설정은 시작할 때 지운다', t => {
  const directory = temp(t), file = statusSettingsFile(path.join(directory, 'claude-hooks.json'));
  for (const stale of [file, wheelSettingsFile(file)]) fs.writeFileSync(stale, '{"hooks":{"Stop":[{"hooks":[{"type":"http","url":"http://127.0.0.1:1/claude-stop"}]}]}}');
  const server = createHookServer({ directory, script: 'x.ps1', isPane: () => true, onEvent() {} });
  t.after(() => server.close());
  for (const stale of [file, wheelSettingsFile(file)]) assert.equal(fs.existsSync(stale), false);
});

test('알림 종류는 agent-hook.ps1과 같게 가른다', () => {
  const kind = body => claudePayload('claude-notification', JSON.stringify(body)).kind;
  assert.deepEqual([{ notification_type: 'permission_prompt' }, { notification_type: 'idle_prompt' }, { notification_type: 'auth_success' }, { message: 'needs your permission' }, { message: 'Claude is waiting for your input' }, { message: '?' }, {}].map(kind),
    ['permission', 'idle', 'other', 'permission', 'idle', 'unknown', 'unknown']);
  assert.deepEqual(claudePayload('claude-stop', '{"message":"끝"}'), {}, '알림이 아니면 글을 읽지 않는다');
});
