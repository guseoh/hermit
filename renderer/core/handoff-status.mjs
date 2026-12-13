// T06 인계 상태의 단일 표시 규칙. 상단(review-header)·좌측 목록·세션 현황(terminal-model classify)·알림이
// 같은 전달 기록(deliveries.mjs)과 같은 실패 모델(terminal-model agentFailure)에서 같은 문구와 상태를 얻는다.
// 시작 실패와 '전달됨·확인됨'이 동시에 보이지 않게, 실행 실패가 아직 수락되지 않은 인계를 실패로 덮는다.

export const reasonLabels = {
  'pane-closed': '대상 터미널이 닫힘', 'task-changed': '대상 작업이 바뀜', 'target-changed': '대상 에이전트가 바뀜',
  'cli-missing': 'CLI를 찾지 못함', 'cli-exited': 'CLI가 종료됨', 'run-changed': '대상 실행이 바뀜',
  'paste-failed': '붙여 넣지 못함', cancelled: '사용자가 취소', 'open-failed': '인계 탭을 열지 못함',
  'run-missing': 'CLI를 찾지 못함', 'run-exit': 'CLI가 종료됨', 'run-ended': 'CLI가 종료됨', 'run-failed': '실행 실패',
  'run-unknown': '실행 상태를 알 수 없음', 'turn-failed': '요청 실패', 'queue-save-failed': '대기열 저장 실패',
  'pane-detached': '대상 터미널이 바뀜', 'input-before-submit': '제출 전에 다른 입력', 'other-submit': '다른 요청이 함께 제출됨',
  'app-restart': '앱 재시작', released: '확인 대기로 돌림', 'no-execution': '실행을 확인하지 못함'
};
export const reasonLabel = reason => reasonLabels[reason] ?? (reason ? String(reason) : '');

const stateText = {
  preparing: '인계 준비 중', pasted: '인계 · 붙여넣음 · 제출 대기', sent: '인계 · 제출됨 · 수락 대기',
  accepted: '인계 확인됨', done: '인계 실행됨', failed: '인계 실패', uncertain: '인계 확인 필요'
};
const tones = { preparing: 'pending', pasted: 'pending', sent: 'pending', accepted: 'ok', done: 'ok', failed: 'failed', uncertain: 'attention' };

// delivery: 받은 인계 기록(없으면 null), failure: 그 터미널의 실행 실패({kind,label}, 없으면 null).
// 반환: { state, tone, label, reason } 또는 null.
export function handoffView(delivery, failure = null) {
  if (!delivery || delivery.kind !== 'handoff') return null;
  let state = delivery.state;
  let reason = delivery.reason ?? null;
  // 실행이 실패했는데 기록은 아직 '준비·붙여넣음·제출'이면 실패로 보인다(전달 성공과 시작 실패를 함께 보이지 않는다).
  if (failure && ['launch', 'process'].includes(failure.kind) && ['preparing', 'pasted', 'sent'].includes(state)) {
    state = 'failed';
    reason = failure.kind === 'launch' ? 'cli-missing' : 'cli-exited';
  }
  const why = state === 'failed' || state === 'uncertain' ? reasonLabel(reason) : '';
  return { state, tone: tones[state] ?? 'pending', label: (stateText[state] ?? state) + (why ? ' · ' + why : ''), reason };
}

// 받은 인계 중 가장 최근 것(같은 작업이 여러 번 받았으면 마지막).
export function latestReceived(list, taskId) {
  if (!Array.isArray(list) || !taskId) return null;
  let found = null;
  for (const item of list) if (item.kind === 'handoff' && item.toTaskId === taskId && (!found || (item.stages?.preparing ?? item.at) >= (found.stages?.preparing ?? found.at))) found = item;
  return found;
}

// 실패한 인계가 그 터미널 상태를 덮는가: 실패 뒤에 새 실행이 시작됐으면(사용자가 다시 띄움) 덮지 않는다.
export function handoffBlocksState(view, delivery, runStartedAt) {
  if (view?.state !== 'failed') return false;
  const failedAt = delivery?.stages?.failed ?? delivery?.doneAt ?? delivery?.at ?? 0;
  return !(Number.isFinite(runStartedAt) && runStartedAt > failedAt);
}

if (typeof window !== 'undefined') window.hermitHandoffStatus = { handoffView, latestReceived, handoffBlocksState, reasonLabel, reasonLabels };
