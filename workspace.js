// 작업(task)과 작업 세션: 작업 하나는 터미널 탭 하나다. 그 탭은 작업 폴더(보통 worktree)에서 고른 에이전트 CLI
// (Codex·Claude Code·Antigravity) 또는 셸을 실행한다. 채팅 UI는 없고, 모든 에이전트는 터미널(TUI)에서 쓴다.
// 대화를 이어 갈 수 있게 Claude는 작업마다 세션 ID(task.sessionId)를, Codex는 thread ID(task.threadId)를 기억한다.
const taskKey = 'agent-workbench-tasks-v1';
const taskWorktreeKey = 'agent-task-worktree';
let tasks;
try { tasks = JSON.parse(localStorage.getItem(taskKey) ?? '[]'); } catch { tasks = []; }
if (!Array.isArray(tasks)) tasks = [];
// 예전 채팅 작업의 필드(items·approvals·queue·draft·handoffSchedule 등)는 읽지 않고 그대로 둔다(지우지 않는다).
tasks = tasks.filter(task => task && typeof task.id === 'string' && typeof task.cwd === 'string');
const runtimes = new Map();
const taskStatusLabels = new Map();
const openTasksKey = 'agent-open-tasks';
let openTasks;
try { openTasks = new Set(JSON.parse(localStorage.getItem(openTasksKey) ?? '[]')); }
catch { openTasks = new Set(); }
const closedTasksKey = 'agent-closed-tasks';
let closedTasks;
try { closedTasks = new Set(JSON.parse(localStorage.getItem(closedTasksKey) ?? '[]')); }
catch { closedTasks = new Set(); }
const foldedProjects = new Set();
const projectFoldersKey = 'agent-project-folders';
let projectFolders;
try { projectFolders = new Set(JSON.parse(localStorage.getItem(projectFoldersKey) ?? '[]')); }
catch { projectFolders = new Set(); }
const removedProjectsKey = 'agent-removed-projects';
let removedProjects;
try { removedProjects = new Set(JSON.parse(localStorage.getItem(removedProjectsKey) ?? '[]')); }
catch { removedProjects = new Set(); }
const projectKey = folder => folder.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function setProjectRemoved(key, removed) {
  if (removed === removedProjects.has(key)) return;
  if (removed) removedProjects.add(key);
  else removedProjects.delete(key);
  localStorage.setItem(removedProjectsKey, JSON.stringify([...removedProjects]));
}

let selectedTask = null;
let latestTaskId;
let priorTaskId;

function rememberTaskFocus(task) {
  if (!task || latestTaskId === task.id) return;
  priorTaskId = latestTaskId;
  latestTaskId = task.id;
}
let chosenFolder;
let pendingArea;
let chosenPatch;
let gitEpoch = 0;
let gitReviewCwd;
let githubEpoch = 0;
let gitBusyFor;
let lastSnapshot;

function persist() {
  localStorage.setItem(taskKey, JSON.stringify(tasks));
  if (selectedTask) localStorage.setItem('agent-last-task', selectedTask.id);
}
function saveOpenTasks() {
  localStorage.setItem(openTasksKey, JSON.stringify([...openTasks]));
  localStorage.setItem(closedTasksKey, JSON.stringify([...closedTasks]));
}

// 작업의 실행 상태(저장하지 않음): 에이전트 hook 상태, 세션 터미널, PR 정보, 브랜치.
function runtime(task) {
  if (!runtimes.has(task.id)) runtimes.set(task.id, { tuiState: undefined, pane: null });
  return runtimes.get(task.id);
}

function agentName(task) {
  return { claude: 'Claude Code', agy: 'Antigravity', shell: '셸', codex: 'Codex' }[task?.provider] ?? 'Codex';
}
function agentShortName(provider) {
  return { claude: 'Claude', agy: 'Antigravity', shell: '셸' }[provider] ?? 'Codex';
}
function otherProviders(provider) {
  return ['codex', 'claude', 'agy'].filter(id => id !== (provider || 'codex'));
}

function setDrawer(show) {
  byId('terminal-drawer').hidden = !show;
  showTerminalDock(show);
  document.body.classList.toggle('terminal-visible', show);
  scheduleFit();
}

function setReview(mode) {
  byId('results-panel').dataset.review = mode;
  byId('review-title').textContent = { changes: '변경사항', results: '터미널 결과', planner: '플래너', github: 'GitHub', files: '파일', search: '내용 검색' }[mode] ?? '';
  for (const name of ['changes', 'results', 'planner', 'github', 'files', 'search']) {
    byId('review-' + name).setAttribute('aria-pressed', String(mode === name));
  }
  if (mode === 'files') window.refreshFilesView?.();
  if (mode === 'search') requestAnimationFrame(() => byId('search-query').focus());
  if (mode === 'changes') refreshGit();
  else document.body.classList.remove('diff-wide');
  if (mode === 'github') refreshGitHub();
}

function openReview(mode) {
  // 세션 현황은 검토 패널이 아니라 작업 영역의 탭으로 연다.
  if (mode === 'agents') return openAgentsBoard();
  if (byId('results-panel').dataset.collapsed === 'true') toggleSidebar('results-panel', false);
  setReview(mode);
}

// 트레이 툴팁·메뉴에 보여 줄 작업 수(작업 중·입력 대기). 상태가 바뀔 때 잠깐 모아서 보낸다.
let trayTimer = 0;
let lastTray = '';
function scheduleTrayState() {
  if (trayTimer) return;
  trayTimer = setTimeout(() => {
    trayTimer = 0;
    const states = tasks.map(task => runtimes.has(task.id) ? taskState(runtime(task)) : 'idle');
    const value = { working: states.filter(state => state === 'working').length, waiting: states.filter(state => state === 'waiting').length };
    const key = JSON.stringify(value);
    if (key !== lastTray) { lastTray = key; api.setTrayState(value).catch(() => {}); }
  }, 300);
}

function updateTaskStatus(task) {
  scheduleTrayState();
  const state = runtime(task);
  const badge = taskStatusLabels.get(task.id);
  const label = taskStatus(state);
  const kind = taskState(state);
  if (badge) {
    badge.textContent = label;
    badge.hidden = !label;
    badge.dataset.attention = String(kind === 'waiting');
    badge.dataset.state = kind;
  }
  const tab = sessionTabs.get(task.id);
  if (tab?.workArea) renderWorkArea(tab.workArea);
  const row = byId('task-list').querySelector('[data-task-row="' + CSS.escape(task.id) + '"] .state-glyph');
  row?.replaceWith(stateGlyph(kind));
  window.scheduleAgentsBoard?.();
}

// One glyph vocabulary everywhere (Orca's state indicators): working, waiting on you, done, failed.
function taskState(state) {
  if (state.tuiState === 'waiting') return 'waiting';
  if (state.tuiState === 'working') return 'working';
  if (state.tuiState === 'done') return 'done';
  if (state.pane?.exited && state.pane.exitCode) return 'failed';
  return 'idle';
}
const stateTitles = { working: '작업 중', waiting: '입력 대기', done: '완료', failed: '실패', idle: '' };

// Orca's state indicators in a fixed 12px box: a spinner while working, a question mark when the agent
// needs you, and a 6px dot for done/failed. CSS draws the spinner and dots; only "waiting" needs an icon.
function stateGlyph(kind) {
  const glyph = document.createElement('span');
  glyph.className = 'state-glyph';
  glyph.dataset.state = kind;
  if (kind === 'waiting') setPanelIcon(glyph, 'question');
  glyph.title = stateTitles[kind];
  glyph.setAttribute('aria-label', stateTitles[kind]);
  glyph.hidden = kind === 'idle';
  return glyph;
}

// Agent brand mark (Claude starburst, OpenAI knot for Codex, sparkles for Antigravity) on tabs, cards and status bar.
function agentMark(provider) {
  const mark = document.createElement('span');
  mark.className = 'agent-mark';
  if (provider === 'shell') {
    mark.dataset.provider = 'shell';
    setPanelIcon(mark, 'terminal');
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }
  mark.dataset.provider = provider === 'claude' || provider === 'agy' ? provider : 'codex';
  mark.setAttribute('aria-hidden', 'true');
  setPanelIcon(mark, { claude: 'claude-logo', agy: 'sparkles' }[mark.dataset.provider] ?? 'openai-logo');
  return mark;
}

// Compact age like Orca's sidebar: now, 5m, 3h, 2d, 6w. Empty when unknown (tasks made before this field existed).
function timeAgo(time) {
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 60 * 24) return Math.floor(minutes / 60) + 'h';
  if (minutes < 60 * 24 * 14) return Math.floor(minutes / 1440) + 'd';
  return Math.floor(minutes / 10080) + 'w';
}

function taskStatus(state) {
  const hook = { working: '작업 중', waiting: '입력 대기', done: '완료' }[state.tuiState];
  if (hook) return hook;
  if (state.prFeedback) return 'PR 피드백';
  if (state.pane?.exited) return '종료됨';
  return '';
}

function tasksSidebar() {
  const list = byId('task-list');
  list.replaceChildren();
  taskStatusLabels.clear();
  const projects = new Map([...projectFolders].map(folder => [projectKey(folder), { folder, entries: [] }]));
  const query = byId('project-search').value.trim().toLowerCase();
  for (const task of tasks) {
    const folder = task.worktree?.root ?? task.handoffRoot ?? task.cwd;
    const key = projectKey(folder);
    if (!projects.has(key)) projects.set(key, { folder, entries: [] });
    projects.get(key).entries.push(task);
  }
  let shown = 0;
  for (const [key, { folder, entries }] of projects) {
    if (removedProjects.has(key)) continue;
    const matching = entries.filter(task => (folder + ' ' + task.name + ' ' + agentName(task) + ' ' + (task.worktree?.branch ?? '')).toLowerCase().includes(query));
    if (!matching.length && !folder.toLowerCase().includes(query)) continue;
    shown++;
    const group = document.createElement('section');
    group.className = 'group project-group';
    const header = document.createElement('div');
    header.className = 'project-heading';
    const folded = !query && foldedProjects.has(key);
    const projectName = document.createElement('span');
    projectName.className = 'project-name';
    projectName.textContent = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
    const name = button('', () => {
      if (foldedProjects.has(key)) foldedProjects.delete(key);
      else foldedProjects.add(key);
      tasksSidebar();
      list.querySelector('[data-project-key="' + CSS.escape(key) + '"] .project-toggle')?.focus();
    });
    name.className = 'project-toggle';
    const chevron = document.createElement('span');
    chevron.className = 'project-chevron';
    setPanelIcon(chevron, 'chevron');
    const tile = document.createElement('span');
    tile.className = 'project-avatar';
    tile.textContent = [...projectName.textContent][0]?.toUpperCase() ?? '?';
    tile.ariaHidden = 'true';
    name.append(chevron, tile, projectName);
    name.title = folder;
    name.setAttribute('aria-expanded', String(!folded));
    const shell = button('', () => newShellTab(folder).catch(report));
    shell.className = 'icon-button';
    setPanelIcon(shell, 'terminal');
    shell.title = shell.ariaLabel = '이 폴더에서 터미널 열기';
    const add = button('', () => newTask(undefined, folder).catch(report));
    add.className = 'icon-button';
    setPanelIcon(add, 'plus');
    add.title = add.ariaLabel = '이 폴더에서 새 작업 세션 (Ctrl+N)';
    header.dataset.projectKey = key;
    header.append(name, shell, add);
    header.oncontextmenu = event => { event.preventDefault(); showProjectMenu(key, folder, projectName.textContent, event.clientX, event.clientY); };
    group.append(header);
    const closed = document.createElement('details');
    closed.className = 'closed-project-tasks';
    for (const task of folded ? [] : matching) {
      const item = button('', () => chooseTask(task));
      item.className = 'tab task-tab';
      item.title = agentName(task) + ' · ' + (task.worktree ? task.worktree.branch + ' · ' : '') + task.cwd;
      item.setAttribute('aria-current', String(task === selectedTask));
      // Two-line card (Orca): agent, name and age on top; branch (or folder) and live state below.
      const title = document.createElement('span');
      title.className = 'task-tab-name';
      title.textContent = task.name;
      const age = document.createElement('span');
      age.className = 'task-tab-age';
      age.textContent = timeAgo(task.activeAt ?? task.createdAt);
      const top = document.createElement('span');
      top.className = 'task-tab-line';
      top.append(agentMark(task.provider), title, age);
      const whereIcon = document.createElement('span');
      setPanelIcon(whereIcon, task.worktree ? 'branch' : 'home');
      const where = document.createElement('span');
      where.className = 'task-tab-where';
      // The project row already names the folder; a task without a worktree works in the main checkout.
      where.textContent = task.worktree?.branch ?? '기본 체크아웃';
      const badge = document.createElement('span');
      badge.className = 'task-tab-status';
      const meta = document.createElement('span');
      meta.className = 'task-tab-meta';
      meta.append(whereIcon, where, stateGlyph(taskState(runtime(task))), badge);
      item.append(top, meta);
      taskStatusLabels.set(task.id, badge);
      updateTaskStatus(task);
      const row = document.createElement('div');
      row.className = 'project-task-row';
      row.dataset.taskRow = task.id;
      row.append(item);
      if (closedTasks.has(task.id)) {
        item.title = task.name + ' 다시 열기 · ' + task.cwd;
        const remove = button('', () => forgetTask(task));
        remove.className = 'icon-button task-close';
        remove.title = remove.ariaLabel = task.name + ' 목록에서 지우기';
        setPanelIcon(remove, 'close');
        row.append(remove);
        closed.append(row);
      } else {
        const close = button('', () => requestCloseTask(task));
        close.className = 'icon-button task-close';
        close.title = close.ariaLabel = task.name + ' 닫기';
        setPanelIcon(close, 'close');
        row.append(close);
        group.append(row);
      }
    }
    if (closed.childElementCount) {
      const summary = document.createElement('summary');
      summary.textContent = `닫은 작업 (${closed.childElementCount})`;
      closed.prepend(summary);
      closed.open = !!query;
      group.append(closed);
    }
    list.append(group);
  }
  if (!shown && query) {
    const empty = document.createElement('p');
    empty.className = 'empty sidebar-empty';
    empty.textContent = '“' + query + '”와 맞는 프로젝트·작업이 없습니다.';
    list.append(empty);
  }
}

