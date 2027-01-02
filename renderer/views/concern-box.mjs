// 통과 옆의 "확인할 것". 작업과 채팅이 함께 쓴다. 판정은 바꾸지 않는다: 일부러 지운 시험일 수 있다.
// 무엇이 확인할 것인지는 core/test-integrity.mjs가 정한다.
import { keepOpen } from '../ui/keep-open.mjs';
import { el } from '../ui/morph.mjs';

const opened = new Set();
/** @param {any} target 작업이나 채팅의 검사 대상({ id, cwd, verification }) @param {{ state: string }} verdict */
export function concernBox(target, verdict) {
  const check = target?.verification;
  if (check?.result !== '통과' || verdict.state === 'changed' || !check.concerns?.length) return null;
  return keepOpen(el('details', { class: 'rp-concerns', data: { key: 'concerns' } },
    el('summary', {}, el('span', { class: 'rp-mark', data: { state: 'waiting' } }, window.hermitGlyphs?.stateIconSvg('waiting', { size: 12 }) ?? ''), `확인할 것 ${check.concerns.length}`),
    el('ul', {}, check.concerns.map((item, at) => el('li', {}, item.file ? el('button', { class: 'rp-concern', data: { act: 'concern', at }, title: item.file + ' 차이 보기' }, el('strong', {}, item.file.split('/').at(-1)), ' ' + item.text) : item.text))),
    el('div', { class: 'rp-concerns-foot' }, el('small', {}, check.concernsNote || '같은 명령의 지난 통과와 견줬습니다.'), el('button', { class: 'nx-btn quiet', data: { act: 'concern-ok' }, title: '이 통과를 다음에 견줄 기준으로 삼습니다' }, '확인함'))), opened, target.id);
}
/** 눌린 것이 이 상자의 것이면 처리하고 true. */
export function handleConcernAct(button, target, redraw) {
  const act = button?.dataset.act;
  if (act === 'concern') window.hermitReviewHeader.openConcern(target, target.verification.concerns[Number(button.dataset.at)]).catch(window.report);
  else if (act === 'concern-ok') { window.hermitReviewHeader.settleConcerns(target); redraw?.(); }
  else return false;
  return true;
}
