// 실행 서비스 진입점: ELECTRON_RUN_AS_NODE=1로 Hermit.exe(개발 실행이면 electron.exe)가 Node로 실행한다.
// 인수: <userData> <앱 폴더> <앱 버전>. node-pty는 Electron ABI로 빌드된 것을 그대로 쓴다.
// GUI가 없을 때 사람이 봐야 하는 사건(승인·입력 대기, 실패)이 오면 트레이 전용 창(--tray-only)을 띄운다(설계 §4.8).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createService } = require('./server.cjs');
const { createWorkflowEngine } = require('./workflow-engine.cjs');
const { createPipelineStore } = require('../pipelines.cjs');

const [root, appDir, appVersion = '0.0.0'] = process.argv.slice(2);
if (!root || !appDir) process.exit(2);
// Node 모드 표시는 시작에만 필요하다. 남겨 두면 이 서비스가 띄운 셸 안에서 실행한 Electron 앱(VS Code 등)이 Node로 뜬다.
delete process.env.ELECTRON_RUN_AS_NODE;
process.title = 'Hermit 실행 서비스';

const logFile = path.join(root, 'service', 'service.log');
function log(line) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const size = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    if (size > 512 * 1024) fs.renameSync(logFile, logFile + '.old');
    fs.appendFileSync(logFile, new Date().toISOString() + ' ' + String(line).slice(0, 2000) + '\n');
  } catch {}
}
process.on('uncaughtException', e => { log('uncaught ' + (e?.stack ?? e)); });
process.on('unhandledRejection', e => { log('unhandled ' + (e instanceof Error ? (e.stack ?? e.message) : e)); });

const pty = require('node-pty');
const { createHookServer } = require(path.join(appDir, 'agent-hooks.cjs'));
const idleMs = Number(process.env.HERMIT_SERVICE_IDLE_MS) > 0 ? Number(process.env.HERMIT_SERVICE_IDLE_MS) : 10 * 60 * 1000;
let attentionAt = 0;

// 독립 작업 승인 조정자(설계 §4.3 C): 서비스가 살아 있는 동안 서비스 안에서 돈다. 작업자는 지금처럼 작업별 프로세스다.
// 이미 따로 도는 조정자가 있으면 그것이 끝날 때(5초 유휴) 넘겨받는다. HERMIT_SERVICE_JOBS=0이면 옮기지 않는다.
let jobs = null;
function tryJobs() {
  if (jobs || process.env.HERMIT_SERVICE_JOBS === '0') return;
  try { jobs = require(path.join(appDir, 'main', 'job-service.cjs')).serve(root, { idleExit: false }); if (jobs) log('jobs coordinator ' + jobs.epoch); }
  catch (e) { log('jobs ' + e.message); jobs = null; }
}
const jobsTimer = setInterval(tryJobs, 3000);
jobsTimer.unref();
const jobsHost = { state: () => ({ hosted: !!jobs, epoch: jobs?.epoch ?? null }), active: () => jobs ? jobs.active() : false, close: () => { clearInterval(jobsTimer); jobs?.close(); jobs = null; } };

// 채팅 실행기(설계 §4.3 B): 공급자 확인(probe)은 앱과 같은 모듈을 쓴다.
const shellExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const chatFactory = process.env.HERMIT_SERVICE_CHAT === '0' ? null : ({ sendEvent }) => {
  const { probe, useProbeCache } = require(path.join(appDir, 'agent.cjs'));
  useProbeCache(path.join(root, 'agents.json'));
  return require(path.join(appDir, 'main', 'chat-runner.cjs')).createChatRunner({ probe, shellExe, sendEvent });
};

// 대화 연결(승인과 질문에 답할 수 있는 채팅). 처음 쓸 때까지 아무것도 띄우지 않는다.
const linksFactory = process.env.HERMIT_SERVICE_CHAT === '0' ? null : ({ emit }) => {
  const { probe, useProbeCache } = require(path.join(appDir, 'agent.cjs'));
  useProbeCache(path.join(root, 'agents.json'));
  const { createLinks } = require('../links/links.cjs'), { codexProvider } = require('../links/codex.cjs');
  return createLinks({ emit, providers: { codex: codexProvider({ find: async () => (await probe(shellExe, 'codex', os.homedir()))?.file ?? null }) } });
};

const triggerAttention = () => {
  // 개발·시험 실행은 창을 띄우지 않는다(HERMIT_SERVICE_ATTENTION=0). 1분에 한 번만.
  if (process.env.HERMIT_SERVICE_ATTENTION === '0' || Date.now() - attentionAt < 60000) return;
  attentionAt = Date.now();
  const exe = process.env.HERMIT_GUI_EXE || process.execPath;
  const args = process.env.HERMIT_GUI_EXE || !/electron(\.exe)?$/i.test(exe) ? ['--tray-only'] : [appDir, '--tray-only'];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try { spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, env }).unref(); log('attention: tray-only'); } catch (e) { log('attention failed ' + e.message); }
};

const workflowStore = createPipelineStore({ folder: path.join(root, 'runs', 'pipelines') });
const workflowEngine = createWorkflowEngine({
  store: workflowStore,
  notifier: { notify: () => triggerAttention() }
});

const service = createService({
  root, appVersion, idleMs, log, jobsHost, chatFactory, linksFactory, workflowEngine, evidence: require('./evidence.cjs').capture, appDir,
  ptyFactory: (file, args, options) => pty.spawn(file, args, options),
  hookFactory: ({ directory, isPane, onEvent }) => createHookServer({ directory, script: path.join(appDir, 'agent-hook.ps1'), isPane, onEvent }),
  onAttention: triggerAttention,
  onExit: reason => { log('exit ' + reason); setTimeout(() => process.exit(0), 50); }
});

process.on('SIGTERM', () => service.stop('signal'));
process.on('SIGINT', () => service.stop('signal'));
Promise.resolve(service.start()).then(ok => {
  if (!ok) { log('another service owns ' + root); process.exit(0); }
  log('started pid ' + process.pid + ' v' + appVersion);
  tryJobs();
}, e => { log('start failed ' + (e?.stack ?? e)); process.exit(1); });
