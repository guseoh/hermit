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

module.exports = context => {
  const { handle, app, shellExe, probe, send, codexHost, onCodexRateLimits } = context;
  const claudeFetcher = createClaudeLimitsFetcher();
  const agyFetcher = createAgyLimitsFetcher();
  const state = {
    codex: { provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    claude: { provider: 'claude', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    agy: { provider: 'agy', installed: false, plan: null, session: null, weekly: null, groups: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 }
  };

  onCodexRateLimits?.(params => {
    state.codex = normalizeCodexLimits(params, true);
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
          state.codex = normalizeCodexLimits(data, true);
        } catch {
          state.codex = { provider: 'codex', installed: true, plan: state.codex.plan, session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: Date.now() };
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
          state.claude = { ...res, installed: true };
        } catch {
          state.claude = { provider: 'claude', installed: true, plan: state.claude.plan, session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: Date.now() };
        }
      })());
    }

    if (providers.includes('agy')) {
      tasks.push((async () => {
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
          state.agy = await agyFetcher.fetchLimits({ executable: installed.file, cwd: home });
        } catch {
          state.agy = {
            provider: 'agy',
            installed: true,
            plan: state.agy.plan,
            session: null,
            weekly: null,
            groups: null,
            status: 'failed',
            reason: '조회 실패',
            updatedAt: Date.now()
          };
        }
      })());
    }

    await Promise.all(tasks);
    send('agent-limits-updated', { ...state });
    return { ...state };
  }

  handle('agent-limits-get', () => ({ ...state }));
  handle('agent-limits-refresh', options => refresh(options ?? {}));
};

module.exports.normalizeCodexLimits = normalizeCodexLimits;
module.exports.formatCodexPlan = formatCodexPlan;
