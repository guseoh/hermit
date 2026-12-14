// Phase 7A: Pure session state reducer, provider capability matrix, and shared selectors.
// Every UI surface (sidebar chips/rows, pane HUD, Inspector, inbox/notices) reads the same selector.
// Zero DOM dependencies so Node tests and Electron renderer share identical logic.

export const SCREEN_CONFIRM_HITS = 2;
export const SCREEN_STALE_MS = 10000;

export const EVIDENCE_PRIORITY = Object.freeze({
  service: 5,
  hook: 4,
  osc: 3,
  screen: 2,
  process: 1,
  none: 0
});

// Provider support & fallback matrix (agy is explicitly NOT assumed to be a chat provider).
export const PROVIDER_CAPABILITIES = Object.freeze({
  claude: Object.freeze({
    provider: 'claude',
    hook: true,
    osc: true,
    screenFallback: true,
    directApproval: true,
    chatProvider: true,
    liveModelSwitch: true,
    sessionResume: true,
    fallbackNote: '훅 우선 · OSC/화면 보조'
  }),
  codex: Object.freeze({
    provider: 'codex',
    hook: true,
    osc: true,
    screenFallback: true,
    directApproval: false,
    chatProvider: false,
    liveModelSwitch: false,
    sessionResume: true,
    fallbackNote: 'notify 훅 · 화면 보조(승인은 터미널 이동)'
  }),
  agy: Object.freeze({
    provider: 'agy',
    hook: true,
    osc: true,
    screenFallback: true,
    directApproval: false,
    chatProvider: false,
    liveModelSwitch: false,
    sessionResume: false,
    fallbackNote: '터미널 CLI 전용(채팅 공급자 아님 · 승인은 터미널 이동)'
  }),
  shell: Object.freeze({
    provider: 'shell',
    hook: false,
    osc: true,
    screenFallback: false,
    directApproval: false,
    chatProvider: false,
    liveModelSwitch: false,
    sessionResume: false,
    fallbackNote: '프로세스·OSC 명령 통합'
  }),
  custom: Object.freeze({
    provider: 'custom',
    hook: false,
    osc: true,
    screenFallback: true,
    directApproval: false,
    chatProvider: false,
    liveModelSwitch: false,
    sessionResume: false,
    fallbackNote: 'OSC·화면 패턴 추정(승인 동작 없음)'
  })
});

export function getProviderCapabilities(provider) {
  return PROVIDER_CAPABILITIES[provider] ?? PROVIDER_CAPABILITIES.custom;
}

export function normalizeWaitKind(raw) {
  if (raw === 'permission' || raw === 'approval') return 'approval';
  if (raw === 'question') return 'question';
  if (raw === 'input' || raw === 'waiting' || raw === 'other' || raw === 'unknown') return 'input';
  return null;
}

export function createSessionState({
  id = '',
  projectKey = '',
  provider = 'shell',
  generation = 'gen-0',
  attemptId = 'att-1'
} = {}) {
  return {
    id,
    projectKey,
    provider,
    generation,
    attemptId,
    endedAttemptId: null,
    lifecycle: 'starting',      // starting | running | stopping | ended | failed | unknown
    activity: 'idle',           // idle | working | waiting | unknown
    attention: 'none',          // none | input | approval | failure | done | disconnected
    confidence: 'unknown',      // authoritative | observed | inferred | unknown
    evidenceSource: 'none',     // service | hook | osc | screen | process | none
    connected: true,
    turnCount: 0,
    activeTurnId: null,
    activeRequest: null,        // { requestId, waitSeq, kind: 'approval'|'input'|'question', source, detail, at }
    screenCandidate: null,      // { state, kind, hits, firstAt, lastAt, detail }
    inferredState: null,        // { state, kind, confirmedAt, lastAt, detail }
    lastSignalAt: null,
    lastTurnStartAt: null,
    waitingSince: null,
    exitCode: null,
    detail: '',
    unseen: false
  };
}

function isStaleEvent(state, event) {
  if (event.generation && state.generation && event.generation !== state.generation) {
    // Only process-start / attempt-start can advance to a new generation.
    if (event.kind !== 'process-start' && event.kind !== 'attempt-start') return 'stale-generation';
  }
  if (event.attemptId && state.endedAttemptId && event.attemptId === state.endedAttemptId) {
    if (event.kind !== 'attempt-start' && event.kind !== 'process-start') return 'ended-attempt';
  }
  if ((state.lifecycle === 'ended' || state.lifecycle === 'failed') &&
      event.kind !== 'process-start' && event.kind !== 'attempt-start' && event.kind !== 'reconnect') {
    return 'ended-lifecycle';
  }
  return null;
}