// 프로젝트 우클릭 메뉴: 목록에서 빼기는 여기로 옮겨 실수로 누르지 않게 했다.
function showProjectMenu(key, folder, name, x, y) {
  showContextMenu([
    ['새 작업 세션…', () => newTask(undefined, folder)],
    ['터미널 열기', () => newShellTab(folder)],
    null,
    ['worktree 환경 설정…', () => showWorktreeSetup(folder)],
    ['실행 프로필…', () => showRunProfiles(folder)],
    null,
    ['폴더 경로 복사', async () => { await api.copy(folder); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }],
    ['탐색기에서 열기', () => api.openInExplorer(folder)],
    null,
    ['목록에서 제거', () => {
      setProjectRemoved(key, true);
      foldedProjects.delete(key);
      tasksSidebar();
      toast(name + ' 프로젝트를 목록에서 제거했습니다.', {
        action: { label: '실행 취소', run: () => { setProjectRemoved(key, false); tasksSidebar(); } }
      });
    }]
  ], x, y, name);
}

// 닫은(worktree 없는) 작업을 목록에서 아예 지운다. 대화 기록 파일은 CLI 쪽에 남는다.
async function forgetTask(task) {
  if (!await confirmAction({
    title: '작업을 목록에서 지울까요?', target: task.name + '\n' + task.cwd,
    result: '작업 목록에서 지웁니다. 폴더와 에이전트의 대화 기록 파일은 그대로 남습니다.',
    confirmLabel: '지우기', danger: true
  })) return;
  tasks = tasks.filter(entry => entry !== task);
  closedTasks.delete(task.id);
  openTasks.delete(task.id);
  runtimes.delete(task.id);
  saveOpenTasks();
  persist();
  tasksSidebar();
}

// ── 작업 세션(터미널) ──────────────────────────────────────────────────────
function sessionLauncher(task) {
  return ['codex', 'claude', 'agy'].includes(task.provider) ? task.provider : 'shell';
}

// 에이전트 대화를 이어 갈 ID. Claude는 작업마다 세션 ID를 정해 두고(채팅 시절 작업은 그때의 세션 ID),
// Codex는 첫 턴이 끝날 때 hook이 알려 준 thread ID로 codex resume을 연다.
async function sessionSpec(task) {
  const launcher = sessionLauncher(task);
  if (launcher === 'claude') {
    if (!uuidPattern.test(task.sessionId ?? '')) {
      task.sessionId = await api.taskLegacySession(task.id).catch(() => null) ?? crypto.randomUUID();
      persist();
    }
    return { launcher, session: { id: task.sessionId } };
  }
  if (launcher === 'codex' && uuidPattern.test(task.threadId ?? '')) return { launcher, session: { id: task.threadId } };
  return { launcher, session: undefined };
}

// 작업 세션 탭을 연다(이미 있으면 그 탭으로). prompt가 있으면 에이전트가 준비되면 붙여 넣고 보낸다.
async function openTaskSession(task, { area, activate = true, prompt } = {}) {
  const existing = sessionTabs.get(task.id);
  if (existing?.workArea && !existing.placeholder) {
    if (activate) activateWorkAreaTab(existing);
    if (prompt) deliverInitialPrompt(existing.activePane, prompt, task);
    return existing;
  }
  const target = area && panelTree.contains(area.panel) ? area
    : existing?.workArea && panelTree.contains(existing.workArea.panel) ? existing.workArea : workAreaFor();
  const order = existing?.workArea ? existing.workArea.tabOrder.indexOf(existing) : -1;
  const { launcher, session } = await sessionSpec(task);
  if (closedTasks.delete(task.id)) saveOpenTasks();
  openTasks.add(task.id);
  saveOpenTasks();
  const pane = await openWorkspace(task.cwd, launcher, session, localStorage.getItem('agent-exe-' + launcher) || undefined, target, activate, tab => {
    tab.task = task;
    tab.name = task.name;
    sessionTabs.set(task.id, tab);
    // 자리 표시 탭은 새 탭이 붙은 뒤에 지운다(먼저 지우면 그 패널이 사라질 수 있다). 탭 순서는 그대로 둔다.
    if (existing) queueMicrotask(() => {
      const others = target.tabOrder.filter(item => item !== tab && item !== existing);
      if (order >= 0) target.tabOrder = [...others.slice(0, order), tab, ...others.slice(order)];
      removeWorkAreaTab(existing);
      if (tab.workArea) renderWorkArea(tab.workArea);
    });
  });
  if (!pane) return null;
  const state = runtime(task);
  state.pane = pane;
  state.tuiState = undefined;
  task.activeAt = Date.now();
  if (activate) selectTaskFocus(task);
  persist();
  tasksSidebar();
  updateTaskStatus(task);
  if (prompt) deliverInitialPrompt(pane, prompt, task);
  return pane.tab;
}

// 앱을 다시 열 때 복원한 작업 탭은 바로 실행하지 않고 자리만 잡아 둔다. 처음 볼 때 에이전트를 띄운다.
function createSessionPlaceholder(task, area) {
  const host = document.createElement('section');
  host.className = 'work-document session-placeholder';
  const title = document.createElement('strong');
  title.textContent = task.name;
  const detail = document.createElement('p');
  detail.textContent = agentName(task) + ' · ' + (task.worktree?.branch ?? task.cwd);
  const start = button('세션 열기', () => openTaskSession(task, { area: tab.workArea }));
  start.className = 'primary';
  host.append(agentMark(task.provider), title, detail, start);
  const tab = { task, name: task.name, host, icon: 'terminal', cwd: task.cwd, placeholder: true,
    onShow: () => { if (tab.workArea && !tab.opening && !restoringLayout) { tab.opening = true; openTaskSession(task, { area: tab.workArea }).catch(report); } } };
  sessionTabs.set(task.id, tab);
  attachWorkAreaTab(tab, area, false);
  return tab;
}

// 에이전트 TUI가 뜨고 출력이 잠시 멈추면(입력을 받을 준비) 첫 요청을 붙여 넣고 Enter를 보낸다. 셸 작업은 붙여 넣기만 한다.
function deliverInitialPrompt(pane, text, task) {
  if (!pane || !text) return;
  const submit = pane.launcher !== 'shell';
  const started = Date.now();
  const check = () => {
    if (!panes.has(pane.id) || pane.exited) return;
    const quiet = pane.lastOutputAt && Date.now() - pane.lastOutputAt > 1200;
    const ready = !submit || (pane.agentState === 'started' && quiet && Date.now() - started > 2500);
    if (!ready && Date.now() - started < 30000) { setTimeout(check, 300); return; }
    window.ptyBridge.pasteToActiveTerminal(text, { pane, submit, focus: false, label: '첫 요청' + (task ? ' · ' + task.name : '') }).catch(report);
  };
  setTimeout(check, 500);
}

function selectTaskFocus(task) {
  if (!task) return;
  selectedTask = task;
  rememberTaskFocus(task);
  localStorage.setItem('agent-last-task', task.id);
}

// 사이드바·팔레트·알림에서 작업을 고르면 그 작업의 세션 탭을 연다(닫힌 작업은 다시 연다).
function chooseTask(task) {
  return openTaskSession(task).catch(report);
}

async function reopenTaskSession(task) {
  const tab = sessionTabs.get(task.id);
  const area = tab?.workArea;
  if (tab?.panes) {
    // 새 탭을 같은 자리에 먼저 연 뒤 예전 탭을 닫아, 패널이 사라지지 않게 한다.
    sessionTabs.delete(task.id);
    const order = area.tabOrder.indexOf(tab);
    const next = await openTaskSession(task, { area });
    if (next && order >= 0) { area.tabOrder = [...area.tabOrder.filter(item => item !== next).slice(0, order), next, ...area.tabOrder.filter(item => item !== next).slice(order)]; }
    await closeTab(tab, { confirm: false });
    if (next?.workArea) renderWorkArea(next.workArea);
    return next;
  }
  return openTaskSession(task, { area });
}

function renameTask(task, name) {
  task.name = name;
  const tab = sessionTabs.get(task.id);
  if (tab) {
    tab.name = name;
    if (tab.workArea) renderWorkArea(tab.workArea);
  }
  persist();
  tasksSidebar();
}

function actionTask() {
  const owner = panel => panel?.workArea?.current?.task ?? null;
  return owner(focusedPanel) ?? owner(lastFocusedPanel) ?? selectedTask;
}

// ── 터미널 에이전트(TUI) 상태: Claude hooks·Codex notify가 앱 파이프로 보낸 상태 ─────────
const hookLabels = { working: '작업 중', waiting: '입력 대기', done: '완료' };
api.onAgentHook((paneId, hookState, event, session) => {
  const pane = panes.get(paneId);
  if (!pane) return;
  pane.hookState = hookState;
  setPaneBadge(pane, launcherName(pane.launcher, true) + ' · ' + hookLabels[hookState], hookState === 'waiting' ? 'attention' : 'info');
  const task = pane.tab.task;
  const label = (task?.name ?? pane.tab?.name ?? '터미널') + ' · ' + launcherName(pane.launcher);
  if (task) {
    // Codex는 첫 턴이 끝날 때 thread ID를 알려 준다. 다음에 이 작업을 열면 codex resume으로 이어 간다.
    if (session && pane.launcher === 'codex' && task.threadId !== session) task.threadId = session;
    task.activeAt = Date.now();
    persist();
    const state = runtime(task);
    if (hookState === 'working') state.workingSince ??= Date.now();
    else state.workingSince = undefined;
    state.tuiState = hookState;
    updateTaskStatus(task);
  } else if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
  if (hookState === 'done') {
    notifyTask(task ?? { name: label }, '작업 완료', '에이전트가 답을 마쳤습니다.');
    if (terminalFolderKey(reviewCwd()) === terminalFolderKey(pane.cwd)) refreshGit(!chosenPatch?.selected.size);
  }
  if (hookState === 'waiting') notifyTask(task ?? { name: label }, '입력 대기', '에이전트가 승인이나 입력을 기다립니다.');
  document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: hookState, event, task } }));
});
// Codex는 턴 완료만 알려 주므로, 그 터미널에서 Enter를 누르면 작업 중으로 본다.
document.addEventListener('workbench-terminal-input', event => {
  const pane = panes.get(event.detail?.id);
  if (!pane || pane.launcher !== 'codex' || pane.agentState !== 'started' || !/\r/.test(event.detail.data)) return;
  pane.hookState = 'working';
  setPaneBadge(pane, 'Codex · 작업 중');
  const task = pane.tab.task;
  if (task) { const state = runtime(task); state.tuiState = 'working'; state.workingSince ??= Date.now(); updateTaskStatus(task); }
  else if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
});
for (const name of ['workbench-agent-returned', 'workbench-terminal-ended']) {
  document.addEventListener(name, event => {
    const pane = panes.get(event.detail);
    const task = pane?.tab.task;
    if (!task) return;
    runtime(task).tuiState = undefined;
    runtime(task).workingSince = undefined;
    updateTaskStatus(task);
  });
}

// ── Windows 알림 ─────────────────────────────────────────────────────
// 메인 프로세스가 창이 포커스되지 않았을 때만 띄운다.
function notifyTask(task, label, body) {
  if (!appPreferences.notifications || !label) return;
  api.notify({ title: (task.name + ' · ' + label).slice(0, 200), body: String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), ...(task.id ? { taskId: task.id } : {}) })
    .catch(() => {});
}

// 업데이트 준비 안내(표시줄 버튼·토스트)는 renderer/views/update-notice.mjs가 맡는다.

api.onNotificationOpen(taskId => {
  const task = tasks.find(item => item.id === taskId);
  if (task) chooseTask(task);
});

// ── PR 피드백 감시 ───────────────────────────────────────────────────
// 열린 작업의 현재 브랜치 PR을 주기적으로 확인한다. 새로 실패한 체크·리뷰·코멘트는 알리고,
// 사용자가 "터미널에 붙여넣기"를 누르면 그 작업의 에이전트 터미널에 붙여 넣는다. 본 항목은 task.prSeen에 저장한다.
const prWatchInterval = 90 * 1000;
let prWatchRunning = false;

async function checkPullRequestFeedback(task, lookup = api.githubPrFeedback) {
  const state = runtime(task);
  let feedback;
  try { feedback = await lookup(task.cwd); }
  catch { return; }
  if (!tasks.includes(task)) return;
  state.pullRequest = feedback ? { number: feedback.number, title: feedback.title, repository: feedback.repository } : null;
  if (!feedback) return;
  prFeedback.updateFollowups(task.feedbackHistory, feedback);
  const { items, next, quiet } = prFeedback.diffFeedback(feedback, task.prSeen);
  task.prSeen = next;
  persist();
  if (!prFeedback.count(items)) return;
  const pending = state.prFeedback?.feedback.number === feedback.number ? state.prFeedback.items : null;
  state.prFeedback = { feedback, items: prFeedback.mergeItems(pending, items) };
  updateTaskStatus(task);
  if (quiet) return;
  notifyTask(task, 'PR #' + feedback.number + ' 피드백', prFeedback.summary(items));
  toast(task.name + ' · PR #' + feedback.number + ' · ' + prFeedback.summary(items), {
    kind: items.failedChecks?.length ? 'warn' : 'info',
    action: { label: '터미널에 붙여넣기', run: () => sendPullRequestFeedback(task) }
  });
}

