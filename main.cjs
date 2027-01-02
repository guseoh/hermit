const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme, shell, powerSaveBlocker, Notification, Tray, Menu, powerMonitor } = require('electron');
const { script } = require('./paths.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const pty = require('node-pty');
const { openPty } = require('./main/pty-start.cjs');

const agents = require('./agents.js');
const { isModelId } = require('./renderer/core/model-id.cjs');
const { randomUUID } = require('node:crypto');
const terminalLaunch = require('./main/terminal-launch.cjs');
const { directTarget } = require('./main/cli-executable.cjs');
const { probe, useProbeCache, serverCommand, codexCommand, claudeAuthStatus } = require('./agent.cjs');
const attachments = require('./main/attachments.cjs');
// 앱 로그(userData/logs/hermit.log). 폴더는 처음 쓸 때 정해진다(시험 프로필은 아래에서 userData를 바꾼다).
let appLogValue = null;
const appLog = () => (appLogValue ??= require('./main/app-log.cjs').createAppLog({ directory: path.join(app.getPath('userData'), 'logs'), home: app.getPath('home') }));
// 기본 동작(오류 창)은 그대로 두고 기록만 한다.
process.on('uncaughtExceptionMonitor', error => appLog().error('main', error));
process.on('unhandledRejection', reason => { console.warn('[main] unhandledRejection', reason); appLog().error('main-rejection', reason); });
const files = require('./main/files.cjs');
const reviewNotes = require('./review-notes.js');
const editors = require('./main/editors.cjs');
const shells = require('./main/shells.cjs');
const windowChrome = require('./main/ipc/window-chrome.cjs');
const sessionHelpers = require('./main/ipc/sessions.cjs');
const attachmentDirectory = () => path.join(app.getPath('userData'), 'attachments');
const { CodexHost } = require('./codex-host.cjs');
const changes = require('./changes.cjs');
const commitMessage = require('./commit-message.cjs');
const checkpoints = require('./checkpoints.cjs');
const { createHookServer } = require('./agent-hooks.cjs');
const { createRunStore } = require('./main/runs.cjs');
const { launchValues } = require('./main/launch-values.cjs');
const { capabilities: agentCapabilities } = require('./main/agent-diagnose.cjs');
const { EventEmitter } = require('node:events');
const sessionBus = new EventEmitter();
let agentHooks = null;
// T22 실행 서비스(main/service). 켜면 새 터미널의 PTY를 사용자별 서비스가 가진다(창을 닫아도 실행 유지).
// 기본은 꺼짐(G4 전까지). HERMIT_SERVICE=1이거나 데이터 폴더의 service-settings.json이 { enabled: true }일 때만 켠다.
let serviceHost = null;
const remoteTerminals = new Map();
// 앱 밖 `hermit` 명령의 상태 파이프(main/status-pipe.cjs)와 렌더러가 보낸 목록·제어 허용 설정.
let statusServer = null;
// U6-C: 리드 대화별 능력 토큰(메모리에만). 상태 파이프가 message.cap을 이 표로 확인한다.
const capTokens = require('./main/cap-tokens.cjs').createCapTokens();
let statusView = null;
// T24: 외부 제어 값은 userData/control.json이 기준이다(창·실행 서비스·CLI가 같은 파일을 읽음). 창 localStorage 값은 처음 한 번만 옮긴다.
let controlStoreValue = null;
const controlStore = () => (controlStoreValue ??= require('./main/control-store.cjs').createControlStore(app.getPath('userData')));
// 터미널별 외부 제어 규칙(렌더러의 터미널 메뉴): 터미널 ID → 'allow' | 'deny'.
let statusPaneRules = new Map();
// 실행 기록(main/runs.cjs). 훅·터미널 마커의 이벤트를 여기서 정상화하고, 렌더러에는 run-update로 결과만 보낸다.
let runs = null;
// 훅이 알린 상태 → 실행 이벤트 종류
const hookKinds = { working: 'turn-start', waiting: 'turn-wait', done: 'turn-done', failed: 'turn-fail' };
// 터미널 에이전트(TUI) 상태 알림 하나를 실행 기록에 반영한다. 이 창의 훅 파이프와 실행 서비스의 훅이 같은 길을 쓴다.
function onAgentHook(paneId, state, event, session, run, meta) {
  if (!runs) return;
  const isIdle = event === 'claude-notification' && meta?.kind === 'idle';
  const kind = isIdle ? 'turn-idle' : hookKinds[state];
  runs.report({
    kind, paneId, runId: run, session, event, source: 'hook', agent: String(event).split('-')[0],
    ...(meta?.kind && !isIdle ? { waitKind: meta.kind } : {}),
    ...(meta?.detail && !isIdle ? { waitDetail: meta.detail } : {})
  });
  sessionBus.emit('refresh', paneId);
}
const onHookRefused = (paneId, { count, at }) => window?.webContents.send('hook-refused', { paneId, count, at });
// 대화 연결(main/links): 서비스가 있으면 서비스에서, 없으면 이 창에서 돈다. 처음 쓸 때까지 아무것도 띄우지 않는다.
const talk = require('./main/links/route.cjs').createLinkRoute({
  createLocal: ({ emit }) => require('./main/links/build.cjs').buildLinks({ emit, probe, shellExe, agents: name => require('./main/provider-host.cjs').providerHostFor(app).agent(name) }),
  service: () => serviceHost?.usable() ? serviceHost : null,
  emit: data => {
    window?.webContents.send('talk-event', data);
    if (data.events?.some(event => ['usage', 'idle', 'done'].includes(event.type))) sessionBus.emit('refresh', data.id);
  }
});
const serviceSettingsFile = () => path.join(app.getPath('userData'), 'service-settings.json');
function serviceEnabled() {
  if (process.env.HERMIT_SERVICE === '1') return true;
  if (process.env.HERMIT_SERVICE === '0') return false;
  try { return JSON.parse(require('node:fs').readFileSync(serviceSettingsFile(), 'utf8'))?.enabled === true; } catch { return false; }
}
function writeServiceSettings(value) {
  require('node:fs').writeFileSync(serviceSettingsFile(), JSON.stringify(value));
}
function startServiceHost() {
  if (serviceHost) return serviceHost;
  const { createServiceHost } = require('./main/service/host.cjs');
  serviceHost = createServiceHost({
    root: app.getPath('userData'), appDir: __dirname, execPath: process.execPath, appVersion: app.getVersion(),
    onOutput: (id, text) => remoteTerminals.get(id)?.data(text),
    onExit: (id, info) => remoteTerminals.get(id)?.exit(info),
    onProgram: data => runs?.signal(data.id, data),
    onHookRefused: data => onHookRefused(data.pane, data),
    onHook: data => onAgentHook(data.pane, data.state, data.event, data.session ?? undefined, data.run ?? undefined, data.meta ?? undefined),
    onChat: payload => {
      window?.webContents.send('chat-event', payload);
      if (payload?.type === 'done' && payload.chatId) sessionBus.emit('refresh', payload.chatId);
    },
    onLink: data => talk.receive(data),
    onLinkLost: () => talk.lost(),
    onWarning: data => window?.webContents.send('service-warning', data),
    // T24: CLI·MCP가 서비스에 연 터미널을 이 창의 탭으로 받아들인다.
    onSpawn: data => window?.webContents.send('service-adopt', { id: data.id, cwd: data.cwd, meta: data.meta, pid: data.pid }),
    onState: data => {
      window?.webContents.send('service-state', { state: data.state, mismatch: data.mismatch ?? null });
      // T23: 이전 서비스가 정리하지 못하고 끝났으면(장애·재부팅) 끝난 실행을 알리고 목록을 비운다. 자동 재실행은 없다.
      if (data.state === 'connected' && data.hello?.recovered > 0) {
        // §5.6: 시작 때 남긴 Git 증거와 지금이 다르면 changed=true(결과 미확인 · 변경 대조 필요), 읽지 못했으면 'unknown'.
        const evidence = require('./main/service/evidence.cjs');
        serviceHost.recovered(true).then(async list => {
          await Promise.all(list.filter(item => item.kind === 'pty' && item.evidence).map(async item => { item.changed = evidence.changed(item.evidence, await evidence.capture(item.cwd)); }));
          if (list.length) window?.webContents.send('service-recovered', list);
        }).catch(() => {});
      }
    },
    log: line => { console.warn('[service] ' + line); appLog().warn('service', line); }
  });
  serviceHost.start().catch(error => { console.warn('[service] start ' + (error.code ?? error.message)); appLog().error('service-start', error); });
  updateTray();
  return serviceHost;
}
// 렌더러가 터미널 마커로 알릴 수 있는 이벤트(턴 시작은 Codex 입력 추정용)
// turn-idle: Claude가 Esc(승인 거절·턴 중단) 뒤 Stop 훅 없이 멈춘 것을 화면으로 확인했을 때(B12).
const rendererRunKinds = new Set(['run-start', 'run-end', 'run-missing', 'turn-start', 'turn-idle']);
const { createGitWatcher } = require('./git-watch.cjs');
const gitWatcher = createGitWatcher(changes.repositoryPaths, root => window?.webContents.send('git-changed', root));
const generatingMessages = new Set();
// 에이전트 CLI 확인(agent-probe.ps1)은 몇 초씩 걸려서, AI 커밋 메시지용으로는 한 번 찾은 결과를 다시 쓴다.
const agentCache = new Map();
async function findAgent(provider, cwd) {
  if (agentCache.has(provider)) return agentCache.get(provider);
  let installed;
  try { installed = await probe(shellExe, provider, cwd); }
  catch { throw new Error('에이전트 CLI를 확인하는 데 시간이 너무 걸렸습니다. 잠시 뒤 다시 시도하세요.'); }
  if (installed) agentCache.set(provider, installed);
  return installed;
}
const state = require('./state.cjs');
const resourceSnapshot = require('./resources.cjs');
const { runtime: executionRuntime } = require('./main/execution-runtime.cjs');
const sessions = new Map();
const sessionTails = new Map();
const sessionModes = new Map();
const terminalReplay = require('./main/terminal-replay.cjs');
const { createProgramStatus } = require('./main/program-status.cjs');
function appendSessionTail(id, chunk) {
  if (!chunk) return;
  sessionTails.get(id)?.append(chunk);
  let modes = sessionModes.get(id);
  if (!modes) sessionModes.set(id, modes = terminalReplay.createModes());
  terminalReplay.trackModes(modes, chunk);
}
// 화면이 죽었거나 다시 불러오는 중이라 어느 탭에도 붙어 있지 않은 터미널. 출력은 sessionTails에만 쌓고, 화면이 다시 뜨면
// service-live·service-attach(실행 서비스와 같은 길)로 붙는다. PTY와 그 안의 에이전트는 계속 돈다.
const detachedTerminals = new Set();
function detachTerminals() { closeGrace.flush(); for (const id of sessions.keys()) detachedTerminals.add(id); }
function sendTerminal(channel, id, ...args) { if (!detachedTerminals.has(id)) window?.webContents.send(channel, id, ...args); }
function readSessionTail(id, lines = 25) {
  const raw = sessionTails.get(id)?.read() ?? '';
  if (!raw) return '';
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').slice(-Math.max(1, lines)).join('\n');
}
// PTY 출력 펌프(main/pty-pump.cjs): 묶어 보내기와 흐름 제어. HERMIT_PTY_PUMP=0이면 예전처럼 조각마다 보낸다(비교용).
const ptyPump = process.env.HERMIT_PTY_PUMP === '0' ? null
  : require('./main/pty-pump.cjs').createPtyPump({
    // 키 에코처럼 조용하다 온 작은 출력은 기다리지 않고 바로 보낸다(HERMIT_PTY_LEADING=0이면 예전처럼 모두 묶는다).
    leadingBytes: process.env.HERMIT_PTY_LEADING === '0' ? 0 : 1024,
    // 떼어 둔 터미널은 그릴 화면이 없으니 바로 다 그린 것으로 친다(흐름 제어가 PTY를 멈추지 않게).
    send: (id, data) => { if (detachedTerminals.has(id)) ptyPump.ack(id, data.length); else sendTerminal('terminal-data', id, data); }
  });
const agentSessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
let sleepMode = 'off';
let sleepBlocker;

function updateSleepBlocker() {
  const active = !!window && (sleepMode === 'always' || (sleepMode === 'terminal' && sessions.size > 0));
  if (active && sleepBlocker === undefined) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!active && sleepBlocker !== undefined) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = undefined;
  }
  const state = { mode: sleepMode, active: sleepBlocker !== undefined };
  window?.webContents.send('sleep-state', state);
  return state;
}

