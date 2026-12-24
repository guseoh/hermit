// 관제(설계 H-14): 현황판·오케스트레이션·실행 목록을 보기 셋으로 모은다(새 화면에서만).
// 탭이 아니라 #panel-tree 위에 겹쳐 연다(v3 6.3). 뒤의 칸은 크기가 그대로라 PTY를 다시 맞추지 않고, inert라 입력을 받지 않는다.
// 닫으면 보던 탭과 초점이 그대로 돌아온다. 닫힌 동안에는 타이머도 화면도 남기지 않는다.
//  - 흐름(기본): 도는 파이프라인을 위에, 모든 작업의 최근 한 시간을 아래에. 줄 끝에서 바로 허용하거나 다시 시작한다.
//  - 상태별: 세션 현황판을 그대로 담는다(agents-board.mjs).  - 실행 기록: 실행 목록을 그대로 담는다(orchestration.mjs).
// 보이지 않으면 그리지 않는다. 시간 띠는 상태가 바뀔 때와 30초마다만 다시 그린다.
/* global terminalItems, activateWorkAreaTab, panelTree, goToTerminal, currentPane, leaves, orderedAreaTabs */
import { stateName } from '../core/state-names.mjs';
import { el, icon, morphChildren } from '../ui/morph.mjs';
import { controlCounts, controlViews, flowIsQuiet, longestWait, normalizeControlView, runBlocks, runTitle, runWhere, shownRuns, stepNote, stepState, stepTime, taskBlocks, timeTicks } from '../core/control-model.mjs';
import { spanText, statusOf } from '../core/side-model.mjs';
import { stepsOf } from '../core/task-graph.mjs';
import { runSummary, stepGlyph } from '../core/run-attention.mjs';
import { formatEvidence } from '../agents/orchestrator.mjs';
import { agentsBoardPart } from './agents-board.mjs';
import { orchestrationPart } from './orchestration.mjs';

const viewKey = 'hermit-control-view-v1';
let tab = null, parts = null, body = null, head = null, frame = 0, ticker = 0;
// 칸에서 마지막으로 초점을 가졌던 곳. 관제 단추를 눌러 열면 초점은 이미 단추에 있으므로 따로 기억한다.
// 약한 참조로만 둔다. 직접 들고 있으면 닫은 터미널이 다음 포커스까지 메모리에 남는다.
let workFocus = null;
panelTree.addEventListener('focusin', event => { workFocus = new WeakRef(event.target); });
let entries = new Map();
const idleOpen = new Set();
let stats = { renders: 0, lastMs: 0 };

const side = () => window.hermitSidePanel;
const isOpen = () => Boolean(tab?.host.isConnected);
const isVisible = () => isOpen() && !document.hidden;
const allRuns = () => [...(window.hermitOrchestrator?.getRuns?.() ?? []).map(run => ({ run, dag: false })), ...(window.hermitDag?.getRuns?.() ?? []).map(run => ({ run, dag: true }))];
const glyphOf = state => window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? '';

// ── 머리 ────────────────────────────────────────────────────────────────
function headNodes(items) {
  const counts = controlCounts(items), names = window.hermitStateNames.STATE_NAMES;
  const wait = longestWait(items);
  if (wait) entries.set('longest', { item: wait.item });
  const count = (state, label) => (counts[state] ? el('span', { class: 'ct-count', data: { state } }, glyphOf(state), `${label} ${counts[state]}`) : null);
  return [
    el('div', { class: 'ct-seg', role: 'group', 'aria-label': '관제 보기', data: { key: 'views' } }, controlViews.map(view => el('button', { data: { act: 'view', view: view.id }, 'aria-pressed': String(view.id === tab.controlView) }, view.title))),
    el('div', { class: 'ct-counts', data: { key: 'counts' } }, count('waiting', '기다림'), count('blocked', names.blocked), count('failed', names.failed), count('unconfirmed', names.unconfirmed), count('working', names.working),
      wait ? el('button', { class: 'ct-longest', data: { act: 'go', key: 'longest' }, title: '누르면 그 터미널로 갑니다' }, el('span', {}, '가장 오래 기다림'), el('strong', {}, side().title(wait.item)), spanText(Date.now() - wait.at)) : null),
    el('div', { class: 'ct-tools', data: { key: 'tools' } },
      el('button', { class: 'nx-btn primary', data: { act: 'compose' } }, icon('workflow'), '여러 단계로 시키기'),
      el('button', { class: 'nx-icon', data: { act: 'compose-menu' }, title: '프리셋과 리드 계획', 'aria-label': '프리셋과 리드 계획', 'aria-haspopup': 'menu' }, icon('chevron-down')),
      el('button', { class: 'nx-icon', data: { act: 'close' }, title: '관제 닫기 (Esc)', 'aria-label': '관제 닫기' }, icon('close')))
  ];
}