async function watchPullRequests() {
  if (document.hidden || prWatchRunning || !appPreferences.watchPullRequests) return;
  prWatchRunning = true;
  try {
    const requests = new Map();
    function lookup(cwd) {
      const key = terminalFolderKey(cwd);
      if (!requests.has(key)) requests.set(key, api.githubPrFeedback(cwd));
      return requests.get(key);
    }
    for (const task of tasks.filter(item => openTasks.has(item.id) && item.cwd)) {
      if (document.hidden || !appPreferences.watchPullRequests) break;
      await checkPullRequestFeedback(task, lookup);
    }
  } finally { prWatchRunning = false; }
}
setTimeout(watchPullRequests, 8000);
setInterval(watchPullRequests, prWatchInterval);

// 모은 PR 피드백(실패한 체크 로그 일부·리뷰·코멘트)을 그 작업의 에이전트 터미널에 붙여 넣는다.
async function sendPullRequestFeedback(task) {
  const state = runtime(task);
  const pending = state.prFeedback;
  if (!pending || state.prFeedbackSending) return;
  state.prFeedbackSending = true;
  try {
    const logs = {};
    for (const check of pending.items.failedChecks.slice(0, 3)) {
      if (check.url) logs[check.url] = await api.githubCheckLog(task.cwd, check.url).catch(() => null);
    }
    const message = prFeedback.composeMessage(pending.feedback, pending.items, logs);
    const tab = await openTaskSession(task);
    const delivered = tab?.activePane && await window.ptyBridge.pasteToActiveTerminal(message, { pane: tab.activePane, label: 'PR #' + pending.feedback.number + ' 피드백' });
    if (!delivered) return;
    if (state.prFeedback === pending) state.prFeedback = null;
    const { head, number, repository } = pending.feedback;
    const { failedChecks, reviews, comments, reviewComments } = pending.items;
    task.feedbackHistory = [...(task.feedbackHistory ?? []), { head, number, repository,
      checks: failedChecks.map(({ workflow, name }) => ({ workflow, name })),
      reviews: [...reviews, ...comments, ...reviewComments].map(item => ({ label: (item.path || item.author) + ' · ' + item.body.slice(0, 120) }))
    }].slice(-20);
    persist();
    updateTaskStatus(task);
  } finally { state.prFeedbackSending = false; }
}

// ── 새 작업 세션(Ctrl+N) ───────────────────────────────────────────────
// 요청 첫 줄에서 작업 이름을 만든다. 마크다운 기호·명령 접두사를 걷어 내고 40자 안에서 단어 경계로 자른다.
function taskNameFromPrompt(text) {
  const line = String(text ?? '').split('\n').map(item => item.trim()).find(Boolean) ?? '';
  const clean = line.replace(/^(?:[#>*\-+]+|\d+[.)]|\/\w+)\s*/, '').replace(/[`*_~]/g, '').replace(/\s+/g, ' ').trim();
  if ([...clean].length <= 40) return clean;
  const cut = [...clean].slice(0, 40).join('');
  const space = cut.lastIndexOf(' ');
  return (space >= 20 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

function uniqueTaskName(name) {
  const taken = new Set(tasks.map(task => task.name));
  if (!taken.has(name)) return name;
  let index = 2;
  while (taken.has(name + ' ' + index)) index++;
  return name + ' ' + index;
}

function updateTaskNamePreview() {
  byId('task-name').placeholder = taskNameFromPrompt(byId('task-prompt').value) || '예: 로그인 오류 수정';
}

async function newTask(provider, folder, area, prompt) {
  const current = actionTask();
  chosenFolder = folder ?? current?.worktree?.root ?? current?.cwd ?? currentPane()?.cwd ?? await api.home();
  pendingArea = area;
  byId('task-cwd').textContent = chosenFolder;
  byId('task-prompt').value = typeof prompt === 'string' ? prompt.trim() : '';
  byId('task-name').value = '';
  updateTaskNamePreview();
  byId('task-worktree').checked = localStorage.getItem(taskWorktreeKey) !== 'off';
  byId('task-compare').checked = false;
  byId('task-roles').hidden = true;
  byId('task-compare-codex').checked = byId('task-compare-claude').checked = true;
  byId('task-compare-agy').checked = false;
  byId('task-codex-role').value = byId('task-claude-role').value = byId('task-agy-role').value = '';
  byId('task-worktree').disabled = false;
  byId('task-error').hidden = true;
  byId('task-dialog').querySelector('form').elements['task-provider'].value = provider ?? localStorage.getItem('agent-last-provider') ?? current?.provider ?? 'claude';
  byId('task-dialog').showModal();
  byId('task-prompt').focus();
}
byId('task-prompt').oninput = () => { updateTaskNamePreview(); byId('task-error').hidden = true; };
// Enter로 바로 시작, Shift+Enter는 줄바꿈. 한글 조합 중인 Enter는 무시한다.
byId('task-prompt').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  byId('task-dialog').querySelector('form').requestSubmit();
});
byId('add-workspace').onclick = async () => {
  try {
    const folder = await api.folder();
    if (!folder) return;
    const key = projectKey(folder);
    if (![...projectFolders].some(saved => projectKey(saved) === key)) projectFolders.add(folder);
    localStorage.setItem(projectFoldersKey, JSON.stringify([...projectFolders]));
    setProjectRemoved(key, false);
    byId('project-search').value = '';
    tasksSidebar();
    renderSidebar();
  } catch (error) { report(error); }
};
byId('project-search').oninput = () => { tasksSidebar(); renderSidebar(); };
byId('choose-task-cwd').onclick = async () => {
  const folder = await api.folder();
  if (folder) { chosenFolder = folder; byId('task-cwd').textContent = folder; }
};
byId('cancel-task').onclick = () => byId('task-dialog').close();
byId('task-compare').onchange = () => {
  const compare = byId('task-compare').checked;
  if (compare) byId('task-worktree').checked = true;
  byId('task-roles').hidden = !compare;
  byId('task-worktree').disabled = compare;
};

// 새 작업 만들기. 비교를 켜면 고른 에이전트마다 각자의 worktree로 작업을 하나씩 만들어 나란히 열고 같은 첫 요청을 보낸다.
byId('task-dialog').querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (byId('submit-task').disabled) return;
  const prompt = byId('task-prompt').value.trim() || null;
  const typed = byId('task-name').value.trim();
  const compare = byId('task-compare').checked;
  const pickedCompare = ['codex', 'claude', 'agy'].filter(id => byId('task-compare-' + id)?.checked);
  if (compare && pickedCompare.length < 2) {
    byId('task-error').textContent = '비교할 에이전트를 2개 이상 고르세요.';
    byId('task-error').hidden = false;
    return;
  }
  const chosenProvider = form.elements['task-provider'].value;
  const providers = compare ? pickedCompare : [chosenProvider];
  const name = typed || uniqueTaskName(taskNameFromPrompt(prompt) || agentShortName(providers[0]) + ' 작업');
  const useWorktree = compare || byId('task-worktree').checked;
  if (!compare) {
    localStorage.setItem(taskWorktreeKey, useWorktree ? 'on' : 'off');
    localStorage.setItem('agent-last-provider', chosenProvider);
  }
  const compareGroup = compare ? crypto.randomUUID() : undefined;
  const roles = compare ? Object.fromEntries(providers.map(provider => [provider, byId('task-' + provider + '-role')?.value.trim() ?? ''])) : {};
  const planned = providers.map(provider => ({ id: crypto.randomUUID(), provider,
    name: compare ? name + ' · ' + agentShortName(provider) : name, cwd: chosenFolder }));
  if (useWorktree) {
    const submit = byId('submit-task');
    const label = submit.innerHTML;
    submit.disabled = true;
    submit.textContent = 'worktree 만드는 중…';
    byId('task-error').hidden = true;
    try {
      for (const entry of planned) {
        const created = await api.taskWorktreeCreate(chosenFolder, entry.name, entry.id, compare ? planned[0].worktree?.head : undefined);
        entry.worktree = { root: created.root, path: created.path, branch: created.branch, base: created.base, head: created.head };
        entry.cwd = created.path;
        // .worktreeinclude 복사·정션 공유(renderer/views/worktree-setup.mjs)
        if (window.worktreeSetup) entry.setup = await window.worktreeSetup.prepare(created);
      }
    } catch (error) {
      for (const entry of planned.filter(item => item.worktree)) {
        api.taskWorktreeRemove(entry.id, entry.worktree.path, entry.worktree.branch, false, entry.worktree.base).catch(() => {});
      }
      byId('task-error').textContent = ipcMessage(error) + (compare ? '\n비교는 Git 저장소에서만 할 수 있습니다.' : '\n체크를 끄면 선택한 폴더에서 바로 작업합니다.');
      byId('task-error').hidden = false;
      return;
    } finally {
      submit.disabled = false;
      submit.innerHTML = label;
    }
    if (!byId('task-dialog').open) {
      for (const entry of planned) api.taskWorktreeRemove(entry.id, entry.worktree.path, entry.worktree.branch, false, entry.worktree.base).catch(report);
      return;
    }
  }
  const created = planned.map(entry => ({ id: entry.id, name: entry.name, cwd: entry.cwd, provider: entry.provider, createdAt: Date.now(),
    ...(entry.provider === 'claude' ? { sessionId: crypto.randomUUID() } : {}),
    ...(entry.worktree ? { worktree: entry.worktree } : {}), ...(compareGroup ? { compareGroup, comparePrompt: prompt ?? '', compareRole: roles[entry.provider] } : {}) }));
  for (const task of created) setProjectRemoved(projectKey(task.worktree?.root ?? task.cwd), false);
  tasks.push(...created);
  persist();
  byId('task-dialog').close();
  const area = pendingArea && panelTree.contains(pendingArea.panel) ? pendingArea : workAreaFor();
  pendingArea = null;
  // 비교 작업은 첫 작업 옆으로 나란히 분할해 연다.
  let anchor = null;
  for (const task of created) {
    const request = [prompt, task.compareRole].filter(Boolean).join('\n\n');
    try {
      if (!anchor) {
        const tab = await openTaskSession(task, { area, prompt: request });
        anchor = tab?.workArea?.panel;
      } else {
        const leaf = document.createElement('section');
        placeWorkspacePanel(leaf, anchor, 'right');
        const tab = await openTaskSession(task, { area: workArea(leaf), prompt: request });
        anchor = tab?.workArea?.panel ?? anchor;
      }
    } catch (error) { report(error); }
  }
  tasksSidebar();
  // 결과 알림과 postCreate 명령 실행
  if (useWorktree) window.worktreeSetup?.afterCreate(planned).catch(report);
};

// ── 결과 비교: 같은 요청을 받은 여러 에이전트 작업의 변경을 나란히 본다 ──────────
const comparing = new Set();
async function openCompare(task) {
  const group = tasks.filter(item => item.compareGroup && item.compareGroup === task.compareGroup);
  if (group.length < 2) { status('비교할 작업이 하나만 남았습니다.'); return; }
  const dialog = byId('compare-dialog');
  byId('compare-prompt').textContent = task.comparePrompt ? '요청: ' + task.comparePrompt : '요청을 보낸 뒤 결과를 비교할 수 있습니다.';
  const columns = byId('compare-columns');
  const controls = byId('compare-tests');
  const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(task.worktree.root)] ?? [];
  const picker = toolElement('select');
  picker.setAttribute('aria-label', '공통 검증 프로필');
  for (const profile of profiles) picker.append(new Option(profile.name, profile.id));
  const busy = comparing.has(task.compareGroup);
  const run = button(busy ? '검증 중…' : '모든 작업에서 실행', async () => {
    const profile = profiles.find(entry => entry.id === picker.value);
    if (!profile || comparing.has(task.compareGroup)) return;
    comparing.add(task.compareGroup);
    run.disabled = true;
    run.textContent = '검증 중…';
    try {
      await Promise.all(group.map(async item => {
        let result;
        try { result = await api.verifyProfile(item.cwd, profile.command); }
        catch (error) { result = { result: '판정 불가', output: ipcMessage(error) }; }
        item.verification = { ...result, profile: profile.name, command: profile.command };
      }));
      persist();
    } finally {
      comparing.delete(task.compareGroup);
      if (dialog.open && dialog.dataset.group === task.compareGroup) openCompare(task).catch(report);
    }
  });
  run.disabled = busy || !profiles.length;
  dialog.dataset.group = task.compareGroup;
  const mergeTarget = toolElement('select');
  mergeTarget.setAttribute('aria-label', '선별 병합 대상 폴더');
  mergeTarget.append(new Option('원본 저장소 (' + (task.worktree?.root?.split(/[\\/]/).at(-1) || 'root') + ')', task.worktree.root));
  for (const item of group) mergeTarget.append(new Option(agentName(item) + ' worktree', item.cwd));
  const mergeSelected = button('선택한 파일 합치기', async () => {
    const picked = [...columns.querySelectorAll('input[data-compare-pick]:checked')]
      .map(input => ({ sourceCwd: input.dataset.sourceCwd, file: input.dataset.file }));
    if (!picked.length) { status('합칠 파일을 먼저 선택하세요.'); return; }
    const targetCwd = mergeTarget.value;
    const ok = await confirmAction({
      title: '선택한 파일 합치기',
      details: [['대상 폴더', targetCwd], ['선택 파일', picked.length + '개']],
      note: '선택한 파일들을 대상 폴더로 복사(또는 삭제 반영)합니다.',
      confirmLabel: '합치기'
    });
    if (!ok) return;
    try {
      const merged = await api.compareMergeFiles(targetCwd, picked);
      toast(`선별 병합 완료: 복사 ${merged.copied.length}개` + (merged.deleted.length ? ` · 삭제 ${merged.deleted.length}개` : ''), { kind: 'info' });
      refreshGit();
    } catch (error) { report(error); }
  });
  mergeSelected.id = 'compare-merge-selected';
  controls.replaceChildren(picker, run, button('검증 상태 새로고침', () => openCompare(task)), mergeTarget, mergeSelected);
  if (!profiles.length) controls.append(button('공통 실행 프로필 설정', () => { dialog.close(); showRunProfiles(task.worktree.root); }));
  const shownFiles = 40;
  columns.replaceChildren(...group.map(item => {
    const column = document.createElement('section');
    column.className = 'compare-column';
    const head = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = agentName(item);
    const state = document.createElement('small');
    state.textContent = taskStatus(runtime(item)) || '대기';
    head.append(title, state);
    const files = document.createElement('div');
    files.className = 'compare-files';
    files.textContent = '변경을 확인하는 중…';
    const actions = document.createElement('div');
    actions.className = 'compare-actions';
    const open = button('이 작업 열기', () => { dialog.close(); chooseTask(item); });
    const keep = button('이 결과 남기기', async () => {
      dialog.close();
      for (const other of group.filter(entry => entry !== item)) await requestCloseTask(other);
      chooseTask(item);
    });
    keep.className = 'primary';
    actions.append(open, keep);
    column.append(head, files, actions);
    const verification = toolElement('details');
    const result = item.verification;
    const verdict = toolElement('summary', result ? result.profile + ' · ' + result.result +
      (Number.isFinite(result.duration) ? ' · ' + (result.duration / 1000).toFixed(1) + '초' : '') : '검증 전');
    verdict.className = 'verification-result';
    verdict.dataset.label = verdict.textContent;
    verification.append(verdict);
    if (result) verification.append(toolElement('code', result.command), toolElement('pre', result.output));
    column.insertBefore(verification, actions);
    const base = item.worktree.head;
    (base ? api.treeReport(item.cwd, base, true) : api.gitStatus(item.cwd)).then(snapshot => {
      if (result?.tree && snapshot.tree && result.tree !== snapshot.tree) verdict.append(' · 변경 후 재실행 필요');
      const changed = snapshot.files ?? [];
      const added = changed.reduce((sum, file) => sum + (file.added ?? 0), 0);
      const removed = changed.reduce((sum, file) => sum + (file.removed ?? 0), 0);
      const summary = document.createElement('p');
      summary.className = 'compare-summary';
      summary.textContent = changed.length ? '파일 ' + new Set(changed.map(file => file.name)).size + '개 · +' + added + ' −' + removed : '아직 바뀐 파일이 없습니다.';
      const list = document.createElement('ul');
      for (const file of changed.slice(0, shownFiles)) {
        const row = document.createElement('li');
        const pick = document.createElement('label');
        pick.className = 'compare-file-pick';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.comparePick = '1';
        box.dataset.sourceCwd = item.cwd;
        box.dataset.file = file.name;
        const label = document.createElement('span');
        label.textContent = file.name + (Number.isFinite(file.added) ? '  +' + file.added + ' −' + file.removed : file.kind === 'new' ? '  (새 파일)' : '');
        pick.append(box, label);
        row.append(pick);
        list.append(row);
      }
      files.replaceChildren(summary, list);
      if (changed.length > shownFiles) files.append(toolElement('p', '+' + (changed.length - shownFiles) + '개 파일 더 있음 (diff에서 확인)', 'tool-muted'));
      if (base) {
        const diff = toolElement('details');
        diff.append(toolElement('summary', '기준 ' + base.slice(0, 8) + ' 대비 diff'), toolElement('pre', snapshot.diff));
        files.append(diff);
      } else files.prepend(toolElement('small', '시작 커밋 기록 없음 · 미커밋 변경'));
    }, () => { files.textContent = '변경을 읽지 못했습니다.'; });
    return column;
  }));
  if (!dialog.open) dialog.showModal();
  clearTimeout(dialog.verifyTimer);
  const refreshVerdicts = async () => {
    if (!dialog.open || dialog.dataset.group !== task.compareGroup) return;
    await Promise.all(group.map(async (item, index) => {
      const saved = item.verification;
      const summary = columns.children[index]?.querySelector('.verification-result');
      if (!saved?.tree || !summary) return;
      try {
        const { tree } = await api.treeReport(item.cwd);
        if (summary.isConnected) summary.textContent = summary.dataset.label + (tree === saved.tree ? '' : ' · 변경 후 재실행 필요');
      } catch { if (summary.isConnected) summary.textContent = summary.dataset.label + ' · 현재 상태 확인 불가'; }
    }));
    if (dialog.open && columns.firstChild === firstColumn) dialog.verifyTimer = setTimeout(refreshVerdicts, 30000);
  };
  const firstColumn = columns.firstChild;
  dialog.verifyTimer = setTimeout(refreshVerdicts, 30000);
}

// ── 이어받기: 지금 작업의 맥락(변경 파일·터미널 최근 출력·플래너 메모)을 다른 에이전트의 새 작업 세션에 넘긴다 ─────
async function openHandoff(task = actionTask()) {
  if (!task) { status('이어받을 작업 세션을 여세요.'); return; }
  const dialog = byId('handoff-dialog');
  if (dialog.open) return;
  const candidates = otherProviders(task.provider);
  const select = byId('handoff-provider');
  select.replaceChildren(...candidates.map(id => new Option(agentName({ provider: id }), id)));
  select.value = task.provider === 'claude' ? 'codex' : 'claude';
  const syncContext = () => { byId('handoff-context').textContent = `${agentName(task)} → ${agentName({ provider: select.value })} · ${task.cwd}`; };
  select.onchange = syncContext;
  syncContext();
  const input = byId('handoff-text');
  const pane = runtime(task).pane;
  const recent = pane && panes.has(pane.id) ? recentContext(pane).text : '';
  const snapshot = await api.gitStatus(task.cwd).catch(() => null);
  if (dialog.open || !tasks.includes(task)) return;
  input.value = [
    `같은 작업 폴더에서 "${task.name}" 작업을 이어서 진행하세요. 현재 변경 사항을 검토한 뒤 남은 작업을 수행하세요.`,
    `작업 폴더: ${task.cwd}`,
    snapshot?.branch && `브랜치: ${snapshot.branch}`,
    task.comparePrompt && `원래 요청:\n${task.comparePrompt.slice(0, 4000)}`,
    snapshot?.files?.length && '현재 변경 파일:\n' + snapshot.files.slice(0, 80).map(file => '- ' + file.name).join('\n'),
    task.verification && `기록된 검증: ${task.verification.profile ?? ''} ${task.verification.result ?? ''}`,
    task.planner && `작업 메모 및 남은 일:\n${task.planner.slice(0, 3000)}`,
    recent && `이전 에이전트 터미널의 최근 출력:\n${recent.slice(-6000)}`
  ].filter(Boolean).join('\n\n');
  dialog.querySelector('form').onsubmit = event => {
    if (event.submitter?.value !== 'prepare') return;
    event.preventDefault();
    if (!input.value.trim()) return;
    const provider = select.value;
    task.handoffGroup ??= task.id;
    const next = { id: crypto.randomUUID(), name: task.name + ' · ' + agentShortName(provider), provider, cwd: task.cwd,
      createdAt: Date.now(), handoffGroup: task.handoffGroup, handoffRoot: task.worktree?.root ?? task.handoffRoot ?? task.cwd,
      ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {}) };
    tasks.push(next);
    persist();
    dialog.close();
    openTaskSession(next, { prompt: input.value }).catch(report);
  };
  dialog.showModal();
}