let window;
const shellExe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function trusted(event) {
  return event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame;
}

function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('Unexpected request source.');
    return action(...args);
  });
}

// 상태 파일: 시작할 때와 창을 닫을 때는 렌더러가 기다려야 하므로 동기 IPC를 쓴다.
const stateFile = () => path.join(app.getPath('userData'), 'workbench-state.json');
ipcMain.on('state-read', event => {
  try { event.returnValue = trusted(event) ? state.read(stateFile()) : null; }
  catch (error) { appLog().error('state-read', error); event.returnValue = null; }
});
ipcMain.on('state-flush', (event, values) => {
  try { event.returnValue = trusted(event) ? state.write(stateFile(), values) : false; }
  catch (error) { appLog().error('state-flush', error); event.returnValue = false; }
});

// C1 스크롤백 보존: 창을 닫을 때는 끝까지 써야 하므로 동기 IPC다. 평소 저장(2분마다·창을 가릴 때)은 화면을 멈추지 않게 비동기로 받는다.
const scrollbackStore = require('./main/scrollback-store.cjs');
const scrollbackDirectory = () => path.join(app.getPath('userData'), 'scrollback');
ipcMain.on('scrollback-save', (event, entries, keep) => {
  try { event.returnValue = trusted(event) ? scrollbackStore.save(scrollbackDirectory(), entries, { keep }) : 0; }
  catch (error) { appLog().error('scrollback-save', error); event.returnValue = 0; }
});
handle('scrollback-save-later', (entries, keep) => scrollbackStore.save(scrollbackDirectory(), entries, { keep }));
handle('scrollback-load', id => scrollbackStore.load(scrollbackDirectory(), id));

// T03 작업 큐 권위 기록: 커밋마다 동기 IPC로 받아 임시 파일 → fsync → 교체가 끝난 뒤에만 성공을 돌려준다.
let queueStore = null;
const queueStoreFor = () => (queueStore ??= require('./main/queue-store.cjs').createQueueStore(path.join(app.getPath('userData'), 'runs', 'handoffs-v2.json')));
ipcMain.on('queue-load', event => {
  try { event.returnValue = trusted(event) ? queueStoreFor().load() : { ok: false, error: 'untrusted' }; }
  catch (error) { appLog().error('queue-load', error); event.returnValue = { ok: false, error: 'read-failed' }; }
});
ipcMain.on('queue-save', (event, state, expectedRevision) => {
  try { event.returnValue = trusted(event) ? queueStoreFor().save(state, expectedRevision ?? null) : { ok: false, error: 'untrusted' }; }
  catch (error) { appLog().error('queue-save', error); event.returnValue = { ok: false, error: 'write-failed' }; }
});
handle('scrollback-list', () => scrollbackStore.list(scrollbackDirectory()));

function releaseTerminal(id,session,state,exitCode) {
  if (sessions.get(id)!==session) return;
  sessions.delete(id);
  capTokens.removePane(id);
  ptyPump?.detach(id);
  sessionTails.delete(id);
  sessionModes.delete(id);
  detachedTerminals.delete(id);
  updateSleepBlocker();
  // 셸 없이 띄운 에이전트는 이 프로세스가 곧 실행이다. 창을 닫은 것이 아니면 CLI가 끝난 것으로 적는다.
  if (session.info?.meta?.direct && state!=='cancelled' && Number.isInteger(exitCode)) runs?.report({kind:'run-end',paneId:id,runId:session.info.meta.direct,exitCode});
  runs?.endPane(id,exitCode);
  session.lease.finish(state);
}

function close(id) {
  sessions.get(id)?.lease.dispose();
}
const closeGrace = require('./main/close-grace.cjs').createCloseGrace({ close, alive: id => sessions.has(id) });
// 닫고, 프로세스가 끝난 것까지 확인한다(터미널의 대화를 채팅이 이어받을 때). 5초 안에 확인하지 못하면 false.
async function closeConfirmed(id) {
  const session = sessions.get(id);
  close(id);
  for (let left = 100; left > 0 && session && sessions.get(id) === session; left--) await new Promise(resolve => setTimeout(resolve, 50));
  return !session || sessions.get(id) !== session;
}

// Windows 알림(토스트)은 앱 사용자 모델 ID가 있어야 개발 실행(electron.exe)에서도 뜬다.
// 개발 실행은 다른 ID를 쓴다. 같은 ID면 작업 표시줄이 설치본과 개발 실행을 한 앱으로 묶어, 고정한 Hermit이
// Electron 아이콘·이름으로 바뀌고 누르면 앱 경로 없는 electron.exe(기본 Electron 창)가 뜬다.
// 설치본 ID는 package.json의 appId와 같아야 하므로 바꾸지 않는다.
const appUserModelId = app.isPackaged ? 'com.guseoh.agent-workbench' : 'com.guseoh.agent-workbench.dev';
if (process.platform === 'win32') app.setAppUserModelId(appUserModelId);

// 창이 포커스되어 있지 않을 때만 알림을 띄운다. 누르면 창을 앞으로 가져오고 해당 작업을 연다.
const notifications = new Set();
const notified = new Set();
function notify({ title, body, taskId, eventKey, paneId } = {}) {
  if (typeof title !== 'string' || !title.trim() || title.length > 200 || typeof body !== 'string' || body.length > 1000 ||
      (taskId !== undefined && (typeof taskId !== 'string' || !/^[0-9a-f-]{36}$/i.test(taskId))) ||
      (paneId !== undefined && (typeof paneId !== 'string' || !/^[\w-]{1,100}$/.test(paneId)))) {
    throw new Error('잘못된 알림입니다.');
  }
  if (typeof eventKey === 'string' && eventKey.length <= 256) {
    if (notified.has(eventKey)) return true;
    notified.add(eventKey);
    if (notified.size > 500) notified.delete(notified.values().next().value);
  }
  // 최소화하거나 트레이로 숨긴 창은 보고 있지 않은 것이다. Windows에서 Electron은 최소화 뒤에도 isFocused()가 true로 남는다(G2 U1).
  const looking = window && window.isFocused() && window.isVisible() && !window.isMinimized();
  if (!window || looking || !Notification.isSupported()) return false;
  const notice = new Notification({ title, body, icon: path.join(__dirname, 'assets', 'hermit.ico') });
  notifications.add(notice);
  const forget = () => notifications.delete(notice);
  notice.on('click', () => {
    forget();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    // T05: 토스트·이력과 같은 사건 ID를 돌려 보내 렌더러가 그 항목을 읽음으로 바꾸고 대상(작업·터미널)으로 간다.
    if (taskId || paneId || eventKey) window.webContents.send('notification-open', taskId ?? null, typeof eventKey === 'string' ? eventKey : null, paneId ?? null);
  });
  notice.on('close', forget);
  notice.on('failed', forget);
  notice.show();
  return true;
}

let codexExecutable = null;
const codexRateLimitListeners = new Set();
const codexHost = new CodexHost({
  home: require('node:os').homedir(),
  clientInfo: { name: 'powershell_workbench', title: 'Hermit', version: app.getVersion() },
  start: async () => {
    const installed = codexExecutable ? { file: codexExecutable } : await probe(shellExe, 'codex', require('node:os').homedir());
    if (!installed) throw new Error('Codex CLI를 찾지 못했습니다.');
    return serverCommand(shellExe, installed.file);
  },
  // 한도 갱신 알림은 하단 상태바로 바로 보낸다.
  broadcast: event => {
    window?.webContents.send('codex-rate-limits', event.params);
    for (const listener of codexRateLimitListeners) listener(event.params);
  }
});

// package.json에 productName("Hermit")을 넣으면 Electron의 데이터 폴더 이름도 바뀐다.
// 기존 작업·설정·상태 파일이 그대로 보이도록 예전 폴더(%APPDATA%\powershell-workbench)를 계속 쓴다.
// 개발·자동 시험용: AGENT_WORKBENCH_PROFILE을 주면 그 폴더를 데이터 폴더로 쓴다(실제 작업·설정과 분리되고,
// 설치본이 켜져 있어도 단일 실행 잠금이 겹치지 않는다). 설치본은 이 값을 쓰지 않는다.
const profileOverride = !app.isPackaged && process.env.AGENT_WORKBENCH_PROFILE;
app.setPath('userData', profileOverride ? path.resolve(profileOverride) : path.join(app.getPath('appData'), 'powershell-workbench'));

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
// --tray-only: 실행 서비스가 창이 없을 때 확인이 필요한 사건(승인·입력 대기, 실패)이 오면 이렇게 띄운다(설계 §4.8).
// 창은 숨긴 채 시작하고(트레이·알림만), 렌더러는 평소처럼 복원·다시 붙기를 한다. 트레이에서 열면 보인다.
const trayOnly = process.argv.includes('--tray-only');
app.on('second-instance', (event, argv) => { if (!argv?.includes('--tray-only')) showWindow(); });

