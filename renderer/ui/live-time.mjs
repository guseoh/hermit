// 흐르는 시간 글. 시작 시각을 적어 둔 노드만 1초마다 그 자리에서 고친다. 목록이나 대화를 다시 그리지 않는다.
//  - 화면에 도는 시간이 하나도 없으면 시계도 멈춘다. 창이 가려져 있으면 고치지 않고, 돌아오면 바로 맞춘다.
//  - 노드를 기억하지 않고 클래스로 찾는다. morph가 속성만 옮겨도 이어지고, 떼어 낸 노드가 남지 않는다.
//  - clock: '1분 12초'(대화처럼 지켜보는 곳) · span: '40초'·'4분'(좁은 목록)
import { durationText, spanText } from '../core/time-format.mjs';
import { createSharedTicker } from '../core/virtual-list.mjs';

const FORMATS = { clock: ms => durationText(ms), span: ms => spanText(ms) };
const ticker = createSharedTicker();
let stop = null;

function paint(node) {
  const text = (node.dataset.before ?? '') + FORMATS[node.dataset.format](Math.max(0, Date.now() - Number(node.dataset.since)));
  if (node.textContent !== text) node.textContent = text;
}
function tick() {
  if (document.hidden) return;
  const nodes = document.getElementsByClassName('live-time');
  if (!nodes.length) { stop?.(); stop = null; return; }
  for (const node of nodes) paint(node);
}

/** node에 흐르는 시간을 단다. before: 시간 앞에 붙일 글. 시작 시각을 모르면 before만 적는다. */
export function liveTime(node, since, { format = 'clock', before = '' } = {}) {
  if (!(since > 0)) return stillTime(node, before);
  node.classList.add('live-time');
  Object.assign(node.dataset, { since: String(since), format, before });
  paint(node);
  stop ??= ticker.subscribe(tick);
  return node;
}
/** 시간이 멈췄다. 마지막 글을 적고 시계에서 뺀다. */
export function stillTime(node, text = '') {
  node.classList.remove('live-time');
  for (const name of ['since', 'format', 'before']) delete node.dataset[name];
  if (node.textContent !== text) node.textContent = text;
  return node;
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', tick);
