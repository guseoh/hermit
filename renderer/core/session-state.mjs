// Phase 7A: Pure session state reducer, provider capability matrix, and shared selectors.
// Every UI surface (sidebar chips/rows, pane HUD, Inspector, inbox/notices) reads the same selector.
// Zero DOM dependencies so Node tests and Electron renderer share identical logic.

import { classify } from './terminal-model.mjs';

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

// Provider support & fallback matrix.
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
    chatProvider: true,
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
    chatProvider: true,
    liveModelSwitch: false,
    sessionResume: true,
    fallbackNote: 'Hermit TUI 권한 모드 선택 · 대화형 승인은 터미널에서'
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
    unseen: false,
    // 터미널 판정(classify)이 읽는 신호. 아래 selectTerminalView가 이것만 보고 상태를 정한다.
    startedAt: null,
    turnState: null,            // null | working | waiting | done | failed — 훅이 알린 턴 상태
    waitKind: null,
    signal: null,               // 터미널의 프로그램이 알린 마지막 상태(OSC 7501). 'clear'는 지웠다는 뜻
    told: null,                 // 턴 상태를 알린 쪽: hook | osc | null
    screen: null,               // 화면에서 읽어 확정한 것 { state, waitKind, busy, interrupted, background, waitingSince }
    command: null,              // 셸에서 지금 도는 명령 { text, at }
    lastResult: null,           // 셸에서 마지막으로 끝난 명령 { ok, at, duration, command, seen }
    shellPending: false,        // 셸의 첫 프롬프트를 아직 못 봤다
    failure: null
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
      event.kind !== 'process-start' && event.kind !== 'attempt-start' && event.kind !== 'reconnect' &&
      event.kind !== 'mark-seen' && event.kind !== 'agent-exit') { // 끝난 뒤에 확인하거나, 셸 종료보다 CLI 종료 알림이 늦게 올 수 있다.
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
      next.startedAt = ts;
      next.turnState = null;
      next.waitKind = null;
      next.failure = null;
      next.unseen = false;
      next.signal = null;
      next.told = null;
      clearScreenTracking(next);
      return next;
    }

    case 'program-signal': next.signal = event.signal ?? null; next.told = event.told ?? null; return next;

    // ── 셸과 화면 신호 ──
    case 'shell-pending': next.shellPending = true; return next;
    case 'shell-ready': next.shellPending = false; return next;
    case 'command-start': next.command = { text: event.detail || '', at: ts }; next.lastSignalAt = ts; return next;
    case 'command-end': next.command = null; next.lastSignalAt = ts; return next;
    case 'command-result': next.lastResult = event.result ? { ...event.result } : null; next.lastSignalAt = ts; return next;
    // 화면 감지기가 이미 확정한 상태(2회 확인·유휴 히스테리시스를 거친 것). 훅이 알린 턴 상태가 있으면 그것이 앞선다.
    case 'screen-state': next.screen = event.screen ? { ...event.screen } : null; return next;
    // CLI만 끝나고 그 터미널의 셸은 살아 있다: 이제 셸이다. 실패였으면 다음 실행까지 실패로 남긴다.
    case 'agent-exit': {
      next.provider = event.provider || 'shell';
      next.activeRequest = null;
      next.waitingSince = null;
      next.waitKind = null;
      next.activity = 'idle';
      next.screen = null;
      next.signal = null;
      next.told = null;
      next.failure = event.failure ?? null;
      next.turnState = next.failure ? 'failed' : null;
      next.attention = next.failure ? 'failure' : 'none';
      next.lastSignalAt = ts;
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
      next.turnState = 'working';
      next.waitKind = null;
      next.failure = null;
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
      next.turnState = 'waiting';
      next.waitKind = event.waitKind ?? waitKind;
      next.attention = waitKind === 'approval' ? 'approval' : 'input';
      next.confidence = isAuthoritative ? 'authoritative' : 'observed';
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
      next.turnState = next.activity === 'working' ? 'working' : null;
      next.waitKind = null;
      next.attention = 'none';
      next.lastSignalAt = ts;
      return next;
    }

    case 'screen-match': {
      // Authoritative hook/service waiting or approval cannot be overwritten by screen pattern heuristics.
      if (next.activeRequest && ['hook', 'service', 'osc'].includes(next.activeRequest.source)) {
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
      if (next.activeRequest && next.activeRequest.kind === 'approval' && !event.settled) return next;
      next.activity = 'idle';
      next.turnState = null;
      next.waitKind = null;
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
      next.turnState = 'done';
      next.waitKind = null;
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
      next.unseen = event.seen ? false : true;
      next.turnState = 'failed';
      next.waitKind = null;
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
      if (next.lastResult && !next.lastResult.seen) next.lastResult = { ...next.lastResult, seen: true };
      return next;
    }

    default:
      return prev;
  }
}

