// 열린 대화에서 찾기(Ctrl+F). CSS Custom Highlight로 칠해 대화의 노드를 건드리지 않는다.
import { findInPieces, MAX_FOUND } from '../core/text-find.mjs';
import { el, icon } from '../ui/morph.mjs';

const finders = new Map(); // 대화 ID → 찾기
const BLOCKS = 'p,li,pre,td,th,h1,h2,h3,h4,h5,h6,summary,.chat-md-para,.chat-md-heading,.chat-user-text,.talk-line-head,.chat-work-step-row,.chat-md-host';
const SKIP = 'button,.chat-turn-foot,.chat-author,.chat-user-meta,.talk-tail,.chat-empty,[hidden]';

// 그려진 글만 모은다. 접힌 상자 안은 보이지 않으므로 빼고, 있었다는 것만 알린다.
function readPieces(timeline) {
  const pieces = [], nodes = [];
  let folded = false;
  const walker = document.createTreeWalker(timeline, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode(node) {
    if (node.nodeType === 3) return node.data ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    const element = /** @type {Element} */ (node);
    if (element.matches(SKIP)) return NodeFilter.FILTER_REJECT;
    if (element.parentElement?.matches('details:not([open])') && element.localName !== 'summary') { folded = true; return NodeFilter.FILTER_REJECT; }
    return NodeFilter.FILTER_SKIP;
  } });
  while (walker.nextNode()) {
    const node = /** @type {Text} */ (walker.currentNode);
    nodes.push(node);
    pieces.push({ text: node.data, block: node.parentElement?.closest(BLOCKS) });
  }
  return { pieces, nodes, folded };
}

// 두 칸에서 함께 찾을 수 있어, 칠하는 이름 하나에 모두의 자리를 모은다.
function paint() {
  const all = new Highlight(), now = new Highlight();
  for (const finder of finders.values()) for (const [i, range] of finder.ranges.entries()) (i === finder.index ? now : all).add(range);
  now.priority = 1;
  CSS.highlights.set('hermit-find', all);
  CSS.highlights.set('hermit-find-now', now);
}

function createFinder({ id, timelineWrap, timeline, focusEditor }) {
  const input = el('input', { type: 'search', placeholder: '대화에서 찾기', 'aria-label': '대화에서 찾기', autocomplete: 'off', oninput: () => run({ jump: true }) });
  const count = el('span', { class: 'terminal-search-count', 'aria-live': 'polite' });
  const act = (name, label, onclick) => el('button', { type: 'button', class: 'icon-button', title: label, 'aria-label': label, onclick }, icon(name));
  const bar = el('div', { class: 'chat-find', role: 'search' }, input, count, act('chevron-up', '이전 결과 (Shift+Enter)', () => move(-1)), act('chevron-down', '다음 결과 (Enter)', () => move(1)), act('close', '닫기 (Esc)', close));
  const finder = { ranges: /** @type {Range[]} */ ([]), index: -1, open, close };
  let timer = 0;

  function run({ jump = false } = {}) {
    clearTimeout(timer);
    timer = 0;
    const { pieces, nodes, folded } = readPieces(timeline), held = finder.ranges[finder.index];
    finder.ranges = findInPieces(pieces, input.value).map(({ from, to }) => {
      const range = document.createRange();
      range.setStart(nodes[from[0]], from[1]);
      range.setEnd(nodes[to[0]], to[1]);
      return range;
    });
    const total = finder.ranges.length;
    if (!total) finder.index = -1;
    else if (!jump && held) { // 답이 흘러와 다시 찾은 것이다. 보던 자리를 지킨다
      const same = held.startContainer.isConnected ? finder.ranges.findIndex(range => range.compareBoundaryPoints(Range.START_TO_START, held) >= 0) : -1;
      finder.index = same < 0 ? Math.min(finder.index, total - 1) : same;
    } else {
      const top = timeline.getBoundingClientRect().top, near = finder.ranges.findIndex(range => range.getBoundingClientRect().bottom >= top);
      finder.index = near < 0 ? total - 1 : near;
    }
    count.textContent = !input.value.trim() ? '' : total ? `${finder.index + 1} / ${total}${total >= MAX_FOUND ? '+' : ''}` : '없음';
    count.title = !total && input.value.trim() && folded ? '접혀 있는 도구 출력은 펼쳐야 찾을 수 있습니다.' : '';
    bar.dataset.folded = String(Boolean(count.title));
    paint();
    if (jump) show();
  }
  function move(step) {
    const total = finder.ranges.length;
    if (!total) return;
    finder.index = (finder.index + step + total) % total;
    count.textContent = `${finder.index + 1} / ${total}${total >= MAX_FOUND ? '+' : ''}`;
    paint();
    show();
  }
  // 멀리 있는 글은 가까이 가야 그려져 높이가 바뀐다. 자리가 잡힐 때까지 몇 번 다시 맞춘다.
  function show() {
    const range = finder.ranges[finder.index];
    if (!range) return;
    let left = 6;
    const step = () => {
      if (finder.ranges[finder.index] !== range || !range.startContainer.isConnected) return;
      const box = range.getBoundingClientRect(), view = timeline.getBoundingClientRect();
      const away = box.top + box.height / 2 - (view.top + view.height / 2);
      if (Math.abs(away) > view.height / 2 - 48) timeline.scrollTop += away;
      if (--left) requestAnimationFrame(step);
    };
    range.startContainer.parentElement?.scrollIntoView({ block: 'center' });
    requestAnimationFrame(step);
  }
  const watch = new MutationObserver(() => { timer ||= setTimeout(run, 250); });
  function open() {
    const chosen = getSelection(), text = chosen && !chosen.isCollapsed && timeline.contains(chosen.anchorNode) ? chosen.toString().trim() : '';
    if (!bar.isConnected) {
      timelineWrap.append(bar);
      finders.set(id, finder);
      watch.observe(timeline, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open'] });
    }
    if (text && text.length < 200 && !text.includes('\n')) input.value = text;
    input.focus();
    input.select();
    if (input.value) run({ jump: true });
  }
  function close({ focus = true } = {}) {
    if (!bar.isConnected) return;
    clearTimeout(timer);
    timer = 0;
    watch.disconnect();
    finders.delete(id);
    finder.ranges = [];
    finder.index = -1;
    bar.remove();
    paint();
    if (focus) focusEditor();
  }
  bar.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target === input) { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  };
  return finder;
}

const made = new WeakMap(); // 대화 탭 → 찾기
/** 이 대화에서 찾기를 쓸 수 있게 한다. */
export function bindFind(host, options) {
  const finder = createFinder(options);
  made.set(host, finder);
  return finder;
}
if (typeof document !== 'undefined') document.addEventListener('keydown', event => {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.code !== 'KeyF' || event.defaultPrevented) return;
  const target = /** @type {Element} */ (event.target), tab = target.closest?.('.agent-chat-tab') ? [...window.hermitAgentChat?.activeChats?.values() ?? []].find(item => item.tab.host.contains(target))?.tab
    : target === document.body ? workAreaFor()?.current : null;
  const finder = tab?.isAgentChat && !target.closest?.('.xterm') && made.get(tab.host);
  if (!finder) return;
  event.preventDefault();
  finder.open();
});
