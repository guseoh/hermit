// 세션 현황판(설계 §3.5): 작업 영역의 탭. 카드 하나 = 터미널 하나(왼쪽 목록과 같은 터미널 모델·같은 거르기 설정).
// 칸은 모델 상태 순(입력 대기 → 실패 → 완료 → 작업 중 → 유휴). 카드를 누르면 그 터미널로 간다.
// 에이전트 카드에는 마지막 요청과 답의 첫 줄을 보인다(S13). 답이 없으면 확인한 동작만 쓰고, 화면의 테두리를 답으로 보이지 않는다.
// 셸 카드 아래에는 터미널의 마지막 몇 줄을 글자로만 보인다(새 xterm을 만들지 않는다).
// 미리보기 비용 제한: 화면에 보이는 카드만, 마지막 몇 줄만, 1초에 한 번까지 읽고, 현황판이 가려지면(다른 탭·창 숨김) 읽지 않는다.
import { cardFacts } from '../core/control-model.mjs';
import { summarizeDiffTotals } from '../core/review-rules.mjs';
import { STATE_NAMES } from '../core/state-names.mjs';
import { durationText } from '../core/time-format.mjs';

const lanes = [
  ['waiting', STATE_NAMES.input], ['failed', '실패·종료'], ['done', STATE_NAMES.done], ['working', STATE_NAMES.working], ['idle', STATE_NAMES.idle]
];
const previewLines = 4;
const changeTtl = 15000;
const changes = new Map(); // cwd → { at, files, added, removed, pending }
let boardTab = null;
let frame = 0;
let ticker = 0;
const cards = new Map(); // item id → { key, node }
const visibleCards = new Set();
let observer = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 관제 안에 담겨 있으면 관제 탭이 주인이다(새 화면). 아니면 현황판 자신이 탭이다.
const boardOwner = () => boardTab?.embedded ?? boardTab;
function boardOpen() {
  const owner = boardOwner();
  return owner?.overlay ? boardTab.host.isConnected : !!owner?.workArea && panelTree.contains(boardTab.host);
}
function boardVisible() {
  const owner = boardOwner();
  if (owner?.overlay) return boardOpen() && owner.shown() && !boardTab.host.hidden;
  return boardOpen() && !document.hidden && !boardTab.host.hidden && !owner.host.hidden && owner.workArea.current === owner;
}

const duration = ms => durationText(Math.max(0, ms));

// git status는 저장소 하나에 0.1~0.2초 걸리는 별도 프로세스다. 폴더가 많아도 한 번에 둘까지만 돌린다.
const statusLimit = 2;
let statusRunning = 0;
const statusQueue = [];
function queueStatus(run) {
  statusQueue.push(run);
  pumpStatus();
}
function pumpStatus() {
  while (statusRunning < statusLimit && statusQueue.length) {
    statusRunning++;
    statusQueue.shift()().finally(() => { statusRunning--; pumpStatus(); });
  }
}

// 작업 폴더의 변경 수치(에이전트 카드만). 같은 폴더는 한 번만, 15초 안에는 다시 묻지 않는다.
// 현황판이 열려 있어도 가려져 있으면 새로 묻지 않는다(다시 보일 때 onShow가 다시 그린다).
function changeSummary(cwd) {
  if (!cwd) return '';
  const cached = changes.get(cwd);
  if (boardVisible() && (!cached || (!cached.pending && Date.now() - cached.at > changeTtl))) {
    const entry = { at: Date.now(), pending: true, files: cached?.files, added: cached?.added, removed: cached?.removed };
    changes.set(cwd, entry);
    queueStatus(() => api.gitStatus(cwd).then(snapshot => {
      const files = snapshot.files ?? [];
      const { fileCount, added, removed } = summarizeDiffTotals(files, snapshot.totals);
      Object.assign(entry, { files: fileCount, added, removed });
    }, () => { entry.files = undefined; }).finally(() => {
      entry.pending = false;
      entry.at = Date.now();
      scheduleAgentsBoard();
    }));
  }
  const entry = changes.get(cwd);
  if (!Number.isFinite(entry?.files)) return '';
  return entry.files ? '파일 ' + entry.files + '개 · +' + entry.added + ' −' + entry.removed : '변경 없음';
}

