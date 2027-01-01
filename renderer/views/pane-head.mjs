// 패널 머리 32px(설계 H-3, 결정 D9). 진행 띠(D1)·파이프라인 띠·위쪽 승인 바(D2)가 하던 말을 이 한 줄이 한다.
// 무엇을 보일지는 core/pane-head-model.mjs가 정하고, 여기는 그리기와 누름만 맡는다.
import { liveTime, stillTime } from '../ui/live-time.mjs';
import { el, icon } from '../ui/morph.mjs';
import { paneHeadModel, touchesTop, widthStep } from '../core/pane-head-model.mjs';
import { createModelPopoverController, ensureCapabilities, ensureCliConfig, modelDisplayLabel, effortShortLabel } from './composer-bar.mjs';
import { seenModel } from '../core/model-facts.mjs';
import { formatStripContext } from '../core/session-format.mjs';
import { stepsOf } from '../core/task-graph.mjs';

const heads = new WeakMap();
const strip = () => window.hermitAgentControls;

function create(area) {
  const head = el('header', { class: 'pane-head', role: 'group', 'aria-label': '패널 머리' });
  const mark = el('span', { class: 'ph-mark' });
  const name = el('strong', { class: 'ph-name' });
  const branch = el('span', { class: 'ph-branch' });
  const flow = el('button', { class: 'ph-flow', hidden: true });
  const text = el('span', { class: 'ph-text' });
  const acts = el('span', { class: 'ph-acts' });
  const modelName = el('span', { class: 'ph-model-name' }), effort = el('span', { class: 'ph-effort' }), pending = el('span', { class: 'ph-pending', hidden: true });
  const model = el('button', { class: 'ph-model', hidden: true, 'aria-haspopup': 'dialog' }, modelName, effort, pending, icon('chevron-down'));
  const context = el('button', { class: 'ph-context', hidden: true }, el('i'), el('span'));
  const display = el('button', { class: 'nx-btn quiet pane-display', data: { act: 'display' } });
  const swap = el('button', { class: 'nx-icon', data: { act: 'swap' } });
  const split = el('button', { class: 'nx-icon', data: { act: 'split' }, title: '분할', 'aria-label': '분할', 'aria-haspopup': 'menu' }, icon('split'));
  const zoom = el('button', { class: 'nx-btn', data: { act: 'zoom' }, hidden: true, title: '한 칸만 크게 보는 중입니다. 누르면 되돌립니다' }, '되돌리기');
  const menu = el('button', { class: 'nx-icon', data: { act: 'menu' }, title: '패널 메뉴', 'aria-label': '패널 메뉴', 'aria-haspopup': 'menu' }, icon('more'));
  const own = el('span', { class: 'ph-own' });
  const popover = el('div', { class: 'composer-model-popover ph-popover', role: 'dialog', 'aria-label': '모델 및 추론 수준 선택', hidden: true });
  head.append(mark, name, branch, flow, text, own, acts, model, context, zoom, display, swap, split, menu);
  const view = { area, head, mark, name, branch, flow, text, acts, model, modelName, effort, pending, context, display, swap, split, zoom, menu, own, popover, item: null, pane: null, run: null };
  view.models = createModelPopoverController({
    popoverEl: popover, triggerEl: model, getAnchor: () => (model.getClientRects().length ? model : menu), mode: 'terminal',
    getContext: () => strip()?.buildContext(view.pane) ?? {},
    onConfigChange: patch => strip()?.applyConfigPatch(view.pane, patch),
    onSync: () => sync(area)
  });
  model.onclick = event => { event.stopPropagation(); view.models.toggle(); };
  context.onclick = event => { event.stopPropagation(); strip()?.openSession(view.pane, context); };
  flow.onclick = () => openFlow(view);
  split.onclick = () => {
    const rect = split.getBoundingClientRect();
    const choices = [['오른쪽으로 분할', () => splitArea(area, 'right')], ['아래로 분할', () => splitArea(area, 'down')]];
    if (area.panel.clientWidth < 960) choices.reverse();
    showContextMenu(choices, rect.right - 200, rect.bottom + 2, '새 셸로 분할');
  };
  zoom.onclick = () => { toggleMaximizedPanel(area.panel); sync(area); };
  menu.onclick = () => showWorkspacePanelMenu(area.panel, menu);
  display.onclick = () => {
    const tab = area.current, box = display.getBoundingClientRect();
    if (!tab?.setTui) return;
    showContextMenu(['GUI', 'TUI'].map((label, index) => [label, () => tab.setTui(Boolean(index)), { checked: tab.hermitTui === Boolean(index) }]), box.left, box.bottom, '채팅 표시');
  };
  swap.onclick = () => window.hermitAreaView?.switchView(area);
  text.onclick = () => { if (head.dataset.kind === 'approval') window.hermitApprovals?.detailFor(view.item); };
  acts.addEventListener('click', event => act(view, event.target.closest('[data-act]')));
  name.ondblclick = () => { const tab = area.current; if (tab) renameWorkTab(tab, name); };
  head.addEventListener('dblclick', event => { if (event.target === head || event.target === text) if (leaves().length > 1) toggleMaximizedPanel(area.panel); });
  head.addEventListener('contextmenu', event => { if (event.target.closest('button')) return; event.preventDefault(); if (area.current) showTabMenu(area.current, event.clientX, event.clientY); });
  registerTabDragSource(head, () => area.current);
  heads.set(area, view);
  widthObserver?.observe(area.panel);
  widthObserver?.observe(area.strip.closest('.pane-tabbar'));
  return view;
}

