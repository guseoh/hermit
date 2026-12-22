// 터미널에서 직접 돌리는 에이전트(TUI)의 상태를 받는다. Orca처럼 작업 목록의 상태 점과 알림이 TUI에서도 동작하게 한다.
//  - 앱 시작 때 이름 있는 파이프를 열고, 앱이 띄운 에이전트 터미널에만 파이프 이름·일회용 토큰·터미널 ID를 환경 변수로 준다.
//  - Claude Code는 --settings로 hooks(UserPromptSubmit·Notification·Stop)를, Codex는 -c notify=[...]를 넣는다.
//    둘 다 작업 폴더의 설정 파일은 건드리지 않는다.
//  - hook은 agent-hook.ps1을 실행해 {token, pane, event, run?, session?} 한 줄을 보낸다. 토큰과 터미널 ID가 맞을 때만 받는다.
//    run은 prompt.ps1이 실행마다 정한 실행 ID(HERMIT_RUN_ID), session은 에이전트의 대화 ID다.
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

function claudeSettings(script) {
  const hook = event => [{ hooks: [{ type: 'command', command: hookCommand(script, event), timeout: 10 }] }];
  return { hooks: { UserPromptSubmit: hook('claude-prompt'), Notification: hook('claude-notification'), Stop: hook('claude-stop') } };
}

const wheelSettingsFile = file => file.replace(/\.json$/, '-wheel.json');

// isPane(id): 지금 열려 있는 터미널인지, onEvent(paneId, state, event, session, run): 받은 상태를 넘길 곳
function createHookServer({ directory, script, isPane, onEvent }) {
  const token = randomBytes(24).toString('hex');
  const name = 'agent-workbench-' + process.pid + '-' + randomBytes(6).toString('hex');
  const pipe = '\\\\.\\pipe\\' + name;
  fs.mkdirSync(directory, { recursive: true });
  const settingsFile = path.join(directory, 'claude-hooks.json');
  fs.writeFileSync(settingsFile, JSON.stringify(claudeSettings(script), null, 1));
  // 휠을 맞추는 터미널(HERMIT_AGENT_WHEEL=hermit)용: 같은 훅 + 휠 가속 끔. prompt.ps1이 이름(-wheel)으로 찾는다.
  // Claude의 휠 가속은 빠르게 10칸을 굴리면 120줄 넘게 뛴다(끄면 칸마다 약 3줄).
  fs.writeFileSync(wheelSettingsFile(settingsFile), JSON.stringify({ ...claudeSettings(script), wheelScrollAccelerationEnabled: false }, null, 1));
  const expected = Buffer.from(token);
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
    const given = Buffer.from(String(message?.token ?? ''));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return;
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
  return {
    pipe, name, token, settingsFile,
    env: paneId => ({ WORKBENCH_HOOK_PIPE: name, WORKBENCH_HOOK_TOKEN: token, WORKBENCH_PANE: paneId }),
    close: () => server.close()
  };
}

module.exports = { createHookServer, claudeSettings, wheelSettingsFile, agyHooksBundle, hookCommand, events, notificationKinds, sanitizeNotificationMeta };