// ── 작업 영역 배치 저장·복원 ──────────────────────────────────────────────
// 분할 트리와 잎마다의 탭(작업 세션·셸·노트·미리보기·소스·diff·현황판)을 저장한다. 작업 세션은 다시 열 때 실행한다.
const workspaceLayoutKey = 'agent-workspace-layout-v3';
let restoringLayout = false;

function describeWorkTab(tab) {
  if (tab.task) return { type: 'session', id: tab.task.id };
  if (tab.panes) {
    const pane = tab.activePane;
    return pane && pane.launcher !== 'claude-login' ? { type: 'shell', cwd: pane.promptDirectory || pane.cwd, launcher: pane.launcher, profileId: tab.profileId, name: tab.name } : null;
  }
  if (tab.icon === 'note') return { type: 'note', id: tab.id, view: tab.host.dataset.view };
  if (tab.icon === 'web') return { type: 'preview', cwd: tab.cwd, address: tab.previewAddress };
  if (tab.agentsBoard) return { type: 'agents' };
  if (tab.sourceFile) return { type: 'source', root: tab.sourceFile.root, path: tab.sourceFile.path, line: tab.sourceLine };
  if (tab.diffEntry) return { type: 'diff', ...tab.diffEntry };
  return null;
}

function saveWorkbenchLayout() {
  if (restoringLayout || document.readyState === 'loading') return;
  function describe(node) {
    if (!node) return null;
    if (node.matches('.workspace-split')) {
      const first = describe(node.firstElementChild);
      const last = describe(node.lastElementChild);
      if (!first || !last) return first ?? last;
      return { first, last, axis: node.dataset.axis, ratio: Number.parseFloat(node.style.getPropertyValue('--panel-ratio')) || 50, resized: 'resized' in node.dataset };
    }
    const area = node.workArea;
    const entries = (area?.tabOrder ?? []).map(tab => ({ tab, saved: describeWorkTab(tab) })).filter(entry => entry.saved);
    return { focused: node === focusedPanel, tabs: entries.map(entry => entry.saved), active: entries.findIndex(entry => entry.tab === area.current) };
  }
  localStorage.setItem(workspaceLayoutKey, JSON.stringify(describe(panelTree.firstElementChild)));
}

// 예전(v2) 배치: chat 탭은 작업 세션으로, 셸의 분할 트리는 첫 셸 하나로 읽는다.
function upgradeLayoutEntry(entry) {
  if (entry?.type === 'chat') return { type: 'session', id: entry.id };
  if (entry?.type === 'shell' && entry.tree && !entry.cwd) {
    const first = node => node?.cwd ? node : node && first(node.first);
    const leaf = first(entry.tree);
    return leaf ? { type: 'shell', cwd: leaf.cwd, launcher: 'shell', name: entry.name } : null;
  }
  return entry;
}

async function restoreWorkbenchLayout() {
  let layout;
  try { layout = JSON.parse(localStorage.getItem(workspaceLayoutKey) ?? localStorage.getItem('agent-workspace-layout-v2') ?? 'null'); } catch { layout = null; }
  const available = new Map(tasks.filter(task => openTasks.has(task.id) && !closedTasks.has(task.id)).map(task => [task.id, task]));
  restoringLayout = true;
  let focused;
  let restoredTabs = 0;
  try {
    async function build(node, depth = 0) {
      if (!node || typeof node !== 'object' || depth > 32) return null;
      if (node.first || node.last) {
        const first = await build(node.first, depth + 1);
        const last = await build(node.last, depth + 1);
        if (!first || !last) return first ?? last;
        const { split, divider } = createWorkspaceSplit(node.axis === 'horizontal');
        split.append(first, divider, last);
        if (node.resized !== false) split.dataset.resized = 'true';
        setWorkspaceRatio(split, Math.max(15, Math.min(85, Number(node.ratio) || 50)));
        return split;
      }
      const entries = (Array.isArray(node.tabs) ? node.tabs : (node.order ?? node.docked ?? []).map(id => ({ type: 'chat', id }))).map(upgradeLayoutEntry);
      if (!entries.length) return null;
      const panel = document.createElement('section');
      panelParking.append(panel);
      const area = workArea(panel);
      const restored = [];
      for (const entry of entries) {
        if (++restoredTabs > 120) break;
        let tab = null;
        try {
          if (entry?.type === 'session') {
            const task = available.get(entry.id);
            if (task && !sessionTabs.has(task.id)) tab = createSessionPlaceholder(task, area);
          } else if (entry) tab = await restoreContentTab(entry, area);
        } catch (error) { report(error); }
        restored.push(tab);
      }
      if (!area.tabs.size) { panel.remove(); return null; }
      const current = restored[node.active] ?? restored.find(Boolean);
      if (current?.workArea === area) showWorkAreaTab(current, area);
      if (node.focused) focused = panel;
      return panel;
    }
    const tree = await build(layout);
    if (tree) panelTree.replaceChildren(tree);
    // 배치에 없던 열린 작업도 탭으로 둔다.
    for (const [id, task] of available) if (!sessionTabs.has(id)) createSessionPlaceholder(task, workAreaFor());
    const target = focused && panelTree.contains(focused) ? focused : panelTree.querySelector('.workspace-panel');
    focusWorkspacePanel(target);
    for (const leaf of panelTree.querySelectorAll('.workspace-panel')) renderWorkArea(leaf.workArea);
  } finally { restoringLayout = false; }
  // 잎마다 앞에 둘 탭을 정하고, 보이는 작업 탭만 실행한다(가려진 탭은 볼 때 실행).
  for (const leaf of panelTree.querySelectorAll('.workspace-panel')) {
    const area = leaf.workArea;
    if (!area.current && area.tabs.size) {
      const last = tasks.find(task => task.id === localStorage.getItem('agent-last-task'));
      showWorkAreaTab(sessionTabs.get(last?.id)?.workArea === area ? sessionTabs.get(last.id) : area.tabOrder.at(-1), area);
    } else if (area.current?.placeholder) area.current.onShow();
  }
  saveWorkbenchLayout();
}

onWorkspaceLayoutChanged = saveWorkbenchLayout;