// ── 트레이 상주 ──────────────────────────────────────────────────────────
// 창을 닫아도(설정이 켜져 있으면) 앱은 트레이에 남아 에이전트 작업을 계속한다. 종료는 트레이 메뉴에서.
let tray = null;
let quitting = false;
let closeToTray = true;
let trayState = { working: 0, waiting: 0, busy: 0 };
let trayHintShown = false;
function showWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function updateTray() {
  if (!tray) return;
  const parts = [trayState.working && '작업 중 ' + trayState.working, trayState.waiting && '승인·입력 대기 ' + trayState.waiting].filter(Boolean);
  tray.setToolTip('Hermit' + (parts.length ? ' · ' + parts.join(' · ') : ''));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Hermit 열기', click: showWindow },
    { type: 'separator' },
    { label: parts.length ? parts.join(' · ') : '진행 중인 에이전트 작업 없음', enabled: false },
    ...(pendingUpdate ? [{ type: 'separator' }, { label: '업데이트 설치 후 다시 시작 (v' + pendingUpdate + ')', click: installUpdateNow }] : []),
    { type: 'separator' },
    // 실행 서비스가 켜져 있으면 종료가 둘이다: 창만 끝내고 실행은 서비스에 남기기, 모든 실행을 끝내고 서비스까지 끄기(설계 §4.7).
    ...(serviceHost ? [
      { label: 'Hermit 종료 · 실행 유지', click: () => { quitting = true; app.quit(); } },
      { label: '모든 실행 끝내고 종료…', click: () => { quitStopAll().catch(error => console.warn('[service] stop-all ' + error.message)); } }
    ] : [{ label: 'Hermit 종료 · 독립 작업 유지', click: () => { quitting = true; app.quit(); } }])
  ]));
}
const delayMs = ms => new Promise(resolve => setTimeout(resolve, ms));
function describeServiceRun(item) {
  const launcher = item.meta?.launcher && item.meta.launcher !== 'shell' ? item.meta.launcher : '셸';
  return '· ' + launcher + ' — ' + (item.cwd || '');
}
// 서비스의 터미널·채팅을 끝내고, 비면 서비스도 끈다. 승인 대기 중인 독립 작업이 있으면 서비스는 남는다(false).
async function stopServiceAll() {
  if (!serviceHost) return true;
  try { await serviceHost.shutdown('stop-all'); } catch (error) { appLog().warn('service-stop', error); }
  for (let i = 0; i < 50; i++) {
    try { await serviceHost.shutdown('if-idle'); break; }
    catch (error) { if (error.code !== 'busy') break; await delayMs(200); }
  }
  for (let i = 0; i < 25 && require('./main/service/client.cjs').locate(app.getPath('userData')); i++) await delayMs(200);
  return !require('./main/service/client.cjs').locate(app.getPath('userData'));
}
// 끝날 실행 목록을 보이고 확인을 받는다. confirmLabel: 확인 단추 글자.
async function confirmServiceStop(summary, { message, confirmLabel }) {
  const total = summary.ptys + summary.chats;
  const list = summary.executions.slice(0, 12).map(describeServiceRun);
  if (summary.executions.length > 12) list.push('· 그 밖에 ' + (summary.executions.length - 12) + '개');
  if (summary.chats) list.push('· 진행 중인 채팅 ' + summary.chats + '개');
  if (summary.jobs) list.push('· 승인 대기·실행 중인 독립 작업은 끝내지 않습니다(작업은 따로 돕니다).');
  const parent = window && !window.isDestroyed() && window.isVisible() ? window : null;
  const options = { type: 'warning', title: 'Hermit', buttons: [confirmLabel, '취소'], defaultId: 1, cancelId: 1, noLink: true,
    message: total ? message.replace('{n}', String(total)) : '끝낼 실행이 없습니다.', detail: list.join('\n') };
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return response === 0;
}
async function quitStopAll() {
  const summary = await serviceHost.summary().catch(() => ({ ptys: 0, chats: 0, jobs: false, executions: [] }));
  if (!await confirmServiceStop(summary, { message: '실행 {n}개를 끝내고 Hermit을 종료합니다.', confirmLabel: '모든 실행 끝내고 종료' })) return false;
  await stopServiceAll();
  quitting = true;
  app.quit();
  return true;
}
function createTray() {
  if (tray) return;
  tray = new Tray(path.join(__dirname, 'assets', 'hermit.ico'));
  tray.on('click', showWindow);
  updateTray();
}
// 받아 둔 업데이트가 있으면 종료 전에 설치를 알리고 다시 시작할지 묻는다(main/update-prompt.cjs).
const updatePrompt = require('./main/update-prompt.cjs');
const updateNotesStore = require('./main/update-notes-store.cjs');
const updateNotesFile = () => path.join(app.getPath('userData'), 'update-notes.json');
function updateInfoSnapshot() {
  return {
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    pendingVersion: updatePrompt.state.version,
    pendingNotes: updatePrompt.state.notes,
    lastCheckAt: updatePrompt.state.lastCheckAt,
    checkStatus: updatePrompt.state.checkStatus,
    checkMessage: updatePrompt.state.checkMessage,
    whatsNew: updatePrompt.state.whatsNew
  };
}
function notifyUpdateState() {
  window?.webContents.send('update-state-changed', updateInfoSnapshot());
}
let updateQuitDecided = false;
let systemEnding = false;
let serviceQuitChecked = false;
app.on('before-quit', event => {
  quitting = true;
  // 받아 둔 업데이트가 있고 실행 서비스가 켜져 있으면: 실행이 있으면 설치를 미루고(묻지 않음), 없으면 서비스를 끈 뒤 평소대로 묻는다.
  if (serviceHost && pendingUpdate && updater && !serviceQuitChecked && !systemEnding && !updateQuitDecided) {
    event.preventDefault();
    serviceQuitChecked = true;
    serviceHost.summary().then(async summary => {
      if (summary.ptys + summary.chats || summary.jobs) {
        updater.autoInstallOnAppQuit = false;
        updateQuitDecided = true;
        if (Notification.isSupported()) new Notification({ title: 'Hermit 업데이트를 미룹니다', body: '실행 중인 터미널·채팅·작업이 있어 v' + pendingUpdate + ' 설치를 미룹니다. 실행이 끝난 뒤 설치됩니다.' }).show();
      } else if (!await stopServiceAll()) { updater.autoInstallOnAppQuit = false; updateQuitDecided = true; }
    }, () => { updater.autoInstallOnAppQuit = false; updateQuitDecided = true; }).finally(() => app.quit());
    return;
  }
  if (!updatePrompt.askOnQuit({ pending: pendingUpdate, available: !!updater, decided: updateQuitDecided, systemEnding })) return;
  event.preventDefault();
  updateQuitDecided = true;
  const parent = window && !window.isDestroyed() ? window : null;
  const prompt = updatePrompt.quitDialog(pendingUpdate, !!parent);
  if (parent) showWindow();
  (parent ? dialog.showMessageBox(parent, prompt.options) : dialog.showMessageBox(prompt.options)).then(({ response }) => {
    const choice = updatePrompt.choiceAt(prompt, response);
    if (choice === 'cancel') { updateQuitDecided = false; quitting = false; return; }
    if (choice === 'restart' && installUpdateNow()) return;
    if (Notification.isSupported()) {
      new Notification({ title: 'Hermit 업데이트를 설치하는 중입니다', body: 'v' + pendingUpdate + ' 설치가 끝나면 시작 메뉴에서 Hermit을 다시 여세요.' }).show();
    }
    app.quit();
  }, () => app.quit());
});

// ── 자동 업데이트(설치본에서만) ─────────────────────────────────────────────
// GitHub Releases에서 새 버전을 확인해 받아 두고, 렌더러가 "다시 시작해 설치"를 누르면 설치한다.
// 누르지 않으면 앱을 끌 때 설치된다. 개발 실행(electron .)에서는 하지 않는다.
let autoUpdate = true;
let updater = null;
let updateTimer = null;
let pendingUpdate = '';
let idleInstallTimer = null;

// 받아 둔 업데이트는 Hermit을 10분 동안 쓰지 않으면(진행 중·대기 중인 에이전트 작업, 실행 중인 셸 명령, 끝나지 않은 파이프라인도 없을 때) 스스로 설치하고
// 새 버전으로 다시 시작해 마지막 작업을 연다. 다른 앱을 쓰는 중이어도 Hermit 기준으로 센다(main/update-prompt.cjs).
// 트레이 메뉴와 업데이트 배너는 바로 설치한다.
let lastUsedAt = Date.now();
let lastCheckAt = 0;
function markUsed() { lastUsedAt = Date.now() - powerMonitor.getSystemIdleTime() * 1000; }
function windowFocused() { return !!window && !window.isDestroyed() && window.isVisible() && window.isFocused(); }
function installUpdateNow() {
  if (!updater || !pendingUpdate) return false;
  // 실행 서비스(Hermit.exe를 Node로 돌림)가 살아 있으면 설치기가 파일을 바꾸지 못한다. 끝날 실행을 보이고 확인을 받는다.
  if (serviceHost) { installWithService().catch(error => console.warn('[service] install ' + error.message)); return true; }
  quitting = true;
  updateQuitDecided = true;
  updater.quitAndInstall(true, true);
  return true;
}
async function installWithService({ confirm = true } = {}) {
  const summary = await serviceHost.summary().catch(() => null);
  const busy = summary ? summary.ptys + summary.chats : 0;
  if (busy && confirm && !await confirmServiceStop(summary, { message: '업데이트를 설치하면 실행 {n}개가 끝납니다.', confirmLabel: '실행 끝내고 설치' })) {
    quitting = false;
    updateQuitDecided = false;
    return false;
  }
  if (!await stopServiceAll()) {
    // 승인 대기 중인 독립 작업이 있어 서비스가 남았다: 설치를 미룬다(작업이 끝나면 다시 시도).
    quitting = false;
    updateQuitDecided = false;
    if (Notification.isSupported()) new Notification({ title: 'Hermit 업데이트를 미룹니다', body: '승인 대기 중인 독립 작업이 있습니다. 작업이 끝나면 설치합니다.' }).show();
    return false;
  }
  quitting = true;
  updateQuitDecided = true;
  updater.quitAndInstall(true, true);
  return true;
}
// 유휴 자동 설치·종료 시 설치 판단에 쓰는 서비스 실행 수(비동기로 갱신해 두고 읽는다). 모르면 null(설치하지 않음).
let serviceBusyCount = null;
function refreshServiceBusy() {
  if (!serviceHost) { serviceBusyCount = 0; return; }
  serviceHost.summary().then(s => { serviceBusyCount = s.ptys + s.chats + (s.jobs ? 1 : 0); }, () => { serviceBusyCount = null; });
}
function scheduleIdleInstall() {
  if (idleInstallTimer || !pendingUpdate) return;
  idleInstallTimer = setInterval(() => {
    const focused = windowFocused();
    const systemIdle = focused ? powerMonitor.getSystemIdleTime() : 0;
    // 포커스가 있는 동안 마지막 입력 시각을 기억해 두면, 자리를 비운 채 다른 창이 앞으로 와도 이어서 센다.
    if (focused) lastUsedAt = Date.now() - systemIdle * 1000;
    const idleSeconds = updatePrompt.hermitIdleSeconds({ focused, systemIdle, lastUsedAt });
    // 렌더러가 보낸 개수(열린 터미널 전체·파이프라인)에 main의 실행 기록을 더해 본다.
    const turns = updatePrompt.activeTurnRuns(runs?.list() ?? []);
    // 실행 서비스에 살아 있는 실행이 있으면 설치하지 않는다(창이 꺼져 있어도 돌고 있는 셸·채팅·작업).
    refreshServiceBusy();
    if (serviceHost && serviceBusyCount !== 0) return;
    if (!updatePrompt.shouldIdleInstall({ enabled: autoUpdate, pending: pendingUpdate, ...trayState, working: trayState.working + turns, idleSeconds })) return;
    clearInterval(idleInstallTimer);
    idleInstallTimer = null;
    installUpdateNow();
  }, 60 * 1000);
}
function initUpdater() {
  if (!app.isPackaged || updater) return !!updater;
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch (error) { appLog().error('updater', error); return false; }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-available', info => {
    const ver = String(info?.version ?? '');
    updatePrompt.state.checkStatus = 'available';
    updatePrompt.state.checkMessage = (ver ? 'v' + ver + ' ' : '') + '새 업데이트를 내려받는 중입니다.';
    notifyUpdateState();
  });
  updater.on('update-not-available', () => {
    updatePrompt.state.checkStatus = 'up-to-date';
    updatePrompt.state.checkMessage = '최신 버전을 사용 중입니다.';
    notifyUpdateState();
  });
  updater.on('update-downloaded', info => {
    pendingUpdate = String(info?.version ?? '');
    const notes = updatePrompt.normalizeReleaseNotes(info?.releaseNotes);
    updatePrompt.state.version = pendingUpdate;
    updatePrompt.state.notes = notes;
    updatePrompt.state.checkStatus = 'downloaded';
    updatePrompt.state.checkMessage = (pendingUpdate ? 'v' + pendingUpdate + ' ' : '') + '업데이트가 준비되었습니다.';
    if (pendingUpdate) {
      updateNotesStore.writeUpdateNotes(updateNotesFile(), { version: pendingUpdate, notes, shown: false });
    }
    window?.webContents.send('update-ready', pendingUpdate);
    notifyUpdateState();
    updateTray();
    scheduleIdleInstall();
  });
  updater.on('error', error => {
    appLog().warn('updater', error);
    updatePrompt.state.checkStatus = 'error';
    updatePrompt.state.checkMessage = updatePrompt.formatCheckError(error);
    notifyUpdateState();
  });
  return true;
}
function startAutoUpdate() {
  if (!app.isPackaged || !autoUpdate || updateTimer) return;
  if (!initUpdater()) return;
  setTimeout(() => checkForUpdate(), 10000);
  updateTimer = setInterval(checkForUpdate, updatePrompt.CHECK_INTERVAL_MS);
  powerMonitor.on('resume', checkForUpdate);
  powerMonitor.on('unlock-screen', checkForUpdate);
}
// 정기 확인(1시간) 외에 창 포커스·절전 해제 때도 확인한다(15분에 한 번까지). 이미 받아 둔 버전이 있으면 쉰다.
// 수동 확인(manual: true)은 15분 제한을 우회하고 확인 결과를 상태에 기록한다.
async function checkForUpdate({ manual = false } = {}) {
  if (!app.isPackaged) {
    if (manual) {
      updatePrompt.state.checkStatus = 'disabled';
      updatePrompt.state.checkMessage = '개발 실행 모드에서는 업데이트를 확인할 수 없습니다.';
      notifyUpdateState();
    }
    return updateInfoSnapshot();
  }
  if (pendingUpdate) {
    if (manual) {
      lastCheckAt = Date.now();
      updatePrompt.state.lastCheckAt = lastCheckAt;
      updatePrompt.state.checkStatus = 'downloaded';
      updatePrompt.state.checkMessage = 'v' + pendingUpdate + ' 업데이트가 이미 준비되어 있습니다.';
      notifyUpdateState();
    }
    return updateInfoSnapshot();
  }
  if (!manual && (!updater || !autoUpdate)) return updateInfoSnapshot();
  if (manual && !updater && !initUpdater()) {
    updatePrompt.state.checkStatus = 'error';
    updatePrompt.state.checkMessage = '업데이트 모듈을 불러오지 못했습니다.';
    notifyUpdateState();
    return updateInfoSnapshot();
  }
  const now = Date.now();
  if (!updatePrompt.shouldCheck({ lastCheckAt, now, manual })) return updateInfoSnapshot();
  lastCheckAt = now;
  updatePrompt.state.lastCheckAt = now;
  updatePrompt.state.checkStatus = 'checking';
  updatePrompt.state.checkMessage = '업데이트를 확인하는 중…';
  notifyUpdateState();
  try {
    await updater.checkForUpdates();
    if (updatePrompt.state.checkStatus === 'checking') {
      updatePrompt.state.checkStatus = 'up-to-date';
      updatePrompt.state.checkMessage = '최신 버전을 사용 중입니다.';
      notifyUpdateState();
    }
  } catch (error) {
    updatePrompt.state.checkStatus = 'error';
    updatePrompt.state.checkMessage = updatePrompt.formatCheckError(error);
    notifyUpdateState();
  }
  return updateInfoSnapshot();
}

