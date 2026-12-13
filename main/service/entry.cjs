// 실행 서비스 진입점: ELECTRON_RUN_AS_NODE=1로 Hermit.exe(개발 실행이면 electron.exe)가 Node로 실행한다.
// 인수: <userData> <앱 폴더> <앱 버전>. node-pty는 Electron ABI로 빌드된 것을 그대로 쓴다.
// GUI가 없을 때 사람이 봐야 하는 사건(승인·입력 대기, 실패)이 오면 트레이 전용 창(--tray-only)을 띄운다(설계 §4.8).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createService } = require('./server.cjs');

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
process.on('unhandledRejection', e => { log('unhandled ' + (e?.stack ?? e)); });

const pty = require('node-pty');
const { createHookServer } = require(path.join(appDir, 'agent-hooks.cjs'));
const idleMs = Number(process.env.HERMIT_SERVICE_IDLE_MS) > 0 ? Number(process.env.HERMIT_SERVICE_IDLE_MS) : 10 * 60 * 1000;
let attentionAt = 0;

const service = createService({
  root, appVersion, idleMs, log,
  ptyFactory: (file, args, options) => pty.spawn(file, args, options),
  hookFactory: ({ directory, isPane, onEvent }) => createHookServer({ directory, script: path.join(appDir, 'agent-hook.ps1'), isPane, onEvent }),
  onAttention: () => {
    // 개발·시험 실행은 창을 띄우지 않는다(HERMIT_SERVICE_ATTENTION=0). 1분에 한 번만.
    if (process.env.HERMIT_SERVICE_ATTENTION === '0' || Date.now() - attentionAt < 60000) return;
    attentionAt = Date.now();
    const exe = process.env.HERMIT_GUI_EXE || process.execPath;
    const args = process.env.HERMIT_GUI_EXE || !/electron(\.exe)?$/i.test(exe) ? ['--tray-only'] : [appDir, '--tray-only'];
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try { spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, env }).unref(); log('attention: tray-only'); } catch (e) { log('attention failed ' + e.message); }
  },
  onExit: reason => { log('exit ' + reason); setTimeout(() => process.exit(0), 50); }
});

process.on('SIGTERM', () => service.stop('signal'));
process.on('SIGINT', () => service.stop('signal'));
Promise.resolve(service.start()).then(ok => {
  if (!ok) { log('another service owns ' + root); process.exit(0); }
  log('started pid ' + process.pid + ' v' + appVersion);
}, e => { log('start failed ' + (e?.stack ?? e)); process.exit(1); });