function ipcMessage(error) {
  return String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function worktreePanes(task) {
  const key = terminalFolderKey(task.worktree.path);
  return [...panes.values()].filter(pane => {
    const paneKey = terminalFolderKey(pane.cwd);
    return !pane.exited && (paneKey === key || !!paneKey?.startsWith(key + '\\'));
  });
}

function askWorktreeClose(task, note, warning, removeLabel) {
  const dialog = byId('worktree-close-dialog');
  byId('worktree-close-branch').textContent = task.worktree.branch + (task.worktree.base ? '  (기준: ' + task.worktree.base + ')' : '');
  byId('worktree-close-path').textContent = task.worktree.path;
  byId('worktree-close-note').textContent = note;
  byId('worktree-close-warning').textContent = warning ?? '';
  byId('worktree-close-warning').hidden = !warning;
  byId('worktree-close-remove').textContent = removeLabel;
  byId('worktree-close-keep').hidden = !!warning;
  dialog.returnValue = 'cancel';
  // close 이벤트는 창이 가려져 있으면 늦게 올 수 있어, 버튼 submit과 Esc(cancel)로 바로 결정한다.
  return new Promise(resolve => {
    const form = dialog.querySelector('form');
    const finish = value => {
      form.removeEventListener('submit', onSubmit);
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
      resolve(value);
    };
    const onSubmit = event => finish(event.submitter?.value || 'cancel');
    const onCancel = () => finish('cancel');
    const onClose = () => finish(dialog.returnValue || 'cancel');
    form.addEventListener('submit', onSubmit);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

const finishingTasks = new Set();
// worktree 작업: 탭만 닫거나(나중에 다시 열 수 있음), worktree와 병합된 브랜치를 지우고 작업을 끝낸다.
async function requestCloseTask(task) {
  if (!task.worktree) return closeWorkTab(task);
  if (task.handoffGroup && tasks.some(other => other !== task && other.handoffGroup === task.handoffGroup && openTasks.has(other.id))) {
    await closeWorkTab(task);
    status('같은 worktree를 쓰는 이어받기 작업이 있어 이 탭만 닫았습니다.');
    return;
  }
  if (finishingTasks.has(task.id) || byId('worktree-close-dialog').open) return;
  finishingTasks.add(task.id);
  try {
    const count = worktreePanes(task).length;
    const note = 'worktree 폴더를 지우고, 브랜치는 ' + (task.worktree.base || '기준 브랜치') + '에 병합된 경우에만 지웁니다. 푸시만 했거나 병합되지 않은 브랜치는 남겨 둡니다.' +
      (count ? '\n이 폴더에서 열린 터미널 ' + count + '개(작업 세션 포함)도 닫습니다.' : '');
    const choice = await askWorktreeClose(task, note, null, 'worktree 정리 후 종료');
    if (choice === 'keep') return closeWorkTab(task);
    if (choice !== 'remove') return;
    const session = sessionTabs.get(task.id);
    if (session?.panes && !await closeTab(session)) return;
    for (const pane of worktreePanes(task)) await closePane(pane, { confirm: false });
    await new Promise(resolve => setTimeout(resolve, 600));
    let result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, false, task.worktree.base);
    if (result.dirty) {
      const again = await askWorktreeClose(task, '변경을 커밋하거나 다른 곳에 옮긴 뒤 정리하는 것이 안전합니다.',
        '커밋하지 않은 변경 ' + result.dirty + '개가 있습니다. 계속하면 이 변경은 사라집니다.', '변경을 버리고 정리');
      if (again !== 'remove') { await closeWorkTab(task, { confirm: false }); status('worktree를 남겨 두었습니다. 사이드바에서 다시 열 수 있습니다.'); return; }
      result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, true, task.worktree.base);
    }
    await closeWorkTab(task, { confirm: false });
    tasks = tasks.filter(entry => entry !== task);
    closedTasks.delete(task.id);
    saveOpenTasks();
    runtimes.delete(task.id);
    persist();
    tasksSidebar();
    api.checkpointClear(task.worktree.root, task.id).catch(() => {});
    status(result.branchKept
      ? 'worktree를 정리했습니다. ' + task.worktree.branch + ' 브랜치는 ' + (task.worktree.base || '기준 브랜치') + '에 병합되지 않아 남겨 두었습니다.'
      : 'worktree와 ' + task.worktree.branch + ' 브랜치를 정리했습니다.'
        + (result.mergedPullRequest ? ' (PR #' + result.mergedPullRequest.number + '로 병합됨)' : ''), 'success');
  } catch (error) {
    status(ipcMessage(error), 'error');
  } finally { finishingTasks.delete(task.id); }
}

// 작업 탭을 닫는다(작업은 "닫은 작업"으로 남아 다시 열 수 있다). 에이전트가 작업 중이면 확인한다.
async function closeWorkTab(task, { confirm = true } = {}) {
  const tab = sessionTabs.get(task.id);
  if (tab?.panes && !await closeTab(tab, { confirm })) return false;
  if (tab && !tab.panes) removeWorkAreaTab(tab);
  sessionTabs.delete(task.id);
  const state = runtime(task);
  state.pane = null;
  state.tuiState = undefined;
  openTasks.delete(task.id);
  closedTasks.add(task.id);
  saveOpenTasks();
  if (localStorage.getItem('agent-last-task') === task.id) localStorage.removeItem('agent-last-task');
  if (selectedTask === task) selectedTask = actionTask();
  tasksSidebar();
  renderPlanner();
  resetGit();
  saveWorkbenchLayout();
  return true;
}

// ── 스크래치(플로팅) 터미널 ─────────────────────────────────────────────
// Orca's chord: open the floating terminal, focus it if it is open elsewhere, close it if focused.
async function toggleTerminalPanel() {
  const panel = byId('floating-terminal');
  if (!panel.hidden) {
    if (panel.contains(document.activeElement)) { setDrawer(false); return; }
    const pane = dockPane() ?? dockTabs().at(-1)?.activePane;
    if (pane) { selectTab(pane.tab, true); return; }
  }
  setDrawer(true);
  const tab = active && !active.workArea ? active : dockTabs().at(-1);
  if (tab) { selectTab(tab); return; }
  byId('open-workspace-shell').focus();
}
async function openWorkspaceShell(createNew = false) {
  try {
    const match = createNew ? null : dockTabs().at(-1)?.activePane;
    if (match) {
      selectTab(match.tab, false);
      selectPane(match, true);
    } else {
      await newDockTerminal();
    }
  } catch (error) { report(error); }
}
byId('open-workspace-shell').onclick = () => openWorkspaceShell();
byId('window-project-toggle').onclick = () => toggleSidebar('workspaces-panel');
// 스크래치 터미널의 셸을 작업 영역의 탭으로 옮긴다.
byId('expand-terminal').onclick = () => {
  const tab = dockPane()?.tab ?? dockTabs().at(-1);
  setDrawer(false);
  if (!tab) { newShellTab().catch(report); return; }
  const area = workAreaFor();
  attachWorkAreaTab(tab, area);
  activateWorkAreaTab(tab);
  renderSidebar();
};
byId('minimize-terminal').onclick = () => setDrawer(false);

// ── 새 탭 메뉴(탭바의 ▾) ─────────────────────────────────────────────────
const tabMenu = byId('new-tab-menu');
const tabSearch = byId('new-tab-search');

function filterTabMenu() {
  const query = tabSearch.value.trim().toLowerCase();
  let matches = 0;
  for (const group of tabMenu.querySelectorAll('.tab-menu-group')) {
    const entries = [...group.querySelectorAll('button')];
    for (const entry of entries) {
      entry.hidden = !(entry.textContent + ' ' + (entry.dataset.search ?? '')).toLowerCase().includes(query);
      entry.dataset.forced = '';
      if (!entry.hidden) matches++;
    }
    // 검색어가 다른 항목과 맞지 않으면, 그 글을 첫 요청으로 작업 세션을 시작할 수 있게 에이전트 항목은 남긴다.
    if (group.id === 'agent-launch-menu' && query) {
      for (const entry of entries) if (entry.hidden) { entry.hidden = false; entry.dataset.forced = 'true'; }
    }
    group.hidden = entries.every(entry => entry.hidden);
  }
  const typed = tabSearch.value.trim();
  const hint = byId('new-tab-prompt-hint');
  hint.hidden = !typed;
  hint.textContent = typed ? '에이전트를 고르면 “' + (typed.length > 40 ? typed.slice(0, 40) + '…' : typed) + '”를 첫 요청으로 새 작업 세션을 엽니다.' : '';
  byId('new-tab-no-results').hidden = matches > 0 || !!typed;
}
tabSearch.oninput = filterTabMenu;
tabSearch.onkeydown = event => {
  if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  // 검색어와 실제로 맞는 항목을 먼저, 없으면 첫 에이전트(검색어를 첫 요청으로)
  const first = tabMenu.querySelector('.tab-menu-group:not([hidden]) button:not([hidden]):not([data-forced=true])') ??
    tabMenu.querySelector('.tab-menu-group:not([hidden]) button:not([hidden])');
  if (event.key === 'Enter') first?.click();
  else first?.focus();
};
tabMenu.addEventListener('keydown', event => {
  if (event.target === tabSearch) return;
  const items = [...tabMenu.querySelectorAll('.tab-menu-group:not([hidden]) button:not([hidden])')];
  const index = items.indexOf(document.activeElement);
  if (event.key === 'ArrowUp' && index === 0) { event.preventDefault(); tabSearch.focus(); return; }
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || !items.length) return;
  event.preventDefault();
  items[Math.max(0, Math.min(items.length - 1, next))].focus();
});
let tabMenuArea;
let tabMenuTrigger;
function openNewTabMenu(trigger, panel = focusedPanel) {
  if (tabMenu.matches(':popover-open')) { tabMenu.hidePopover(); return; }
  tabMenuArea = workAreaFor(panel);
  tabMenuTrigger = trigger;
  tabSearch.value = '';
  filterTabMenu();
  tabMenu.style.left = '0px';
  tabMenu.style.top = '0px';
  tabMenu.showPopover();
  // 아래 공간이 모자라면 위로 띄운다(아래쪽 분할 패널에서도 잘리지 않게).
  const anchor = (trigger ?? tabMenuArea.strip).getBoundingClientRect();
  const size = tabMenu.getBoundingClientRect();
  tabMenu.style.left = Math.max(4, Math.min(anchor.left, innerWidth - size.width - 4)) + 'px';
  tabMenu.style.top = (anchor.bottom + 4 + size.height > innerHeight ? Math.max(4, anchor.top - size.height - 4) : anchor.bottom + 4) + 'px';
  tabSearch.focus();
}
tabMenu.addEventListener('toggle', () => tabMenuTrigger?.setAttribute('aria-expanded', String(tabMenu.matches(':popover-open'))));
async function newDockTerminal(folder) {
  // The floating terminal is task-independent, so new shells start in the home folder (Orca's default).
  const cwd = folder ?? await api.home();
  setDrawer(true);
  return openWorkspace(cwd);
}

function menuArea() {
  return tabMenuArea && panelTree.contains(tabMenuArea.panel) ? tabMenuArea : workAreaFor();
}
function areaFolder(area) {
  return area.current?.activePane?.promptDirectory || area.current?.activePane?.cwd || area.current?.cwd || area.current?.task?.cwd;
}

// 기본 셸 프로필로 새 터미널 탭(Ctrl+T, 탭바의 +).
async function newShellTab(folder, area = workAreaFor()) {
  if (!panelTree.contains(area?.panel)) area = workAreaFor();
  const cwd = folder ?? areaFolder(area) ?? actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
  return openProfileTerminal(cwd, undefined, area);
}

// 프로필(셸·에이전트 CLI)로 터미널을 연다. 프로필 매니저가 없으면 Windows PowerShell 5.1.
// 프로필에 시작 폴더가 있으면 그 폴더에서 연다. 탭에는 프로필 id(탭 색·컬러 스킴·배치 저장에 쓴다)와 이름을 붙인다.
async function openProfileTerminal(cwd, profileId, area, activate = true) {
  const profile = window.hermitProfiles?.resolve(profileId);
  const launcher = profile?.launcher ?? 'shell';
  const executable = profile ? window.hermitProfiles.launchExecutable(profile)
    : ['codex', 'claude', 'agy'].includes(launcher) ? localStorage.getItem('agent-exe-' + launcher) || undefined : undefined;
  const count = [...tabs.values()].filter(tab => tab.profileId && tab.profileId === profile?.id).length;
  return openWorkspace(profile?.cwd || cwd, launcher, undefined, executable, area ?? null, activate, tab => {
    if (!profile) return;
    tab.profileId = profile.id;
    tab.name = profile.name + (count ? ' ' + (count + 1) : '');
  });
}

// 새 탭 메뉴의 에이전트: 검색창에 글이 있으면 그 글을 첫 요청으로 새 작업 세션을, 없으면 이 폴더에서 에이전트 CLI를 바로 연다.
async function launchAgentFromMenu(provider) {
  const area = menuArea();
  const typed = tabSearch.value.trim();
  if (typed) return newTask(provider, undefined, area, typed);
  const cwd = areaFolder(area) ?? actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
  return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
}

function showPlanner() {
  openReview('planner');
  if (actionTask()) byId('planner-input').focus();
  else return newTask();
}
// Orca's floating-terminal empty state: the quick actions that used to live in the corner popover.
byId('floating-new-note').onclick = () => Promise.resolve().then(() => newNote()).catch(report);
byId('floating-open-note').onclick = () => Promise.resolve().then(() => showMarkdownNotes()).catch(report);
byId('floating-preview').onclick = () => Promise.resolve().then(() => openPreviewPanel()).catch(report);
for (const [id, action, keywords] of [
  ['menu-shell', () => newShellTab(undefined, menuArea()), 'powershell terminal shell 셸 터미널'],
  ['menu-planner', showPlanner, 'markdown note planner 플래너'],
  ['menu-codex', () => launchAgentFromMenu('codex'), 'codex agent cli terminal 에이전트 터미널'],
  ['menu-claude', () => launchAgentFromMenu('claude'), 'claude agent cli terminal 에이전트 터미널'],
  ['menu-agy', () => launchAgentFromMenu('agy'), 'antigravity agy gemini google agent cli terminal 에이전트 터미널']
]) {
  const entry = byId(id);
  entry.dataset.search = keywords;
  entry.onclick = () => { tabMenu.hidePopover(); Promise.resolve().then(action).catch(report); };
}
// New-tab request for the keybinding registry: from the "+" menu it lands in that menu's area.
function newTabFromShortcut() {
  const fromMenu = tabMenu.matches(':popover-open');
  if (fromMenu) tabMenu.hidePopover();
  return newShellTab(undefined, fromMenu ? menuArea() : undefined);
}

// ── 앱 설정(#app-settings) ───────────────────────────────────────────────
const appSettings = byId('app-settings');
const appSettingsForm = appSettings.querySelector('form');
const appSettingsKey = 'workbench-chat-settings-v1';
let storedSettings;
try { storedSettings = JSON.parse(localStorage.getItem(appSettingsKey)); }
catch { storedSettings = null; }
const appPreferences = {
  notifications: storedSettings?.notifications !== false,
  watchPullRequests: storedSettings?.watchPullRequests !== false,
  closeToTray: storedSettings?.closeToTray !== false,
  autoUpdate: storedSettings?.autoUpdate !== false
};

function applyAppPreferences() {
  const fields = appSettingsForm.elements;
  fields['notifications'].checked = appPreferences.notifications;
  fields['watch-pull-requests'].checked = appPreferences.watchPullRequests;
  fields['close-to-tray'].checked = appPreferences.closeToTray;
  api.setCloseToTray(appPreferences.closeToTray).catch(() => {});
  fields['auto-update'].checked = appPreferences.autoUpdate;
  api.setAutoUpdate(appPreferences.autoUpdate).catch(() => {});
}

function openAppSettings() { if (!appSettings.open) appSettings.showModal(); }
byId('open-app-settings').onclick = openAppSettings;
appSettingsForm.oninput = () => {
  const fields = appSettingsForm.elements;
  appPreferences.notifications = fields['notifications'].checked;
  appPreferences.watchPullRequests = fields['watch-pull-requests'].checked;
  appPreferences.closeToTray = fields['close-to-tray'].checked;
  appPreferences.autoUpdate = fields['auto-update'].checked;
  localStorage.setItem(appSettingsKey, JSON.stringify({ ...storedSettings, ...appPreferences }));
  applyAppPreferences();
};
applyAppPreferences();

// ── 검토 패널 ───────────────────────────────────────────────────────────
byId('show-changes').onclick = () => {
  const panel = byId('results-panel');
  if (panel.dataset.collapsed === 'false') toggleSidebar('results-panel', true);
  else openReview(panel.dataset.review || 'changes');
};
byId('review-changes').onclick = () => setReview('changes');
byId('review-results').onclick = () => setReview('results');
byId('review-planner').onclick = () => setReview('planner');
byId('review-github').onclick = () => setReview('github');
byId('review-files').onclick = () => setReview('files');
byId('review-search').onclick = () => setReview('search');
byId('show-agents').onclick = () => openAgentsBoard();
setInterval(() => {
  for (const row of byId('task-list').querySelectorAll('[data-task-row]')) {
    const task = tasks.find(entry => entry.id === row.dataset.taskRow);
    const age = row.querySelector('.task-tab-age');
    if (task && age) age.textContent = timeAgo(task.activeAt ?? task.createdAt);
  }
}, 60000);
byId('nav-new-task').onclick = byId('nav-new-task-plus').onclick = () => newTask().catch(report);
byId('nav-floating-terminal').onclick = () => toggleTerminalPanel().catch(report);
byId('refresh-github').onclick = refreshGitHub;
byId('github-state').onchange = byId('github-scope').onchange = refreshGitHub;
byId('planner-input').oninput = () => {
  const task = actionTask();
  if (!task) return;
  task.planner = byId('planner-input').value;
  persist();
  markdown.renderMarkdown(byId('planner-preview'), task.planner);
};

function renderPlanner() {
  const input = byId('planner-input');
  const task = actionTask();
  input.disabled = !task;
  input.placeholder = task ? task.name + '의 계획과 확인할 항목을 적으세요' : '작업 세션을 열면 그 작업의 메모를 적을 수 있습니다';
  input.value = task?.planner ?? '';
  markdown.renderMarkdown(byId('planner-preview'), input.value);
}

function reviewCwd() {
  // 터미널을 연 폴더(작업 세션이면 그 worktree)를 기준으로 본다. 셸 안에서 cd해도 검토 대상은 바뀌지 않는다.
  return focusedPanel.terminalTab?.activePane?.cwd || focusedPanel.previewCwd || actionTask()?.cwd || currentPane()?.cwd;
}

function resetGit() {
  gitReviewCwd = reviewCwd();
  gitEpoch++;
  chosenPatch = undefined;
  lastSnapshot = undefined;
  byId('patch-review').hidden = true;
  byId('changes-list').replaceChildren();
  byId('git-branch').textContent = '';
  byId('commit-box').hidden = true;
  refreshGit();
  if (byId('results-panel').dataset.review === 'github') refreshGitHub();
}

async function refreshGitHub() {
  const epoch = ++githubEpoch;
  const list = byId('github-pulls');
  const link = byId('github-repository');
  const refresh = byId('refresh-github');
  link.hidden = true;
  refresh.disabled = true;
  list.textContent = 'GitHub PR 확인 중…';
  try {
    const cwd = reviewCwd();
    const result = await api.githubPulls(cwd, byId('github-state').value, byId('github-scope').value);
    if (epoch !== githubEpoch) return;
    if (!result) {
      list.textContent = 'GitHub origin이 있는 작업 폴더를 선택하세요.';
      return;
    }
    link.textContent = result.repository + ' ↗';
    link.title = result.repository;
    link.onclick = () => api.githubOpen(result.repository).catch(report);
    link.hidden = false;
    list.textContent = result.error ?? (result.pulls.length ? '' : '선택한 조건의 PR이 없습니다.');
    for (const pr of result.pulls ?? []) {
      const row = button('#' + pr.number + ' ' + pr.title, () => showPullDetails(cwd, result.repository, pr));
      row.className = 'github-pr';
      const detail = document.createElement('small');
      const state = pr.isDraft && pr.state === 'OPEN' ? '초안' : ({ OPEN: '열림', CLOSED: '닫힘', MERGED: '병합' })[pr.state];
      const review = ({ APPROVED: '승인됨', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '검토 대기' })[pr.reviewDecision];
      detail.textContent = [state, pr.author?.login, pr.headRefName, review, pr.updatedAt?.slice(0, 10)].filter(Boolean).join(' · ');
      row.dataset.state = pr.state;
      row.append(detail);
      list.append(row);
    }
  } catch {
    if (epoch === githubEpoch) list.textContent = '저장소 정보를 읽지 못했습니다.';
  } finally {
    if (epoch === githubEpoch) refresh.disabled = false;
  }
}

function noteChanges(message) {
  const note = document.createElement('p');
  note.className = 'empty';
  note.textContent = message;
  byId('changes-list').replaceChildren(note);
}

// 변경 패널은 파일 감시(git-watch)로 갱신한다. 감시할 수 없을 때(저장소가 아님, 감시 실패)만 짧은 주기로 확인한다.
let gitWatchedCwd;
let gitWatching = false;
let gitRefreshAgain = false;
function ensureGitWatch(cwd) {
  if (cwd === gitWatchedCwd) return;
  gitWatchedCwd = cwd;
  gitWatching = false;
  api.gitWatch(cwd ?? null).then(result => { if (gitWatchedCwd === cwd) gitWatching = !!result?.watching; }, () => {});
}
api.onGitChanged(() => {
  if (gitBusyFor) gitRefreshAgain = true;
  else refreshGit();
});

async function refreshGit(force = false) {
  const cwd = reviewCwd();
  if (!cwd || byId('results-panel').dataset.review !== 'changes' ||
      byId('results-panel').dataset.collapsed === 'true') return;
  ensureGitWatch(cwd);
  if (gitBusyFor === cwd) { gitRefreshAgain = true; return; }
  const epoch = gitEpoch;
  gitBusyFor = cwd;
  try {
    const visible = chosenPatch;
    const target = visible?.content !== undefined ? { name: visible.name, kind: visible.kind } : undefined;
    const { patch: content, ...snapshot } = await api.gitStatus(cwd, target);
    if (epoch !== gitEpoch || cwd !== reviewCwd()) return;
    const key = JSON.stringify(snapshot);
    let preserve = !!chosenPatch && (!!chosenPatch.selected.size || reviewNoteEditorOpen());
    if (target && chosenPatch === visible) {
      const entry = snapshot.files.find(file => file.name === visible.name && file.kind === visible.kind);
      if (content !== visible.content && preserve) byId('reload-patch').hidden = false;
      else if (entry && content !== visible.content && !force) await openPatch(cwd, entry, byId('changes-list').querySelector('[aria-current=true]'), content);
    }
    if (!force && key === lastSnapshot) return;
    lastSnapshot = key;
    const fileCount = new Set(snapshot.files.map(file => file.name)).size;
    byId('git-branch').textContent = snapshot.root ? (snapshot.branch ?? '') + ' · 파일 ' + fileCount + '개' +
      (snapshot.files.length > fileCount ? ' · 변경 ' + snapshot.files.length + '건' : '') : '작업 폴더';
    renderCommitBox(cwd, snapshot);
    renderReviewNotes();
    if (!snapshot.root) { noteChanges('Git 저장소가 아닙니다.'); return; }
    if (!snapshot.files.length) noteChanges('변경된 파일이 없습니다.');
    else {
      const list = byId('changes-list');
      list.replaceChildren();
      // Grouped like a source-control view, so a file changed in both index and work tree reads clearly.
      for (const [kind, title] of [['conflict', '충돌'], ['staged', '스테이징됨'], ['unstaged', '작업 트리 변경'], ['new', '새 파일']]) {
        const entries = snapshot.files.filter(entry => entry.kind === kind);
        if (!entries.length) continue;
        const heading = document.createElement('div');
        heading.className = 'change-group';
        heading.dataset.kind = kind;
        heading.textContent = title + ' ' + entries.length;
        list.append(heading);
        for (const entry of entries) {
          const row = button('', () => openPatch(cwd, entry, row));
          row.className = 'change-file';
          row.dataset.kind = kind;
          row.dataset.file = entry.name;
          row.title = (entry.from ? entry.from + ' → ' : '') + entry.name;
          const slash = entry.name.lastIndexOf('/');
          const name = document.createElement('span');
          name.className = 'change-name';
          name.textContent = entry.name.slice(slash + 1);
          const folder = document.createElement('span');
          folder.className = 'change-folder';
          folder.textContent = slash > 0 ? entry.name.slice(0, slash) : '';
          const stat = document.createElement('span');
          stat.className = 'change-stat';
          if (Number.isFinite(entry.added)) {
            const added = document.createElement('ins');
            added.textContent = '+' + entry.added;
            const removed = document.createElement('del');
            removed.textContent = '−' + entry.removed;
            stat.append(added, removed);
          } else if (entry.added === null) stat.textContent = '바이너리';
          row.append(name, folder, stat);
          row.setAttribute('aria-current', String(chosenPatch?.name === entry.name && chosenPatch?.kind === entry.kind));
          const staged = kind === 'staged';
          const toggle = button(staged ? '−' : '+', () => runGitAction(cwd,
            () => staged ? api.gitUnstage(cwd, [entry.name]) : api.gitStage(cwd, [entry.name])));
          toggle.className = 'stage-toggle';
        setPanelIcon(toggle, staged ? 'minus' : 'plus');
          toggle.title = toggle.ariaLabel = entry.name + (staged ? ' 스테이지 취소' : ' 스테이지');
          const tabButton = button('', () => openDiffTab(cwd, entry).catch(report));
          tabButton.className = 'stage-toggle diff-open-tab';
          setPanelIcon(tabButton, 'expand');
          tabButton.title = tabButton.ariaLabel = entry.name + ' diff를 새 탭에서 보기';
          const line = document.createElement('div');
          line.className = 'change-row';
          line.append(row, tabButton, toggle);
          list.append(line);
        }
      }
    }
    if (!preserve && chosenPatch && !snapshot.files.some(file => file.name === chosenPatch.name && file.kind === chosenPatch.kind)) {
      chosenPatch = undefined;
      byId('patch-review').hidden = true;
    }
    if (force && chosenPatch && !preserve && chosenPatch === visible) await openPatch(cwd, chosenPatch, byId('changes-list').querySelector('[aria-current=true]'), content);
  } catch (error) {
    if (epoch === gitEpoch && cwd === reviewCwd()) noteChanges(error.message);
  } finally {
    if (gitBusyFor === cwd) gitBusyFor = undefined;
    if (gitRefreshAgain) { gitRefreshAgain = false; setTimeout(() => refreshGit(), 0); }
  }
}

byId('reload-patch').onclick = () => {
  closeReviewNoteEditor();
  chosenPatch?.selected.clear();
  refreshGit(true);
};

async function openPatch(cwd, entry, row, currentContent) {
  closeReviewNoteEditor();
  byId('reload-patch').hidden = true;
  const patch = { ...entry, cwd, selected: new Map(), rows: new Map(), order: [] };
  chosenPatch = patch;
  const area = byId('patch-lines');
  area.replaceChildren();
  byId('patch-float').hidden = true;
  byId('patch-title').textContent = entry.name;
  byId('patch-review').hidden = false;
  byId('file-history').open = false;
  byId('file-commits').replaceChildren();
  byId('line-attribution').textContent = '';
  byId('attach-diff').disabled = true;
  byId('add-review-note').disabled = true;
  for (const file of byId('changes-list').querySelectorAll('.change-file')) file.setAttribute('aria-current', String(file === row));
  byId('patch-title').textContent = entry.name + ' · ' + ({ staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[entry.kind] ?? '');
  if (diffEditorTab) {
    diffEditorTab.name = 'diff · ' + entry.name.split('/').at(-1);
    diffEditorTab.diffEntry = { cwd, name: entry.name, kind: entry.kind };
    renderWorkArea(diffEditorTab.workArea);
    saveWorkbenchLayout();
  }
  let content;
  try { content = currentContent ?? await api.gitDiff(cwd, entry.name, entry.kind); patch.content = content; }
  catch (error) { if (chosenPatch === patch) area.textContent = error.message; return; }
  if (chosenPatch !== patch || cwd !== reviewCwd()) return;
  if (!/^@@ /m.test(content)) {
    area.textContent = content.trim() || '표시할 텍스트 변경이 없습니다.';
    return;
  }
  let oldLine, newLine;
  const fragment = document.createDocumentFragment();
  const lines = content.split(/\r?\n/);
  for (const [index, text] of lines.slice(0, 2500).entries()) {
    if (text === '') continue; // only the split after the final newline; diff context lines start with a space
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    const code = text[0];
    let number, oldNumber = '', newNumber = '';
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
    } else if (oldLine === undefined) {
      continue; // "diff --git", "index", "---", "+++" headers repeat what the title already says.
    } else {
      if (code === '-') { number = '−' + oldLine; oldNumber = oldLine++; }
      if (code === '+') { number = '+' + newLine; newNumber = newLine++; }
      if (code === ' ') { number = String(newLine); oldNumber = oldLine++; newNumber = newLine++; }
    }
    const line = document.createElement(number ? 'button' : 'div');
    line.className = 'patch-row' + (hunk ? ' hunk' : number && code === '+' ? ' add' : number && code === '-' ? ' remove' : '');
    const before = document.createElement('span');
    before.className = 'patch-number';
    before.textContent = oldNumber;
    const after = document.createElement('span');
    after.className = 'patch-number';
    after.textContent = newNumber;
    const body = document.createElement('span');
    body.className = 'patch-code';
    body.textContent = hunk ? '@@ ' + (hunk[3].trim() || '변경 구간 ' + hunk[2] + '행부터') : text;
    line.append(before, after, body);
    if (number) {
      line.type = 'button';
      line.setAttribute('aria-pressed', 'false');
      const side = code === '-' ? 'old' : 'new';
      const lineNumber = side === 'old' ? oldNumber : newNumber;
      line.dataset.noteKey = side + ':' + lineNumber;
      patch.rows.set(line.dataset.noteKey, line);
      const choice = { index, label: number + '  ' + text, side, line: lineNumber, text, row: line };
      patch.order.push(choice);
      // 클릭은 한 줄을 켜고 끄고, Shift+클릭은 마지막으로 누른 줄부터 이 줄까지를 모두 고른다.
      line.onclick = event => {
        const anchor = patch.order.findIndex(item => item.index === patch.anchor);
        const here = patch.order.indexOf(choice);
        if (event.shiftKey && anchor >= 0) {
          getSelection()?.removeAllRanges();
          for (const item of patch.order.slice(Math.min(anchor, here), Math.max(anchor, here) + 1)) patch.selected.set(item.index, item);
        } else if (patch.selected.has(index)) patch.selected.delete(index);
        else patch.selected.set(index, choice);
        patch.anchor = index;
        for (const item of patch.order) item.row.setAttribute('aria-pressed', String(patch.selected.has(item.index)));
        byId('attach-diff').disabled = !patch.selected.size;
        byId('add-review-note').disabled = !patch.selected.size;
        placePatchActions(patch, line);
        inspectPatchLine(patch, number, code);
      };
    }
    fragment.append(line);
  }
  if (lines.length > 2500) {
    const note = document.createElement('p');
    note.textContent = '처음 2,500줄을 표시합니다.';
    fragment.append(note);
  }
  area.append(fragment);
  renderInlineNotes(patch);
}

// 선택한 줄 옆에 뜨는 액션: 첨부·노트·선택 해제. 아래쪽 버튼과 같은 일을 하되 손이 덜 간다.
function placePatchActions(patch, row) {
  const bar = byId('patch-float');
  bar.hidden = !patch.selected.size;
  byId('patch-float-count').textContent = patch.selected.size + '줄';
  if (!patch.selected.size || !row) return;
  const area = byId('patch-lines');
  bar.style.top = Math.max(0, row.offsetTop - area.scrollTop + row.offsetHeight + 4) + 'px';
}
byId('patch-float-attach').onclick = () => { byId('attach-diff').click(); requestAnimationFrame(() => chosenPatch && placePatchActions(chosenPatch)); };
byId('patch-float-note').onclick = () => { byId('add-review-note').click(); requestAnimationFrame(() => chosenPatch && placePatchActions(chosenPatch)); };
byId('patch-float-clear').onclick = () => {
  const patch = chosenPatch;
  if (!patch) return;
  patch.selected.clear();
  for (const item of patch.order) item.row.setAttribute('aria-pressed', 'false');
  byId('attach-diff').disabled = byId('add-review-note').disabled = true;
  placePatchActions(patch);
};
byId('patch-lines').addEventListener('scroll', () => { if (chosenPatch) placePatchActions(chosenPatch, chosenPatch.order.find(item => item.index === chosenPatch.anchor)?.row); });

async function inspectPatchLine(patch, number, code) {
  const output = byId('line-attribution');
  const request = Symbol();
  patch.blameRequest = request;
  if (patch.kind !== 'unstaged' || code === '-') {
    output.textContent = '이 줄은 파일 커밋 이력에서 확인할 수 있습니다.';
    return;
  }
  output.textContent = '줄 이력 확인 중…';
  try {
    const entry = await api.gitLineBlame(patch.cwd, patch.name, Number(number));
    if (chosenPatch !== patch || patch.blameRequest !== request) return;
    output.textContent = '아직 커밋되지 않은 줄입니다.';
    if (entry) {
      const summary = [entry.hash, entry.author, new Date(entry.time * 1000).toLocaleDateString('ko-KR'), entry.subject].join(' · ');
      output.replaceChildren(button(summary, () => showCommitDetails(patch.cwd, entry.hash)));
    }
  } catch {
    if (chosenPatch === patch && patch.blameRequest === request) output.textContent = '이 줄의 커밋 정보가 없습니다.';
  }
}

byId('file-history').ontoggle = async () => {
  const patch = chosenPatch;
  if (!byId('file-history').open || !patch || patch.loadingHistory) return;
  const output = byId('file-commits');
  patch.loadingHistory = true;
  output.textContent = '파일 이력 확인 중…';
  try {
    const entries = await api.gitFileHistory(patch.cwd, patch.name);
    if (chosenPatch !== patch) return;
    output.textContent = entries.length ? '' : '이 파일의 커밋 이력이 없습니다.';
    for (const entry of entries) {
      const row = button('', () => showCommitDetails(patch.cwd, entry.hash));
      row.className = 'file-commit';
      const summary = document.createElement('strong');
      summary.textContent = entry.subject;
      const detail = document.createElement('small');
      detail.textContent = [entry.hash, entry.author, entry.date].join(' · ');
      row.append(summary, detail);
      output.append(row);
    }
  } catch {
    if (chosenPatch === patch) output.textContent = '파일 이력을 읽지 못했습니다.';
  } finally { patch.loadingHistory = false; }
};

// 선택한 명령 결과·diff 줄을 활성 터미널(에이전트 TUI 포함)에 붙여 넣는다. Enter는 보내지 않는다.
byId('attach-terminal-results').onclick = () => {
  const text = selectedText();
  if (!text) return;
  window.ptyBridge.pasteToActiveTerminal('터미널 명령 결과\n\n' + text + '\n\n요청: ', { label: '명령 결과' }).catch(report);
};

// diff에서 고른 줄의 범위(path:L10-L20)와 내용을 넣는다. 에이전트가 파일을 직접 열어 볼 수 있게 경로를 앞에 둔다.
function selectedDiffReference(patch) {
  const lines = [...patch.selected].sort((a, b) => a[0] - b[0]).map(([, line]) => line);
  const numbers = lines.filter(line => line.side === 'new').map(line => Number(line.line)).filter(Number.isFinite);
  const range = numbers.length ? ':L' + Math.min(...numbers) + (numbers.length > 1 ? '-L' + Math.max(...numbers) : '') : '';
  return { range: patch.name + range, excerpt: lines.map(line => line.label).join('\n') };
}

byId('attach-diff').onclick = () => {
  if (!chosenPatch?.selected.size) return;
  const { range, excerpt } = selectedDiffReference(chosenPatch);
  const kind = { staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[chosenPatch.kind];
  window.ptyBridge.pasteToActiveTerminal('검토 대상: ' + range + (kind ? ' (' + kind + ')' : '') + '\n```diff\n' + excerpt + '\n```\n\n검토 메모: ',
    { label: 'diff 줄 ' + chosenPatch.selected.size + '개' }).catch(report);
};

// The diff can move into an editor-area tab for a full-width read and back to the side panel.
let diffEditorTab = null;
function setDiffInEditor(open) {
  const review = byId('patch-review');
  const toggle = byId('expand-diff');
  if (open && !diffEditorTab) {
    const host = document.createElement('section');
    host.className = 'work-document diff-document';
    host.append(review);
    diffEditorTab = {
      diffEntry: chosenPatch && { cwd: chosenPatch.cwd, name: chosenPatch.name, kind: chosenPatch.kind },
      name: 'diff · ' + (chosenPatch?.name.split('/').at(-1) ?? '변경사항'), icon: 'branch', host, cwd: reviewCwd(),
      onClose: () => setDiffInEditor(false)
    };
    attachWorkAreaTab(diffEditorTab, workAreaFor());
    activateWorkAreaTab(diffEditorTab);
  } else if (!open && diffEditorTab) {
    const tab = diffEditorTab;
    diffEditorTab = null;
    byId('changes-view').append(review);
    if (tab.workArea) closeDocumentTab(tab);
  }
  document.body.classList.toggle('diff-in-editor', !!diffEditorTab);
  toggle.setAttribute('aria-pressed', String(!!diffEditorTab));
  toggle.title = toggle.ariaLabel = diffEditorTab ? 'diff를 검토 패널로 되돌리기' : '편집 영역에서 diff 크게 보기';
}
byId('expand-diff').onclick = () => setDiffInEditor(!diffEditorTab);
byId('refresh-git').onclick = () => refreshGit(true);
// 감시 중이면 30초마다(놓친 변경 대비), 감시할 수 없으면 5초마다 확인한다. 창이 안 보이면 건너뛴다.
let gitPollAt = 0;
setInterval(() => {
  if (document.hidden) return;
  const now = Date.now();
  if (now - gitPollAt < (gitWatching ? 30000 : 5000)) return;
  gitPollAt = now;
  refreshGit();
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshGit(); });
onWorkspacePanelFocus = () => {
  const task = focusedPanel.workArea?.current?.task;
  if (task && task !== selectedTask) {
    selectTaskFocus(task);
    tasksSidebar();
  }
  renderPlanner();
  if (reviewCwd() !== gitReviewCwd) resetGit();
  updateExportButtons();
  window.filesRootMaybeChanged?.();
};

// ── 빈 패널의 시작 화면: 터미널 퍼스트 빠른 실행 + 최근 작업 + (첫 실행이거나 문제가 있으면) 환경 점검 ──────────
function quickAction(icon, label, hint, action, primary = false) {
  const item = button('', action);
  item.className = 'welcome-action' + (primary ? ' primary' : '');
  const mark = typeof icon === 'string' ? document.createElement('span') : icon;
  if (typeof icon === 'string') setPanelIcon(mark, icon);
  const text = document.createElement('span');
  const strong = document.createElement('strong');
  strong.textContent = label;
  text.append(strong);
  if (hint) {
    const small = document.createElement('small');
    small.textContent = hint;
    text.append(small);
  }
  item.append(mark, text);
  return item;
}

function renderWelcome(area, { refresh = false, checklist = false } = {}) {
  if (!area?.empty || area.tabs.size) return;
  const card = document.createElement('section');
  card.className = 'welcome';
  const title = document.createElement('h2');
  title.textContent = tasks.length ? '이어서 작업하기' : 'Hermit 시작하기';
  const lead = document.createElement('p');
  lead.className = 'welcome-lead';
  lead.textContent = '작업마다 브랜치와 worktree를 만들고, 그 폴더의 터미널에서 Claude Code·Codex·Antigravity를 실행합니다. 변경은 오른쪽 검토 패널에서 확인합니다.';
  const actions = document.createElement('div');
  actions.className = 'welcome-actions';
  actions.append(
    quickAction('sparkles', '새 작업 세션', 'Ctrl+N · worktree + 에이전트', () => newTask(undefined, undefined, area), true),
    quickAction('terminal', '터미널 열기', 'Ctrl+T · 기본 셸', () => newShellTab(undefined, area)),
    quickAction('folder-plus', '프로젝트 폴더 추가', '사이드바에 고정', () => byId('add-workspace').click())
  );
  for (const provider of ['claude', 'codex', 'agy']) {
    actions.append(quickAction(agentMark(provider), agentName({ provider }), '이 패널에서 CLI 바로 열기', async () => {
      const cwd = actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
      return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
    }));
  }
  const layouts = Object.values(loadToolSettings(layoutKey));
  if (layouts.length) actions.append(quickAction('project', '저장된 배치 열기', layouts.length + '개', () => showWorkspaceLayouts()));
  card.append(title, lead, actions);
  const recent = [...tasks].filter(task => !sessionTabs.has(task.id))
    .sort((a, b) => (b.activeAt ?? b.createdAt ?? 0) - (a.activeAt ?? a.createdAt ?? 0)).slice(0, 6);
  if (recent.length) {
    const heading = document.createElement('h3');
    heading.textContent = '최근 작업';
    const list = document.createElement('ul');
    list.className = 'home-recent';
    for (const task of recent) {
      const item = document.createElement('li');
      const open = button('', () => openTaskSession(task, { area }));
      const name = document.createElement('span');
      name.className = 'home-recent-name';
      name.textContent = task.name;
      const where = document.createElement('span');
      where.className = 'home-recent-where';
      where.textContent = (task.worktree?.branch ?? '기본 체크아웃') + ' · ' + (task.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? task.cwd);
      const age = document.createElement('span');
      age.className = 'home-recent-age';
      age.textContent = timeAgo(task.activeAt ?? task.createdAt);
      open.append(agentMark(task.provider), name, where, age);
      item.append(open);
      list.append(item);
    }
    card.append(heading, list);
  }
  const checks = document.createElement('details');
  checks.className = 'welcome-checks';
  const summary = document.createElement('summary');
  summary.textContent = '환경 점검';
  const list = document.createElement('ul');
  list.className = 'onboarding-checks';
  const row = (label, state, detail) => {
    const item = document.createElement('li');
    item.dataset.state = state;
    const mark = document.createElement('span');
    mark.className = 'onboarding-mark';
    setPanelIcon(mark, { ok: 'check', todo: 'alert', wait: 'loader', off: 'minus' }[state]);
    const text = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = label;
    const small = document.createElement('small');
    small.textContent = detail;
    text.append(strong, small);
    item.append(mark, text);
    return item;
  };
  list.append(row('에이전트 CLI', 'wait', '확인하는 중…'));
  const recheck = button('다시 확인', () => renderWelcome(area, { refresh: true, checklist: true }));
  recheck.className = 'ghost';
  checks.append(summary, list, recheck);
  checks.open = checklist || !tasks.length;
  card.append(checks);
  area.empty.replaceChildren(card);
  const epoch = renderWelcome.epoch = (renderWelcome.epoch ?? 0) + 1;
  api.onboardingStatus(refresh).then(status => {
    if (epoch !== renderWelcome.epoch || !card.isConnected) return;
    list.replaceChildren(
      row('Claude Code', !status.claude.installed ? 'todo' : status.claude.loggedIn === false ? 'todo' : 'ok',
        !status.claude.installed ? '설치하면 Claude Code로 작업할 수 있습니다: npm install -g @anthropic-ai/claude-code'
          : status.claude.loggedIn === false ? '로그인이 필요합니다. 터미널에서 claude를 실행해 로그인하세요.' : status.claude.version),
      row('Codex CLI', status.codex.installed ? 'ok' : 'todo', status.codex.installed ? status.codex.version : '설치하면 Codex로 작업할 수 있습니다: npm install -g @openai/codex'),
      row('GitHub CLI', !status.github.installed ? 'off' : status.github.loggedIn ? 'ok' : 'todo',
        !status.github.installed ? '선택: 설치하면 PR 만들기와 PR 피드백을 쓸 수 있습니다' : status.github.loggedIn ? (status.github.user ? status.github.user + ' 로그인됨' : '로그인됨') : '터미널에서 gh auth login으로 로그인하세요')
    );
    // 쓸 수 있는 에이전트 CLI가 하나도 없으면 점검 목록을 펼쳐 둔다.
    if (!status.codex.installed && !status.claude.installed) checks.open = true;
  }, () => { if (epoch === renderWelcome.epoch) list.replaceChildren(row('에이전트 CLI', 'todo', '상태를 확인하지 못했습니다')); });
}
window.renderWelcome = renderWelcome;

function resetTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const time = new Date(seconds * 1000);
  if (Number.isNaN(time.getTime())) return '';
  return ' · ' + time.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 초기화';
}

// state: undefined = data arrived, 'missing' = Codex CLI not found, 'failed' = query error.
let codexLimitDetail = 'Codex 한도를 조회하면 표시됩니다.';
let codexTokens;
const usageLedgerKey = 'agent-observed-usage-v1';
let usageLedger;
try { usageLedger = JSON.parse(localStorage.getItem(usageLedgerKey) ?? '{}'); } catch { usageLedger = {}; }
if (!usageLedger || typeof usageLedger !== 'object') usageLedger = {};
usageLedger.days ??= {};
usageLedger.codex ??= {};
usageLedger.claude ??= {};

function usageDay(time = Date.now()) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function recordUsage(provider, total, cached) {
  if (!Number.isFinite(total) || total < 0) return;
  const day = usageLedger.days[usageDay()] ??= {};
  const bucket = day[provider] ??= { total: 0, cached: 0, samples: 0 };
  bucket.total += total;
  bucket.cached += Number.isFinite(cached) ? Math.max(0, cached) : 0;
  bucket.samples++;
  const cutoff = usageDay(Date.now() - 35 * 86400000);
  for (const key of Object.keys(usageLedger.days)) if (key < cutoff) delete usageLedger.days[key];
  for (const records of [usageLedger.codex, usageLedger.claude]) {
    for (const [key, entry] of Object.entries(records)) if (entry.day < cutoff) delete records[key];
  }
  localStorage.setItem(usageLedgerKey, JSON.stringify(usageLedger));
  if (byId('agent-usage-dialog').open) renderUsageTotals();
}

function renderUsageTotals() {
  const days = Number(byId('usage-period').value);
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - days + 1);
  const entries = Object.entries(usageLedger.days).filter(([day]) => day >= usageDay(cutoffDate));
  byId('usage-totals').textContent = ['codex', 'claude'].map(provider => {
    const totals = entries.reduce((sum, [, day]) => {
      sum.total += day[provider]?.total ?? 0;
      sum.cached += day[provider]?.cached ?? 0;
      sum.samples += day[provider]?.samples ?? 0;
      return sum;
    }, { total: 0, cached: 0, samples: 0 });
    const name = agentName({ provider });
    return !totals.samples ? `${name} · 관측 기록 없음` :
      `${name} · ${totals.total.toLocaleString('ko-KR')} 토큰 · 캐시 ${totals.cached.toLocaleString('ko-KR')}`;
  }).join('\n');
}