// ── 파이프라인 ──────────────────────────────────────────────────────────
const itemOfTask = (items, taskId) => (taskId ? items.find(item => item.task?.id === taskId) ?? null : null);
function verifyText(raw) {
  if (raw?.evidence) return (raw.evidence.stale ? '이전 상태의 ' : '') + formatEvidence(raw.evidence);
  return raw?.profileName || raw?.command || '';
}
function gateOf(run, dag, index) {
  if (dag) return run.nodes?.[index]?.gate === true;
  const raw = run.steps?.[index];
  return index > 0 && Boolean(raw?.gate ?? !run.autoAdvance);
}
function stepCard(run, dag, steps, index, items) {
  const step = steps[index], state = stepState(step), item = itemOfTask(items, step.taskId);
  const raw = dag ? run.nodes?.find(node => node.id === step.id) : run.steps?.find(entry => entry.id === step.id);
  const key = `step:${run.id}:${step.id}`;
  entries.set(key, { step, run, dag });
  const record = item ? side().runOf(item) : null;
  const note = stepNote(step, { previous: steps[index - 1] ?? null, gated: gateOf(run, dag, index), facts: { now: item ? side().nowText(item) : '', files: record?.files?.length ?? 0, verify: step.kind === 'verify' ? verifyText(raw) : '' } });
  const time = stepTime(step);
  const words = { done: stateName('done'), fail: stateName('failed'), wait: step.blocked?.approval ? stateName('approval') : step.blocked?.input ? stateName('input') : stateName('blocked') }[state] ?? '';
  return el('button', { class: 'ct-step', data: { key, act: 'step', state }, disabled: !step.taskId, title: [step.title, note].filter(Boolean).join('\n') },
    el('span', { class: 'ct-step-head' }, step.kind === 'verify' ? icon('list-checks') : side().mark(step.provider, { size: 15 }), el('strong', {}, `${index + 1}. ${step.title}`),
      state === 'idle' ? null : el('span', { class: 'ct-step-state' }, glyphOf(stepGlyph(step)), [words, time].filter(Boolean).join(' '))),
    el('span', { class: 'ct-step-note' }, note));
}
function runActions(run, dag) {
  if (dag) return [el('button', { class: 'nx-btn', data: { act: 'dag' } }, '실행 보기')];
  return (window.hermitOrchestrator.runActions(run.id) ?? []).map(node => {
    if (node.tagName !== 'BUTTON') { node.className = 'ct-countdown'; return node; }
    const { action } = node.dataset;
    node.className = 'nx-btn ' + (node.classList.contains('primary') ? 'primary' : ['abort', 'advance'].includes(action) ? 'quiet' : '');
    return node;
  });
}
function runCard({ run, dag }, items) {
  const key = 'run:' + run.id;
  entries.set(key, { run, dag });
  const steps = stepsOf(run);
  const linear = steps.every((step, index) => step.dependsOn.length <= 1 && (index === 0 || step.dependsOn[0] === steps[index - 1].id));
  const flow = [];
  steps.forEach((step, index) => {
    if (index && linear) {
      const passed = stepState(steps[index - 1]) === 'done';
      const gated = gateOf(run, dag, index);
      flow.push(el('span', { class: 'ct-link', data: { key: `link:${step.id}`, passed } }, gated ? (passed && stepState(step) !== 'idle' ? '승인함' : '승인') : ''));
    }
    flow.push(stepCard(run, dag, steps, index, items));
  });
  const started = run.startedAt ?? run.createdAt;
  const live = [run.status, run.currentIndex, run.updatedAt].join('|');
  return el('section', { class: 'ct-run', data: { key, linear }, 'aria-label': runTitle(run) },
    el('header', { class: 'ct-run-head' }, el('strong', {}, runTitle(run)), el('span', {}, runWhere(run)),
      el('span', { class: 'ct-gap' }), Number.isFinite(started) ? el('span', { class: 'ct-run-time' }, spanText(Date.now() - started)) : null,
      el('span', { class: 'ct-run-acts', data: { live } }, runActions(run, dag))),
    el('div', { class: 'ct-steps' }, flow));
}

