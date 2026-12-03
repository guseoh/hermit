// 세션 현황판: 작업 영역의 탭. 작업 세션을 에이전트 hook 상태(작업 중·입력 대기·완료)별 칸으로 나누고,
// 카드마다 경과 시간·변경 수치를 보여 주며 그 자리에서 터미널로 가거나 중단(Ctrl+C)할 수 있다.
const laneLabels = { working: '작업 중', waiting: '입력 대기', idle: '대기', done: '완료', failed: '실패·종료' };
const changeTtl = 15000;
const changes = new Map(); // cwd → { at, files, added, removed, pending }
let boardTab = null;
let frame = 0;
let ticker = 0;
const cards = new Map(); // task id → { key, node }

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function boardOpen() {
  return !!boardTab?.workArea && panelTree.contains(boardTab.host);
}

function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + '초';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + '분 ' + String(seconds % 60).padStart(2, '0') + '초';
  return Math.floor(minutes / 60) + '시간 ' + (minutes % 60) + '분';
}

// 작업 폴더의 변경 수치. 같은 폴더는 한 번만, 15초 안에는 다시 묻지 않는다.
function changeSummary(task) {
  const cached = changes.get(task.cwd);
  if (!cached || (!cached.pending && Date.now() - cached.at > changeTtl)) {
    const entry = { at: Date.now(), pending: true, files: cached?.files, added: cached?.added, removed: cached?.removed };
    changes.set(task.cwd, entry);
    api.gitStatus(task.cwd).then(snapshot => {
      const files = snapshot.files ?? [];
      Object.assign(entry, {
        files: new Set(files.map(file => file.name)).size,
        added: files.reduce((sum, file) => sum + (file.added ?? 0), 0),
        removed: files.reduce((sum, file) => sum + (file.removed ?? 0), 0)
      });
    }, () => { entry.files = undefined; }).finally(() => {
      entry.pending = false;
      entry.at = Date.now();
      scheduleAgentsBoard();
    });
  }
  const entry = changes.get(task.cwd);
  if (!Number.isFinite(entry.files)) return '';
  return entry.files ? '파일 ' + entry.files + '개 · +' + entry.added + ' −' + entry.removed : '변경 없음';
}

function elapsedText(task, state) {
  return state.workingSince ? '경과 ' + duration(Date.now() - state.workingSince) : timeAgo(task.activeAt ?? task.createdAt);
}

// 카드 내용이 바뀌었는지 가늠하는 열쇠. 같으면 기존 노드를 그대로 둬서 클릭·포커스가 끊기지 않는다.
function cardKey(task) {
  const state = runtime(task);
  return JSON.stringify([task.name, task.provider, taskStatus(state), taskState(state), task.worktree?.branch, task === selectedTask,
    state.workingSince ?? timeAgo(task.activeAt ?? task.createdAt), changeSummary(task), !!state.pane, state.pane?.exited]);
}

function card(task) {
  const state = runtime(task);
  const kind = taskState(state);
  const label = taskStatus(state) || '대기';
  const node = element('article', 'agent-board-card');
  node.dataset.agentCard = task.id;
  node.dataset.state = kind;
  node.setAttribute('aria-current', String(task === selectedTask));
  const open = button('', () => chooseTask(task));
  open.className = 'agent-board-open';
  open.title = task.name + ' 세션 터미널로 이동';
  open.append(agentMark(task.provider), element('strong', '', task.name));
  const meta = element('p', 'agent-board-meta', [label, task.worktree?.branch ?? '기본 체크아웃'].join(' · '));
  meta.title = task.cwd;
  const facts = element('p', 'agent-board-facts');
  const elapsed = element('span', 'agent-board-elapsed');
  if (state.workingSince) elapsed.dataset.started = state.workingSince;
  elapsed.textContent = elapsedText(task, state);
  const summary = changeSummary(task);
  facts.append(elapsed, ...(summary ? [(elapsed.textContent ? ' · ' : '') + summary] : []));
  node.append(open, meta, facts);
  const actions = element('div', 'agent-board-actions');
  const pane = state.pane && panes.has(state.pane.id) ? state.pane : null;
  if (kind === 'waiting') {
    const go = button('터미널에서 답하기', () => chooseTask(task));
    go.className = 'primary';
    actions.append(go);
  }
  if (kind === 'working' && pane?.running) {
    // 에이전트 TUI는 Ctrl+C로 현재 응답을 멈춘다(세션은 그대로).
    const stop = button('중단 (Ctrl+C)', () => api.input(pane.id, String.fromCharCode(3)));
    stop.className = 'ghost';
    actions.append(stop);
  }
  if (actions.childElementCount) node.append(actions);
  return node;
}