function timeText(item) {
  if (!Number.isFinite(item.since)) return '';
  return item.timeKind === 'elapsed' ? '경과 ' + duration(Date.now() - item.since) : window.hermitTerminalModel.shortAge(item.since);
}

// 터미널의 마지막 몇 줄(끝의 빈 줄은 뺀다). 버퍼에서 글자만 읽는다.
function tailText(pane, count = previewLines) {
  const buffer = pane?.terminal?.buffer?.active;
  if (!buffer) return '';
  const lines = [];
  for (let row = buffer.length - 1; row >= 0 && lines.length < count + 40; row--) {
    const text = buffer.getLine(row)?.translateToString(true) ?? '';
    if (!lines.length && !text.trim()) continue;
    lines.unshift(text.length > 160 ? text.slice(0, 160) + '…' : text);
    if (lines.length >= count) break;
  }
  return lines.join('\n');
}

// 시작 중인 터미널은 아직 할 일이 없으므로 유휴 칸에 둔다(카드에는 '시작 중'으로 적는다). 빠뜨리면 목록과 개수가 달라진다(F-24).
const laneOf = state => state === 'running' ? 'working' : state === 'starting' ? 'idle' : state;
// 파이프라인 단계 터미널이면 그 실행(카드에 단계·상태와 승인 단추를 붙인다, 설계 §3.5).
const pipelineOf = item => (item.task && window.hermitOrchestrator?.runForTask(item.task.id)) || null;

const runOf = item => (item.pane?.runId ? liveRuns.get(item.pane.runId) ?? null : null);
const factLabels = { wait: '기다림', now: '지금', reply: '답', tool: '마지막 동작' };
function factLines(item) {
  if (item.agent === 'shell') return [];
  const { ask, kind, text } = cardFacts(item, runOf(item));
  // 제목이 곧 요청이면 같은 글을 두 번 적지 않는다. 확인된 것이 없으면 아무것도 적지 않는다.
  return [ask && ask !== cardTitle(item) && ['요청', ask], text && [factLabels[kind], text]].filter(Boolean);
}
const cardTitle = item => (window.hermitUi?.isNext() && window.hermitSidePanel?.title(item)) || window.hermitTerminalModel.agentLabel(item.agent) + (item.suffix ? ' · ' + item.suffix : '');

function cardKey(item) {
  const displayState = window.hermitGlyphs?.glyphState ? window.hermitGlyphs.glyphState(item) : item.state;
  return JSON.stringify([item.agent, item.suffix, item.state, displayState, item.text, item.project, item.branch, item.location, item.timeKind === 'elapsed' ? item.since : timeText(item),
    item.agent !== 'shell' ? changeSummary(item.cwd) : '', item.pane?.running, item.pane && currentPane() === item.pane, cardTitle(item), factLines(item),
    pipelineOf(item)?.run.status, pipelineOf(item)?.run.currentIndex, item.handoffFailed]);
}