// ── 화면 프로세스가 죽거나 멈췄을 때 ─────────────────────────────────────────
// 죽으면 기록하고 화면만 다시 띄운다. 터미널은 이 프로세스가 가지고 있어 계속 돌고, 새 화면이 다시 붙는다.
const crashRecovery = require('./main/crash-recovery.cjs').createCrashRecovery();
let recovering = null;
function watchRenderer(target) {
  const contents = target.webContents;
  const reopen = () => { if (!target.isDestroyed()) contents.reload(); };
  contents.on('render-process-gone', (_, details) => {
    const action = crashRecovery.decide(details.reason, { quitting });
    if (action === 'ignore') return;
    detachTerminals();
    recovering = { reason: details.reason, terminals: sessions.size };
    appLog().error('renderer-gone', details.reason + ' · 종료 코드 ' + details.exitCode + ' · 터미널 ' + sessions.size + '개 · ' + action);
    if (action === 'reload') { setTimeout(reopen, 300); return; }
    dialog.showMessageBox(target, {
      type: 'error', title: 'Hermit', message: '화면이 여러 번 멈춰 자동으로 다시 열지 않았습니다.',
      detail: '실행 중인 터미널 ' + sessions.size + '개는 그대로 돌고 있습니다. 로그는 ' + appLog().file + '에 있습니다.',
      buttons: ['화면 다시 열기', 'Hermit 종료'], defaultId: 0, cancelId: 0, noLink: true
    }).then(({ response }) => {
      if (response === 1) { app.quit(); return; }
      crashRecovery.reset();
      reopen();
    }).catch(error => appLog().error('renderer-gone', error));
  });
  contents.on('did-finish-load', () => {
    if (!recovering) return;
    contents.send('renderer-recovered', recovering);
    recovering = null;
  });
  // 응답 없음: 기다릴지 다시 열지 묻는다. 묻는 동안 다시 움직이면 창을 닫는다.
  let hang = null;
  target.on('unresponsive', () => {
    if (hang || quitting) return;
    appLog().warn('renderer-hang', '화면이 응답하지 않음 · 터미널 ' + sessions.size + '개');
    hang = new AbortController();
    dialog.showMessageBox(target, {
      type: 'warning', title: 'Hermit', message: '화면이 응답하지 않습니다.',
      detail: '화면만 다시 열면 실행 중인 터미널은 끝나지 않습니다. 저장하지 않은 메모는 잃을 수 있습니다.',
      buttons: ['기다리기', '화면 다시 열기'], defaultId: 0, cancelId: 0, noLink: true, signal: hang.signal
    }).then(({ response }) => { if (response === 1 && !target.isDestroyed()) contents.forcefullyCrashRenderer(); })
      .catch(error => appLog().warn('renderer-hang', error)).finally(() => { hang = null; });
  });
  target.on('responsive', () => { hang?.abort(); });
}
app.on('child-process-gone', (_, details) => {
  if (details.reason !== 'clean-exit') appLog().error('child-gone', [details.type, details.name, details.reason, '종료 코드 ' + details.exitCode].filter(Boolean).join(' · '));
});
// 진단 파일의 '상태' 칸(main/ipc/diagnostics.cjs). 이름·경로는 넣지 않는다.
function diagnosticState() {
  return {
    '켜져 있던 시간': Math.round(process.uptime() / 60) + '분',
    터미널: sessions.size + '개 (떼어 둔 것 ' + detachedTerminals.size + ')',
    '에이전트 상태 알림': agentHooks ? '켜짐' : '꺼짐(시작 실패)',
    '상태 파이프': statusServer ? '켜짐' : '꺼짐(시작 실패)',
    '실행 서비스': serviceHost ? serviceHost.state : '꺼짐',
    업데이트: [updatePrompt.state.checkStatus, updatePrompt.state.checkMessage, pendingUpdate && '대기 v' + pendingUpdate].filter(Boolean).join(' · ') || '확인 전'
  };
}

