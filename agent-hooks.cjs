// 터미널에서 직접 돌리는 에이전트(TUI)의 상태를 받는다. Orca처럼 작업 목록의 상태 점과 알림이 TUI에서도 동작하게 한다.
//  - 앱 시작 때 이름 있는 파이프를 열고, 앱이 띄운 에이전트 터미널에만 파이프 이름·일회용 토큰·터미널 ID를 환경 변수로 준다.
//  - Claude Code는 --settings로 hooks(UserPromptSubmit·Notification·Stop)를, Codex는 -c notify=[...]를 넣는다.
//    둘 다 작업 폴더의 설정 파일은 건드리지 않는다.
//  - Claude의 훅은 HTTP로 받는다. 127.0.0.1만 열고, 토큰은 파일이 아니라 터미널의 환경 변수에서 헤더로 온다.
//    HTTP를 열지 못하면 아래의 명령 훅을 그대로 쓴다. Codex와 agy는 늘 명령 훅이다.
//  - 명령 훅은 agent-hook.ps1을 실행해 {token, pane, event, run?, session?} 한 줄을 보낸다. 토큰과 터미널 ID가 맞을 때만 받는다.
//    run은 prompt.ps1이 실행마다 정한 실행 ID(HERMIT_RUN_ID), session은 에이전트의 대화 ID다.
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');

const events = new Map([
  ['claude-prompt', 'working'], ['claude-notification', 'waiting'], ['claude-stop', 'done'], ['codex-turn', 'done'],
  ['agy-start', 'working'], ['agy-stop', 'done'], ['agy-error', 'failed'], ['agy-quota', 'failed']
]);

function agyHooksBundle(script) {
  const hook = event => [{ type: 'command', command: hookCommand(script, event), timeout: 10 }];
  return {
    PreInvocation: hook('agy-start'),
    Stop: hook('agy-stop')
  };
}

const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Claude 알림 종류 화이트리스트(agent-hook.ps1에서 판정한 값만 받는다).
const notificationKinds = new Set(['permission', 'idle', 'other', 'unknown']);

function sanitizeNotificationMeta(message) {
  const kind = typeof message?.kind === 'string' && notificationKinds.has(message.kind) ? message.kind : undefined;
  let detail;
  if (typeof message?.detail === 'string') {
    const cleaned = message.detail.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 120);
    if (cleaned) detail = cleaned;
  }
  return kind || detail ? { kind, detail } : undefined;
}

function hookCommand(script, event) {
  return 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + script.replace(/\\/g, '/') + '" ' + event;
}

const httpHook = (port, event) => ({ type: 'http', url: 'http://127.0.0.1:' + port + '/' + event, timeout: 10,
  headers: { Authorization: 'Bearer $WORKBENCH_HOOK_TOKEN', 'X-Hermit-Pane': '$WORKBENCH_PANE', 'X-Hermit-Run': '$HERMIT_RUN_ID' },
  allowedEnvVars: ['WORKBENCH_HOOK_TOKEN', 'WORKBENCH_PANE', 'HERMIT_RUN_ID'] });

// port가 있으면 HTTP 훅, 없으면 명령 훅.
function claudeSettings(script, port = null) {
  const hook = event => [{ hooks: [port ? httpHook(port, event) : { type: 'command', command: hookCommand(script, event), timeout: 10 }] }];
  return { hooks: { UserPromptSubmit: hook('claude-prompt'), Notification: hook('claude-notification'), Stop: hook('claude-stop') } };
}

const wheelSettingsFile = file => file.replace(/\.json$/, '-wheel.json');
// 상태줄(Status Studio)을 쓰는 터미널용. HTTP가 열렸을 때만 있다. 포트가 앱과 실행 서비스마다 달라 상태줄 폴더의 파일을 함께 쓸 수 없다.
const statusSettingsFile = file => file.replace(/\.json$/, '-status.json');

// Claude가 보낸 글에서 대화 ID와 알림 종류만 꺼낸다. 명령 훅에서는 agent-hook.ps1이 같은 일을 한다.
// 요청 글이 길어 잘렸어도 읽도록 대화 ID는 키로 찾는다(글 안의 따옴표는 \"라서 걸리지 않는다).
function claudePayload(event, raw) {
  const out = {}, session = /"session_id"\s*:\s*"([0-9a-f-]{36})"/i.exec(raw)?.[1];
  if (session) out.session = session;
  if (event !== 'claude-notification') return out;
  let body;
  try { body = JSON.parse(raw); } catch { return out; }
  const type = String(body?.notification_type ?? '').trim(), text = String(body?.message ?? '').trim();
  if (type) out.kind = { permission_prompt: 'permission', idle_prompt: 'idle' }[type] ?? 'other';
  else out.kind = /permission/i.test(text) ? 'permission' : /waiting for your input/i.test(text) ? 'idle' : 'unknown';
  if (text) out.detail = text.replace(/[\r\n\t]+/g, ' ');
  return out;
}