// 창 크기가 같아도 분할선을 끌면 패널마다 너비 단계가 바뀐다(S16). 단계가 그대로면 아무것도 쓰지 않는다.
function setWidth(view) {
  // 합친 머리는 탭과 줄을 나눠 쓰므로 그 몫(70%, next-pane.css)으로 단계를 정한다.
  const bar = view.area.strip.closest('.pane-tabbar'), merged = view.head.dataset.merged === 'true';
  const step = widthStep(merged ? bar.clientWidth * 0.7 : view.area.panel.clientWidth);
  if (view.head.dataset.width !== step) view.head.dataset.width = step;
  // 맨 오른쪽 위 칸은 창 단추만큼 탭 줄이 짧다. 자리가 모자라면 고른 탭과 ▾가 먼저 줄고 +는 남는다(▾의 일은 + 우클릭과 ⋯에 있다).
  const tight = String(bar.clientWidth < (merged ? 400 : 260));
  if (bar.dataset.tight !== tight) bar.dataset.tight = tight;
}
const widthObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
  for (const { target } of entries) {
    if (!target.isConnected) { widthObserver.unobserve(target); continue; }
    const view = heads.get((target.closest('.workspace-panel') ?? target).workArea);
    if (view && target.clientWidth) setWidth(view);
  }
}) : null;

function act(view, button) {
  if (!button) return;
  const { item, pane } = view, chat = item?.isChat ? window.hermitAgentChat.activeChats.get(item.id.slice(5)) : null; // 'chat:' + chatId
  if (button.dataset.act === 'restart') { button.disabled = true; Promise.resolve(window.hermitSidePanel?.restart(item)).catch(window.report).finally(() => { button.disabled = false; }); }
  else if (chat && button.dataset.act === 'abort') chat.stop();
  else if (button.dataset.act === 'abort' || button.dataset.act === 'interrupt') {
    // 에이전트는 Esc로 턴만 멈추고, 셸 명령은 Ctrl+C로 멈춘다. 프로그램은 살아 있다.
    window.workbench.input(pane.id, button.dataset.act === 'abort' ? '\x1b' : '\x03').catch(window.report);
    pane.terminal?.focus();
  } else if (button.dataset.act === 'focus') {
    if (chat) chat.answer(); else pane?.terminal?.focus();
  }
  else if (button.dataset.act === 'changes') openReview('changes');
}