app.whenReady().then(() => {
  if (!singleInstance) return;
  appLog().info('start', 'Hermit ' + app.getVersion() + ' · Electron ' + process.versions.electron + ' · Windows ' + process.getSystemVersion());
  // 트레이는 시스템 호출이라 메인을 십수 ms 세운다. 창이 보이는 시작에서는 화면이 다 뜬 뒤에 만든다.
  if (trayOnly) createTray(); else setTimeout(() => { if (window) createTray(); }, 1500);
  useProbeCache(path.join(app.getPath('userData'), 'agents.json'));
  shells.useShellCache(path.join(app.getPath('userData'), 'shells.json'));
  const savedUpdateNotes = updateNotesStore.readUpdateNotes(updateNotesFile());
  if (updatePrompt.shouldShowWhatsNew({ currentVersion: app.getVersion(), record: savedUpdateNotes })) {
    updatePrompt.state.whatsNew = { version: savedUpdateNotes.version, notes: savedUpdateNotes.notes };
  }
  setTimeout(() => attachments.pruneAttachments(attachmentDirectory()), 30000);
  // 지운 기능(명령어 검색·예약 작업·비용 원장)이 남긴 파일. 더는 읽지 않으므로 지운다(없으면 아무것도 하지 않는다).
  for (const name of ['knowledge-index.jsonl', 'schedules.json', 'usage-ledger.jsonl']) {
    fs.rm(path.join(app.getPath('userData'), name), { force: true }).catch(() => {});
  }
  runs = createRunStore({
    file: path.join(app.getPath('userData'), 'runs', 'runs.json'),
    onChange: (run, change) => {
      // T02: PTY 실행 세대(execution-runtime)에 그 안에서 도는 에이전트 실행·현재 턴을 적는다(조회·상태 파이프가 같은 ID를 본다).
      if (run.paneId) try { executionRuntime.annotate('pty', run.paneId, { executionId: run.status === 'ended' ? null : run.id, turnId: run.status === 'ended' ? null : run.turn?.turnId ?? null }); } catch {}
      window?.webContents.send('run-update', run, change);
    }
  });
  try { runs.load(); } catch (error) { appLog().error('runs-load', error); }
  // 터미널 에이전트(TUI) 상태 알림을 받는 파이프. 받은 상태는 실행 기록에 반영한다.
  try {
    agentHooks = createHookServer({
      directory: path.join(app.getPath('userData'), 'agent-hooks'),
      script: script('agent-hook.ps1'),
      statusDir: path.join(app.getPath('userData'), 'cli-status'),
      isPane: id => sessions.has(id),
      onEvent: onAgentHook, onRefused: onHookRefused
    });
  } catch (error) { agentHooks = null; appLog().error('agent-hooks', error); }
  if (serviceEnabled()) startServiceHost();
  try {
    statusServer = require('./main/status-pipe.cjs').createStatusServer({
      folder: path.join(app.getPath('userData'), 'status'),
      runs,
      caps: capTokens,
      audit: entry => require('./main/control-audit.cjs').append(app.getPath('userData'), entry),
      snapshot: () => statusView,
      executionSnapshot: executionRuntime.inspect,
      executionRuntime,
      control: {
        enabled: () => controlStore().allowed('input'),
        // 창이 닫혀 없으면(트레이로 숨긴 창은 있음) 창이 해야 하는 명령은 no-gui로 거절된다.
        hasGui: () => !!window && !window.isDestroyed(),
        isPane: id => !!writableTerminal(id),
        // 에이전트를 띄운 터미널이거나, 셸에서 에이전트가 도는 중인 터미널(훅·마커로 실행 기록이 열려 있음).
        isAgentPane: id => sessions.get(id)?.hermitAgent === true || !!runs?.activeForPane(id),
        agentsAllowed: () => controlStore().allowed('agentPanes'),
        startAllowed: () => controlStore().allowed('start'),
        pipelinesAllowed: () => controlStore().allowed('pipelines'),
        pipeline: spec => window?.webContents.send('external-action', { op: 'pipeline-control', ...spec }),
        paneRule: id => statusPaneRules.get(id) ?? null,
        input: (id, text) => sessions.get(id)?.lease.input(text),
        // 닫기는 렌더러가 탭과 함께 정리하게 한다(확인 없이).
        close: id => window?.webContents.send('external-close', id),
        spawn: spec => window?.webContents.send('external-action', { op: 'spawn', ...spec }),
        // U6-D: 능력 토큰 검사를 통과한 리드 CLI의 임시 노드 요청.
        capSpawn: spec => window?.webContents.send('external-action', { op: 'cap-spawn', ...spec }),
        focus: id => window?.webContents.send('external-action', { op: 'focus', pane: id }),
        focusDirection: direction => window?.webContents.send('external-action', { op: 'focus-direction', direction }),
        browser: spec => window?.webContents.send('external-action', { op: 'browser', ...spec }),
        rename: (id, name) => window?.webContents.send('external-action', { op: 'rename', pane: id, name }),
        tail: (id, lines) => readSessionTail(id, lines),
        layout: mode => window?.webContents.send('external-action', { op: 'layout', mode })
      }
    });
  } catch (error) { statusServer = null; appLog().error('status-pipe', error); }
  nativeTheme.themeSource = 'dark';
  window = new BrowserWindow({
    title: 'Hermit',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#171819', symbolColor: '#babdc0', height: 32 },
    icon: path.join(__dirname, 'assets', 'hermit.ico'),
    width: 1320, height: 820, minWidth: 360, minHeight: 320, backgroundColor: '#101112', show: !trayOnly,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true }
  });
  // 개발 실행 창을 작업 표시줄에 고정하거나 다시 열 때도 앱 경로를 넘겨 Hermit으로 뜨게 한다(기본 Electron 창 대신).
  if (process.platform === 'win32' && !app.isPackaged) {
    window.setAppDetails({
      appId: appUserModelId,
      appIconPath: path.join(__dirname, 'assets', 'hermit.ico'),
      relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: 'Hermit (개발)'
    });
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  // iframe의 load는 연결 실패 때도 온다. Chromium이 확인한 바로 아래 프레임의 결과만 전달한다.
  const contents = window.webContents;
  const previewResult = (processId, routingId, error) => {
    if (contents.isDestroyed()) return;
    const frame = require('electron').webFrameMain.fromId(processId, routingId);
    if (!frame || frame.parent !== contents.mainFrame || !/^hermit-preview-[a-f0-9-]+$/.test(frame.name)) return;
    contents.send('preview-result', frame.name, error);
  };
  contents.on('did-fail-load', (_, code, description, url, mainFrame, processId, routingId) => {
    if (!mainFrame) previewResult(processId, routingId, description || String(code));
  });
  contents.on('did-frame-finish-load', (_, mainFrame, processId, routingId) => {
    if (!mainFrame) previewResult(processId, routingId, '');
  });
  // 렌더러를 다시 불러오면(F5) ack가 끊기므로 멈춘 PTY를 모두 다시 흐르게 한다.
  window.webContents.on('did-start-loading', () => ptyPump?.reset());
  // 화면을 다시 불러오면 예전 화면의 터미널은 주인이 없다. 셸을 끝내지 않고 떼어 두었다가 새 화면이 다시 붙는다.
  window.webContents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) detachTerminals(); });
  watchRenderer(window);
  require('./main/window-position.cjs').watchWindowPosition(window, require('electron').screen);
  // Electron's hidden default menu turns Ctrl+R into "reload", which steals PowerShell's history search.
  // No app menu at all; the development run (npm start) reloads with F5 / Ctrl+Shift+R and opens DevTools
  // with Ctrl+Shift+I, keys the terminal does not use. The installed app has neither.
  Menu.setApplicationMenu(null);
  if (!app.isPackaged) {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = input.key.toLowerCase();
      if (input.key === 'F5' || (input.control && input.shift && key === 'r')) {
        event.preventDefault();
        window.webContents.reloadIgnoringCache();
      } else if (input.control && input.shift && key === 'i') {
        event.preventDefault();
        window.webContents.toggleDevTools();
      }
    });
  }
  handle('sleep-mode', mode => {
    if (!['always', 'terminal', 'off'].includes(mode)) throw new Error('잘못된 절전 모드입니다.');
    sleepMode = mode;
    return updateSleepBlocker();
  });
  handle('resource-snapshot', async () => {
    const generations = new Map([...sessions].map(([id,s])=>[id,s.lease.generation]));
    const snapshot = await resourceSnapshot(shellExe, app.getAppMetrics(), sessions);
    for (const terminal of snapshot.terminals) {
      const session=sessions.get(terminal.id);
      if (!session || session.lease.generation!==generations.get(terminal.id)) {
        terminal.bytes=terminal.cpuMs=null;
        continue;
      }
      const pump=ptyPump?.state(terminal.id);
      terminal.generation=session.lease.generation;
      // 펌프와 ACK가 세는 UTF-16 코드 단위를 메모리 바이트로 환산한다.
      terminal.outputBytes=pump ? 2*(pump.pending+pump.size) : null;
    }
    if (process.env.HERMIT_JOBS !== '0') {
      try {
        const jobs = require('./main/background.cjs').list(app.getPath('userData'));
        const finished = job => ['done','failed','cancelled'].includes(job.state);
        snapshot.background = jobs.filter(job=>!finished(job)).concat(jobs.filter(finished).slice(0,10));
      } catch { snapshot.backgroundUnavailable = true; }
    }
    return snapshot;
  });


  handle('agent-probe', (tool, cwd, file, refresh) => probe(shellExe, tool, cwd, file, { refresh: refresh === true }));
  handle('claude-help', () => shell.openExternal('https://code.claude.com/docs/en/setup'));
  handle('agent-browse', async () => {
    const result = await dialog.showOpenDialog(window, {
      properties: ['openFile'], filters: [{ name: 'Agent CLI', extensions: ['exe', 'cmd', 'ps1'] }]
    });
    return result.filePaths[0] ?? null;
  });
  // 사용량은 공용 Codex 서버에 묻는다(조회용 서버를 따로 띄우지 않는다).
  const modelCatalog = require('./main/model-catalog.cjs').createCatalog({
    home:app.getPath('home'),
    probe:(id,refresh)=>probe(shellExe,id,app.getPath('home'),undefined,{refresh}),
    loaders:{
      agy:file=>require('./main/agent-diagnose.cjs').agyModels(file,app.getPath('home'),shellExe),
      async codex(file) {
        // 한도 조회 연결은 이전 로그인으로 실행 중일 수 있다.
        const host = new CodexHost({home:app.getPath('home'), clientInfo:codexHost.clientInfo,
          start:()=>serverCommand(shellExe,file)});
        try { return await listCodexModels(host); }
        finally { await host.shutdown(); }
      }
    }
  });
  handle('codex-models', async () => {
    const installed = await probe(shellExe, 'codex', app.getPath('home'));
    if (!installed) return [];
    codexExecutable ??= installed.file;
    return listCodexModels(codexHost);
  });
  async function listCodexModels(host) {
    const result = await host.request('model/list', {limit: 100});
    return (result?.data ?? []).filter(m => !m.hidden && isModelId('codex', m.model || m.id)).map(m => ({
      id: m.model || m.id, label: m.displayName || m.model || m.id, desc: String(m.description || '').trim().slice(0, 200), recommended: !!m.isDefault,
      efforts: (m.supportedReasoningEfforts ?? []).map(e => e.reasoningEffort).filter(Boolean)
    }));
  }
  handle('codex-usage', async () => {
    const installed = await probe(shellExe, 'codex', app.getPath('home'));
    if (!installed) return null;
    codexExecutable ??= installed.file;
    return codexHost.request('account/rateLimits/read');
  });
  handle('attachment-save', (bytes, mime) => attachments.saveAttachment(attachmentDirectory(), bytes, mime));
  handle('source-file', (cwd, name, fromRoot) => changes.sourceFile(cwd, name, fromRoot));
  handle('files-list', (root, relative) => files.listDirectory(root, relative));
  handle('github-review-target', cwd => changes.reviewTarget(cwd));
  handle('github-review-publish', (cwd, number, notes) => {
    if (!Array.isArray(notes) || !notes.length || notes.length > 200) throw new Error('올릴 리뷰 노트가 없습니다.');
    return changes.reviewTarget(cwd).then(target => {
      if (target.number !== number) throw new Error('PR이 바뀌었습니다. 다시 시도하세요.');
      return changes.publishReview(cwd, number, reviewNotes.pullReviewPayload(notes, target.headRefOid), reviewNotes.pullReviewSummary(notes));
    });
  });
  handle('files-search', (root, query, options) => files.searchText(root, query, options));
  handle('files-read', (root, relative) => files.readText(root, relative));
  handle('files-write-markdown', (root, relative, text, options) => files.writeMarkdown(root, relative, text, options));
  handle('files-read-bytes', (root, relative, options) => files.readBytes(root, relative, options));
  // F3·F8 외부 앱으로 열기·탐색기에서 보기: 작업 폴더 안의 파일만. 실행되는 형식(exe·스크립트·바로 가기)은 기본 앱으로 열지 않는다.
  handle('files-open-default', async (root, relative) => {
    const file = await files.resolveFile(root, relative);
    if (!files.canOpenExternally(file)) throw new Error('실행 파일이나 스크립트는 외부 앱으로 열지 않습니다. 탐색기에서 보기를 쓰세요.');
    const failure = await shell.openPath(file);
    if (failure) throw new Error(failure);
  });
  handle('files-reveal', async (root, relative) => shell.showItemInFolder(await files.resolveFile(root, relative)));
  handle('editors-list', () => editors.findEditors().map(({ id, name }) => ({ id, name })));
  // 파일을 외부 편집기의 그 줄로 연다. gitRoot면 root를 Git 루트로 바꿔 diff 경로(루트 기준)를 해석한다. 편집기가 없으면 기본 앱으로 연다.
  handle('editor-open', async (editorId, root, relative, line, gitRoot) => {
    let base = root;
    if (gitRoot === true) base = (await changes.repositoryPaths(root))?.root ?? root;
    const file = await files.resolveFile(base, relative);
    const found = editors.findEditors();
    const editor = found.find(item => item.id === editorId) ?? found[0];
    if (!editor) { const failure = await shell.openPath(file); if (failure) throw new Error(failure); return { editor: null }; }
    editors.openInEditor(editor, file, Number.isSafeInteger(line) ? line : undefined);
    return { editor: editor.name };
  });
  handle('tree-report', (cwd, base, patch) => changes.treeReport(cwd, base, patch));
  handle('verify-profile', (cwd, command, expected, options) => changes.verifyProfile(shellExe, cwd, command, expected, { needs: options?.needs === 'tests' ? 'tests' : '' }));
  handle('git-status', (cwd, selected) => changes.status(cwd, selected));
  handle('git-watch', cwd => gitWatcher.watch(cwd));
  handle('git-list-files', cwd => changes.listFiles(cwd));
  // 첫 실행 안내: 에이전트 CLI 설치, Claude 로그인, GitHub CLI 로그인 상태. 확인 결과는 1분 동안 다시 쓴다.
  let onboardingCache = null;
  handle('onboarding-status', async refresh => {
    if (onboardingCache && !refresh && Date.now() - onboardingCache.at < 60000) return onboardingCache.value;
    const home = app.getPath('home');
    const [codex, claude, agy] = await Promise.all(['codex', 'claude', 'agy'].map(tool => probe(shellExe, tool, home, undefined, { refresh: refresh === true }).catch(() => null)));
    const claudeLogin = claude ? await claudeAuthStatus(claude.file, home).catch(() => null) : null;
    // G3: gh 확인은 git-identity(5분 캐시)와 함께 쓴다.
    const gh = await require('./main/ipc/git-overview.cjs').identity.ghStatus(refresh === true);
    const github = { installed: gh.installed, loggedIn: gh.loggedIn, user: gh.account };
    const value = {
      codex: codex ? { installed: true, version: codex.version } : { installed: false },
      claude: claude ? { installed: true, version: claude.version, loggedIn: claudeLogin } : { installed: false },
      agy: agy ? { installed: true, version: agy.version } : { installed: false },
      github
    };
    onboardingCache = { at: Date.now(), value };
    return value;
  });
  handle('checkpoint-create', (cwd, taskId, label) => checkpoints.createCheckpoint(cwd, taskId, typeof label === 'string' ? label : ''));
  // expected: 미리 보기(checkpoint-preview)의 작업 트리 지문. 그 뒤 파일이 바뀌었으면 되돌리지 않는다.
  handle('checkpoint-restore', (cwd, taskId, ref, expected) => checkpoints.restoreCheckpoint(cwd, taskId, ref, expected));
  handle('checkpoint-preview', (cwd, taskId, ref) => checkpoints.previewCheckpoint(cwd, taskId, ref));
  handle('checkpoint-clear', (cwd, taskId) => checkpoints.clearCheckpoints(cwd, taskId));
  handle('git-diff', (cwd, name, kind, options) => changes.diff(cwd, name, kind, options));
  handle('github-pulls', (...args) => changes.pullRequests(...args));
  handle('github-pr-details', (...args) => changes.pullDetails(...args));
  handle('git-commit-details', (...args) => changes.commitDetails(...args));
  // G2: options.details면 표용 정보(ahead/behind, 변경 수, 병합 여부, locked·prunable, 정션)를 더한다.
  handle('git-worktrees', (cwd, options) => options?.details === true ? require('./main/git-worktrees.cjs').details(cwd, options) : changes.worktrees(cwd));
  handle('git-create-worktree', (...args) => changes.createWorktree(...args));
  handle('state-write', values => state.write(stateFile(), values));
  handle('notify', notification => notify(notification));
  handle('github-pr-feedback', cwd => changes.pullRequestFeedback(cwd));
  handle('github-check-log', (cwd, detailsUrl) => changes.failedCheckLog(cwd, detailsUrl));
  handle('git-stage', (cwd, names) => changes.stage(cwd, names));
  handle('git-unstage', (cwd, names) => changes.unstage(cwd, names));
  handle('git-stage-all', cwd => changes.stageAll(cwd));
  handle('git-commit', (cwd, message) => changes.commit(cwd, message));
  handle('git-push', cwd => changes.push(cwd));
  handle('github-pr-draft', cwd => changes.pullRequestDraft(cwd));
  handle('github-pr-create', (cwd, request) => changes.createPullRequest(cwd, request));
  handle('github-merge-methods', cwd => changes.pullRequestMergeMethods(cwd));
  handle('github-pr-merge', (cwd, request) => changes.mergePullRequest(cwd, request));
  handle('ai-pr-draft', async (cwd, provider, base) => {
    if (!['codex', 'claude'].includes(provider)) throw new Error('알 수 없는 에이전트입니다.');
    const context = await changes.pullRequestContext(cwd, base);
    if (generatingMessages.has(context.root)) throw new Error('이미 AI 글을 만드는 중입니다.');
    generatingMessages.add(context.root);
    try {
      const installed = await findAgent(provider, context.root);
      if (!installed) throw new Error(provider === 'claude' ? 'Claude Code CLI를 찾지 못했습니다.' : 'Codex CLI를 찾지 못했습니다.');
      const options = { provider, context, prompt: commitMessage.buildPullRequestPrompt(context), finish: commitMessage.parsePullRequestDraft };
      if (provider === 'claude') {
        if (!/\.exe$/i.test(installed.file)) throw new Error('Claude Code 네이티브 Windows 설치가 필요합니다.');
        return await commitMessage.generate({ ...options, file: installed.file });
      }
      const [command, args] = await codexCommand(installed.file);
      return await commitMessage.generate({ ...options, command, args });
    } catch (error) {
      if (error.code === 'ENOENT') agentCache.delete(provider);
      if (/not logged in|login|auth/i.test(error.stderr ?? '')) throw new Error((provider === 'claude' ? 'Claude Code' : 'Codex') + '에 먼저 로그인하세요.');
      throw error;
    } finally { generatingMessages.delete(context.root); }
  });
  handle('ai-commit-message', async (cwd, provider) => {
    if (!['codex', 'claude'].includes(provider)) throw new Error('알 수 없는 에이전트입니다.');
    const context = await changes.commitContext(cwd);
    if (generatingMessages.has(context.root)) throw new Error('이미 커밋 메시지를 만드는 중입니다.');
    generatingMessages.add(context.root);
    try {
      const installed = await findAgent(provider, context.root);
      if (!installed) throw new Error(provider === 'claude' ? 'Claude Code CLI를 찾지 못했습니다.' : 'Codex CLI를 찾지 못했습니다.');
      if (provider === 'claude') {
        if (!/\.exe$/i.test(installed.file)) throw new Error('Claude Code 네이티브 Windows 설치가 필요합니다.');
        return await commitMessage.generate({ provider, file: installed.file, context });
      }
      const [command, args] = await codexCommand(installed.file);
      return await commitMessage.generate({ provider, command, args, context });
    } catch (error) {
      if (error.code === 'ENOENT') agentCache.delete(provider);
      if (/not logged in|login|auth/i.test(error.stderr ?? '')) {
        throw new Error((provider === 'claude' ? 'Claude Code' : 'Codex') + '에 먼저 로그인하세요.');
      }
      const detail = error.stderr?.trim().split(/\r?\n/).at(-1);
      throw detail ? new Error(error.message + ': ' + detail.slice(0, 300)) : error;
    } finally { generatingMessages.delete(context.root); }
  });
  handle('task-worktree-create', (cwd, name, id, start) => changes.createTaskWorktree(cwd, name, id, start));
  // 작업의 터미널은 렌더러가 먼저 닫는다. 남은 프로세스가 폴더를 잡고 있으면 changes가 알려 준다.
  handle('task-worktree-remove', async (id, directory, branch, force, base) => {
    await closeGrace.flushAndSettle();
    return changes.removeWorktree(directory, branch, force, base);
  });
  handle('open-local-preview', address => {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname) ||
        url.username || url.password) throw new Error('로컬 서버 주소를 입력하세요.');
    return shell.openExternal(url.href);
  });
  // 마크다운·터미널 링크: http·https만, 자격 증명이 든 주소는 열지 않는다.
  // T12 시험 이음새(패키지가 아닌 실행만): HERMIT_LINK_LOG를 주면 브라우저를 띄우지 않고 그 파일에 주소를 한 줄씩 남긴다.
  // 호스트가 launch-fail.invalid면 실행 실패를 흉내 낸다(복구 동작 시험). 스모크는 늘 켜고, 실제 브라우저 확인(native)만 끈다.
  const linkLog = !app.isPackaged && process.env.HERMIT_LINK_LOG;
  handle('open-link', async address => {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('http·https 링크만 열 수 있습니다.');
    if (linkLog) {
      if (url.hostname === 'launch-fail.invalid') throw new Error('기본 브라우저를 실행하지 못했습니다');
      await fs.appendFile(linkLog, url.href + '\n');
      return;
    }
    return shell.openExternal(url.href);
  });
  handle('git-file-history', (...args) => changes.fileHistory(...args));
  handle('git-line-blame', (...args) => changes.lineBlame(...args));
  handle('github-open', (repository, number, kind = 'pull') => {
    if (typeof repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
        repository.split('/').some(part => part === '.' || part === '..') ||
        (number !== undefined && (!Number.isSafeInteger(number) || number < 1)) ||
        !['pull', 'issues'].includes(kind)) {
      throw new Error('잘못된 GitHub 주소입니다.');
    }
    return shell.openExternal('https://github.com/' + repository + (number === undefined ? '' : '/' + kind + '/' + number));
  });

  handle('home', () => app.getPath('home'));
  handle('folder', async () => {
    const choice = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    return choice.filePaths[0] ?? null;
  });
  // 터미널 실행. launcher: shell(Windows PowerShell 5.1)·pwsh·wsl·codex·claude·agy·claude-login.
  // session: 작업 세션의 에이전트 대화 — { id, fork } (fork면 그 대화를 복사해서 연다. Codex: codex resume <id>, Claude Code: 기록이 있으면 --resume <id>,
  // 없으면 --session-id <id>로 새 대화). 에이전트가 끝나도 PowerShell은 남는다(로그인 터미널만 끝낸다).
  handle('spawn', async (id, cwd, cols, rows, launcher = 'shell', executable, session, launchOptions, paneMeta) => {
    // 서비스 모드: 다시 켠 창이 이 터미널을 찾을 수 있게 탭 기록 ID·실행기를 함께 맡긴다.
    const meta = paneMeta && typeof paneMeta === 'object' ? {
      historyId: typeof paneMeta.historyId === 'string' && paneMeta.historyId.length <= 100 ? paneMeta.historyId : null,
      profileId: typeof paneMeta.profileId === 'string' && paneMeta.profileId.length <= 100 ? paneMeta.profileId : null,
      taskId: typeof paneMeta.taskId === 'string' && paneMeta.taskId.length <= 100 ? paneMeta.taskId : null,
      launcher } : { launcher };
    // '프로필 없이 다시 열기'(3차 분석 B1): 사용자 PowerShell 프로필이 멈추거나 느릴 때 -NoProfile로 연다. PowerShell 셸에만.
    const noProfile = paneMeta?.noProfile === true && ['shell', 'pwsh'].includes(launcher);
    const skipProfile = args => { if (noProfile && !args.includes('-NoProfile')) args.splice(args.indexOf('-NoLogo') + 1, 0, '-NoProfile'); return args; };
    if (sessions.has(id)) throw new Error('The terminal is already open.');
    if (!['shell', 'codex', 'claude', 'agy', 'claude-login', 'pwsh', 'wsl', 'gitbash', 'cmd', 'custom'].includes(launcher)) throw new Error('Unknown terminal launcher.');
    if (session != null) {
      const valid = typeof session === 'object' && typeof session.id === 'string' && agentSessionPattern.test(session.id) &&
        agents.canResume(launcher);
      if (!valid) throw new Error('유효한 에이전트 대화 ID가 필요합니다.');
      if (session.fork === true && !agents.canFork(launcher)) throw new Error('이 CLI의 대화는 터미널로 복사할 수 없습니다.');
    }
    // 추가 프로필(PowerShell 7·WSL·Git Bash·cmd): main/shells.cjs가 찾은 실행 파일만 쓴다.
    // executable 자리는 WSL 배포판 이름이다. 기본 셸('shell')은 그대로 Windows PowerShell 5.1이다.
    // PowerShell 7은 prompt.ps1을 쓰므로, 직접 친 에이전트 CLI에 상태 알림을 붙이도록 훅 정보를 준다.
    if (['pwsh', 'wsl', 'gitbash', 'cmd'].includes(launcher)) {
      const { file, args } = shells.launchSpec(launcher, executable, script('prompt.ps1'), await shells.detectShells(), { noProfile: launchOptions?.noProfile === true });
      if (!args.includes('-NoProfile')) skipProfile(args);
      const settingsFile = launcher === 'pwsh' ? await hookSettings() : null;
      if (settingsFile) args.push('-WorkbenchHookSettings', settingsFile);
      return startTerminal(id, file, args, { cwd, cols, rows }, launcher === 'pwsh' && agentHooks ? agentHooks.env(id) : {}, meta);
    }
    // 사용자 정의 프로필: executable 자리에 { file, args, env }. main/shells.cjs의 customSpec이 확인한 것만 실행한다.
    // '실행 기록에 올리기'를 켠 프로필은 렌더러가 run-start를 알리고, PTY가 끝나면 endPane이 실행을 끝낸다.
    if (launcher === 'custom') {
      const { file, args, env } = shells.customSpec(executable);
      return startTerminal(id, file, args, { cwd, cols, rows }, env, meta);
    }
    const login = launcher === 'claude-login';
    // 기본 인수는 main/terminal-launch.cjs(실행 서비스가 CLI 요청으로 띄울 때도 같은 모양). 그룹 정책으로 정한 실행 정책은 Bypass보다 우선한다.
    const size = { cwd, cols, rows };
    const hookEnv = !login && agentHooks ? agentHooks.env(id) : {};
    const hookSettingsFile = login ? null : await hookSettings();
    const psArgs = agentArgs => skipProfile(terminalLaunch.promptArgs({ launcher, promptScript: script('prompt.ps1'),
      hookSettingsFile, executable: login ? null : executable,
      noProfile: launcher === 'shell' && launchOptions?.noProfile === true, agentArgs }));
    if (login) {
      const args = psArgs();
      const installed = await probe(shellExe, 'claude', cwd);
      if (!installed) throw new Error('Claude Code CLI를 찾지 못했습니다.');
      args.splice(args.indexOf('-WorkbenchStartup') + 2, 0, '-WorkbenchExecutable', installed.file, '-WorkbenchLogin');
      await startTerminal(id, shellExe, args, size, {}, meta);
      markAgentTerminal(id);
      return { permission: null, model: null, effort: null };
    }
    if (launcher === 'shell') {
      await startTerminal(id, shellExe, psArgs(), size, hookEnv, { ...meta, launch: { permission: null, model: null, effort: null } });
      return { permission: null, model: null, effort: null };
    }
    const launch = await agentLaunchValues(launcher, launchOptions);
    const agentArgs = terminalLaunch.agentArgs(launcher, { ...launch, hookPipe: !!hookSettingsFile, hookSettingsFile,
      statusDir: path.join(app.getPath('userData'), 'cli-status'), wheel: windowChrome.getAgentWheel?.() || 'hermit', scriptDir: path.dirname(script('prompt.ps1')),
      // Claude Code는 대화 기록이 있으면 --resume, 없으면 그 ID로 새 대화를 연다(--session-id).
      sessionId: session?.id ?? null, fork: session?.fork === true, newSession: session != null && launcher === 'claude' && !await sessionHelpers.claudeTranscriptExists(cwd, session.id) });
    // U4-B·U6-B 값은 서비스에도 남겨 다시 붙은 창이 시작 설정을 보인다.
    const agentMeta = { ...meta, launch };
    let directReason = null;
    if (launchOptions?.direct === true) {
      const found = await probe(shellExe, launcher, cwd, executable || undefined).catch(() => null);
      const target = directTarget(launcher, found?.file);
      const direct = target.file ? terminalLaunch.utf8Console(target.file, [...target.prefix, ...agentArgs]) : target;
      if (direct.file) {
        const runId = agentSessionPattern.test(launchOptions.runId ?? '') ? launchOptions.runId : randomUUID();
        try {
          await startTerminal(id, direct.file, direct.args, size, { ...hookEnv, ...target.env, HERMIT_RUN_ID: runId }, { ...agentMeta, direct: runId });
          markAgentTerminal(id);
          return { ...launch, direct: runId };
        } catch (error) {
          // 프로세스를 만들지 못한 것이 확실할 때만 PowerShell로 다시 연다. 시작 여부를 모르면(서비스 연결 끊김 등) 두 번 띄우지 않는다.
          if (!terminalLaunch.notStarted(error)) throw error;
          directReason = error.message;
          appLog().warn('direct-launch', error);
        }
      } else if (!direct.missing) directReason = direct.reason;
    }
    await startTerminal(id, shellExe, psArgs(agentArgs), size, hookEnv, agentMeta);
    markAgentTerminal(id);
    return { ...launch, ...(directReason ? { directReason } : {}) };
  });
  // 터미널을 띄우는 쪽(서비스 또는 이 창)의 훅 설정 파일. 토큰은 띄우는 쪽이 환경 변수로 주므로 짝이 맞아야 한다.
  async function hookSettings() {
    const own = agentHooks?.settingsFile ?? null;
    if (!serviceHost?.usable()) return own;
    try { return await serviceHost.hookSettings() ?? own; }
    catch (error) { if (serviceHost.usable()) throw error; return own; } // 기다리는 사이 맞지 않는 서비스로 드러나면 창이 직접 띄운다
  }
  // 에이전트를 띄운 터미널: 외부 제어는 따로 허용해야 받는다(main/status-pipe.cjs). 표시는 세션과 함께 사라진다.
  function markAgentTerminal(id) { const started = sessions.get(id); if (started) started.hermitAgent = true; }
  const agentLaunchValues = (launcher, options) => launchValues(launcher, options,
    () => agentCapabilities(launcher, { probe, shellExe, home: app.getPath('home'), cacheFile: path.join(app.getPath('userData'), 'agent-capabilities.json') }));
  async function startTerminal(id, file, args, { cwd, cols, rows }, extraEnv = {}, meta = null) {
    const term = 'xterm-256color';
    // 터미널 환경(HERMIT_ENV·HERMIT_PANE_ID·HERMIT_SPACE·HERMIT_STATUS_FILE…)은 main/terminal-launch.cjs와 같은 모양.
    const promptTheme = windowChrome.getPromptTheme?.() || 'sora';
    const promptAccent = windowChrome.getPromptAccent?.() || '';
    const appTheme = windowChrome.getAppTheme?.() || 'dark';
    const scheme = windowChrome.getScheme?.() || 'auto';
    const agentWheel = windowChrome.getAgentWheel?.() || 'hermit';
    const env = terminalLaunch.terminalEnv({ id, cwd, promptTheme, promptAccent, appTheme, scheme, agentWheel, statusFile: statusServer?.file ?? null, extra: extraEnv });
    env.HERMIT_STATUS_DIR = path.join(app.getPath('userData'), 'cli-status');
    if (serviceHost?.usable()) return startServiceTerminal(id, { file, args, cwd, cols, rows, env, meta });
    const lease = executionRuntime.reserve('pty', id, cwd);
    let opened;
    try {
      opened = await openPty(() => pty.spawn(file, args, { cwd, cols, rows, name: term, env }));
      const { session } = opened;
      // 시작하는 사이에 창이 닫혔으면 받을 곳이 없다. 주인 없는 셸로 남기지 않는다.
      if (!window) { session.kill(); throw new Error('창이 닫혀 터미널을 시작하지 않았습니다.'); }
      session.lease = lease;
      session.info = { cwd, meta };
      session.size = { cols, rows };
      lease.start(session.pid,{
        input: text=>session.program.input(text),resize:(cols,rows)=>{session.size={cols,rows};return session.resize(cols,rows);},
        interrupt:()=>session.write('\x03'),cancel:()=>{
          if (!lease.beginStop()) return;
          session.kill();
        }
      });
    } catch (error) { lease.finish('failed'); throw error; }
    const { session } = opened;
    sessions.set(id, session);
    sessionTails.set(id, terminalReplay.createTail());
    updateSleepBlocker();
    // 상태 신호(OSC 7501)의 물음에는 묶어 보내기 전에 답한다. 사용자 입력으로 세지 않게 PTY에 바로 쓴다.
    session.program = createProgramStatus({ write: text => session.write(text), onState: record => runs?.signal(id, record) });
    ptyPump?.attach(id, session);
    opened.listen({
      data: data => {
        if (!lease.current() || lease.stopping) return;
        session.program.feed(data);
        appendSessionTail(id, data);
        if (ptyPump) ptyPump.data(id, data); else sendTerminal('terminal-data', id, data);
      },
      exit: ({ exitCode }) => {
        session.program.dispose();
        if (sessions.get(id)!==session) return;
        if (lease.stopping) return releaseTerminal(id,session,'cancelled',exitCode);
        releaseTerminal(id,session,exitCode?'failed':'exited',exitCode);
        window?.webContents.send('terminal-exit', id, exitCode);
      }
    });
  }
  // 서비스가 가진 PTY를 이 창의 세션처럼 다룬다(node-pty 세션과 같은 모양). 임대(lease)·상태 파이프·훅 경로는 그대로 쓴다.
  // 서비스 응답보다 출력이 먼저 올 수 있어(재생은 구독 응답 바로 뒤에 온다) 연결 전 출력은 모아 두었다가 흘린다.
  function wireServiceTerminal(id, cwd, connect) {
    const early = { data: [], exit: null };
    remoteTerminals.set(id, { data: text => early.data.push(text), exit: info => { early.exit = info; } });
    const lease = executionRuntime.reserve('pty', id, cwd);
    return connect().then(described => {
      const session = { pid: described.pid, remote: true, write: text => serviceHost?.input(id, text),
        resize: (c, r) => serviceHost?.resize(id, c, r), kill: () => serviceHost?.close(id) };
      session.lease = lease;
      session.info = { cwd, meta: described.meta ?? null };
      session.size = { cols: described.cols, rows: described.rows };
      lease.start(session.pid, { input: text => session.write(text), resize: (c, r) => { session.size = { cols: c, rows: r }; return session.resize(c, r); },
        interrupt: () => session.write('\x03'), cancel: () => { if (!lease.beginStop()) return; session.kill(); } });
      sessions.set(id, session);
      sessionTails.set(id, terminalReplay.createTail());
      updateSleepBlocker();
      const handlers = {
        data: text => { if (!lease.current() || lease.stopping) return; appendSessionTail(id, text); sendTerminal('terminal-data', id, text); },
        exit: ({ exitCode = null, reason = null } = {}) => {
          remoteTerminals.delete(id);
          if (sessions.get(id) !== session) return;
          if (lease.stopping) return releaseTerminal(id, session, 'cancelled', exitCode);
          // service-lost: 서비스가 죽어 셸도 끝났다(T23). 자동으로 다시 실행하지 않고 이유를 보인다.
          releaseTerminal(id, session, exitCode || reason ? 'failed' : 'exited', exitCode);
          window?.webContents.send('terminal-exit', id, exitCode, reason);
        }
      };
      remoteTerminals.set(id, handlers);
      for (const text of early.data) handlers.data(text);
      if (early.exit) handlers.exit(early.exit);
      else if (described.program) runs?.signal(id, described.program); // 붙기 전에 알린 마지막 상태
      return described;
    }, error => { remoteTerminals.delete(id); lease.finish('failed'); throw error; });
  }
  function startServiceTerminal(id, { file, args, cwd, cols, rows, env, meta }) {
    return wireServiceTerminal(id, cwd, () => serviceHost.spawn({ id, file, args, cwd, cols, rows, env, meta }));
  }
  function writableTerminal(id) {
    const lease=sessions.get(id)?.lease;
    return lease?.stopping ? null : lease;
  }
  // 다시 켠 창: 서비스에 살아 있는 터미널 목록(아직 붙지 않은 것)과 다시 붙기.
  // 화면 전체를 그리는 프로그램은 크기가 바뀌어야 다시 그린다. 새 화면이 자기 크기를 알린 뒤 한 줄 줄였다가 되돌린다.
  // 바로 이어서 두 번 바꾸면 프로그램이 마지막 크기를 놓칠 수 있어 간격을 둔다.
  function redrawTerminal(id, session) {
    const resize = change => {
      const { cols, rows } = session.size ?? {};
      if (sessions.get(id) !== session || session.lease.stopping || !cols || rows < 3) return;
      try { session.resize(cols, rows - change); } catch (error) { appLog().warn('reattach', error); }
    };
    setTimeout(() => resize(1), 250);
    setTimeout(() => resize(0), 450);
  }
  // 화면이 다시 뜬 경우에는 이 프로세스가 가진(떼어 둔) 터미널도 함께 돌려준다.
  handle('service-live', async () => [
    ...[...detachedTerminals].filter(id => sessions.has(id)).map(id => ({ id, cwd: sessions.get(id).info?.cwd, meta: sessions.get(id).info?.meta ?? null, pid: sessions.get(id).pid })),
    ...(serviceHost ? await serviceHost.live().catch(() => []) : [])
  ]);
  handle('service-attach', async id => {
    if (typeof id === 'string' && detachedTerminals.has(id) && sessions.has(id)) {
      const session = sessions.get(id);
      // 아직 묶여 있는 출력은 이미 sessionTails에 있으므로 떼어 둔 채로 비우고, 그 뒤부터 새 화면으로 보낸다.
      ptyPump?.flush(id);
      detachedTerminals.delete(id);
      sendTerminal('terminal-data', id, terminalReplay.replay(sessionModes.get(id) ?? terminalReplay.createModes(), sessionTails.get(id)?.read() ?? ''));
      if (terminalReplay.fullScreen(sessionModes.get(id))) redrawTerminal(id, session);
      return { pid: session.pid, cwd: session.info?.cwd, meta: session.info?.meta ?? null, ...session.size };
    }
    if (!serviceHost || typeof id !== 'string' || sessions.has(id)) throw new Error('붙을 수 없는 터미널입니다.');
    // 임대의 프로젝트(cwd)는 서비스가 아는 값을 쓴다(상태 파이프 범위 검사가 이 값을 본다).
    const known = (await serviceHost.liveAll()).find(item => item.id === id);
    if (!known) throw new Error('실행 중인 터미널이 아닙니다.');
    const described = await wireServiceTerminal(id, known.cwd, () => serviceHost.attach(id));
    return { pid: described.pid, cwd: described.cwd, meta: described.meta ?? null, cols: described.cols, rows: described.rows };
  });
  handle('service-state', () => ({ enabled: serviceEnabled(), running: !!serviceHost, state: serviceHost?.state ?? 'offline', mismatch: serviceHost?.mismatch ?? null,
    live: serviceHost?.liveCount() ?? 0, usable: !!serviceHost?.usable(), trayOnly, visible: !!window && !window.isDestroyed() && window.isVisible() }));
  // 설정의 '모든 실행 끝내기'(창은 그대로). 끝날 실행을 보이고 확인을 받는다. confirm:false는 시험용.
  handle('service-stop-all', async options => {
    if (!serviceHost) return { stopped: false };
    const summary = await serviceHost.summary();
    if (options?.confirm !== false && !await confirmServiceStop(summary, { message: '실행 {n}개를 끝냅니다.', confirmLabel: '모든 실행 끝내기' })) return { stopped: false };
    await serviceHost.shutdown('stop-all');
    return { stopped: true, ptys: summary.ptys, chats: summary.chats };
  });
  handle('service-config', value => {
    if (value && typeof value === 'object' && typeof value.enabled === 'boolean') writeServiceSettings({ enabled: value.enabled });
    return { enabled: serviceEnabled(), env: process.env.HERMIT_SERVICE === '1', restart: serviceEnabled() !== !!serviceHost };
  });
  handle('input', (id, value) => {
    if (closeGrace.has(id)) return;
    ptyPump?.noteInput?.(id);
    return writableTerminal(id)?.input(value);
  });
  // 키 입력은 응답을 기다리지 않는 단방향 전송(타건마다 invoke 왕복을 나르지 않는다). 순서는 한 채널 안에서 지켜진다.
  ipcMain.on('terminal-input', (event, id, value) => {
    if (!trusted(event) || typeof id !== 'string' || typeof value !== 'string' || closeGrace.has(id)) return;
    ptyPump?.noteInput?.(id);
    try { sessions.get(id)?.lease.input(value); } catch {}
  });
  // 렌더러가 xterm에 다 쓴 양(흐름 제어). 응답이 필요 없으므로 send로 받는다.
  ipcMain.on('log-error', (event, entry) => {
    if (!trusted(event) || !entry || typeof entry !== 'object') return;
    const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
    appLog().error('renderer-' + (text(entry.kind, 20).replace(/[^a-z]/g, '') || 'error'), { message: text(entry.message, 1000), stack: text(entry.stack, 3000) });
  });
  ipcMain.on('pty-ack', (event, id, count) => {
    if (!trusted(event)) return;
    if (sessions.get(id)?.remote) serviceHost?.ack(id, count);
    else ptyPump?.ack(id, count);
  });
  // 터미널 마커(에이전트 시작·복귀·실행 실패)와 Codex 입력 추정. 열린 터미널의 것만 받는다.
  handle('run-report', input => {
    if (!input || typeof input !== 'object' || !rendererRunKinds.has(input.kind) || !sessions.has(input.paneId)) return null;
    const { kind, paneId, runId, agent, label, cwd, taskId, exitCode } = input;
    const source = input.source === 'input' ? 'input' : 'pty';
    return runs?.report({ kind, paneId, runId, agent, label, cwd, taskId, exitCode, source }) ?? null;
  });
  handle('run-seen', runId => runs?.seen(runId) ?? false);
  // 렌더러가 왼쪽 목록과 같은 터미널 목록을 보낸다(hermit status가 읽는다). 응답이 필요 없어 send로 받는다.
  ipcMain.on('status-snapshot', (event, view) => {
    if (!trusted(event) || !view || typeof view !== 'object') return;
    const size = JSON.stringify(view).length;
    if (size < 512 * 1024) {
      statusView = view;
      statusServer?.notify?.();
    }
  });
  // { enabled, agents, panes }: 터미널별 규칙(panes)은 실행 동안만이라 여기서 받는다. enabled·agents는 예전 창 값이며,
  // control.json이 아직 옮겨지지 않았을 때 한 번만 옮긴다(그 뒤로는 control-set으로만 바뀜. 창이 꺼진 동안 CLI로 바꾼 값을 덮지 않는다).
  handle('status-control', value => {
    const options = value && typeof value === 'object' ? value : { enabled: value };
    if ('enabled' in options || 'agents' in options) controlStore().migrateLegacy({ input: options.enabled === true, agentPanes: options.agents === true });
    const rules = options.panes && typeof options.panes === 'object' ? Object.entries(options.panes) : [];
    statusPaneRules = new Map(rules.filter(([id, rule]) => typeof id === 'string' && id.length <= 120 && ['allow', 'deny'].includes(rule)).slice(0, 500));
    const control = controlStore().get();
    return { enabled: control.values.input, agents: control.values.agentPanes, panes: statusPaneRules.size };
  });
  handle('control-get', () => controlStore().get());
  handle('control-set', patch => controlStore().set(patch, 'gui'));
  // H2: 설정의 '최근 외부 제어'와 범위 토큰 목록·회수.
  handle('control-audit', last => require('./main/control-audit.cjs').read(app.getPath('userData'), { last: Number.isInteger(last) ? last : 8 }));
  handle('control-tokens', () => require('./main/token-store.cjs').createTokenStore(app.getPath('userData')).list());
  // H3 Hermit MCP: 등록 상태(사용자 설정 파일 읽기만)와 버튼을 누를 때만 하는 등록·해제(claude·codex 공식 명령).
  // HERMIT_MCP_REGISTER_DRY=1이면 부를 명령만 돌려준다(시험).
  handle('mcp-status', () => {
    const found = require('./main/agent-hub.cjs').listMcpServers(null).servers.filter(server => server.name === 'hermit');
    return { claude: found.some(s => /claude/i.test(s.source)), codex: found.some(s => /codex/i.test(s.source)), entries: found.map(s => ({ source: s.source, target: s.target })) };
  });
  handle('mcp-register', action => {
    if (!['add', 'remove'].includes(action)) throw new Error('add 또는 remove만 됩니다.');
    const register = require('./main/mcp-register.cjs');
    const spec = register.serverSpec({ execPath: process.execPath, appDir: app.getAppPath(), root: app.getPath('userData') });
    return register.apply(action, spec, { dryRun: process.env.HERMIT_MCP_REGISTER_DRY === '1' });
  });
  handle('control-token-revoke', id => typeof id === 'string' ? require('./main/token-store.cjs').createTokenStore(app.getPath('userData')).revoke(id) : null);
  handle('status-info', () => ({ file: statusServer?.file ?? null, script: script('hermit.ps1'), profile: script('hermit-profile.ps1') }));
  // 파이프라인 실행 저장(main/pipelines.cjs): 앱을 다시 켜도 단계·게이트를 복원한다.
  const pipelines = require('./main/pipelines.cjs').createPipelineStore({ folder: path.join(app.getPath('userData'), 'runs', 'pipelines') });
  handle('pipeline-save', run => pipelines.save(run));
  handle('pipeline-list', () => pipelines.list());
  handle('pipeline-problems', () => pipelines.problems());
  handle('pipeline-remove', id => pipelines.remove(id));
  // DAG 노드 시도 결과(덮어쓰지 않음). 같은 (실행, 노드, 시도)는 한 번만 남는다.
  handle('pipeline-receipt-add', receipt => pipelines.addReceipt(receipt));
  handle('pipeline-receipts', (runId, nodeId) => pipelines.receipts(runId, typeof nodeId === 'string' ? nodeId : null));
  handle('runs-list', () => runs?.list() ?? []);
  handle('resize', (id, cols, rows) => writableTerminal(id)?.resize(cols, rows));
  handle('close-terminal', close);
  handle('close-terminal-later', id => closeGrace.later(id));
  handle('keep-terminal', id => closeGrace.keep(id));
  handle('close-terminal-confirmed', closeConfirmed);
  handle('copy', text => clipboard.writeText(text));
  handle('clipboard-read', () => clipboard.readText());
  handle('save', async text => {
    const choice = await dialog.showSaveDialog(window, {
      defaultPath: 'powershell-results.txt', filters: [{ name: 'Text', extensions: ['txt'] }]
    });
    if (!choice.filePath) return false;
    await fs.writeFile(choice.filePath, text, 'utf8');
    return true;
  });
  const markdownFilters = [{ name: 'Markdown', extensions: ['md', 'markdown'] }];
  handle('open-markdown-note', async cwd => {
    const { filePaths, canceled } = await dialog.showOpenDialog(window, {
      defaultPath: typeof cwd === 'string' ? cwd : undefined,
      properties: ['openFile'], filters: markdownFilters
    });
    if (canceled || !filePaths[0]) return null;
    const file = filePaths[0];
    if (!/\.m(?:d|arkdown)$/i.test(file)) throw new Error('Markdown 파일을 선택하세요.');
    const handle = await fs.open(file);
    try {
      if (!(await handle.stat()).isFile()) throw new Error('Markdown 파일을 선택하세요.');
      const buffer = Buffer.alloc(512 * 1024 + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length === buffer.length) throw new Error('512KB 이하의 Markdown 파일을 선택하세요.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
      return { file, name: path.basename(file), cwd: path.dirname(file), text };
    } finally { await handle.close(); }
  });
  handle('save-markdown-note', async (text, file, cwd) => {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 512 * 1024) {
      throw new Error('Markdown 파일은 512KB까지 저장할 수 있습니다.');
    }
    const { filePath, canceled } = await dialog.showSaveDialog(window, {
      defaultPath: typeof file === 'string' ? file : path.join(typeof cwd === 'string' ? cwd : app.getPath('documents'), 'note.md'),
      filters: markdownFilters
    });
    if (canceled || !filePath) return null;
    if (!/\.m(?:d|arkdown)$/i.test(filePath)) throw new Error('파일 이름을 .md 또는 .markdown으로 지정하세요.');
    await fs.writeFile(filePath, text, 'utf8');
    return { file: filePath, name: path.basename(filePath), cwd: path.dirname(filePath) };
  });
  // 유휴 자동 설치는 Hermit을 마지막으로 쓴 때부터 센다. 창으로 돌아오면 업데이트도 확인한다.
  window.on('focus', () => { markUsed(); checkForUpdate(); });
  window.on('blur', markUsed);
  window.on('hide', markUsed);
  // 창 닫기 → 트레이로 숨김(설정이 켜져 있을 때). 처음 한 번은 알림으로 알려 준다.
  // Windows 종료·로그오프·다시 시작 때는 창 닫기를 막지 않는다(막으면 "종료를 막는 앱"이 된다).
  window.on('query-session-end', () => { quitting = systemEnding = true; });
  window.on('session-end', () => { quitting = systemEnding = true; });
  powerMonitor.on('shutdown', () => { quitting = systemEnding = true; });
  window.on('close', event => {
    if (!quitting && closeToTray) createTray(); // 시작하자마자 닫으면 아직 없다
    // 트레이로 숨기지 않는 설정에서 받아 둔 업데이트가 있으면, 창이 남아 있을 때 종료 안내(before-quit)를 띄운다.
    if (!quitting && (!closeToTray || !tray) && updatePrompt.askOnQuit({ pending: pendingUpdate, available: !!updater, decided: updateQuitDecided, systemEnding })) {
      event.preventDefault();
      app.quit();
      return;
    }
    if (quitting || !closeToTray || !tray) return;
    event.preventDefault();
    window.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({ title: 'Hermit은 계속 실행 중입니다', body: '트레이 아이콘에서 다시 열거나 종료할 수 있습니다. 설정에서 바꿀 수 있습니다.' }).show();
    }
  });
  handle('tray-state', state => {
    const count = value => Number.isInteger(value) && value >= 0 && value < 1000 ? value : 0;
    trayState = { working: count(state?.working), waiting: count(state?.waiting), busy: count(state?.busy) };
    updateTray();
  });
  handle('close-to-tray', enabled => { closeToTray = enabled === true; });
  handle('auto-update', enabled => { autoUpdate = enabled === true; if (autoUpdate) startAutoUpdate(); return app.isPackaged; });
  handle('update-install', () => installUpdateNow());
  window.on('closed', () => {
    window = null;
    gitWatcher.stop();
    statusServer?.close();
    capTokens.clear();
    updateSleepBlocker();
    closeGrace.flush(); // 닫은 셸은 서비스가 가진 것도 끝낸다
    // 서비스가 가진 터미널은 끝내지 않고 연결만 끊는다(다시 켠 창이 붙는다). 이 창이 가진 PTY만 닫는다.
    for (const [id, session] of sessions) if (!session.remote) close(id);
    serviceHost?.stop();
    talk.shutdown().catch(error => appLog().warn('talk-stop', error));
    codexHost.shutdown();
  });
  // 도메인별 IPC(main/ipc/*.cjs). 새 기능은 main.cjs 대신 여기에 파일을 더한다.
  require('./main/ipc/index.cjs').registerAll({
    finishCloses: () => closeGrace.flushAndSettle(),
    handle, app, shell, dialog, shellExe, changes, files, probe, codexHost, modelCatalog, sessionBus, getRuns: () => runs,
    claudeAuthStatus, agentHooksReady: () => !!agentHooks,
    capTokens, statusFile: () => statusServer?.file ?? null, service: () => serviceHost, talk, agents: require('./main/provider-host.cjs').providerHostFor(app),
    updateNotesFile, checkForUpdate, appLog: appLog(), diagnosticState,
    onCodexRateLimits: listener => codexRateLimitListeners.add(listener),
    getWindow: () => window,
    send: (channel, ...args) => window?.webContents.send(channel, ...args)
  });
  window.loadFile('index.html');
});

app.on('window-all-closed', () => app.quit());
app.on('quit', () => { tray?.destroy(); tray = null; clearInterval(updateTimer); try { runs?.dispose(); } catch {} });