/**
 * 지금 턴의 상태: 알려 온 것(told: 훅·신호·입력)과 화면에서 읽은 것(screen)을 합친다. 목록과 작업 저장소가 이 함수만 쓴다.
 * signal: 프로그램이 직접 알린 마지막 상태(OSC 7501). 알려 오는 동안은 화면 글자로 덮지 않는다.
 *   다만 폴더 신뢰 질문처럼 신호가 알리지 않는 기다림은 화면이 알려 준다. 신호가 지워졌으면('clear') 화면을 먼저 본다.
 */
export function turnOf({ agent, told = null, by = null, screen = null, signal = null }) {
  const speaks = Boolean(signal) && signal !== 'clear';
  const guess = speaks && screen?.state !== 'waiting' ? undefined : screen?.state ?? undefined;
  const read = (signal === 'clear' && !by ? guess ?? told : told ?? guess) ?? undefined;
  // 훅이 '완료'를 먼저 보냈어도 화면이 아직 돌고 있으면 턴이 끝나지 않은 것이다(Claude·Codex 실측). 신호가 끝났다고 했으면 그 말을 따른다.
  const busy = screen?.busy && (agent === 'claude' || agent === 'codex') && !(speaks && signal !== 'working');
  return busy && (read === 'done' || read === undefined) ? 'working' : read;
}

// 모아 둔 신호를 classify가 읽는 모양으로 바꾼다. 판정 규칙은 terminal-model.mjs의 classify 하나뿐이다.
// facts: 신호가 아니라 다른 기록에서 온 사실(받은 인계의 실패 등).
export function terminalEntry(state, now = Date.now(), facts = {}) {
  const agent = state.provider;
  const screen = state.screen ?? {};
  const tui = turnOf({ agent, told: state.turnState, by: state.told, screen, signal: state.signal });
  const exited = state.lifecycle === 'ended' || state.lifecycle === 'failed';
  return {
    agent, tui, exited, exitCode: state.exitCode,
    waitKind: tui === 'waiting' ? (state.told === 'osc' ? state.waitKind : null) ?? screen.waitKind ?? state.waitKind ?? 'waiting' : null,
    waitingSince: tui === 'waiting' ? screen.waitingSince ?? state.waitingSince : null,
    runStatus: agent === 'shell' || exited ? undefined : 'running',
    startedAt: state.startedAt, agentStartElapsedMs: Number.isFinite(state.startedAt) ? now - state.startedAt : Infinity,
    turnStartedAt: state.turnState === 'working' || state.turnState === 'waiting' ? state.lastTurnStartAt : null,
    commandRunning: state.command, lastResult: state.lastResult, shellStartPending: state.shellPending,
    unseen: state.unseen, failure: state.failure,
    interrupted: Boolean(screen.interrupted), backgroundTasks: screen.background ?? 0,
    lastActivityAt: state.lastSignalAt, ...facts
  };
}

export function selectTerminalView(state, now = Date.now(), facts = {}) {
  const entry = terminalEntry(state, now, facts);
  return { ...entry, ...classify(entry) };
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
    canonicalState = s.activeRequest ? 'waiting' : 'idle'; // 연결이 끊겨 모른다. confidence가 'unknown'이다.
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
  } else if (s.lifecycle === 'starting') {
    canonicalState = 'starting';
  } // 떠 있기만 한 CLI는 유휴다(F-04). 프로세스가 돈다는 것과 일하고 있다는 것은 다르다.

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
    selectTerminalView,
    turnOf,
    selectSessionCounts,
    selectFilteredSessions
  };
}
