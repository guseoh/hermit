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

// 클릭 순간에 실행 상태를 다시 확인한다. 상태가 waiting이 아니거나 세대(waitSeq)·종류가 바뀌었으면 전송하지 않는다.
export function canSendApproval({ run, expectedWaitSeq, keys } = {}) {
  if (!run || run.status !== 'waiting') return { ok: false, reason: 'not-waiting' };
  if (run.waitSeq !== expectedWaitSeq) return { ok: false, reason: 'stale-seq' };
  if (run.waitKind !== 'permission') return { ok: false, reason: 'not-permission' };
  if (keys !== undefined && (!keys || typeof keys.allow !== 'string' || typeof keys.deny !== 'string')) {
    return { ok: false, reason: 'no-keys' };
  }
  return { ok: true };
}

// Claude TUI에서 사용자가 권한 프롬프트에 직접 답한 단일 결정 키인지 판정한다(붙여넣기 여러 글자는 제외).
export function isClaudeDecisionKey(data) {
  if (typeof data !== 'string' || data.length !== 1) return false;
  return data === '\r' || data === '\x1b' || /^[1-9yn]$/i.test(data);
}
