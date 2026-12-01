// 에이전트 보조 IPC(A1): Antigravity(agy) ~/.gemini/config/hooks.json의 'hermit-status' 묶음 상태·설치·제거.
// 설정의 에이전트 탭에서 명시적으로 설치·제거한다. 훅 스크립트는 Hermit 환경 변수(WORKBENCH_HOOK_PIPE)가 있을 때만 보낸다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { agyHooksBundle } = require('../../agent-hooks.cjs');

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

function agyHooksRemove({ filePath = defaultHooksPath() } = {}) {
  const data = readHooksFile(filePath);
  if (Object.hasOwn(data, BUNDLE_KEY)) {
    delete data[BUNDLE_KEY];
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }
  return { installed: false, filePath };
}

module.exports = context => {
  const { handle } = context;
  handle('agy-hooks-status', () => agyHooksStatus());
  handle('agy-hooks-install', () => agyHooksInstall());
  handle('agy-hooks-remove', () => agyHooksRemove());
};

module.exports.agyHooksStatus = agyHooksStatus;
module.exports.agyHooksInstall = agyHooksInstall;
module.exports.agyHooksRemove = agyHooksRemove;