function clearScreenTracking(next) {
  next.screenCandidate = null;
  next.inferredState = null;
}

export function reduceSessionEvent(prev, event, now = Date.now()) {
  if (!event || typeof event !== 'object') return prev;
  const ts = Number.isFinite(event.at) ? event.at : now;
  const stale = isStaleEvent(prev, event);
  if (stale) return prev;

  const source = event.source || 'process';
  const next = { ...prev };

  switch (event.kind) {
    case 'process-start':
    case 'attempt-start': {
      next.generation = event.generation || next.generation;
      next.attemptId = event.attemptId || next.attemptId;
      next.endedAttemptId = null;
      next.provider = event.provider || next.provider;
      next.lifecycle = 'running';
      next.activity = 'idle'; // Process start / banner / prompt alone is running, NOT working!
      next.attention = 'none';
      next.confidence = source === 'service' || source === 'hook' ? 'authoritative' : 'observed';
      next.evidenceSource = source;
      next.connected = true;
      next.activeRequest = null;
      next.activeTurnId = null;
      next.exitCode = null;
      next.waitingSince = null;
      next.lastSignalAt = ts;
      next.detail = event.detail || '';
      clearScreenTracking(next);
      return next;
    }

    case 'banner':
    case 'prompt-ready': {
      // Banner or input prompt alone keeps lifecycle running and working count at 0.
      if (next.activeRequest) return next; // Never clear an explicit approval/input request via banner/output.
      if (next.lifecycle === 'starting') next.lifecycle = 'running';
      if (next.activity !== 'working' || source === 'hook' || source === 'service') {
        if (source === 'hook' || source === 'service' || next.evidenceSource !== 'hook') {
          next.activity = 'idle';
          next.confidence = source === 'hook' || source === 'service' ? 'authoritative' : 'observed';
          next.evidenceSource = source;
        }
      }
      next.lastSignalAt = ts;
      return next;
    }

    case 'turn-start':
    case 'tool-exec': {
      const turnId = event.turnId || `turn-${next.turnCount + 1}`;
      const isNewTurn = next.activity !== 'working' || (event.turnId && event.turnId !== next.activeTurnId);
      next.lifecycle = 'running';
      next.activity = 'working';
      next.attention = 'none';
      next.activeRequest = null; // Explicit new turn resolves prior request.
      next.waitingSince = null;
      next.unseen = false;
      next.activeTurnId = turnId;
      if (isNewTurn) {
        next.turnCount += 1;
        next.lastTurnStartAt = ts;
      }
      next.confidence = source === 'service' || source === 'hook' ? 'authoritative' : 'observed';
      next.evidenceSource = source;
      next.lastSignalAt = ts;
      next.detail = event.detail || next.detail;
      clearScreenTracking(next);
      return next;
    }

    case 'osc-progress': {
      // Direct OSC progress counts as observed working unless an explicit approval/input request is active.
      if (next.activeRequest) return next;
      if (event.progressState === 'normal' || event.progressState === 'indeterminate') {
        next.lifecycle = 'running';
        next.activity = 'working';
        if (!next.lastTurnStartAt) next.lastTurnStartAt = ts;
        if (EVIDENCE_PRIORITY[source] >= EVIDENCE_PRIORITY[next.evidenceSource] || next.evidenceSource === 'process') {
          next.confidence = 'observed';
          next.evidenceSource = 'osc';
        }
        next.lastSignalAt = ts;
      } else if (event.progressState === 'clear' && next.evidenceSource === 'osc') {
        next.activity = 'idle';
        next.lastSignalAt = ts;
      }
      return next;
    }

    case 'output':
    case 'spinner': {
      // Plain output or repeated spinner MUST NOT start a new turn or clear an explicit waiting/approval request.
      if (next.activeRequest) return next;
      next.lastSignalAt = ts;
      return next;
    }

    case 'turn-wait':
    case 'approval-request':
    case 'input-request': {
      const waitKind = normalizeWaitKind(event.waitKind || (event.kind === 'approval-request' ? 'approval' : 'input')) || 'input';
      const isAuthoritative = source === 'hook' || source === 'service';
      // Screen-only matches must go through 'screen-match' for 2-hit hysteresis; if sent here with source==='screen', treat as inferred.
      if (!isAuthoritative && source === 'screen') {
        return reduceSessionEvent(prev, { ...event, kind: 'screen-match', detectedState: 'waiting', waitKind }, ts);
      }
      next.lifecycle = 'running';
      next.activity = 'waiting';
      next.attention = waitKind === 'approval' ? 'approval' : 'input';
      next.confidence = 'authoritative';
      next.evidenceSource = source;
      next.waitingSince = next.waitingSince ?? ts;
      next.lastSignalAt = ts;
      next.detail = event.detail || '';
      next.activeRequest = {
        requestId: event.requestId || `req-${event.waitSeq ?? ts}`,
        waitSeq: Number.isInteger(event.waitSeq) ? event.waitSeq : (prev.activeRequest?.waitSeq ?? 0) + 1,
        kind: waitKind,
        source,
        detail: event.detail || '',
        at: ts
      };
      clearScreenTracking(next);
      return next;
    }

    case 'request-resolved':
    case 'request-cancelled':
    case 'request-expired': {
      if (!next.activeRequest) return next;
      if (event.requestId && next.activeRequest.requestId !== event.requestId) return next;
      if (Number.isInteger(event.waitSeq) && next.activeRequest.waitSeq !== event.waitSeq) return next;
      next.activeRequest = null;
      next.waitingSince = null;
      next.activity = event.kind === 'request-resolved' && event.resumeWorking ? 'working' : 'idle';
      next.attention = 'none';
      next.lastSignalAt = ts;
      return next;
    }

    case 'screen-match': {
      // Authoritative hook/service waiting or approval cannot be overwritten by screen pattern heuristics.
      if (next.activeRequest && (next.activeRequest.source === 'hook' || next.activeRequest.source === 'service')) {
        return next;
      }
      // Authoritative hook working turn with silence is NOT downgraded by screen idle.
      if (next.activity === 'working' && (next.evidenceSource === 'hook' || next.evidenceSource === 'service') && event.detectedState === 'idle') {
        return next;
      }
      const detState = event.detectedState || null;
      const detKind = normalizeWaitKind(event.waitKind);
      if (!detState || detState === 'idle') {
        next.screenCandidate = null;
        if (next.evidenceSource === 'screen') {
          next.inferredState = null;
          next.activity = 'idle';
          next.attention = 'none';
          next.waitingSince = null;
        }
        return next;
      }
      // Require SCREEN_CONFIRM_HITS (2) consecutive matching observations.
      const prevCand = next.screenCandidate;
      const same = prevCand && prevCand.state === detState && prevCand.kind === detKind;
      const hits = same ? prevCand.hits + 1 : 1;
      next.screenCandidate = {
        state: detState,
        kind: detKind,
        hits,
        firstAt: same ? prevCand.firstAt : ts,
        lastAt: ts,
        detail: event.detail || ''
      };
      if (hits >= SCREEN_CONFIRM_HITS) {
        next.inferredState = {
          state: detState,
          kind: detKind,
          confirmedAt: prev.inferredState?.confirmedAt ?? ts,
          lastAt: ts,
          detail: event.detail || ''
        };
        if (EVIDENCE_PRIORITY.screen >= EVIDENCE_PRIORITY[next.evidenceSource] || next.activity === 'idle') {
          next.lifecycle = 'running';
          next.confidence = 'inferred';
          next.evidenceSource = 'screen';
          next.lastSignalAt = ts;
          next.detail = event.detail || next.detail;
          if (detState === 'waiting') {
            next.activity = 'waiting';
            next.attention = detKind === 'approval' ? 'approval' : 'input';
            next.waitingSince = next.waitingSince ?? ts;
          } else if (detState === 'working') {
            next.activity = 'working';
            next.attention = 'none';
          } else if (detState === 'failed') {
            next.activity = 'idle';
            next.attention = 'failure';
          }
        }
      }
      return next;
    }

    case 'turn-idle': {
      // Late idle for a previous turn cannot clear a newer working turn or active approval.
      if (event.turnId && next.activeTurnId && event.turnId !== next.activeTurnId) return next;
      if (next.activeRequest && next.activeRequest.kind === 'approval') return next;
      next.activity = 'idle';
      next.activeRequest = null;
      next.waitingSince = null;
      next.attention = 'none';
      next.confidence = source === 'hook' || source === 'service' ? 'authoritative' : 'observed';
      next.evidenceSource = source;
      next.lastSignalAt = ts;
      clearScreenTracking(next);
      return next;
    }

    case 'turn-done': {
      if (event.turnId && next.activeTurnId && event.turnId !== next.activeTurnId) return next;
      // Turn completion is distinct from process exit: process remains running!
      next.lifecycle = 'running';
      next.activity = 'idle';
      next.activeRequest = null;
      next.waitingSince = null;
      next.unseen = event.seen ? false : true;
      next.attention = next.unseen ? 'done' : 'none';
      next.confidence = source === 'hook' || source === 'service' ? 'authoritative' : 'observed';
      next.evidenceSource = source;
      next.lastSignalAt = ts;
      clearScreenTracking(next);
      return next;
    }

    case 'turn-fail': {
      if (event.turnId && next.activeTurnId && event.turnId !== next.activeTurnId) return next;
      next.lifecycle = 'running';
      next.activity = 'idle';
      next.activeRequest = null;
      next.waitingSince = null;
      next.unseen = true;
      next.attention = 'failure';
      next.confidence = source === 'hook' || source === 'service' ? 'authoritative' : 'observed';
      next.evidenceSource = source;
      next.lastSignalAt = ts;
      next.detail = event.detail || '';
      clearScreenTracking(next);
      return next;
    }

    case 'cancel':
    case 'process-exit': {
      next.endedAttemptId = next.attemptId;
      next.activeRequest = null;
      next.waitingSince = null;
      next.activity = 'idle';
      next.exitCode = Number.isInteger(event.exitCode) ? event.exitCode : (event.kind === 'cancel' ? null : 0);
      const failedExit = event.kind === 'process-exit' && Number.isInteger(event.exitCode) && event.exitCode !== 0;
      next.lifecycle = failedExit ? 'failed' : 'ended';
      next.attention = failedExit ? 'failure' : 'none';
      next.confidence = 'authoritative';
      next.evidenceSource = source;
      next.lastSignalAt = ts;
      clearScreenTracking(next);
      return next;
    }

    case 'disconnect':
    case 'reconnect': {
      // Never guess success or failure on disconnect/reconnect; mark unknown confidence & keep lastSignalAt.
      next.connected = event.kind === 'reconnect';
      if (event.kind === 'disconnect') {
        next.confidence = 'unknown';
        next.attention = 'disconnected';
        if (!next.activeRequest) next.activity = 'unknown';
      } else {
        // Reconnect without fresh evidence keeps confidence unknown until a fresh signal arrives.
        next.confidence = 'unknown';
        if (next.attention === 'disconnected') next.attention = next.activeRequest ? (next.activeRequest.kind === 'approval' ? 'approval' : 'input') : 'none';
      }
      return next;
    }

    case 'mark-seen': {
      next.unseen = false;
      if (next.attention === 'done') next.attention = 'none';
      return next;
    }

    default:
      return prev;
  }
}