function flowOf(item) {
  const id = item?.task?.id;
  if (!id) return null;
  const dag = window.hermitDag?.nodeForTask?.(id);
  if (dag) return { run: dag.run, dag: true, index: stepsOf(dag.run).findIndex(step => step.taskId === id) };
  const flow = window.hermitOrchestrator?.runForTask?.(id);
  return flow ? { run: flow.run, dag: false, index: flow.stepIndex } : null;
}
function openFlow(view) {
  const flow = view.flowNow;
  if (!flow) return;
  const rect = view.flow.getBoundingClientRect();
  const entries = stepsOf(flow.run).map((step, index) => [`${index + 1}. ${step.title} · ${window.hermitStateNames.stepName(step.status)}`, () => {
    const info = step.taskId ? window.taskSessionInfo?.(step.taskId) : null;
    if (info?.tab) window.activateWorkAreaTab?.(info.tab);
  }, !step.taskId || !window.taskSessionInfo?.(step.taskId)?.tab]);
  const actions = flow.dag ? [] : window.hermitOrchestrator.runActionSpecs?.(flow.run.id) ?? [];
  entries.push(null, ...actions.filter(spec => spec.run).map(spec => [spec.label, spec.run, spec.disabled]),
    [flow.dag ? '실행 보기' : '관제에서 보기', () => { if (flow.dag) window.hermitDagView?.show?.(flow.run.id); else { window.openOrchestration?.(); window.hermitOrchestrationView?.reveal?.(flow.run.id); } }]);
  showContextMenu(entries, rect.left, rect.bottom + 2, '파이프라인 단계');
}

const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };

function sync(area) {
  const bar = area?.strip?.closest('.pane-tabbar');
  if (!bar) return;
  const view = heads.get(area) ?? create(area);
  const tab = area.current;
  // 아래 칸은 탭과 상태를 한 줄(36px)에 합친다. 창이 낮으면(560px 미만) 위 칸도 합쳐 터미널 한 줄을 돌려준다.
  // 탭 수와는 상관없다: 탭을 더하거나 닫아도 터미널 높이는 그대로다(S1).
  // 위 칸의 탭 줄은 창 단추와 자리를 나눈다. 단추가 들어갈 폭이 없으면 합치지 않는다.
  const merged = area.panel.dataset.top === 'false' || (innerHeight < 560 && bar.clientWidth >= 420);
  const home = merged ? bar : area.panel;
  if (view.head.parentElement !== home) {
    if (merged) bar.insertBefore(view.head, bar.querySelector('.pane-bar-actions'));
    else bar.after(view.head);
    area.panel.append(view.popover);
    window.scheduleFit?.();
  }
  const changed = view.head.dataset.merged !== String(merged);
  if (changed) view.head.dataset.merged = String(merged);
  if (view.head.hidden !== !tab) { view.head.hidden = !tab; window.scheduleFit?.(); }
  if (!tab) return;
  const pane = tab.activePane && !tab.isAgentChat ? tab.activePane : null;
  const item = pane ? paneItem(pane) : tab.isAgentChat ? chatItemFor(tab) : null;
  const run = pane?.runId ? liveRuns.get(pane.runId) ?? null : null;
  Object.assign(view, { pane, item, run });
  const decisions = item?.state === 'waiting' && pane ? window.hermitApprovals?.decisionButtons?.(item, { shown: () => view.text, onSent: () => window.scheduleTerminalList?.() }) ?? [] : [];
  const model = paneHeadModel({ item, run, canApprove: decisions.length > 0, canRestart: Boolean(item && window.hermitSidePanel?.canRestart(item)) });
  view.head.dataset.kind = model.kind;

  const agent = item?.agent ?? tab.provider ?? '';
  const markKey = agent ? agent + (tab.isAgentChat ? ':chat' : '') : 'tab:' + (tab.kind ?? '') + tab.name;
  if (view.mark.dataset.key !== markKey) { view.mark.dataset.key = markKey; view.mark.replaceChildren(agent ? window.hermitGlyphs.agentTile(agent, { size: 16, tile: false, chat: Boolean(tab.isAgentChat) }) : tabIcon(tab)); }
  const title = item ? window.hermitSidePanel.title(item) : tabLabel(tab);
  setText(view.name, title);
  view.name.title = title + '\n두 번 누르면 이름을 바꿉니다';
  // 바로 위 탭이 같은 이름을 다 보여 주면 되풀이하지 않는다. 탭에서 잘렸으면 여기서 전체를 읽는다(U03).
  // 머리와 탭을 모두 그린 뒤 마지막으로 선택한 이름만 잰다.
  if (!view.titleFrame) view.titleFrame = requestAnimationFrame(() => {
    view.titleFrame = 0;
    if (!view.head.isConnected || view.head.hidden) return;
    const shown = area.strip.querySelector('.work-tab[data-active=true] .work-tab-label');
    const same = String(Boolean(shown && shown.textContent === view.name.textContent && shown.clientWidth > 0 && shown.scrollWidth <= shown.clientWidth + 1));
    if (view.head.dataset.same !== same) view.head.dataset.same = same;
  });
  const place = [item?.branch || (item ? '' : ''), area.environment.textContent].filter(Boolean).join(' · ');
  setText(view.branch, place || (item?.agent === 'shell' ? (item.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? '') : ''));
  view.branch.title = [item?.branch ? '브랜치 ' + item.branch : '', item?.cwd ?? tab.cwd ?? ''].filter(Boolean).join('\n');

  const flow = view.flowNow = flowOf(item);
  view.flow.hidden = !flow;
  if (flow) {
    const steps = stepsOf(flow.run), step = steps[flow.index] ?? null;
    setText(view.flow, `${flow.index + 1}/${steps.length} ${step?.title ?? ''}`.trim());
    view.flow.title = '파이프라인 단계. 누르면 다른 단계의 터미널과 할 일을 고릅니다';
  }
  if (model.since) liveTime(view.text, model.since, { format: 'span', before: model.before }); else stillTime(view.text, model.text);
  view.text.title = model.before?.replace(/ · $/, '') || model.text;
  view.text.dataset.code = String(model.code);

  // 상황 단추
  const made = [];
  for (const action of model.actions) {
    if (action === 'approve') for (const button of decisions) { button.className = 'nx-btn ' + (button.classList.contains('primary') ? 'primary' : ''); made.push(button); }
    else made.push(el('button', { class: 'nx-btn', data: { act: action } }, { restart: '다시 시작', abort: '중단', interrupt: '중단', focus: '답하기', changes: '변경 보기' }[action]));
  }
  // 파이프라인이 사람을 기다리면 그 결정을 여기서 바로 한다.
  const specs = flow && !flow.dag && ['awaiting_gate', 'awaiting_choice'].includes(flow.run.status) ? window.hermitOrchestrator.runActions(flow.run.id).filter(node => node.tagName === 'BUTTON').slice(0, 1) : [];
  for (const button of specs) { button.className = 'nx-btn'; made.push(button); }
  const live = [model.actions.join(), decisions.map(button => button.dataset.decision).join(), item?.id, item?.waitSeq, flow?.run.status, flow?.run.currentIndex].join('|');
  if (view.acts.dataset.live !== live) { view.acts.dataset.live = live; view.acts.replaceChildren(...made); }

  // 모델·추론·컨텍스트: 에이전트가 떠 있을 때만.
  const live2 = pane && agent && agent !== 'shell' && agent !== 'custom' && !pane.exited;
  view.model.hidden = !live2;
  view.context.hidden = true;
  if (live2) {
    const context = strip()?.buildContext(pane) ?? {};
    // 머리는 마지막 답에서 본 모델과 추론만 말한다. 고른 값은 옆의 말(pendingNote)과 모델 창에 있다.
    ensureCapabilities(agent, () => schedule()); ensureCliConfig(agent, () => schedule());
    const seen = seenModel(context.session);
    setText(view.modelName, seen ? modelDisplayLabel(agent, null, context.session) : '모델 확인 전');
    const level = seen?.effort;
    setText(view.effort, level ? effortShortLabel(level) : '');
    const who = window.hermitAgents?.name?.(agent) ?? agent;
    const picked = [context.model && window.hermitAgents.displayModel(agent, context.model), context.effort && '추론 ' + effortShortLabel(context.effort)].filter(Boolean).join(' · ');
    // 고른 모델이 아직 적용되지 않았으면 적용된 것처럼 보이지 않게 그 말을 붙인다.
    const waiting = strip()?.pendingNote(pane) ?? null;
    view.pending.hidden = !waiting;
    setText(view.pending, waiting?.text ?? '');
    view.pending.dataset.kind = waiting?.kind ?? '';
    view.model.title = `모델 변경 · ${who} ${view.modelName.textContent}` + (picked ? '\n고른 값 · ' + picked : '') + (waiting ? '\n' + waiting.text : '');
    view.model.setAttribute('aria-label', who + ' 모델 변경, 마지막 응답 ' + view.modelName.textContent + (level ? ', 추론 ' + view.effort.textContent : '') + (waiting ? ', ' + waiting.text : ''));
    const used = formatStripContext(context.session);
    view.context.hidden = !used;
    if (used) {
      view.context.dataset.level = used.level;
      view.context.style.setProperty('--used', (used.pct ?? 0) + '%');
      view.context.firstChild.hidden = used.pct == null;
      setText(view.context.lastChild, used.shortLabel);
      view.context.title = used.title;
      view.context.setAttribute('aria-label', used.title);
    }
  } else if (view.models.isOpen?.()) view.models.close();

  const target = window.hermitAreaView?.switchTarget?.(area) ?? null;
  view.display.hidden = !tab?.setTui || area.panel.clientWidth < 840;
  if (!view.display.hidden) {
    const mode = tab.hermitTui ? 'TUI' : 'GUI';
    view.display.textContent = mode;
    view.display.title = '채팅 표시 변경 · 같은 대화를 유지합니다';
    view.display.setAttribute('aria-label', '채팅 표시 변경, 현재 ' + mode);
  }
  view.swap.hidden = !target;
  if (target && view.swap.dataset.icon !== target.icon + target.title) {
    view.swap.dataset.icon = target.icon + target.title;
    view.swap.replaceChildren(icon(target.icon));
    view.swap.title = target.title;
    view.swap.setAttribute('aria-label', target.title);
  }
  view.zoom.hidden = !(document.body.classList.contains('panel-maximized') && area.panel.dataset.maximized);
  // 파일·변경·노트 탭이 자기 단추를 두던 자리도 이 줄이다.
  if (area.actions.parentElement !== view.own) view.own.append(area.actions);
  view.own.hidden = Boolean(pane); // 터미널의 옛 상태 글자는 이 머리와 같은 말이라 보이지 않는다
  if (changed || !widthObserver || !view.head.dataset.width) setWidth(view);
}

