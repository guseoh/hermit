// 승인 바 순수 판정 모듈(U0): 알림 종류와 CLI 키 표로 버튼 구성을 정하고, 클릭 순간의 세대(waitSeq)와 상태를 검증한다.

export function approvalActions({ agent, waitKind, keys } = {}) {
  const actions = [];
  if (waitKind === 'permission' && keys && typeof keys.allow === 'string' && typeof keys.deny === 'string') {
    actions.push(
      { id: 'allow', label: '허용', seq: keys.allow, primary: true, title: keys.allow === '\r' ? 'Enter 전송' : '허용 전송' },
      { id: 'deny', label: '거절', seq: keys.deny, primary: false, title: keys.deny === '\x1b' ? 'Esc 전송' : '거절 전송' }
    );
  }
  actions.push(
    { id: 'go', label: '이동', primary: false, title: '해당 터미널로 이동' },
    { id: 'close', label: '×', primary: false, title: '이 알림 숨기기' }
  );
  return actions;
}

// 클릭 순간에 실행 상태를 다시 확인한다. 상태·세대(waitSeq/generation)·프로젝트·요청 ID·본문 버전·종류가 모두 맞고
// 화면 추정 전용(inferred/screen)이 아닐 때만 전송을 허용한다(Phase 7C).
export function canSendApproval({
  run,
  expectedWaitSeq,
  expectedProjectKey = null,
  expectedGeneration = null,
  expectedRequestId = null,
  expectedContentVersion = null,
  confidence = null,
  source = null,
  waitKind = 'permission', // 무엇에 답하려는가: 승인(permission)이나 고르기 질문(question)
  keys
} = {}) {
  if (confidence === 'inferred' || source === 'screen') return { ok: false, reason: 'inferred-only' };
  if (!run || run.status !== 'waiting') return { ok: false, reason: 'not-waiting' };
  // 상태 신호(OSC 7501)는 터미널에 찍히는 글이다. 훅이 확인하기 전에는 답을 보내지 않는다.
  if (run.evidence === 'osc' || source === 'osc') return { ok: false, reason: 'signal-only' };
  if (run.waitSeq !== expectedWaitSeq) return { ok: false, reason: 'stale-seq' };
  if (expectedProjectKey && run.projectKey && run.projectKey !== expectedProjectKey) return { ok: false, reason: 'project-mismatch' };
  if (expectedGeneration && run.generation && run.generation !== expectedGeneration) return { ok: false, reason: 'stale-generation' };
  if (expectedRequestId && run.requestId && run.requestId !== expectedRequestId) return { ok: false, reason: 'request-mismatch' };
  if (expectedContentVersion != null && run.contentVersion != null && run.contentVersion !== expectedContentVersion) return { ok: false, reason: 'content-changed' };
  if (run.waitKind !== waitKind) return { ok: false, reason: 'not-' + waitKind };
  if (keys !== undefined && (!keys || typeof keys.allow !== 'string' || typeof keys.deny !== 'string')) {
    return { ok: false, reason: 'no-keys' };
  }
  return { ok: true };
}

// 단추를 내지 못하는 까닭. 모르는 채로 비워 두면 고장으로 보인다.
const NO_BUTTON = {
  'inferred-only': '화면에서 읽은 상태라 여기서 답을 보내지 않습니다.',
  'signal-only': 'CLI의 확인 알림이 아직 오지 않아 여기서 답을 보내지 않습니다.',
  'no-keys': '이 CLI에는 여기서 보낼 수 있는 답이 없습니다.',
  'not-permission': '고르거나 적어야 하는 질문입니다.'
};
export const noButtonReason = reason => NO_BUTTON[reason] ?? '요청의 내용을 확인하지 못해 여기서 답을 보내지 않습니다.';

/** 터미널 화면에 이 질문과 항목이 지금 보이는가. 다른 창(명령 승인)이나 입력칸에 숫자를 보내지 않으려고 누르는 순간에 본다. */
export function choiceOnScreen(screen, ask) {
  const bare = text => String(text ?? '').replace(/\s+/g, ''), shown = bare(screen);
  return Boolean(ask?.text && ask.options?.length) && shown.includes(bare(ask.text.replace(/…$/, ''))) && ask.options.every((option, i) => shown.includes(`${i + 1}.${bare(option.label)}`));
}

// Phase 7C: 승인 전송 가드 — 확인 응답 전 버튼 잠금, 이중 클릭/중복 전송 0회, 응답 유실 시 자동 재전송 금지(uncertain).
export function createApprovalGuard() {
  const inflight = new Map(); // requestKey -> { state: 'sending'|'confirmed'|'uncertain'|'rejected', startedAt }

  function keyOf({ paneId, runId, waitSeq, requestId }) {
    return requestId ? `req:${requestId}` : `pane:${paneId || ''}:${runId || ''}:${waitSeq ?? 0}`;
  }

  async function dispatch(target, sendFn) {
    const key = keyOf(target);
    const existing = inflight.get(key);
    if (existing) {
      return { ok: false, reason: existing.state === 'sending' ? 'in-flight' : 'already-handled', state: existing.state, duplicate: true };
    }
    const check = canSendApproval(target);
    if (!check.ok) return { ...check, duplicate: false };
    inflight.set(key, { state: 'sending', startedAt: Date.now() });
    try {
      const res = await sendFn();
      if (res && res.lostResponse) {
        // Delivery may have reached PTY; mark uncertain and NEVER auto-retransmit!
        inflight.set(key, { state: 'uncertain', startedAt: Date.now() });
        return { ok: false, reason: 'response-lost', state: 'uncertain', duplicate: false };
      }
      inflight.set(key, { state: 'confirmed', startedAt: Date.now() });
      return { ok: true, state: 'confirmed', duplicate: false, result: res };
    } catch (error) {
      inflight.set(key, { state: 'uncertain', startedAt: Date.now() });
      return { ok: false, reason: 'send-error', state: 'uncertain', error, duplicate: false };
    }
  }

  return {
    dispatch,
    isLocked: target => inflight.has(keyOf(target)),
    statusOf: target => inflight.get(keyOf(target))?.state ?? null,
    clear: target => inflight.delete(keyOf(target))
  };
}

// Claude TUI에서 사용자가 권한 프롬프트에 직접 답한 단일 결정 키인지 판정한다(붙여넣기 여러 글자는 제외).
export function isClaudeDecisionKey(data) {
  if (typeof data !== 'string' || data.length !== 1) return false;
  return data === '\r' || data === '\x1b' || /^[1-9yn]$/i.test(data);
}
