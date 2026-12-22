// 에이전트 보조 IPC(A1): Antigravity(agy) ~/.gemini/config/hooks.json의 'hermit-status' 묶음 상태·설치·제거.
// 설정의 에이전트 탭에서 명시적으로 설치·제거한다. 훅 스크립트는 Hermit 환경 변수(WORKBENCH_HOOK_PIPE)가 있을 때만 보낸다.
// 전역 hooks.json에는 앱 설치 경로가 아니라 데이터 폴더의 고정 사본(userData/shell/agent-hook.ps1) 경로를 적는다.
// 설치 폴더를 바꾸거나 개발판(npm start)에서 설치해도 경로가 깨지거나 저장소 경로가 남지 않는다(계획 D7).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { agyHooksBundle } = require('../../agent-hooks.cjs');
const { readCliConfig } = require('../cli-config-reader.cjs');

const BUNDLE_KEY = 'hermit-status';

function defaultHooksPath(homeDir = os.homedir()) {
  return path.join(homeDir, '.gemini', 'config', 'hooks.json');
}

function readHooksFile(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function agyHooksStatus({ filePath = defaultHooksPath() } = {}) {
  const data = readHooksFile(filePath);
  return { installed: Object.hasOwn(data, BUNDLE_KEY), filePath };
}

function agyHooksInstall({ filePath = defaultHooksPath(), script = path.join(__dirname, '..', '..', 'agent-hook.ps1') } = {}) {
  const data = readHooksFile(filePath);
  data[BUNDLE_KEY] = agyHooksBundle(script);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return { installed: true, filePath };
}

// 앱의 agent-hook.ps1을 고정 위치에 복사한다. 내용이 같으면 쓰지 않는다. 돌려주는 값: 고정 사본 경로.
function stableHookScript(userData, source = path.join(__dirname, '..', '..', 'agent-hook.ps1')) {
  const target = path.join(userData, 'shell', 'agent-hook.ps1');
  const bytes = fs.readFileSync(source);
  let current = null;
  try { current = fs.readFileSync(target); } catch {}
  if (!current || !current.equals(bytes)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, target);
  }
  return target;
}

// 앱을 시작할 때: 묶음이 설치돼 있으면 고정 사본을 최신으로 맞추고, 예전 경로(설치 폴더·저장소)를 가리키면 고정 경로로 다시 쓴다.
function refreshAgyHooks({ filePath = defaultHooksPath(), userData = undefined, source = undefined } = {}) {
  const data = readHooksFile(filePath);
  const installed = Object.hasOwn(data, BUNDLE_KEY);
  if (!installed || !userData) return { installed, rewritten: false };
  const bundle = agyHooksBundle(stableHookScript(userData, source));
  if (JSON.stringify(data[BUNDLE_KEY]) === JSON.stringify(bundle)) return { installed, rewritten: false };
  data[BUNDLE_KEY] = bundle;
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return { installed, rewritten: true };
}

function agyHooksRemove({ filePath = defaultHooksPath() } = {}) {
  const data = readHooksFile(filePath);
  if (Object.hasOwn(data, BUNDLE_KEY)) {
    delete data[BUNDLE_KEY];
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }
  return { installed: false, filePath };
}

module.exports = context => {
  const { handle, app } = context;
  const userData = app?.getPath?.('userData');
  // 임시 데이터 폴더로 띄운 개발·시험 실행(AGENT_WORKBENCH_PROFILE)은 사용자의 전역 hooks.json을 고쳐 쓰지 않는다
  // (곧 지워질 임시 경로를 가리키게 된다).
  const isolated = !app?.isPackaged && !!process.env.AGENT_WORKBENCH_PROFILE;
  if (!isolated) { try { refreshAgyHooks({ userData }); } catch {} }
  handle('agy-hooks-status', () => agyHooksStatus());
  handle('agy-hooks-install', () => agyHooksInstall(userData ? { script: stableHookScript(userData) } : {}));
  handle('agy-hooks-remove', () => agyHooksRemove());
  handle('agent-cli-config', provider => {
    if (typeof provider !== 'string' || !['claude', 'codex', 'agy'].includes(provider.trim().toLowerCase())) {
      return { provider: '', model: null, effort: null, source: null, found: false };
    }
    return readCliConfig(provider);
  });
};

module.exports.agyHooksStatus = agyHooksStatus;
module.exports.agyHooksInstall = agyHooksInstall;
module.exports.agyHooksRemove = agyHooksRemove;
module.exports.stableHookScript = stableHookScript;
module.exports.refreshAgyHooks = refreshAgyHooks;