export function selectSessionView(state, now = Date.now()) {
  const s = state || createSessionState();
  const caps = getProviderCapabilities(s.provider);

  // Screen-only inference expires after SCREEN_STALE_MS (never expires authoritative approval/hook working).
  let inferredExpired = false;
  if (s.evidenceSource === 'screen' && s.inferredState && !s.activeRequest) {
    if (now - s.inferredState.lastAt > SCREEN_STALE_MS) {
      inferredExpired = true;
    }
  }

  let canonicalState = 'idle';
  let waitKind = null;
  let confidence = inferredExpired ? 'unknown' : s.confidence;
  let evidenceSource = inferredExpired ? 'none' : s.evidenceSource;

  if (s.lifecycle === 'failed') {
    canonicalState = 'failed';
  } else if (s.lifecycle === 'ended') {
    canonicalState = 'exited';
  } else if (!s.connected) {
    canonicalState = s.activeRequest ? 'waiting' : 'running';
    waitKind = s.activeRequest?.kind ?? null;
    confidence = 'unknown';
  } else if (s.activeRequest) {
    canonicalState = 'waiting';
    waitKind = s.activeRequest.kind;
  } else if (!inferredExpired && s.activity === 'waiting') {
    canonicalState = 'waiting';
    waitKind = s.inferredState?.kind ?? 'input';
  } else if (s.attention === 'failure') {
    canonicalState = 'failed';
  } else if (s.attention === 'done' && s.unseen) {
    canonicalState = 'done';
  } else if (!inferredExpired && s.activity === 'working') {
    canonicalState = 'working';
  } else if (s.lifecycle === 'running' || s.lifecycle === 'starting') {
    canonicalState = s.provider === 'shell' ? 'idle' : 'running';
  }

  const isInferred = confidence === 'inferred';
  // Screen pattern alone NEVER enables direct approval buttons.
  const canDirectApprove = Boolean(
    canonicalState === 'waiting' &&
    waitKind === 'approval' &&
    s.activeRequest &&
    (s.activeRequest.source === 'hook' || s.activeRequest.source === 'service') &&
    caps.directApproval &&
    s.connected
  );

  const displayState = canonicalState === 'waiting'
    ? (waitKind === 'approval' ? 'approval' : waitKind === 'question' ? 'question' : 'confirm')
    : canonicalState;

  return {
    id: s.id,
    projectKey: s.projectKey,
    provider: s.provider,
    generation: s.generation,
    attemptId: s.attemptId,
    state: canonicalState,
    displayState,
    waitKind,
    lifecycle: s.lifecycle,
    activity: inferredExpired ? 'unknown' : s.activity,
    attention: s.attention,
    confidence,
    evidenceSource,
    isWorking: canonicalState === 'working',
    isRunning: canonicalState === 'running',
    isWaiting: canonicalState === 'waiting',
    isApproval: canonicalState === 'waiting' && waitKind === 'approval',
    isInferred,
    inferredExpired,
    canDirectApprove,
    connected: s.connected,
    turnCount: s.turnCount,
    lastSignalAt: s.lastSignalAt,
    waitingSince: s.waitingSince,
    detail: s.detail,
    activeRequest: s.activeRequest,
    providerCaps: caps
  };
}