function renderCodexUsageDetail() {
  const tokens = codexTokens && `최근 관측 요청 · ${codexTokens.task} · ${codexTokens.total.toLocaleString('ko-KR')} 토큰` +
    (Number.isFinite(codexTokens.cached) ? ` · 캐시 ${codexTokens.cached.toLocaleString('ko-KR')}` : '');
  byId('codex-usage-detail').textContent = [codexLimitDetail, tokens || '아직 받은 요청별 토큰 정보가 없습니다.'].join('\n');
}

function showCodexUsage(data, state) {
  const bucket = data?.rateLimitsByLimitId?.codex ?? data?.rateLimits;
  const windows = [bucket?.primary, bucket?.secondary].filter(window => Number.isFinite(window?.usedPercent));
  const labels = windows.map(window => {
    const hours = window.windowDurationMins / 60;
    return (hours === 168 ? '7일 ' : Number.isFinite(hours) ? hours + '시간 ' : '') +
      Math.round(window.usedPercent) + '% 사용' + resetTime(window.resetsAt);
  });
  const output = byId('codex-usage');
  // Orca's status bar: what is left in each window and how long until it resets.
  output.textContent = windows.length ? windows.map(entry => remainingLabel(entry.usedPercent, entry.resetsAt)).join(' · ')
    : state === 'missing' ? 'CLI 없음' : state === 'failed' ? '조회 실패' : '한도 정보 없음';
  output.title = windows.length ? labels.join(' / ') : state === 'missing' ? 'Codex CLI를 찾지 못했습니다.'
    : state === 'failed' ? 'Codex 한도를 조회하지 못했습니다. 새로 고침으로 다시 시도하세요.' : 'Codex가 한도 정보를 보내지 않았습니다.';
  updateUsageMeter('codex-meter', windows[0]?.usedPercent);
  codexLimitDetail = output.title + (windows.length ? '\n갱신 ' + new Date().toLocaleString('ko-KR') : '');
  renderCodexUsageDetail();
}

