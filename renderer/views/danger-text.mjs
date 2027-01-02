// 되돌리기 어려운 명령을 보이는 부품. 대화의 승인 카드와 터미널의 승인 상세 창이 함께 쓴다.
// 무엇이 위험한지는 core/approval-request.mjs가 정하고, 여기서는 받은 자리와 까닭만 그린다.
import { el } from '../ui/morph.mjs';

/** 명령 글. 위험한 자리에 밑줄을 긋는다. 겹친 자리는 한 번만 표시하고, 이어 붙인 글은 원문과 똑같다. */
export function commandNodes(text, marks = []) {
  const nodes = [];
  let at = 0;
  for (const { from, to, reason } of marks) {
    if (from < at) continue;
    if (from > at) nodes.push(text.slice(at, from));
    nodes.push(el('mark', { class: 'danger-mark', title: reason }, text.slice(from, to)));
    at = to;
  }
  if (at < text.length) nodes.push(text.slice(at));
  return nodes;
}

/** 까닭을 한 줄에 하나씩. 둘 이상이면 나눠 허락할 수 없다는 것도 적는다. notes: 까닭 뒤에 붙일 다른 말. */
export const dangerLines = (dangers, notes = []) => el('span', { class: 'danger-lines' },
  [...dangers, dangers.length > 1 ? '허락하면 명령 전체가 실행됩니다' : '', ...notes].filter(Boolean).map(text => el('span', {}, text)));
