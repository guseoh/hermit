// T05 알림 공통 규칙: 사건 ID, 포커스 정책, 오류별 복구 동작.
// 토스트(renderer.js toast)·Windows 알림(main notify)·최근 알림 이력이 같은 사건 ID로 한 건을 가리킨다.
// 같은 문구라도 대상(작업·터미널)이 다르면 다른 사건이다. 같은 대상의 같은 사건은 한 줄에 횟수로 모인다.

// 대상: { taskId?, paneId?, chatId? }. 작업이 있으면 작업이 우선한다(터미널 ID는 그 실행 동안만 뜻이 있다).
export function targetKey(target) {
  if (!target || typeof target !== 'object') return '';
  if (typeof target.taskId === 'string' && target.taskId) return 'task:' + target.taskId;
  if (typeof target.paneId === 'string' && target.paneId) return 'pane:' + target.paneId;
  if (typeof target.chatId === 'string' && target.chatId) return 'chat:' + target.chatId;
  return '';
}

// 사건 ID: 부른 쪽이 준 eventKey가 있으면 그것, 없으면 대상+문구. 대상도 없으면 null(문구로 모은다).
export function noticeKey({ eventKey = undefined, text = undefined, target = undefined } = {}) {
  if (typeof eventKey === 'string' && eventKey) return eventKey.slice(0, 256);
  const scope = targetKey(target);
  return scope ? (scope + ':' + String(text ?? '')).slice(0, 256) : null;
}

// 포커스 정책(한 곳에서 정한다). 에이전트 완료·입력 대기·실패, 긴 셸 명령, 터미널 벨이 모두 이 규칙을 쓴다.
//   enabled: 설정의 Windows 알림 켜짐, focused: 창 포커스, hidden: 창이 가려짐/최소화,
//   looking: 사용자가 바로 그 대상을 보고 있음(칸 머리에 까닭과 단추가 있다), listed: 왼쪽 '기다리는 일'이나 관제에 까닭과 단추가 보임,
//   kind: info | warn | error. 창이 뒤에 있거나 둘 다 가려졌으면 줄이지 않는다.
// 결과: native(Windows 알림 시도), toast(앱 안 토스트). 둘 다 false여도 이력에는 남는다.
export function noticePolicy({ enabled = true, focused = true, hidden = false, looking = false, listed = false, kind = 'info' } = {}) {
  const away = hidden || !focused;
  if (away) return { native: !!enabled, toast: !enabled && kind === 'error' };
  if (looking || listed) return { native: false, toast: false };
  return { native: false, toast: true };
}

// 오류 종류별 복구 동작(순서 = 화면 순서). 실제 동작은 부른 쪽(renderer/workspace)이 ID에 함수를 붙인다.
export const recoveryActions = {
  launch: ['open', 'settings', 'retry'],          // 시작 실패: CLI를 찾지 못함·곧바로 종료
  process: ['open', 'output', 'retry'],           // 실행 중 비정상 종료
  turn: ['open', 'handoff'],                      // 요청(턴) 실패: 에이전트는 살아 있음
  handoff: ['source', 'retry-handoff', 'detail'], // 인계 실패: 원본 대기열은 남아 있음
  shell: ['open', 'output'],                      // 셸 명령 실패
  error: ['detail']                               // 그 밖의 앱 오류
};
export const actionLabels = {
  open: '작업 열기', settings: 'CLI 경로 설정', retry: '다시 시작', output: '출력 보기', handoff: '다른 에이전트로',
  source: '원본 열기', 'retry-handoff': '다시 인계', detail: '상세 보기'
};

// handlers: { [actionId]: () => void } — 붙일 수 있는 동작만 남긴다.
export function buildActions(kind, handlers = {}) {
  return (recoveryActions[kind] ?? recoveryActions.error)
    .filter(id => typeof handlers[id] === 'function')
    .map(id => ({ id, label: actionLabels[id], run: handlers[id] }));
}

if (typeof window !== 'undefined') window.hermitNoticeRules = { targetKey, noticeKey, noticePolicy, recoveryActions, actionLabels, buildActions };