// ── 시간 띠 ─────────────────────────────────────────────────────────────
function laneNode(blocks, label) {
  return el('span', { class: 'ct-lane', role: 'img', 'aria-label': label }, blocks.map(block => el('i', { style: `left:${block.left}%;width:${block.width}%`, data: { k: block.kind }, title: [block.label, spanText(block.ms)].filter(Boolean).join(' ') },
    block.width >= 7 ? block.label || (block.kind === 'wait' ? '기다림' : '') : '')));
}
function rowEnd(item) {
  if (item.state === 'waiting') {
    const buttons = window.hermitApprovals?.decisionButtons?.(item, { onSent: () => schedule() }) ?? [];
    for (const button of buttons) button.className = 'nx-btn ' + (button.classList.contains('primary') ? 'primary' : '');
    if (buttons.length) return el('span', { class: 'ct-end', data: { live: `${item.id}:${side().runOf(item)?.waitSeq ?? ''}:${buttons.map(button => button.dataset.decision).join()}` } }, buttons);
    return el('span', { class: 'ct-end' }, el('button', { class: 'nx-btn', data: { act: 'go' } }, '답하기'));
  }
  if (item.state === 'failed' && side().canRestart(item)) return el('span', { class: 'ct-end' }, el('button', { class: 'nx-btn', data: { act: 'restart' } }, '다시 시작'));
  const state = statusOf(item), at = item.since;
  return el('span', { class: 'ct-end', data: { state } }, state === 'idle' ? null : glyphOf(window.hermitGlyphs.glyphState(item)),
    Number.isFinite(at) ? spanText(Date.now() - at, { ago: !['working', 'unconfirmed'].includes(state) }) : '');
}
function itemRow(item, plain = false) {
  const key = 'row:' + item.id, name = side().title(item), now = side().nowText(item);
  entries.set(key, { item });
  const blocks = taskBlocks(side().runOf(item));
  return el('div', { class: 'ct-row', role: 'listitem', data: { key, state: statusOf(item), plain: plain || null } },
    el('button', { class: 'ct-name', data: { act: 'go' }, title: [name, now !== name ? now : '', item.cwd].filter(Boolean).join('\n') }, side().mark(item.agent, { chat: Boolean(item.isChat) }), el('span', {}, el('strong', {}, name), now && now !== name ? el('small', {}, now) : null)),
    plain ? null : laneNode(blocks, blocks.length ? `${name}의 최근 한 시간` : '최근 한 시간에 한 일이 없음'), rowEnd(item));
}
function runRow({ run, dag }) {
  const key = 'flow:' + run.id;
  entries.set(key, { run, dag });
  const { state, text, next } = runSummary(run);
  const started = run.startedAt ?? run.createdAt;
  return el('div', { class: 'ct-row', role: 'listitem', data: { key, state } },
    el('button', { class: 'ct-name', data: { act: 'run-record' }, title: [runTitle(run), text, next].filter(Boolean).join('\n') }, icon('workflow'), el('span', {}, el('strong', {}, runTitle(run)), el('small', {}, text))),
    laneNode(runBlocks(run), `${runTitle(run)}의 최근 한 시간`),
    el('span', { class: 'ct-end', data: { state } }, state === 'idle' ? null : glyphOf(state), Number.isFinite(started) ? spanText(Date.now() - started) : ''));
}
function projectNodes(group, runs, calm) {
  const owned = runs.filter(({ run }) => group.items.some(item => stepsOf(run).some(step => step.taskId === item.task?.id)));
  const inRun = new Set(owned.flatMap(({ run }) => stepsOf(run).map(step => step.taskId).filter(Boolean)));
  const items = group.items.filter(item => !inRun.has(item.task?.id));
  const quiet = calm ? [] : items.filter(item => statusOf(item) === 'idle' && !item.unseen && !taskBlocks(side().runOf(item)).length);
  const folded = quiet.length > 1 && !idleOpen.has(group.metaKey);
  const shown = folded ? items.filter(item => !quiet.includes(item)) : items;
  const branch = group.items.find(item => item.branch)?.branch ?? '';
  entries.set('proj:' + group.metaKey, { group });
  return [
    el('div', { class: 'ct-proj', data: { key: 'proj:' + group.metaKey } }, side().tile(group.metaKey, group.label), el('strong', {}, group.label), branch ? el('span', { class: 'ct-tag' }, icon('branch'), branch) : null, side().diffOf?.(group) ?? null),
    ...owned.map(runRow), ...shown.map(item => itemRow(item, calm)),
    ...(quiet.length > 1 ? [el('button', { class: 'ct-idle', data: { key: 'idle:' + group.metaKey, act: 'idle', group: group.metaKey }, 'aria-expanded': String(!folded) }, icon('chevron'), `유휴 ${quiet.length}`)] : [])
  ];
}
function flowNodes(items) {
  const runs = shownRuns(allRuns().map(entry => entry.run)).map(run => ({ run, dag: Array.isArray(run.nodes) }));
  const groups = side().groups(items).filter(group => group.items.length);
  if (!groups.length && !runs.length) {
    return [el('div', { class: 'ct-empty', data: { key: 'empty' } }, el('strong', {}, '열린 작업이 없습니다'), el('p', {}, '작업을 열면 누가 일하고 누가 기다리는지 한 시간의 흐름으로 보입니다.'))];
  }
  // S14: 한 시간 동안 아무 일도 없었으면 빈 시간축을 그리지 않고 쉬는 작업을 그대로 펼친다.
  const calm = flowIsQuiet(items, runs, side().runOf);
  return [
    ...runs.map(entry => runCard(entry, items)),
    el('section', { class: 'ct-board', data: { key: 'board' }, 'aria-label': calm ? '쉬는 작업' : '최근 한 시간' },
      calm ? el('p', { class: 'ct-calm', data: { key: 'axis' } }, '최근 한 시간 동안 한 일이 없습니다') : el('div', { class: 'ct-axis', 'aria-hidden': 'true', data: { key: 'axis' } }, el('span', {}, '최근 1시간'), el('span', { class: 'ct-ticks' }, timeTicks().map(tick => el('i', { style: `left:${tick.left}%` }, tick.label)), el('i', { class: 'ct-now' }, '지금'))),
      el('div', { class: 'ct-rows', role: 'list', data: { key: 'rows' } }, groups.flatMap(group => projectNodes(group, runs, calm))))
  ];
}

