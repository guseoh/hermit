// 대화 옆 개요 카드. 오른쪽 패널이 닫혀 있고 글 옆이 비었을 때만 나온다. 무엇을 언제 보일지는 core/overview.mjs가 정한다.
import { CARD_WIDTH, overviewOpen, overviewRows, toolFacts } from '../core/overview.mjs';
import { pullStep } from '../core/pull-model.mjs';
import { runFiles, runTodo } from '../core/talk-run.mjs';
import { el, icon, morphChildren } from '../ui/morph.mjs';

const KEY = 'hermit-chat-overview-v1', WAIT = 200;
const cards = new Set(), closed = new Set(); // closed: 앱을 끌 때까지 닫아 둘 대화
export const overviewOn = () => localStorage.getItem(KEY) !== '0';
export function setOverviewOn(on) {
  if (on) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, '0');
  for (const card of cards) card.refresh();
}
const panelOpen = () => !document.body.classList.contains('collapsed-results-panel');
const folder = path => String(path ?? '').replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();

function factsOf(chat) {
  const turn = chat.turns.findLast(item => item.role !== 'system'), live = turn?.talk, state = chat.talk?.state, control = window.hermitAgentChat?.activeChats?.get(chat.chatId);
  const read = live ? { ...fileFacts(runFiles(live.state, live.n)), todo: runTodo(live.state, live.n) } : turn?.run ? { ...fileFacts(turn.run.files), todo: turn.run.todo } : toolFacts(turn?.tools);
  const asked = chat.link?.openAsk(), cwd = folder(chat.worktreeRoot ?? chat.workCwd);
  const pull = tasks.find(task => runtime(task)?.pullRequest && folder(task.worktree?.root ?? task.cwd) === cwd);
  return { ...read, ask: asked ? (asked.kind === 'question' ? '질문에 답하기' : '승인 기다림') : '',
    background: state ? state.background : 0,
    check: control ? window.hermitReviewHeader?.checkOf(control.check, { ask: false }) : null,
    pull: pull ? pullStep(runtime(pull).pullRequest) : null, pullTask: pull ?? null };
}
const fileFacts = files => ({ files: files?.items?.length ?? 0, mayMiss: Boolean(files?.mayMiss) });

/** following(): 끝을 보고 있는가. */
export function createOverview({ chat, wrap, timeline, following }) {
  let timer = 0, open = false, task = null;
  const body = el('div', { class: 'chat-overview-rows' });
  const node = el('aside', { class: 'chat-overview', 'aria-label': '이 대화의 개요', style: `width:${CARD_WIDTH}px`, hidden: true },
    el('header', {}, el('strong', {}, '개요'), el('button', { type: 'button', class: 'icon-button', title: '이 대화에서 닫기', 'aria-label': '개요 닫기', onclick: close }, icon('close'))), body);
  wrap.append(node);

  function go(where) {
    if (where === 'ask') window.hermitAgentChat.activeChats.get(chat.chatId)?.answer();
    else if (where === 'pr' && task) window.hermitReviewHeader.goPullRequest(task);
    else window.openReview?.(where === 'changes' ? 'changes' : 'execution');
  }
  function close() {
    closed.add(chat.chatId);
    draw();
    chat.input.composerBar.focus();
  }
  function draw() {
    clearTimeout(timer);
    timer = 0;
    if (!timeline.clientWidth) return; // 숨은 탭. 다시 보이면 크기가 바뀌어 불린다
    const base = { on: overviewOn(), closed: closed.has(chat.chatId), panelOpen: panelOpen(), width: timeline.clientWidth, reading: !following(), open };
    // 열 수 없는 자리면 값을 모으지도 않는다.
    const facts = overviewOpen({ ...base, rows: [1], reading: false }) ? factsOf(chat) : null, rows = facts ? overviewRows(facts) : [];
    task = facts?.pullTask ?? null;
    open = overviewOpen({ ...base, rows });
    if (node.hidden === open) node.hidden = !open;
    if (open) morphChildren(body, rows.map(row => el('button', { type: 'button', class: 'chat-overview-row', data: { key: row.key, go: row.go }, title: `${row.name} · ${row.text}` },
      el('span', { class: 'rp-mark', data: { state: row.state } }, window.hermitGlyphs?.stateIconSvg(row.state, { size: 12 }) ?? ''), el('span', {}, row.name), el('small', {}, row.text))));
  }
  const refresh = () => { timer ||= setTimeout(draw, WAIT); };
  body.onclick = event => { const row = event.target.closest('[data-go]'); if (row) go(row.dataset.go); };
  const resize = new ResizeObserver(refresh);
  resize.observe(timeline);
  timeline.addEventListener('scroll', refresh, { passive: true });
  document.addEventListener('hermit-git-status', refresh);
  const card = { refresh, stop() { clearTimeout(timer); resize.disconnect(); document.removeEventListener('hermit-git-status', refresh); cards.delete(card); node.remove(); } };
  cards.add(card);
  return card;
}