function card(item) {
  const model = window.hermitTerminalModel;
  const glyphs = window.hermitGlyphs;
  const displayState = glyphs?.glyphState ? glyphs.glyphState(item) : item.state;
  const node = element('article', 'agent-board-card');
  node.dataset.agentCard = item.id;
  node.dataset.state = item.state;
  node.dataset.displayState = displayState;
  if (item.task) node.dataset.taskId = item.task.id;
  node.setAttribute('aria-current', String(!!item.pane && currentPane() === item.pane));
  const open = button('', () => goToTerminal(item));
  open.className = 'agent-board-open';
  open.title = '이 터미널로 이동';
  if (displayState !== 'idle' && glyphs?.stateIconSvg) {
    const statusSlot = element('span', 'agent-board-state-slot');
    statusSlot.dataset.state = displayState;
    statusSlot.title = glyphs.stateDisplayLabel ? glyphs.stateDisplayLabel(displayState) : '';
    statusSlot.append(glyphs.stateIconSvg(displayState, { size: 14 }));
    open.append(statusSlot);
  }
  const mark = glyphs?.agentTile
    ? glyphs.agentTile(item.agent, { size: 18 })
    : (globalThis.hermitAgents.isAgent(item.agent) ? agentMark(item.agent) : element('span', 'terminal-glyph', '›'));
  open.append(mark, element('strong', '', cardTitle(item)));
  const meta = element('p', 'agent-board-meta', model.secondLine(item));
  meta.title = item.cwd;
  const facts = element('p', 'agent-board-facts');
  const elapsed = element('span', 'agent-board-elapsed', timeText(item));
  if (item.timeKind === 'elapsed' && Number.isFinite(item.since)) elapsed.dataset.started = item.since;
  const summary = item.agent !== 'shell' ? changeSummary(item.cwd) : '';
  facts.append(element('span', 'agent-board-status', item.text), ...(elapsed.textContent ? [' · ', elapsed] : []), ...(summary ? [' · ' + summary] : []));
  node.append(open, meta, facts);
  for (const [name, text] of factLines(item)) {
    const line = element('p', 'agent-board-line');
    line.title = text;
    line.append(element('span', '', name), text);
    node.append(line);
  }
  if (item.pane && item.agent === 'shell') {
    const preview = element('pre', 'agent-board-preview');
    preview.dataset.paneId = item.pane.id;
    preview.setAttribute('aria-label', '마지막 출력');
    node.append(preview);
  }
  const actions = element('div', 'agent-board-actions');
  const pipeline = pipelineOf(item);
  if (pipeline) {
    const { run, stepIndex } = pipeline;
    const line = element('p', 'agent-board-pipeline', '파이프라인 ' + (stepIndex + 1) + '/' + run.steps.length + ' 단계 · ' + window.hermitOrchestrator.statusText(run));
    line.dataset.status = run.status;
    node.append(line);
    // 이 카드가 지금 단계(또는 바로 앞 단계)일 때만 승인·고르기·다시 실행을 둔다.
    if (stepIndex === run.currentIndex || stepIndex === run.currentIndex - 1) {
      const primary = window.hermitOrchestrator.runActions(run.id).find(button => button.classList?.contains('primary'));
      if (primary && ['awaiting_gate', 'awaiting_choice', 'interrupted', 'failed'].includes(run.status)) actions.append(primary);
    }
  }
  if (item.state === 'waiting') {
    const go = button('터미널에서 답하기', () => goToTerminal(item));
    go.className = 'primary';
    actions.append(go);
  }
  // T06: 실패한 인계를 받은 카드는 상단 메뉴·알림과 같은 복구 동작(window.hermitHandoff).
  if (item.handoffFailed && item.task) {
    for (const [label, run] of (window.hermitHandoff?.actions(item.task) ?? []).slice(0, 2)) {
      const action = button(label, run);
      if (!actions.childElementCount) action.className = 'primary';
      actions.append(action);
    }
  }
  if (item.state === 'working' && item.pane?.running) {
    // 에이전트 TUI는 Ctrl+C로 현재 응답을 멈춘다(세션은 그대로).
    const stop = button('중단 (Ctrl+C)', () => api.input(item.pane.id, String.fromCharCode(3)));
    stop.className = 'ghost';
    actions.append(stop);
  }
  if (actions.childElementCount) node.append(actions);
  return node;
}

document.addEventListener('hermit-pipeline-change', () => scheduleAgentsBoard());

