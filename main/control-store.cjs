// T24 제어 설정(설계 6단계 §3.1): 창·실행 서비스·CLI가 함께 읽는 한 파일 userData/control.json.
// 읽기는 늘 허용, 나머지는 켜야 한다. 예외: 독립 작업(jobs)은 예전부터 기본 켜짐이라 호환을 위해 그대로 둔다.
// 우선순위: 환경 변수 끔(HERMIT_*=0) > control.json > 기본값. 예전 위치(창 localStorage, jobs.disabled)에서 한 번 옮긴다.
const fs = require('node:fs');
const path = require('node:path');

const ITEMS = Object.freeze({
  input: { label: '터미널 입력·닫기', fallback: false },
  agentPanes: { label: '에이전트 터미널 포함', fallback: false },
  start: { label: '실행 시작', fallback: false },
  jobs: { label: '독립 작업 시작·취소', fallback: true },
  pipelines: { label: '파이프라인 제어', fallback: false },
  remote: { label: '원격 실행', fallback: false },
  providers: { label: '외부 공급자', fallback: false },
  mcp: { label: 'MCP 서버', fallback: false }
});
// 환경 변수로 끄기. HERMIT_CONTROL=0은 읽기 말고 모두 끈다.
const ENV_OFF = Object.freeze({ jobs: 'HERMIT_JOBS', remote: 'HERMIT_REMOTE', providers: 'HERMIT_PROVIDER_ADAPTER', mcp: 'HERMIT_MCP' });

function file(root) { return path.join(root, 'control.json'); }
function legacyJobsFile(root) { return path.join(root, 'jobs.disabled'); }

function defaults(root) {
  const values = Object.fromEntries(Object.entries(ITEMS).map(([key, item]) => [key, item.fallback]));
  if (fs.existsSync(legacyJobsFile(root))) values.jobs = false;
  // 창의 localStorage에 있던 입력·에이전트 값은 창이 처음 붙을 때 옮긴다(migrateLegacy).
  return { version: 1, read: true, ...values, pendingLegacy: true, updatedAt: 0, updatedBy: null };
}

function normalize(raw, root) {
  const base = defaults(root);
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return base;
  const out = { ...base, pendingLegacy: raw.pendingLegacy === true, updatedAt: Number.isSafeInteger(raw.updatedAt) ? raw.updatedAt : 0,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy.slice(0, 40) : null };
  for (const key of Object.keys(ITEMS)) if (typeof raw[key] === 'boolean') out[key] = raw[key];
  return out;
}

function readFile(root) {
  try { return normalize(JSON.parse(fs.readFileSync(file(root), 'utf8')), root); }
  catch { return defaults(root); }
}

function writeAtomic(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.' + process.pid + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(value, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, target);
}

// 환경 변수 끔을 반영한 실제 값. reasons: 끈 이유(설정 화면·doctor가 보인다).
function effective(stored, env = process.env) {
  const out = { read: true };
  const reasons = {};
  const all = env.HERMIT_CONTROL === '0';
  for (const key of Object.keys(ITEMS)) {
    const envName = ENV_OFF[key];
    if (all) { out[key] = false; reasons[key] = 'HERMIT_CONTROL=0'; }
    else if (envName && env[envName] === '0') { out[key] = false; reasons[key] = envName + '=0'; }
    else out[key] = stored[key] === true;
  }
  if (env.HERMIT_CAP) for (const key of ['start', 'jobs', 'remote', 'providers', 'mcp']) { out[key] = false; reasons[key] = 'HERMIT_CAP'; }
  return { values: out, reasons };
}

function createControlStore(root, { env = process.env, now = Date.now } = {}) {
  let cache = null, stamp = null;
  function stored() {
    let mtime = null;
    try { mtime = fs.statSync(file(root)).mtimeMs; } catch {}
    if (!cache || mtime !== stamp) { cache = readFile(root); stamp = mtime; }
    return cache;
  }
  function save(next, by) {
    const value = { ...next, version: 1, read: true, updatedAt: now(), updatedBy: by ?? null };
    writeAtomic(file(root), value);
    // 예전 작업 CLI(jobs.disabled만 보는 판)와 맞춘다.
    try { if (value.jobs) fs.rmSync(legacyJobsFile(root), { force: true }); else fs.writeFileSync(legacyJobsFile(root), 'disabled'); } catch {}
    cache = null;
    return get();
  }
  function get() {
    const value = stored();
    const { values, reasons } = effective(value, env);
    return { stored: Object.fromEntries(['read', ...Object.keys(ITEMS)].map(key => [key, key === 'read' ? true : value[key]])), values, reasons,
      updatedAt: value.updatedAt, updatedBy: value.updatedBy, pendingLegacy: value.pendingLegacy === true };
  }
  function set(patch, by = null) {
    if (!patch || typeof patch !== 'object') throw Object.assign(Error('잘못된 제어 설정입니다.'), { code: 'invalid' });
    const current = stored();
    const next = { ...current };
    for (const [key, value] of Object.entries(patch)) {
      if (!ITEMS[key] || typeof value !== 'boolean') throw Object.assign(Error('모르는 제어 항목입니다: ' + key), { code: 'invalid' });
      next[key] = value;
    }
    return save(next, by);
  }
  // 창이 예전 localStorage 값을 들고 처음 붙으면 한 번만 옮긴다. 그 뒤로는 control.json이 기준이다.
  function migrateLegacy(legacy) {
    const current = stored();
    if (!current.pendingLegacy) return get();
    const next = { ...current, pendingLegacy: false };
    if (legacy && typeof legacy === 'object') {
      if (typeof legacy.input === 'boolean') next.input = legacy.input;
      if (typeof legacy.agentPanes === 'boolean') next.agentPanes = legacy.agentPanes;
    }
    return save(next, 'migrate');
  }
  const allowed = key => get().values[key] === true;
  return { get, set, migrateLegacy, allowed, file: file(root) };
}

module.exports = { createControlStore, ITEMS, effective, file };
