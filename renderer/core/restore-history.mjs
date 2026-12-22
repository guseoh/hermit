// C1 다시 열기 계약: 저장해 둔 스크롤백을 되살릴 때 쓰는 순수 계산.
// 셸은 흐린 읽기 전용 블록과 구분선을 먼저 쓰고 그 아래 새 셸을 연다. 에이전트는 자리 표시에 버튼을 둔다.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pad = value => String(value).padStart(2, '0');

export function historyStamp(savedAt) {
  const date = new Date(Number(savedAt));
  if (!Number.isFinite(date.getTime())) return '';
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function dividerLine(stamp) {
  return '— 이전 세션 기록' + (stamp ? ' · ' + stamp : '') + ' · 실행 중 아님 —';
}

// 터미널에 쓸 문자열. 저장된 글에서 제어 문자를 빼고 흐리게(SGR 2) 쓴 뒤, 구분선 아래로 rows줄을 내려
// 옛 기록이 스크롤백에 들어가게 한다(ConPTY는 시작할 때 보이는 화면만 지우고 새로 그린다).
export function historyBlock(text, stamp, rows) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n');
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const body = lines.length ? '\x1b[2m' + lines.join('\r\n') + '\x1b[0m\r\n' : '';
  return body + '\x1b[2m' + dividerLine(stamp) + '\x1b[0m' + '\r\n'.repeat(Math.max(1, Math.min(500, Number(rows) || 24)));
}

// 에이전트 자리 표시의 버튼: [대화 재개]는 검증된 세션 ID가 있는 Claude·Codex에만(agy는 재개를 지원하지 않는다).
export function restoreActions({ provider = undefined, sessionId = undefined } = {}) {
  const actions = [];
  if (['claude', 'codex'].includes(provider) && uuid.test(String(sessionId ?? ''))) actions.push('resume');
  actions.push('new', 'view');
  return actions;
}

if (typeof window !== 'undefined') window.hermitRestoreHistory = { historyStamp, dividerLine, historyBlock, restoreActions };
