// Claude Code OAuth 사용량 한도 조회(5시간·7일).
// ~/.claude/.credentials.json(또는 CLAUDE_CONFIG_DIR)의 토큰을 읽기만 하며, 파일에 쓰거나 갱신하지 않는다.
// 토큰은 api.anthropic.com으로만 보내고 렌더러·로그로 넘기지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';
const TIMEOUT_MS = 10000;
const RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1000;

function formatPlan(subscriptionType, rateLimitTier) {
  const sub = String(subscriptionType ?? '').trim().toLowerCase();
  const tier = String(rateLimitTier ?? '').trim().toLowerCase();
  if (!sub && !tier) return null;
  if (tier.includes('max_20x')) return 'Max 20x';
  if (tier.includes('max_5x')) return 'Max 5x';
  if (sub === 'max') return 'Max';
  if (sub === 'pro') return 'Pro';
  if (sub === 'team') return 'Team';
  if (sub === 'enterprise') return 'Enterprise';
  return sub ? sub[0].toUpperCase() + sub.slice(1) : null;
}

function readCredentials(configDir) {
  const base = configDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const file = path.join(base, '.credentials.json');
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const oauth = raw?.claudeAiOauth;
    if (!oauth || typeof oauth !== 'object') return null;
    const accessToken = typeof oauth.accessToken === 'string' && oauth.accessToken.trim() ? oauth.accessToken.trim() : null;
    const plan = formatPlan(oauth.subscriptionType, oauth.rateLimitTier);
    return { accessToken, plan };
  } catch {
    return null;
  }
}

function parseResetsAt(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return null;
}

function parseWindow(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const usedPercent = Number(entry.utilization ?? entry.usedPercent);
  if (!Number.isFinite(usedPercent)) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, usedPercent)),
    resetsAt: parseResetsAt(entry.resets_at ?? entry.resetsAt)
  };
}

function createClaudeLimitsFetcher({ configDir = undefined, endpoint = DEFAULT_ENDPOINT, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  let backoffUntil = 0;
  let lastResult = null;

  async function fetchLimits({ now = Date.now() } = {}) {
    const creds = readCredentials(configDir);
    if (!creds?.accessToken) {
      lastResult = {
        provider: 'claude',
        plan: creds?.plan ?? null,
        session: null,
        weekly: null,
        status: 'signed-out',
        reason: '로그인 필요',
        updatedAt: now
      };
      return lastResult;
    }

    if (now < backoffUntil && lastResult) {
      return { ...lastResult, status: 'rate-limited', reason: '요청 제한(잠시 후 다시)', updatedAt: now };
    }

    try {
      const response = await fetchImpl(endpoint, {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + creds.accessToken,
          'anthropic-beta': 'oauth-2025-04-20',
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (response.status === 401 || response.status === 403) {
        lastResult = {
          provider: 'claude',
          plan: creds.plan,
          session: null,
          weekly: null,
          status: 'stale-token',
          reason: '토큰 만료 · Claude Code를 한 번 실행하면 갱신됩니다',
          updatedAt: now
        };
        return lastResult;
      }

      if (response.status === 429) {
        backoffUntil = now + RATE_LIMIT_BACKOFF_MS;
        lastResult = {
          provider: 'claude',
          plan: creds.plan,
          session: lastResult?.session ?? null,
          weekly: lastResult?.weekly ?? null,
          status: 'rate-limited',
          reason: '요청 제한(잠시 후 다시)',
          updatedAt: now
        };
        return lastResult;
      }

      if (!response.ok) {
        lastResult = {
          provider: 'claude',
          plan: creds.plan,
          session: null,
          weekly: null,
          status: 'failed',
          reason: '조회 실패 (HTTP ' + response.status + ')',
          updatedAt: now
        };
        return lastResult;
      }

      const body = await response.json();
      const session = parseWindow(body?.five_hour);
      const weekly = parseWindow(body?.seven_day);
      if (!session && !weekly) {
        lastResult = {
          provider: 'claude',
          plan: creds.plan,
          session: null,
          weekly: null,
          status: 'unsupported',
          reason: '한도 정보 없음',
          updatedAt: now
        };
        return lastResult;
      }

      backoffUntil = 0;
      lastResult = {
        provider: 'claude',
        plan: creds.plan,
        session,
        weekly,
        status: 'ok',
        reason: '',
        updatedAt: now
      };
      return lastResult;
    } catch {
      lastResult = {
        provider: 'claude',
        plan: creds.plan,
        session: null,
        weekly: null,
        status: 'failed',
        reason: '조회 실패',
        updatedAt: now
      };
      return lastResult;
    }
  }

  return { fetchLimits };
}

module.exports = { createClaudeLimitsFetcher, readCredentials, formatPlan, parseWindow, DEFAULT_ENDPOINT };