// 프로젝트별 한 줄 요약(프로젝트가 둘 이상일 때). 누르면 그 프로젝트의 카드만 보이고, 다시 누르면 모두 보인다.
// 급한 프로젝트가 앞에 온다: 입력 대기 → 실패 → 완료 → 작업 중 → 유휴.
let boardProject = '';
const projectOf = item => projectKey(item.projectFolder || item.project || '');
function boardProjects(items) {
  const projects = window.hermitTerminalModel.projectSummary(items).map(({ project, folder, total, counts: { running = 0, ...counts } }) => {
    if (running) counts.working = (counts.working ?? 0) + running;
    const idle = total - Object.values(counts).reduce((sum, count) => sum + count, 0);
    return { key: projectKey(folder || project), project, folder, counts: idle ? { ...counts, idle } : counts };
  }).filter(entry => entry.key);
  const rank = entry => lanes.findIndex(([kind]) => entry.counts[kind]);
  return projects.sort((x, y) => rank(x) - rank(y));
}
function renderBoardProjects(board, items) {
  const projects = boardProjects(items);
  if (projects.length < 2 || !projects.some(entry => entry.key === boardProject)) boardProject = '';
  let strip = board.querySelector(':scope > .agent-board-projects');
  if (projects.length < 2) { strip?.remove(); return; }
  if (!strip) {
    strip = element('div', 'agent-board-projects');
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', '프로젝트별 요약');
    board.prepend(strip);
  }
  const labels = window.hermitTerminalModel.projectLabels(projects);
  const rows = projects.map((entry, index) => ({ entry, label: labels[index], changed: entry.folder ? changeSummary(entry.folder) : '' }));
  const key = JSON.stringify([boardProject, rows]);
  if (strip.dataset.key === key) return;
  const focused = strip.contains(document.activeElement) ? document.activeElement.dataset.boardProject : null;
  strip.dataset.key = key;
  strip.replaceChildren(...rows.map(({ entry, label, changed }) => {
    const row = button('', () => { boardProject = boardProject === entry.key ? '' : entry.key; renderAgentsBoard(); });
    row.className = 'agent-board-project';
    row.dataset.boardProject = entry.key;
    row.setAttribute('aria-pressed', String(boardProject === entry.key));
    row.title = [entry.folder, '누르면 이 프로젝트의 터미널만 봅니다'].filter(Boolean).join('\n');
    const facts = element('span', 'agent-board-project-facts');
    for (const [kind, name] of lanes) if (entry.counts[kind]) {
      const count = element('span', '', name + ' ' + entry.counts[kind]);
      count.dataset.state = kind;
      facts.append(count);
    }
    if (changed) facts.append(element('span', '', changed));
    row.append(element('strong', '', label), facts);
    return row;
  }));
  if (focused) [...strip.children].find(row => row.dataset.boardProject === focused)?.focus();
}

function renderAgentsBoard() {
  if (!boardOpen()) return;
  const model = window.hermitTerminalModel;
  if (!model) return;
  const host = boardTab.host;
  const all = model.sortTerminals(model.filterTerminals(terminalItems(), model.listPrefs.get()));
  let board = host.querySelector(':scope > .agent-board');
  if (!board) {
    board = element('div', 'agent-board');
    for (const [kind, label] of lanes) {
      const lane = element('section', 'agent-board-lane');
      lane.dataset.agentLane = kind;
      lane.setAttribute('aria-label', label);
      lane.append(element('h3', '', label), element('div', 'agent-board-list'));
      board.append(lane);
    }
    host.replaceChildren(board);
  }
  renderBoardProjects(board, all);
  const items = boardProject ? all.filter(item => projectOf(item) === boardProject) : all;
  const seen = new Set();
  const laneGlyphKind = { waiting: 'confirm', failed: 'failed', done: 'done', working: 'working', idle: 'idle' };
  for (const [kind, label] of lanes) {
    const lane = board.querySelector('[data-agent-lane="' + kind + '"]');
    const list = lane.lastElementChild;
    const laneItems = items.filter(item => laneOf(item.state) === kind);
    const heading = lane.firstElementChild;
    const headingText = label + ' ' + laneItems.length;
    if (heading.dataset.renderedText !== headingText) {
      heading.dataset.renderedText = headingText;
      heading.replaceChildren();
      const iconKind = laneGlyphKind[kind] ?? 'idle';
      if (iconKind !== 'idle' && window.hermitGlyphs?.stateIconSvg) {
        heading.append(window.hermitGlyphs.stateIconSvg(iconKind, { size: 13 }));
      }
      heading.append(document.createTextNode(headingText));
    }
    const nodes = laneItems.map(item => {
      seen.add(item.id);
      const key = cardKey(item);
      let entry = cards.get(item.id);
      if (!entry || entry.key !== key) {
        const next = card(item);
        if (entry) { observer?.unobserve(entry.node); visibleCards.delete(entry.node); entry.node.replaceWith(next); }
        entry = { key, node: next };
        cards.set(item.id, entry);
        observer?.observe(next);
      }
      return entry.node;
    });
    lane.dataset.empty = laneItems.length ? 'false' : 'true';
    // 순서가 같으면 노드를 옮기지 않는다.
    if (nodes.some((node, index) => list.children[index] !== node) || list.children.length !== nodes.length) list.replaceChildren(...nodes);
  }
  // 빈 칸은 머리만 두고, 남은 폭은 카드가 있는 칸이 나눠 쓴다.
  board.style.setProperty('--board-columns', lanes.map(([kind]) => (board.querySelector('[data-agent-lane="' + kind + '"]').dataset.empty === 'true' ? 'max-content' : 'minmax(180px, 1fr)')).join(' '));
  // T06 좁은 패널: 빈 칸은 숨기고 한 줄로 요약한다(CSS 컨테이너 질의가 보이고 숨긴다).
  const emptyLabels = lanes.filter(([kind]) => board.querySelector('[data-agent-lane="' + kind + '"]').dataset.empty === 'true').map(([, label]) => label);
  let summary = board.querySelector(':scope > .agent-board-empty-summary');
  if (!summary) { summary = element('p', 'agent-board-empty-summary'); board.prepend(summary); }
  const summaryText = emptyLabels.length ? '빈 칸 · ' + emptyLabels.join(' · ') : '';
  if (summary.textContent !== summaryText) summary.textContent = summaryText;
  summary.hidden = !emptyLabels.length;
  for (const [id, entry] of cards) if (!seen.has(id)) { observer?.unobserve(entry.node); visibleCards.delete(entry.node); entry.node.remove(); cards.delete(id); }
  refreshPreviews(true);
}