function renderAgentsBoard() {
  if (!boardOpen()) return;
  const host = boardTab.host;
  const live = tasks.filter(task => openTasks.has(task.id) || ['working', 'waiting', 'running'].includes(taskState(runtime(task))));
  live.sort((first, second) => (second.activeAt ?? second.createdAt ?? 0) - (first.activeAt ?? first.createdAt ?? 0));
  let board = host.querySelector(':scope > .agent-board');
  if (!board) {
    board = element('div', 'agent-board');
    for (const [kind, label] of Object.entries(laneLabels)) {
      const lane = element('section', 'agent-board-lane');
      lane.dataset.agentLane = kind;
      lane.setAttribute('aria-label', label);
      lane.append(element('h3', '', label), element('div', 'agent-board-list'));
      board.append(lane);
    }
    host.replaceChildren(board);
  }
  const seen = new Set();
  for (const [kind, label] of Object.entries(laneLabels)) {
    const lane = board.querySelector('[data-agent-lane="' + kind + '"]');
    const list = lane.lastElementChild;
    // 턴 신호 없이 실행 중인 CLI('running')는 작업 중 칸에 둔다.
    const items = live.filter(task => { const state = taskState(runtime(task)); return (state === 'running' ? 'working' : state) === kind; });
    lane.firstElementChild.textContent = label + ' ' + items.length;
    const nodes = items.map(task => {
      seen.add(task.id);
      const key = cardKey(task);
      let entry = cards.get(task.id);
      if (!entry || entry.key !== key) {
        const next = card(task);
        entry?.node.replaceWith(next);
        entry = { key, node: next };
        cards.set(task.id, entry);
      }
      return entry.node;
    });
    if (!nodes.length) nodes.push(list.querySelector(':scope > .agent-board-empty') ?? element('p', 'agent-board-empty', '없음'));
    // 순서가 같으면 노드를 옮기지 않는다.
    if (nodes.some((node, index) => list.children[index] !== node) || list.children.length !== nodes.length) list.replaceChildren(...nodes);
  }
  for (const [id, entry] of cards) if (!seen.has(id)) { entry.node.remove(); cards.delete(id); }
  // 실행 중인 작업이 있으면 경과 시간 글자만 1초마다 고치고, 없으면 멈춘다.
  // 경과 시간 글자(card의 data-started)와 같은 값을 본다.
  const running = live.some(task => runtime(task).workingSince);
  if (running && !ticker) ticker = setInterval(tickElapsed, 1000);
  else if (!running && ticker) { clearInterval(ticker); ticker = 0; }
}

function tickElapsed() {
  if (!boardOpen() || document.hidden) return;
  for (const node of boardTab.host.querySelectorAll('.agent-board-elapsed[data-started]')) {
    node.textContent = '경과 ' + duration(Date.now() - Number(node.dataset.started));
  }
}

function scheduleAgentsBoard() {
  if (frame || !boardOpen()) return;
  frame = requestAnimationFrame(() => { frame = 0; renderAgentsBoard(); });
}

function openAgentsBoard(area = workAreaFor(), saved) {
  if (boardOpen()) {
    if (!saved) activateWorkAreaTab(boardTab);
    return boardTab;
  }
  const host = element('section', 'work-document agents-board');
  host.setAttribute('aria-label', '세션 현황');
  boardTab = { name: '세션 현황', icon: 'agents', host, agentsBoard: true };
  boardTab.onClose = () => {
    clearInterval(ticker);
    ticker = 0;
    cards.clear();
  };
  attachWorkAreaTab(boardTab, area, !saved);
  renderAgentsBoard();
  if (!saved) activateWorkAreaTab(boardTab);
  return boardTab;
}

Object.assign(window, { openAgentsBoard, scheduleAgentsBoard, renderAgentsBoard });
