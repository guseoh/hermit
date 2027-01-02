// 상태 이름은 이 파일에만 적는다(감사 G-01·F-05, 설계 H-11). 화면마다 "확인 필요"·"승인 필요"·"응답 대기"로 달리 부르던 것을 하나로 모은다.
// 규칙: 사람이 허락해야 하면 '승인 대기', 답하거나 골라야 하면 '입력 대기', 할 일이 없으면 '유휴'다. "대기"를 혼자 쓰지 않는다.
// 이름은 상태에만 쓴다. 까닭("수정 범위를 벗어남", "종료 코드 1")은 각 화면이 옆에 덧붙인다.

export const STATE_NAMES = Object.freeze({
  starting: '시작 중',
  idle: '유휴',
  working: '작업 중',
  running: '실행 중',   // 셸에서 도는 명령
  progress: '진행 중',
  approval: '승인 대기',
  input: '입력 대기',
  auth: '로그인 필요',     // 에이전트 CLI가 로그인을 기다린다
  done: '완료',
  failed: '실패',
  blocked: '막힘',        // 충돌·미커밋·범위 위반처럼 사람이 풀어야 하는 것
  disconnected: '끊김',   // 실행 도중 앱이 닫히거나 연결이 끊긴 것
  unconfirmed: '확인 안 됨', // 아직 일하는지 알 근거가 부족한 것
  aborted: '중단됨',
  checking: '검사 중',
  exited: '종료됨'
});

// 옛 상태 값 → 이름표 열쇠. 아이콘은 질문·확인을 따로 그려도 부르는 이름은 '입력 대기' 하나다.
const ALIAS = Object.freeze({ waiting: 'input', question: 'input', confirm: 'input', permission: 'approval', error: 'failed' });

export function stateKey(state) {
  const key = ALIAS[state] ?? state;
  return key in STATE_NAMES ? key : 'idle';
}

export function stateName(state) { return STATE_NAMES[stateKey(state)]; }

// 답이 끝난 뒤에도 뒤에서 도는 일. 상태가 아니라 상태 옆에 붙이는 까닭이다. null은 모르는 것이라 0으로 읽지 않는다.
export const backgroundText = count => (count === null ? '백그라운드 작업 확인 안 됨' : count > 0 ? '백그라운드 작업 ' + count : '');

export function isApprovalWait(waitKind) { return waitKind === 'approval' || waitKind === 'permission'; }

export function waitName(waitKind) { return isApprovalWait(waitKind) ? STATE_NAMES.approval : waitKind === 'auth' ? STATE_NAMES.auth : STATE_NAMES.input; }

// 파이프라인·DAG의 단계와 실행. 세션과 뜻이 같은 상태는 같은 이름을 쓰고, 단계에만 있는 상태만 더한다.
export const STEP_NAMES = Object.freeze({
  pending: '시작 전',
  ready: '시작 전',
  running: STATE_NAMES.working,
  verifying: STATE_NAMES.checking,
  choosing: STATE_NAMES.input,
  awaiting_gate: STATE_NAMES.approval,
  awaiting_choice: STATE_NAMES.input,
  blocked: STATE_NAMES.blocked,
  integrating: '합치는 중',
  completed: STATE_NAMES.done,
  done: STATE_NAMES.done,
  failed: STATE_NAMES.failed,
  skipped: '건너뜀',
  aborted: STATE_NAMES.aborted,
  interrupted: STATE_NAMES.disconnected
});

export function stepName(status) { return STEP_NAMES[status] ?? String(status ?? ''); }

if (typeof window !== 'undefined') window.hermitStateNames = { STATE_NAMES, STEP_NAMES, stateKey, stateName, waitName, isApprovalWait, stepName, backgroundText };
