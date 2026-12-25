// 채팅 이름: 작업 이름이나 사용자가 붙인 이름 → 첫 요청의 첫 줄(복사한 대화면 '복사본'을 붙인다) → '새 채팅'. 에이전트는 아이콘이 알려 주므로 이름에 넣지 않는다.
export const NEW_CHAT = '새 채팅';
const firstLine = text => String(text ?? '').trim().split(/\r?\n/, 1)[0].trim().slice(0, 60);

export function requestTitle(turns, copied = false) {
  const title = firstLine((turns ?? []).find(turn => turn?.role !== 'system' && turn?.userText?.trim())?.userText);
  return title && copied ? title + ' 복사본' : title;
}

/** 저장된 이름 가운데 사용자가 붙인 것만. 예전에 앱이 지은 '<에이전트> 채팅 · <폴더>'와 시스템 글에서 딴 제목은 빈 글자로 돌려준다. */
export function ownTitle(saved, { label = '', turns = [], copied = false } = {}) {
  const text = String(saved ?? '').trim();
  const old = [' 채팅', ' TUI'].some(kind => text === label + kind || text.startsWith(label + kind + ' · '));
  const system = turns[0]?.role === 'system' && text === firstLine(turns[0].userText);
  return [NEW_CHAT, '새 대화'].includes(text) || text.startsWith('리드 · ') || old || system || text === requestTitle(turns, copied) ? '' : text;
}
