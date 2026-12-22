// Antigravity CLI(agy) 사용량 한도 조회(5시간·주간, 모델 그룹별).
// `agy --print "/usage" --output-format json`은 토큰을 소모하지 않고 구조화된 JSON을 돌려준다.
const { execFile } = require('node:child_process');

// agy CLI는 language server 부팅을 포함해 20~35초 걸릴 수 있으므로 여유 있는 타임아웃을 둔다.
const TIMEOUT_MS = 45000;
const MAX_BUFFER = 2 * 1024 * 1024;
const AUTH_ERROR_PATTERN = /(?:unauthenticated|not logged in|sign in|login required|authenticate)/i;

function parseResetTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const sec = value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
    return sec > 0 ? sec : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000);
  }
  return null;
}

function parseBucketWindow(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  const remaining = Number(bucket.remaining_fraction ?? bucket.remainingFraction);
  let usedPercent;
  if (Number.isFinite(remaining)) {
    usedPercent = Math.max(0, Math.min(100, (1 - remaining) * 100));
  } else {
    const direct = Number(bucket.usedPercent ?? bucket.utilization);
    if (!Number.isFinite(direct)) return null;
    usedPercent = Math.max(0, Math.min(100, direct));
  }
  return {
    usedPercent,
    resetsAt: parseResetTime(bucket.reset_time ?? bucket.resetTime ?? bucket.resets_at ?? bucket.resetsAt)
  };
}

function classifyWindowKind(bucket) {
  const hint = `${bucket?.window ?? ''} ${bucket?.id ?? ''} ${bucket?.name ?? ''}`.toLowerCase();
  if (/\b5h\b|five[\s_-]?hour|5[\s_-]?hour/.test(hint)) return 'session';
  if (/weekly|7d|seven[\s_-]?day/.test(hint)) return 'weekly';
  return null;
}

function extractJsonPayload(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {}
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('{')) continue;
    try {
      return JSON.parse(line);
    } catch {}
  }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(text.slice(first, last + 1));
    } catch {}
  }
  return null;
}

function pickTighter(current, candidate) {
  if (!candidate) return current;
  if (!current) return candidate;
  return candidate.usedPercent > current.usedPercent ? candidate : current;
}

function parseAgyUsagePayload(raw, now = Date.now()) {
  const payload = typeof raw === 'string' ? extractJsonPayload(raw) : raw;
  const rawGroups = payload?.command?.data?.groups ?? payload?.data?.groups ?? payload?.groups;
  if (!Array.isArray(rawGroups) || !rawGroups.length) {
    return {
      provider: 'agy',
      installed: true,
      plan: null,
      session: null,
      weekly: null,
      groups: null,
      status: 'unsupported',
      reason: '한도 정보 없음',
      updatedAt: now
    };
  }

  const groups = [];
  let session = null;
  let weekly = null;

  for (const group of rawGroups) {
    const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
    let groupSession = null;
    let groupWeekly = null;
    for (const bucket of buckets) {
      const kind = classifyWindowKind(bucket);
      const parsed = parseBucketWindow(bucket);
      if (!kind || !parsed) continue;
      if (kind === 'session') groupSession = pickTighter(groupSession, parsed);
      else if (kind === 'weekly') groupWeekly = pickTighter(groupWeekly, parsed);
    }
    if (!groupSession && !groupWeekly) continue;
    groups.push({
      name: String(group?.name ?? '').trim() || 'Models',
      description: String(group?.description ?? '').trim() || '',
      session: groupSession,
      weekly: groupWeekly
    });
    session = pickTighter(session, groupSession);
    weekly = pickTighter(weekly, groupWeekly);
  }

  if (!session && !weekly) {
    return {
      provider: 'agy',
      installed: true,
      plan: null,
      session: null,
      weekly: null,
      groups: null,
      status: 'unsupported',
      reason: '한도 정보 없음',
      updatedAt: now
    };
  }

  return {
    provider: 'agy',
    installed: true,
    plan: null,
    session,
    weekly,
    groups,
    status: 'ok',
    reason: '',
    updatedAt: now
  };
}

function createAgyLimitsFetcher({ execFileImpl = execFile, timeoutMs = TIMEOUT_MS } = {}) {
  let inFlight = null;

  function runCommand(executable, cwd) {
    return new Promise((resolve, reject) => {
      execFileImpl(
        executable,
        ['--print', '/usage', '--output-format', 'json'],
        { cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_BUFFER },
        (error, stdout, stderr) => {
          if (error) {
            error.stdout = stdout;
            error.stderr = stderr;
            reject(error);
            return;
          }
          resolve(String(stdout ?? ''));
        }
      );
    });
  }

  async function fetchLimits({ executable = undefined, cwd = undefined, now = Date.now() } = {}) {
    if (!executable) {
      return {
        provider: 'agy',
        installed: false,
        plan: null,
        session: null,
        weekly: null,
        groups: null,
        status: 'missing',
        reason: 'CLI 없음',
        updatedAt: now
      };
    }
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const stdout = await runCommand(executable, cwd);
        return parseAgyUsagePayload(stdout, now);
      } catch (error) {
        const combined = `${error?.message ?? ''}\n${error?.stdout ?? ''}\n${error?.stderr ?? ''}`;
        if (AUTH_ERROR_PATTERN.test(combined)) {
          return {
            provider: 'agy',
            installed: true,
            plan: null,
            session: null,
            weekly: null,
            groups: null,
            status: 'signed-out',
            reason: '로그인 필요',
            updatedAt: now
          };
        }
        return {
          provider: 'agy',
          installed: true,
          plan: null,
          session: null,
          weekly: null,
          groups: null,
          status: 'failed',
          reason: '조회 실패',
          updatedAt: now
        };
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  return { fetchLimits };
}

module.exports = {
  createAgyLimitsFetcher,
  parseAgyUsagePayload,
  parseBucketWindow,
  parseResetTime
};