// isPane(id): 지금 열려 있는 터미널인지, onEvent(paneId, state, event, session, run): 받은 상태를 넘길 곳
// statusDir: 상태줄 설정이 있는 폴더(없으면 상태줄용 파일을 만들지 않는다)
function createHookServer({ directory, script, isPane, onEvent, onRefused = () => {}, statusDir = null, createHttp = http.createServer }) {
  const token = randomBytes(24).toString('hex');
  const name = 'agent-workbench-' + process.pid + '-' + randomBytes(6).toString('hex');
  const pipe = '\\\\.\\pipe\\' + name;
  fs.mkdirSync(directory, { recursive: true });
  const settingsFile = path.join(directory, 'claude-hooks.json');
  // 휠을 맞추는 터미널(HERMIT_AGENT_WHEEL=hermit)용: 같은 훅 + 휠 가속 끔. prompt.ps1이 이름(-wheel)으로 찾는다.
  // Claude의 휠 가속은 빠르게 10칸을 굴리면 120줄 넘게 뛴다(끄면 칸마다 약 3줄).
  const write = (file, settings) => {
    fs.writeFileSync(file, JSON.stringify(settings, null, 1));
    fs.writeFileSync(wheelSettingsFile(file), JSON.stringify({ ...settings, wheelScrollAccelerationEnabled: false }, null, 1));
  };
  write(settingsFile, claudeSettings(script));
  // 지난번 실행의 포트가 적힌 파일을 새 터미널이 쓰지 않게 한다.
  const statusFile = statusSettingsFile(settingsFile);
  for (const file of [statusFile, wheelSettingsFile(statusFile)]) fs.rmSync(file, { force: true });
  let port = null, statusLine = null;
  // 상태줄 명령은 설정에서 바뀔 수 있어 터미널을 열 때마다 맞춘다.
  function syncStatus() {
    if (!port || !statusDir) return;
    try {
      const line = JSON.parse(fs.readFileSync(path.join(statusDir, 'claude-settings.json'), 'utf8')).statusLine, text = JSON.stringify(line);
      if (!line || text === statusLine) return;
      write(statusFile, { ...claudeSettings(script, port), statusLine: line });
      statusLine = text;
    } catch {} // 상태줄 설정이 없으면 이 파일 없이 돈다
  }
  const expected = Buffer.from(token);
  const known = value => { const given = Buffer.from(String(value ?? '')); return given.length === expected.length && timingSafeEqual(given, expected); };
  // 토큰이 달라 거절한 알림. 터미널마다 횟수와 마지막 시각만 센다. 토큰과 내용은 남기지 않는다.
  const refusals = new Map();
  function refuse(pane) {
    if (typeof pane !== 'string' || !isPane(pane)) return;
    const seen = refusals.get(pane) ?? { count: 0, at: 0, told: 0 }, now = Date.now();
    refusals.set(pane, seen);
    seen.count++;
    seen.at = now;
    if (now - seen.told < 1000) return;
    seen.told = now;
    onRefused(pane, { count: seen.count, at: now });
  }
  const server = net.createServer(socket => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(3000, () => socket.destroy());
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 4096) return socket.destroy();
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        handle(line);
      }
    });
    socket.on('end', () => { if (buffer.trim()) handle(buffer.trim()); });
    socket.on('error', () => {});
  });
  function handle(line) {
    let message;
    try { message = JSON.parse(line.replace(/^﻿/, '')); } catch { return; }
    if (known(message?.token)) accept(message); else refuse(message?.pane);
  }
  function accept(message) {
    const state = events.get(message.event);
    if (!state || typeof message.pane !== 'string' || !isPane(message.pane)) return;
    // 대화 ID(Codex thread ID, Claude session_id)와 실행 ID는 UUID일 때만 넘긴다.
    const session = typeof message.session === 'string' && sessionPattern.test(message.session) ? message.session : undefined;
    const run = typeof message.run === 'string' && sessionPattern.test(message.run) ? message.run : undefined;
    const meta = sanitizeNotificationMeta(message);
    if (meta) onEvent(message.pane, state, message.event, session, run, meta);
    else onEvent(message.pane, state, message.event, session, run);
  }
  server.on('error', () => {});
  server.listen(pipe);
  // 답은 늘 비운다. 글을 돌려주면 Claude의 대화에 섞인다.
  const web = createHttp((request, response) => {
    const reply = code => { response.writeHead(code, { Connection: 'close' }); response.end(); };
    const event = String(request.url).slice(1);
    if (request.method !== 'POST' || !event.startsWith('claude-') || !events.has(event)) { request.resume(); return reply(404); }
    if (!known(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1])) { request.resume(); refuse(request.headers['x-hermit-pane']); return reply(403); }
    const chunks = [];
    let size = 0;
    request.on('data', chunk => { if (size < 65536) chunks.push(chunk); size += chunk.length; }); // 긴 요청 글은 앞부분만 둔다
    request.on('error', () => {});
    request.on('end', () => {
      reply(204);
      accept({ ...claudePayload(event, Buffer.concat(chunks).toString('utf8')), pane: request.headers['x-hermit-pane'], run: request.headers['x-hermit-run'], event });
    });
  });
  // HTTP가 열렸는지. 열리기 전에 뜬 터미널과 열지 못한 앱은 명령 훅을 쓴다.
  const ready = new Promise(resolve => {
    web.on('error', () => resolve(false));
    web.listen(0, '127.0.0.1', () => {
      port = /** @type {import("node:net").AddressInfo} */ (web.address()).port;
      try { write(settingsFile, claudeSettings(script, port)); } catch { port = null; return resolve(false); }
      syncStatus();
      resolve(true);
    });
  });
  return {
    pipe, name, token, settingsFile, ready,
    env: paneId => { syncStatus(); return { WORKBENCH_HOOK_PIPE: name, WORKBENCH_HOOK_TOKEN: token, WORKBENCH_PANE: paneId }; },
    close: () => { server.close(); web.close(); web.closeAllConnections(); }
  };
}

module.exports = { createHookServer, claudeSettings, claudePayload, wheelSettingsFile, statusSettingsFile, agyHooksBundle, hookCommand, events, notificationKinds, sanitizeNotificationMeta };