// ── 그리기 ──────────────────────────────────────────────────────────────
function render() {
  if (!isVisible()) return;
  const startedAt = performance.now();
  entries = new Map();
  const items = window.hermitTerminalModel.filterTerminals(terminalItems(), window.hermitTerminalModel.listPrefs.get());
  morphChildren(head, headNodes(items));
  if (tab.controlView === 'flow') morphChildren(parts.flow, flowNodes(items));
  stats = { renders: stats.renders + 1, lastMs: performance.now() - startedAt };
}
function schedule() {
  if (frame || !isVisible()) return;
  frame = requestAnimationFrame(() => { frame = 0; render(); });
}
function setView(view) {
  tab.controlView = normalizeControlView(view);
  localStorage.setItem(viewKey, tab.controlView);
  tab.host.dataset.view = tab.controlView;
  parts.flow.hidden = tab.controlView !== 'flow';
  parts.board.host.hidden = tab.controlView !== 'status';
  parts.runs.host.hidden = tab.controlView !== 'runs';
  render();
  if (tab.controlView === 'status') agentsBoardPart.render();
  if (tab.controlView === 'runs') orchestrationPart.render();
}

const acts = {
  view: button => setView(button.dataset.view),
  go: (button, entry) => entry?.item && goToTerminal(entry.item),
  restart: (button, entry) => { button.disabled = true; return Promise.resolve(side().restart(entry.item)).finally(() => { button.disabled = false; }); },
  step: (button, entry) => { const info = window.taskSessionInfo?.(entry.step.taskId); if (info?.tab) activateWorkAreaTab(info.tab); else window.toast?.('이 단계의 터미널이 닫혀 있습니다. 실행 기록에서 결과를 볼 수 있습니다.', { kind: 'info', timeout: 3500 }); },
  dag: (button, entry) => window.hermitDagView?.show?.(entry.run.id),
  'run-record': (button, entry) => (entry.dag ? window.hermitDagView?.show?.(entry.run.id) : reveal(entry.run.id)),
  idle: button => { const { group } = button.dataset; if (idleOpen.has(group)) idleOpen.delete(group); else idleOpen.add(group); render(); },
  close: () => close(),
  compose: () => window.openOrchestration({ compose: true }),
  'compose-menu': button => orchestrationPart.newRunMenu(button)
};
function onClick(event) {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  const entry = entries.get(button.dataset.key) ?? entries.get(button.closest('[data-key^="row:"], [data-key^="flow:"], [data-key^="run:"]')?.dataset.key);
  Promise.resolve().then(() => acts[button.dataset.act]?.(button, entry)).catch(window.report);
}
function reveal(runId) { setView('runs'); return window.hermitOrchestrationView?.reveal?.(runId); }