let queued = 0;
function schedule() {
  if (queued) return;
  queued = requestAnimationFrame(() => { queued = 0; for (const panel of leaves()) if (panel.workArea) sync(panel.workArea); });
}
function markTop() {
  for (const leaf of leaves()) {
    const path = [];
    for (let node = leaf; node.parentElement && node.parentElement.id !== 'panel-tree'; node = node.parentElement) if (node.parentElement.classList.contains('workspace-split')) path.push({ axis: node.parentElement.dataset.axis, first: node === node.parentElement.firstElementChild });
    const top = String(leaf.dataset.maximized === 'true' || touchesTop(path));
    if (leaf.dataset.top === top) continue;
    leaf.dataset.top = top;
    if (leaf.workArea) schedule();
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const openModel = area => { const view = heads.get(area); if (view && !view.model.hidden) { view.models.open(); return true; } return false; };
  // 팔레트·단축키의 에이전트 명령(모델·추론·권한·사용량). 창은 패널 머리에 붙인다.
  const runAction = (pane, id) => {
    const view = heads.get(pane?.tab?.workArea);
    if (!view || view.pane !== pane || !view.head.getClientRects().length) return false;
    if (id === 'model' || id === 'effort') return openModel(view.area);
    if (id === 'permission') { strip()?.openPermission(pane, view.menu, () => sync(view.area)); return true; }
    if (id === 'usage') { strip()?.openSession(pane, view.context.getClientRects().length ? view.context : view.menu); return true; }
    return false;
  };
  window.hermitPaneHead = { sync, schedule, markTop, openModel, runAction };
  for (const name of ['hermit-agent-config', 'hermit-model-switch-change', 'hermit-session-update', 'hermit-agent-hook', 'hermit-pipeline-change', 'hermit-ricing-change']) document.addEventListener(name, schedule);
  // 상단 오른쪽 "명령 실행"(U02: 왼쪽 찾기는 작업·요청·파일, 오른쪽 돋보기는 파일 내용)의 단축키 글을 맞춘다.
  const palette = document.getElementById('window-palette-trigger');
  palette?.setAttribute('aria-label', palette.dataset.titleBase);
  window.hermitPrefix?.refreshHints?.(palette?.parentElement);
  window.syncCornerPanelFlags?.();
  let wide = '';
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { const next = innerWidth + 'x' + innerHeight; if (next !== wide) { wide = next; schedule(); } }).observe(document.getElementById('panel-tree'));
  // 오른쪽 위 단추 묶음의 폭이 바뀔 때마다 탭 줄이 비켜야 할 폭을 다시 잰다(S3).
  const tools = document.querySelector('.window-tools');
  if (tools && typeof ResizeObserver === 'function') new ResizeObserver(() => window.syncCornerPanelFlags?.()).observe(tools);
  markTop();
  for (const panel of leaves()) if (panel.workArea?.tabs.size) renderWorkArea(panel.workArea);
}