export function selectSessionCounts(sessions = [], now = Date.now()) {
  const counts = {
    working: 0,
    running: 0,
    waiting: 0,
    approval: 0,
    input: 0,
    failed: 0,
    done: 0,
    attention: 0,
    idle: 0,
    total: 0
  };
  for (const item of sessions ?? []) {
    const view = item && 'isWorking' in item ? item : selectSessionView(item, now);
    counts.total++;
    if (view.state === 'working' || view.state === 'progress') counts.working++;
    else if (view.state === 'running') counts.running++;
    else if (view.state === 'waiting') {
      counts.waiting++;
      if (view.waitKind === 'approval' || view.waitKind === 'permission') counts.approval++;
      else counts.input++;
      counts.attention++;
    } else if (view.state === 'failed') {
      counts.failed++;
      counts.attention++;
    } else if (view.state === 'done') {
      counts.done++;
      counts.attention++;
    } else {
      counts.idle++;
    }
  }
  return counts;
}

export function selectFilteredSessions(sessions = [], { stateFilter = 'all', projectKey = '', query = '' } = {}, now = Date.now()) {
  const q = String(query ?? '').trim().toLowerCase();
  const base = (sessions ?? []).map(s => (s && 'isWorking' in s ? s : selectSessionView(s, now)));
  const scoped = base.filter(item => {
    if (projectKey && item.projectKey !== projectKey) return false;
    if (q) {
      const hay = [item.id, item.provider, item.detail, item.projectKey, item.displayTitle, item.name].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const counts = selectSessionCounts(scoped, now);
  const rows = scoped.filter(item => {
    if (!stateFilter || stateFilter === 'all') return true;
    if (stateFilter === 'working') return item.state === 'working' || item.state === 'progress';
    if (stateFilter === 'running') return item.state === 'running';
    if (stateFilter === 'waiting') return item.state === 'waiting';
    if (stateFilter === 'failed') return item.state === 'failed';
    if (stateFilter === 'done') return item.state === 'done';
    if (stateFilter === 'attention') return item.state === 'waiting' || item.state === 'failed' || item.state === 'done';
    return true;
  });
  return { rows, counts, scopedTotal: scoped.length };
}

if (typeof window !== 'undefined') {
  window.hermitSessionState = {
    SCREEN_CONFIRM_HITS,
    SCREEN_STALE_MS,
    EVIDENCE_PRIORITY,
    PROVIDER_CAPABILITIES,
    getProviderCapabilities,
    normalizeWaitKind,
    createSessionState,
    reduceSessionEvent,
    selectSessionView,
    selectSessionCounts,
    selectFilteredSessions
  };
}