// 보이는 카드의 미리보기만 고친다. force가 아니면 1초 틱에서만 부른다.
let lastPreviewAt = 0;
function refreshPreviews(force = false) {
  if (!boardVisible()) return;
  const now = Date.now();
  if (!force && now - lastPreviewAt < 900) return;
  lastPreviewAt = now;
  for (const node of visibleCards) {
    const preview = node.querySelector('.agent-board-preview');
    const pane = preview && panes.get(preview.dataset.paneId);
    if (!pane) continue;
    const text = tailText(pane);
    if (preview.textContent !== text) preview.textContent = text;
    preview.hidden = !text;
  }
}

function tick() {
  if (!boardVisible()) return;
  for (const node of boardTab.host.querySelectorAll('.agent-board-elapsed[data-started]')) {
    node.textContent = '경과 ' + duration(Date.now() - Number(node.dataset.started));
  }
  refreshPreviews();
}

function scheduleAgentsBoard() {
  window.hermitControl?.schedule();
  if (frame || !boardOpen()) return;
  frame = requestAnimationFrame(() => { frame = 0; renderAgentsBoard(); });
}

function openAgentsBoard(area = workAreaFor(), saved) {
  if (window.hermitUi?.isNext()) return window.hermitControl.open({ view: 'status', saved });
  if (boardOpen()) {
    if (!saved) activateWorkAreaTab(boardTab);
    return boardTab;
  }
  createBoard();
  attachWorkAreaTab(boardTab, area, !saved);
  renderAgentsBoard();
  if (!saved) activateWorkAreaTab(boardTab);
  return boardTab;
}

// 탭으로 쓰든 관제에 담든 같은 현황판을 만든다.
function createBoard(embedded = null) {
  const host = element('section', 'work-document agents-board');
  host.setAttribute('aria-label', '세션 현황');
  boardTab = { name: '세션 현황', icon: 'agents', host, agentsBoard: true, embedded };
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleCards.add(entry.target);
      else visibleCards.delete(entry.target);
    }
    refreshPreviews(true);
  });
  // 현황판을 다시 앞에 놓으면 바로 새로 읽는다.
  boardTab.onShow = () => { renderAgentsBoard(); };
  boardTab.onClose = () => {
    clearInterval(ticker);
    ticker = 0;
    observer?.disconnect();
    observer = null;
    visibleCards.clear();
    cards.clear();
  };
  ticker = setInterval(tick, 1000);
  return boardTab;
}

export const agentsBoardPart = { create: createBoard, render: renderAgentsBoard };
Object.assign(window, { openAgentsBoard, scheduleAgentsBoard, renderAgentsBoard });