function untilReset(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const minutes = Math.max(0, Math.round((seconds * 1000 - Date.now()) / 60000));
  if (minutes >= 1440) return Math.floor(minutes / 1440) + 'd ' + Math.floor(minutes % 1440 / 60) + 'h';
  if (minutes >= 60) return Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm';
  return minutes + 'm';
}

function remainingLabel(usedPercent, resetsAt) {
  return [Math.max(0, Math.round(100 - usedPercent)) + '%', untilReset(resetsAt)].filter(Boolean).join(' ');
}

// The meter shows what is left (full = plenty), like Orca.
function updateUsageMeter(id, usedPercent) {
  const meter = byId(id);
  meter.hidden = !Number.isFinite(usedPercent);
  if (!meter.hidden) meter.value = Math.min(100, Math.max(0, 100 - usedPercent));
}

async function refreshCodexUsage() {
  const button = byId('refresh-codex-usage');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const data = await api.codexUsage();
    showCodexUsage(data, data === null ? 'missing' : undefined);
  } catch { showCodexUsage(null, 'failed'); }
  finally { button.disabled = false; }
}

let claudeLimit;
let claudeTokens;
function updateClaudeUsage({ limit, tokens, turnId }, task) {
  if (limit) claudeLimit = limit;
  // Cache reads re-use earlier context and dwarf the new work, so they are reported apart.
  if (tokens) claudeTokens = {
    used: (tokens.input_tokens ?? 0) + (tokens.output_tokens ?? 0) + (tokens.cache_creation_input_tokens ?? 0),
    cached: tokens.cache_read_input_tokens ?? 0,
    task: task?.name
  };
  if (tokens && turnId && task && !usageLedger.claude['turn-' + turnId]) {
    usageLedger.claude['turn-' + turnId] = { day: usageDay() };
    recordUsage('claude', claudeTokens.used + claudeTokens.cached, claudeTokens.cached);
    window.observability?.recordClaudeUsage?.(tokens, turnId, task);
  }
  const label = [];
  if (Number.isFinite(claudeLimit?.utilization)) {
    label.push(Math.round(claudeLimit.utilization * 100) + '% 사용' + resetTime(claudeLimit.resetsAt));
  } else if (claudeLimit?.status === 'rejected') {
    label.push('한도 도달' + resetTime(claudeLimit.resetsAt));
  } else if (claudeLimit?.status === 'allowed_warning') {
    label.push('한도 임박' + resetTime(claudeLimit.resetsAt));
  }
  if (claudeTokens) label.push('최근 요청 · ' + (claudeTokens.task ? claudeTokens.task + ' · ' : '') + claudeTokens.used.toLocaleString('ko-KR') + ' 토큰' +
    (claudeTokens.cached ? ' (캐시 재사용 ' + claudeTokens.cached.toLocaleString('ko-KR') + ' 별도)' : ''));
  byId('claude-usage').textContent = label.length ? (Number.isFinite(claudeLimit?.utilization)
    ? remainingLabel(claudeLimit.utilization * 100, claudeLimit.resetsAt) : label[0]) : '–';
  byId('claude-usage').title = label.join(' / ');
  updateUsageMeter('claude-meter', claudeLimit?.utilization * 100);
  byId('claude-usage-detail').textContent = (label.join('\n') || '아직 받은 한도 정보가 없습니다.') + '\n갱신 ' + new Date().toLocaleString('ko-KR');
}

