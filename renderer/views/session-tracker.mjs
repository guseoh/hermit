// U3-A: 렌더러 측 세션 정보 구독·캐시(window.hermitSessions).
// 패인·채팅별 최신 PaneSession을 보관하고, 훅·채팅 이벤트에 맞춰 session-watch를 갱신한다.
// A5: 별칭 해석 캐시(제공자별 최근 1개, localStorage)와 agy 화면 기반 모델 기록을 함께 관리한다.
import { keepSaid } from '../core/model-facts.mjs';

export const ALIAS_CACHE_KEY = 'hermit-model-alias-cache-v1';

// E4: 세션 시작 시점과 현재 시점의 한도 사용률 차이를 계산한다(리셋 등으로 음수가 되면 null).
export function computeQuotaDelta(quotaAtStart, quotaNow, { concurrent = false } = {}) {
  if (!quotaAtStart || !quotaNow) return null;
  const deltaOf = (start, now) => {
    if (!Number.isFinite(start) || !Number.isFinite(now)) return null;
    const diff = Math.round(now - start);
    return diff >= 0 ? diff : null;
  };
  const fiveHourDelta = deltaOf(quotaAtStart.fiveHourPct, quotaNow.fiveHourPct);
  const weeklyDelta = deltaOf(quotaAtStart.weeklyPct, quotaNow.weeklyPct);
  if (fiveHourDelta === null && weeklyDelta === null) return null;
  const parts = [];
  if (fiveHourDelta !== null) parts.push(`5시간 +${fiveHourDelta}%p`);
  if (weeklyDelta !== null) parts.push(`주간 +${weeklyDelta}%p`);
  return {
    fiveHourDelta,
    weeklyDelta,
    concurrent: Boolean(concurrent),
    text: parts.join(' · ') + (concurrent ? ' (다른 세션 포함)' : '')
  };
}

