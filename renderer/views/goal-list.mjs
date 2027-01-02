// 목표마다 한 줄: 충족했는지, 무엇으로 확인했는지, 어느 커밋이었는지. 실행 카드와 실행 지도가 함께 쓴다.
// 판정과 근거는 core/goal-verification.mjs가 정한다.
import { goalEvidence, goalText } from '../core/goal-verification.mjs';
import { agoText } from '../core/time-format.mjs';
import { el } from '../ui/morph.mjs';

const MARKS = { passed: ['done', '충족'], failed: ['failed', '실패'], 'awaiting-review': ['waiting', '확인 대기'], blocked: ['blocked', '막힘'] };

export function goalList(run, goals) {
  const names = new Map((run.goals ?? []).map(goal => [goal.id, goalText(goal)]));
  return el('ul', { class: 'goal-list' }, goals.items.map(item => {
    const [state, label] = MARKS[item.status] ?? ['idle', '확인 안 됨'], seen = goalEvidence(run, item);
    const proof = seen ? [seen.what, seen.commit && '커밋 ' + seen.commit, seen.at > 0 && agoText(seen.at), seen.moved && '그 뒤 코드가 바뀜'].filter(Boolean).join(' · ')
      : item.kind === 'withinWriteScope' ? item.reason : '근거 없음';
    const node = item.nodeId ? run.nodes.find(entry => entry.id === item.nodeId)?.title ?? item.nodeId : '';
    return el('li', { data: { state: item.status } }, el('span', { class: 'goal-mark', title: label, 'aria-label': label, role: 'img' }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? label),
      el('span', { class: 'goal-body' }, el('span', { class: 'goal-name' }, names.get(item.id) ?? `${node} 검사 '${item.profile}'`), el('small', { title: seen?.at > 0 ? new Date(seen.at).toLocaleString('ko-KR') : null }, proof)));
  }));
}
