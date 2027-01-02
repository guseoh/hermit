// A4: Claude(~/.claude/settings.json)와 Codex(~/.codex/config.toml) 설정 파일에서
// 모델·추론·권한 기본값 키만 읽기 전용으로 읽고 30초 캐시한다(T-D9).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isEffort } = require('../renderer/core/efforts.cjs');
const { isModelId } = require('../renderer/core/model-id.cjs');

const CACHE_TTL_MS = 30 * 1000;
const MAX_VALUE_LEN = 64;
const ALLOWED_PROVIDERS = new Set(['claude', 'codex', 'agy']);

const cache = new Map(); // provider -> { at, value }

function cleanValue(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_VALUE_LEN) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

// TOML 최상위(테이블 헤더 이전) 키에서만 문자열 값을 뽑는다(주석·하위 테이블 무시).
function parseTopLevelTomlKeys(text, allowedKeys) {
  const result = {};
  const lines = String(text ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    // [table] 또는 [[array_table]] 시작 이후는 최상위가 아니다.
    if (/^\[/.test(line)) break;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!allowedKeys.has(key)) continue;
    let rhs = line.slice(eq + 1).trim();
    let val = null;
    if (rhs.startsWith('"')) {
      const m = /^"((?:[^"\\]|\\.)*)"/.exec(rhs);
      if (m) {
        try { val = JSON.parse('"' + m[1] + '"'); } catch { val = m[1]; }
      }
    } else if (rhs.startsWith("'")) {
      const m = /^'([^']*)'/.exec(rhs);
      if (m) val = m[1];
    } else {
      val = rhs.replace(/\s+#.*$/, '').trim();
    }
    const clean = cleanValue(val);
    if (clean) result[key] = clean;
  }
  return result;
}

// Claude Code는 추론 수준을 모델마다 적는다(modelSettings['claude-opus-5-6'].effortLevel).
function claudeEfforts(settings) {
  const entries = settings && typeof settings === 'object' ? Object.entries(settings) : [];
  return Object.fromEntries(entries.filter(([id, value]) => isModelId('claude', id) && isEffort('claude', value?.effortLevel)).map(([id, value]) => [id, value.effortLevel]));
}

function readClaudeConfig({ homeDir = os.homedir(), claudeConfigDir = process.env.CLAUDE_CONFIG_DIR } = {}) {
  const base = claudeConfigDir || path.join(homeDir, '.claude');
  const filePath = path.join(base, 'settings.json');
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const model = parsed && typeof parsed === 'object' ? cleanValue(parsed.model) : null;
    const permission = cleanValue(parsed?.permissions?.defaultMode);
    const efforts = claudeEfforts(parsed?.modelSettings);
    return { provider: 'claude', model, effort: null, ...(Object.keys(efforts).length ? { efforts } : {}), ...(permission ? { permission } : {}), source: 'settings.json', found: Boolean(model) };
  } catch {
    return { provider: 'claude', model: null, effort: null, source: 'settings.json', found: false };
  }
}

function readCodexConfig({ homeDir = os.homedir(), codexHomeDir = process.env.CODEX_HOME } = {}) {
  const base = codexHomeDir || path.join(homeDir, '.codex');
  const filePath = path.join(base, 'config.toml');
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const keys = parseTopLevelTomlKeys(raw, new Set(['model', 'model_reasoning_effort', 'sandbox_mode']));
    const model = keys.model ?? null;
    const effort = keys.model_reasoning_effort ?? null;
    return { provider: 'codex', model, effort, ...(keys.sandbox_mode ? { permission: keys.sandbox_mode } : {}), source: 'config.toml', found: Boolean(model || effort) };
  } catch {
    return { provider: 'codex', model: null, effort: null, source: 'config.toml', found: false };
  }
}

function readCliConfig(provider, options = {}) {
  const id = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  if (!ALLOWED_PROVIDERS.has(id)) {
    return { provider: id || 'unknown', model: null, effort: null, source: null, found: false };
  }
  const now = typeof options.now === 'number' ? options.now : Date.now();
  const useCache = !options.bypassCache && !options.homeDir && !options.claudeConfigDir && !options.codexHomeDir;
  if (useCache) {
    const entry = cache.get(id);
    if (entry && now - entry.at < CACHE_TTL_MS) return { ...entry.value };
  }

  let value;
  if (id === 'claude') value = readClaudeConfig(options);
  else if (id === 'codex') value = readCodexConfig(options);
  else value = { provider: id, model: null, effort: null, source: null, found: false };

  if (useCache) cache.set(id, { at: now, value });
  return { ...value };
}

function clearCliConfigCache() {
  cache.clear();
}

module.exports = {
  CACHE_TTL_MS,
  parseTopLevelTomlKeys,
  readCliConfig,
  clearCliConfigCache
};