// familyOf: 모델 이름의 계열(agents.js inferAliasFromModel). 계열이 별칭과 다른 값은 잘못 배운 것이라 버린다.
export function normalizeAliasCache(raw, familyOf = null) {
  const fits = (provider, alias, modelId) => !familyOf || familyOf(provider, modelId) === alias;
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [provider, entry] of Object.entries(src)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    // 이전 단일 형태({ alias, modelId, at })와 별칭별 맵({ opus: { modelId, at } }) 모두 지원한다.
    if (typeof entry.alias === 'string' && typeof entry.modelId === 'string') {
      const alias = entry.alias.trim().toLowerCase();
      const modelId = entry.modelId.trim();
      const at = Number(entry.at);
      if (alias && modelId && fits(provider, alias, modelId)) out[provider] = { [alias]: { modelId, at: Number.isFinite(at) ? at : 0 } };
      continue;
    }
    const perAlias = {};
    for (const [k, v] of Object.entries(entry)) {
      if (!v || typeof v !== 'object') continue;
      const alias = String(k).trim().toLowerCase();
      const modelId = String(v.modelId ?? '').trim();
      const at = Number(v.at);
      if (alias && modelId && fits(provider, alias, modelId)) perAlias[alias] = { modelId, at: Number.isFinite(at) ? at : 0 };
    }
    if (Object.keys(perAlias).length) out[provider] = perAlias;
  }
  return out;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const sessions = new Map(); // paneId/chatId -> PaneSession
  const quotaTrack = new Map(); // paneId/chatId -> { provider, startedAt, quotaAtStart, concurrentOtherSession }
  const watchedKeys = new Set();
  const listeners = new Set();
  let aliasCache = {};
  try { aliasCache = normalizeAliasCache(JSON.parse(localStorage.getItem(ALIAS_CACHE_KEY) ?? '{}'), window.hermitAgents?.inferAliasFromModel); } catch {}

  function ensureQuotaBaseline(key, provider, startedAt = Date.now()) {
    if (!key || !provider) return null;
    let entry = quotaTrack.get(key);
    if (!entry) {
      const snap = window.hermitAgentUsage?.getQuotaSnapshot?.(provider) ?? null;
      // 시작 시점에 같은 제공자의 다른 패인이 이미 작업 중인지 확인한다.
      let concurrent = false;
      if (typeof panes !== 'undefined') {
        for (const other of panes.values()) {
          if (other.id === key || other.exited) continue;
          const otherProv = window.hermitTerminalConfig?.runningAgent?.(other) || other.tab?.task?.provider || other.launcher;
          const otherWorking = other.hookState === 'working' || other.detectedState === 'working' || other.tab?.task && typeof runtime === 'function' && runtime(other.tab.task)?.tuiState === 'working';
          if (otherProv === provider && otherWorking) { concurrent = true; break; }
        }
      }
      entry = { provider, startedAt: Number.isFinite(startedAt) ? startedAt : Date.now(), quotaAtStart: snap, concurrentOtherSession: concurrent };
      quotaTrack.set(key, entry);
    } else if (!entry.quotaAtStart) {
      entry.quotaAtStart = window.hermitAgentUsage?.getQuotaSnapshot?.(provider) ?? null;
    }
    return entry;
  }

  function enrichSession(key, session) {
    if (!session) return null;
    const track = quotaTrack.get(key);
    if (!track) return session;
    return {
      ...session,
      startedAt: session.startedAt ?? track.startedAt,
      quotaAtStart: session.quotaAtStart ?? track.quotaAtStart,
      concurrentOtherSession: Boolean(session.concurrentOtherSession || track.concurrentOtherSession)
    };
  }

  function saveAliasCache() {
    try { localStorage.setItem(ALIAS_CACHE_KEY, JSON.stringify(aliasCache)); } catch {}
  }

  function rememberAlias(provider, alias, modelId) {
    const p = String(provider ?? '').trim().toLowerCase();
    const a = String(alias ?? '').trim().toLowerCase();
    const m = String(modelId ?? '').trim();
    if (!p || !a || !m) return;
    // 별칭과 계열이 같은 이름만 배운다. 다른 모델로 바꾼 출력이 'opus'의 뜻으로 남으면 다른 대화까지 틀린 이름을 보인다.
    if (window.hermitAgents?.inferAliasFromModel?.(p, m) !== a) return;
    if (!aliasCache[p] || typeof aliasCache[p] !== 'object') aliasCache[p] = {};
    aliasCache[p][a] = { modelId: m, at: Date.now() };
    saveAliasCache();
  }

  function resolveAlias(provider, alias) {
    const p = String(provider ?? '').trim().toLowerCase();
    const a = String(alias ?? '').trim().toLowerCase();
    if (!p || !a) return null;
    return aliasCache[p]?.[a]?.modelId ?? null;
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
    const session = keepSaid(sessions.get(payload.key), payload.session);
    sessions.set(payload.key, session);
    emit(payload.key, session);
  });

  function setScreenModel(key, provider, info) {
    const k = String(key ?? '').trim();
    if (!k || !info?.model) return;
    ensureQuotaBaseline(k, provider || 'agy');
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

  // 터미널에 찍힌 전환 문구. CLI가 받았다는 뜻이고 응답에서 본 모델(model·modelAt)은 아니다.
  function recordLiveModel(key, provider, modelId) {
    const k = String(key ?? '').trim();
    const m = String(modelId ?? '').trim();
    if (!k || !m) return;
    const existing = sessions.get(k) ?? { provider };
    const next = { ...existing, provider: existing.provider || provider, lastModelSwitch: { model: m, at: Date.now() }, updatedAt: Date.now() };
    sessions.set(k, next);
    emit(k, next);
  }

  function watch(spec) {
    const key = String(spec?.paneId || spec?.chatId || spec?.key || '').trim();
    if (!key || !api?.sessionWatch) return;
    if (!['claude', 'codex'].includes(spec?.provider)) return;
    ensureQuotaBaseline(key, spec.provider, spec.startedAt ?? Date.now());
    watchedKeys.add(key);
    api.sessionWatch(spec).then(session => {
      if (session) {
        const next = keepSaid(sessions.get(key), session);
        sessions.set(key, next);
        emit(key, next);
      }
    }).catch(() => {});
  }

  function unwatch(key) {
    const k = String(key ?? '').trim();
    if (!k) return;
    watchedKeys.delete(k);
    sessions.delete(k);
    quotaTrack.delete(k);
    api?.sessionUnwatch?.(k).catch?.(() => {});
  }

  // 패인 훅 이벤트 시 구독 등록·active 상태(working일 때만 단일 파일 감시)·동시 세션 판정 동기화
  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state, run } = event.detail ?? {};
    if (!pane) return;
    const provider = run?.agent || (typeof paneAgent === 'function' ? paneAgent(pane) : pane.launcher);
    if (state === 'ended' || pane.exited) {
      unwatch(pane.id);
      return;
    }
    if (provider === 'claude' || provider === 'codex' || provider === 'agy') {
      ensureQuotaBaseline(pane.id, provider, run?.startedAt ?? Date.now());
      if (state === 'working') {
        for (const [otherKey, entry] of quotaTrack) {
          if (otherKey !== pane.id && entry.provider === provider) entry.concurrentOtherSession = true;
        }
      }
    }
    if (provider !== 'claude' && provider !== 'codex') return;
    watch({
      paneId: pane.id,
      provider,
      sessionId: run?.session || pane.session?.id || pane.tab?.task?.sessionId || pane.tab?.task?.threadId || null,
      not: pane.forkedFrom ?? null, // 번호를 아직 모를 때 원래 대화의 기록을 제 것으로 읽지 않는다
      cwd: pane.promptDirectory || pane.cwd || pane.tab?.task?.cwd || '',
      startedAt: run?.startedAt ?? null,
      active: state === 'working',
      keepText: typeof appPreferences === 'undefined' || appPreferences.keepRequests
    });
  });

  document.addEventListener('workbench-terminal-ended', event => {
    if (event.detail) unwatch(event.detail);
  });

  window.hermitSessions = {
    get: key => enrichSession(key, sessions.get(key) ?? null),
    getQuotaTracking: key => quotaTrack.get(key) ?? null,
    computeQuotaDelta,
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
      if (session) {
        if (session.quotaAtStart) {
          quotaTrack.set(key, {
            provider: session.provider || 'claude',
            startedAt: session.startedAt ?? Date.now(),
            quotaAtStart: session.quotaAtStart,
            concurrentOtherSession: Boolean(session.concurrentOtherSession)
          });
        }
        sessions.set(key, session);
        emit(key, enrichSession(key, session));
      } else {
        sessions.delete(key);
        quotaTrack.delete(key);
      }
    }
  };
}