// saved: 예전 배치에 탭으로 저장된 관제. 다시 열지 않고 보던 보기만 이어받는다.
function open({ view, saved } = {}) {
  if (saved) {
    if (!localStorage.getItem(viewKey)) localStorage.setItem(viewKey, normalizeControlView(saved.view));
    return null;
  }
  const wanted = normalizeControlView(view ?? localStorage.getItem(viewKey));
  if (isOpen()) { setView(wanted); return tab; }
  const host = el('section', { id: 'control-overlay', class: 'work-document control-room', role: 'dialog', 'aria-label': '관제', tabindex: '-1' });
  tab = { name: '관제', host, overlay: true, controlView: wanted, shown: isVisible };
  head = el('header', { class: 'ct-head' });
  body = el('div', { class: 'ct-body' });
  parts = { flow: el('div', { class: 'ct-flow' }), board: agentsBoardPart.create(tab), runs: orchestrationPart.create(tab) };
  body.append(parts.flow, parts.board.host, parts.runs.host);
  host.append(head, body);
  host.addEventListener('click', onClick);
  ticker = setInterval(schedule, 30000);
  // 뒤의 칸을 먼저 잠근 뒤 겹친다. 화면을 다시 배치하지 않으므로 터미널 크기는 그대로다.
  panelTree.inert = true;
  panelTree.after(host);
  document.body.dataset.control = 'open';
  setView(wanted);
  host.focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent('hermit-control-change'));
  return tab;
}
// focus: 닫은 뒤 보던 곳으로 초점을 돌릴지. 다른 터미널로 옮겨 가며 닫을 때는 그쪽이 초점을 정한다.
function close({ focus = true } = {}) {
  if (!isOpen()) return false;
  clearInterval(ticker);
  ticker = 0;
  parts.board.onClose?.();
  parts.runs.onClose?.();
  tab.host.remove();
  tab = parts = head = body = null;
  entries = new Map();
  panelTree.inert = false;
  delete document.body.dataset.control;
  if (focus) {
    const place = workFocus?.deref();
    if (place?.isConnected && place.getClientRects().length) place.focus({ preventScroll: true });
    else currentPane()?.terminal?.focus();
  }
  document.dispatchEvent(new CustomEvent('hermit-control-change'));
  return true;
}
const toggle = () => (isOpen() ? close() : open());

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !isOpen() || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  // 위에 뜬 창·메뉴와 글을 쓰던 칸의 Esc가 먼저다.
  if (document.body.dataset.overlay || document.querySelector('dialog[open], :popover-open') || (event.target.matches?.('input, textarea') && event.target.value)) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}, true);

// 화면 구성을 바꾸면 열려 있던 것을 그 화면의 모양으로 다시 연다(옛 두 탭 ↔ 겹친 관제 하나).
document.addEventListener('hermit-ui-change', () => {
  if (isOpen()) {
    const runs = tab.controlView === 'runs';
    close({ focus: false });
    if (runs) window.openOrchestration(); else window.openAgentsBoard();
    return;
  }
  if (!window.hermitUi?.isNext()) return;
  const found = leaves().flatMap(panel => orderedAreaTabs(panel.workArea)).filter(item => item.agentsBoard || item.orchestration);
  if (!found.length) return;
  const current = found.find(item => item.workArea?.current === item);
  for (const item of found) { item.onClose?.(); window.removeWorkAreaTab(item); }
  if (current) open({ view: current.orchestration ? 'runs' : 'status' });
});
for (const name of ['hermit-pipeline-change', 'hermit-dag-change', 'hermit-session-update', 'hermit-agent-hook']) document.addEventListener(name, schedule);
document.addEventListener('visibilitychange', schedule);
window.hermitControl = { open, close, toggle, isOpen, schedule, reveal, view: () => tab?.controlView ?? null, stats: () => stats };