byId('open-agent-usage').onclick = () => { renderUsageTotals(); byId('agent-usage-dialog').showModal(); };
byId('usage-period').onchange = renderUsageTotals;
for (const trigger of document.querySelectorAll('#agent-usage .usage-segment')) trigger.onclick = byId('open-agent-usage').onclick;
byId('refresh-usage-detail').onclick = refreshCodexUsage;
renderCodexUsageDetail();
byId('claude-usage-detail').textContent = 'Claude 응답에서 한도 또는 토큰 정보를 받으면 표시됩니다.';
byId('refresh-codex-usage').onclick = refreshCodexUsage;
setPanelIcon(byId('refresh-codex-usage'), 'refresh');
setPanelIcon(byId('sleep-icon'), 'power');
setPanelIcon(byId('resource-icon'), 'resource');

function showSleepState(state) {
  const label = byId('sleep-label');
  label.textContent = state.mode === 'off' ? '절전 허용'
    : state.active ? '절전 방지 중' : '터미널 대기';
  byId('sleep-button').dataset.active = String(state.active);
  for (const option of byId('sleep-menu').querySelectorAll('[data-sleep]')) {
    option.setAttribute('aria-pressed', String(option.dataset.sleep === state.mode));
  }
}

api.onSleepState(showSleepState);
async function setSleepMode(mode) {
  const state = await api.sleepMode(mode);
  showSleepState(state);
  localStorage.setItem('workbench-sleep-mode', mode);
}
for (const option of byId('sleep-menu').querySelectorAll('[data-sleep]')) {
  option.onclick = () => {
    byId('sleep-menu').hidePopover();
    setSleepMode(option.dataset.sleep).catch(report);
  };
}
const sleepPreference = localStorage.getItem('workbench-sleep-mode');
setSleepMode(['always', 'terminal'].includes(sleepPreference) ? sleepPreference : 'off').catch(report);

// Codex 남은 한도: 시작하고 잠시 뒤 한 번, 그 뒤로 창이 보일 때 15분마다 조회한다. 갱신 알림도 받는다.
api.onCodexRateLimits(params => showCodexUsage(params));
setTimeout(() => { if (!document.hidden) refreshCodexUsage(); }, 15000);
setInterval(() => { if (!document.hidden) refreshCodexUsage(); }, 15 * 60 * 1000);

tasksSidebar();
document.addEventListener('DOMContentLoaded', () => restoreWorkbenchLayout().catch(report).finally(() => {
  const last = tasks.find(task => task.id === localStorage.getItem('agent-last-task'));
  if (last) selectTaskFocus(last);
  renderPlanner();
  resetGit();
  for (const leaf of panelTree.querySelectorAll('.workspace-panel')) if (!leaf.workArea.tabs.size) renderWelcome(leaf.workArea);
}), { once: true });
