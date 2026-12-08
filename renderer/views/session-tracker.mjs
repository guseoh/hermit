// U3-A: 렌더러 측 세션 정보 구독·캐시(window.hermitSessions).
// 패인·채팅별 최신 PaneSession을 보관하고, 훅·채팅 이벤트에 맞춰 session-watch를 갱신한다.
// A5: 별칭 해석 캐시(제공자별 최근 1개, localStorage)와 agy 화면 기반 모델 기록을 함께 관리한다.
const ALIAS_CACHE_KEY = 'hermit-model-alias-cache-v1';

export function normalizeAliasCache(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [provider, entry] of Object.entries(src)) {
    if (!entry || typeof entry !== 'object') continue;
    const alias = String(entry.alias ?? '').trim().toLowerCase();
    const modelId = String(entry.modelId ?? '').trim();
    const at = Number(entry.at);
    if (alias && modelId) out[provider] = { alias, modelId, at: Number.isFinite(at) ? at : 0 };
  }
  return out;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const sessions = new Map(); // paneId/chatId -> PaneSession
  const watchedKeys = new Set();
  const listeners = new Set();
  let aliasCache = {};
  try { aliasCache = normalizeAliasCache(JSON.parse(localStorage.getItem(ALIAS_CACHE_KEY) ?? '{}')); } catch {}

  function saveAliasCache() {
    try { localStorage.setItem(ALIAS_CACHE_KEY, JSON.stringify(aliasCache)); } catch {}
  }

  function rememberAlias(provider, alias, modelId) {
    const p = String(provider ?? '').trim().toLowerCase();
    const a = String(alias ?? '').trim().toLowerCase();
    const m = String(modelId ?? '').trim();
    if (!p || !a || !m) return;
    if (window.hermitAgents?.isModelAlias?.(p, m)) return;
    const prev = aliasCache[p];
    if (prev && prev.alias === a && prev.modelId === m) {
      prev.at = Date.now();
      saveAliasCache();
      return;
    }
    aliasCache[p] = { alias: a, modelId: m, at: Date.now() };
    saveAliasCache();
  }

  function resolveAlias(provider, alias) {
    const p = String(provider ?? '').trim().toLowerCase();
    const a = String(alias ?? '').trim().toLowerCase();
    if (!p || !a) return null;
    const entry = aliasCache[p];
    return entry && entry.alias === a ? entry.modelId : null;
  }

  function getAliasCache(provider) {
    const p = String(provider ?? '').trim().toLowerCase();
    return aliasCache[p] ? { ...aliasCache[p] } : null;
  }

  function learnFromSession(session) {
    if (!session?.provider || !session?.model) return;
    const alias = window.hermitAgents?.inferAliasFromModel?.(session.provider, session.model);
    if (alias) rememberAlias(session.provider, alias, session.model);
  }

  function emit(key, session) {
    learnFromSession(session);
    for (const fn of listeners) {
      try { fn(key, session); } catch {}
    }
    window.scheduleTerminalList?.();
    document.dispatchEvent(new CustomEvent('hermit-session-info', { detail: { key, session } }));
    document.dispatchEvent(new CustomEvent('hermit-session-update', { detail: { key, session } }));
  }

  api?.onSessionInfoUpdate?.(payload => {
    if (!payload?.key || !payload.session) return;
    sessions.set(payload.key, payload.session);
    emit(payload.key, payload.session);
  });

  function setScreenModel(key, provider, info) {
    const k = String(key ?? '').trim();
    if (!k || !info?.model) return;
    const existing = sessions.get(k);
    // 실제 대화 기록 기반 세션이 있으면 덮어쓰지 않는다.
    if (existing && existing.modelSource !== 'screen') return;
    const next = {
      ...(existing ?? {}),
      provider: provider || 'agy',
      model: info.model,
      effort: info.effort ?? existing?.effort ?? null,
      modelSource: 'screen',
      updatedAt: Date.now()
    };
    sessions.set(k, next);
    emit(k, next);
  }

  function recordLiveModel(key, provider, modelId, requestedAlias = null) {
    const k = String(key ?? '').trim();
    const m = String(modelId ?? '').trim();
    if (!k || !m) return;
    const existing = sessions.get(k) ?? { provider };
    const next = { ...existing, provider: existing.provider || provider, model: m, updatedAt: Date.now() };
    sessions.set(k, next);
    const alias = (requestedAlias && window.hermitAgents?.isModelAlias?.(provider, requestedAlias) ? requestedAlias : null)
      ?? window.hermitAgents?.inferAliasFromModel?.(provider, m);
    if (alias) rememberAlias(provider, alias, m);
    emit(k, next);
  }

  function watch(spec) {
    const key = String(spec?.paneId || spec?.chatId || spec?.key || '').trim();
    if (!key || !api?.sessionWatch) return;
    if (!['claude', 'codex'].includes(spec?.provider)) return;
    watchedKeys.add(key);
    api.sessionWatch(spec).then(session => {
      if (session) {
        sessions.set(key, session);
        emit(key, session);
      }
    }).catch(() => {});
  }

  function unwatch(key) {
    const k = String(key ?? '').trim();
    if (!k) return;
    watchedKeys.delete(k);
    sessions.delete(k);
    api?.sessionUnwatch?.(k).catch?.(() => {});
  }

  // 패인 훅 이벤트 시 구독 등록·active 상태(working일 때만 단일 파일 감시) 동기화
  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state, run } = event.detail ?? {};
    if (!pane) return;
    const provider = run?.agent || (typeof paneAgent === 'function' ? paneAgent(pane) : pane.launcher);
    if (state === 'ended' || pane.exited) {
      unwatch(pane.id);
      return;
    }
    if (provider !== 'claude' && provider !== 'codex') return;
    watch({
      paneId: pane.id,
      provider,
      sessionId: run?.session || pane.session?.id || pane.tab?.task?.sessionId || pane.tab?.task?.threadId || null,
      cwd: pane.promptDirectory || pane.cwd || pane.tab?.task?.cwd || '',
      startedAt: run?.startedAt ?? null,
      active: state === 'working'
    });
  });

  document.addEventListener('workbench-terminal-ended', event => {
    if (event.detail) unwatch(event.detail);
  });

  window.hermitSessions = {
    get: key => sessions.get(key) ?? null,
    watch,
    unwatch,
    setScreenModel,
    recordLiveModel,
    rememberAlias,
    resolveAlias,
    getAliasCache,
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    setForTest: (key, session) => {
      if (!key) return;
      if (session) { sessions.set(key, session); emit(key, session); }
      else sessions.delete(key);
    }
  };
}
