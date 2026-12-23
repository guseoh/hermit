// 에이전트 한도 통합 IPC: agent-limits-get, agent-limits-refresh, agent-limits-updated.
// Codex(app-server account/rateLimits/read + planType), Claude(main/claude-limits.cjs), agy(main/agy-limits.cjs).
const { createClaudeLimitsFetcher } = require('../claude-limits.cjs');
const agents = require('../../agents.js');
const { createAgyLimitsFetcher } = require('../agy-limits.cjs');

function formatCodexPlan(planType) {
  const raw = String(planType ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'plus') return 'Plus';
  if (raw === 'pro') return 'Pro';
  if (raw === 'team') return 'Team';
  if (raw === 'enterprise') return 'Enterprise';
  if (raw === 'free') return 'Free';
  return raw[0].toUpperCase() + raw.slice(1);
}

function normalizeCodexWindow(win) {
  if (!win || !Number.isFinite(win.usedPercent)) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, Number(win.usedPercent))),
    resetsAt: Number.isFinite(win.resetsAt) ? Math.floor(win.resetsAt) : null
  };
}

function normalizeCodexLimits(data, installed = true, now = Date.now()) {
  if (!installed) {
    return { provider: 'codex', installed: false, plan: null, session: null, weekly: null, status: 'missing', reason: 'CLI 없음', updatedAt: now };
  }
  const bucket = data?.rateLimitsByLimitId?.codex ?? data?.rateLimits ?? data;
  const session = normalizeCodexWindow(bucket?.primary);
  const weekly = normalizeCodexWindow(bucket?.secondary);
  const plan = formatCodexPlan(bucket?.planType ?? data?.rateLimits?.planType ?? data?.planType);
  if (!session && !weekly) {
    return { provider: 'codex', installed: true, plan, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: now };
  }
  return { provider: 'codex', installed: true, plan, session, weekly, status: 'ok', reason: '', updatedAt: now };
}

// 조회 결과를 기록한다(v3 7.1): 성공 시각(updatedAt)·실패 시각(failedAt)·다시 시도할 수 있는 시각(retryAt)은 서로 다른 값이다.
// 잠깐 실패하면 지난 성공 값과 그 시각을 지키고 까닭만 붙인다. 성공한 적이 없으면 조회한 적 없는 것(0)으로 둔다.
// 로그아웃·미설치처럼 지난 값이 더는 맞지 않는 결과는 그대로 바꾼다.
const RETRYABLE = new Set(['failed', 'rate-limited']);
function createLimitsMemory() {
  const good = {};
  return (provider, entry, now = Date.now()) => {
    if (entry.status === 'ok') {
      const kept = entry.heldReason ? { failedAt: entry.failedAt ?? now, retryAt: entry.retryAt ?? null } : { failedAt: null, retryAt: null };
      return good[provider] = { ...entry, ...kept };
    }
    const facts = { failedAt: entry.failedAt ?? now, retryAt: entry.retryAt ?? null };
    if (!RETRYABLE.has(entry.status)) { delete good[provider]; return { ...entry, ...(entry.status === 'stale-token' ? facts : {}) }; }
    return good[provider] ? { ...good[provider], plan: entry.plan ?? good[provider].plan, heldReason: entry.reason, ...facts } : { ...entry, updatedAt: 0, ...facts };
  };
}

module.exports = context => {
  const { handle, app, shellExe, probe, send, codexHost, onCodexRateLimits } = context;
  const claudeFetcher = context.claudeFetcher ?? createClaudeLimitsFetcher();
  const agyFetcher = context.agyFetcher ?? createAgyLimitsFetcher();
  const remember = createLimitsMemory();
  const state = {
    codex: { provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    claude: { provider: 'claude', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    agy: { provider: 'agy', installed: false, plan: null, session: null, weekly: null, groups: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 }
  };

  onCodexRateLimits?.(params => {
    state.codex = remember('codex', normalizeCodexLimits(params, true));
    send('agent-limits-updated', { ...state });
  });

  async function refresh({ providers = agents.ids } = {}) {
    const home = app.getPath('home');
    const tasks = [];

    if (providers.includes('codex')) {
      tasks.push((async () => {
        try {
          const installed = await probe(shellExe, 'codex', home);
          if (!installed) {
            state.codex = normalizeCodexLimits(null, false);
            return;
          }
          const data = await codexHost.request('account/rateLimits/read');
          state.codex = remember('codex', normalizeCodexLimits(data, true));
        } catch {
          state.codex = remember('codex', { provider: 'codex', installed: true, plan: state.codex.plan, session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: Date.now() });
        }
      })());
    }

    if (providers.includes('claude')) {
      tasks.push((async () => {
        try {
          const installed = await probe(shellExe, 'claude', home);
          if (!installed) {
            state.claude = { provider: 'claude', installed: false, plan: null, session: null, weekly: null, status: 'missing', reason: 'CLI 없음', updatedAt: Date.now() };
            return;
          }
          const res = await claudeFetcher.fetchLimits();
          state.claude = remember('claude', { ...res, installed: true });
        } catch {
          state.claude = remember('claude', { provider: 'claude', installed: true, plan: state.claude.plan, session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: Date.now() });
        }
      })());
    }

    // 가벼운 조회(Codex·Claude)를 먼저 끝내 보여 준다. agy는 CLI를 통째로 띄워(약 140MB, 몇 초) 묻기 때문에 그 뒤에 따로 돈다.
    if (providers.includes('agy')) {
      await Promise.all(tasks);
      if (tasks.length) send('agent-limits-updated', { ...state });
      await (async () => {
        try {
          const installed = await probe(shellExe, 'agy', home);
          if (!installed?.file) {
            state.agy = {
              provider: 'agy',
              installed: false,
              plan: null,
              session: null,
              weekly: null,
              groups: null,
              status: 'missing',
              reason: 'CLI 없음',
              updatedAt: Date.now()
            };
            return;
          }
          state.agy = remember('agy', await agyFetcher.fetchLimits({ executable: installed.file, cwd: home }));
        } catch {
          state.agy = remember('agy', {
            provider: 'agy',
            installed: true,
            plan: state.agy.plan,
            session: null,
            weekly: null,
            groups: null,
            status: 'failed',
            reason: '조회 실패',
            updatedAt: Date.now()
          });
        }
      })();
    }

    await Promise.all(tasks);
    send('agent-limits-updated', { ...state });
    return { ...state };
  }

  handle('agent-limits-get', () => ({ ...state }));
  handle('agent-limits-refresh', options => refresh(options ?? {}));
};

module.exports.createLimitsMemory = createLimitsMemory;
module.exports.normalizeCodexLimits = normalizeCodexLimits;
module.exports.formatCodexPlan = formatCodexPlan;
