// 작업(task)과 작업 세션: 작업 하나는 터미널 탭 하나다. 그 탭은 작업 폴더(보통 worktree)에서 고른 에이전트 CLI
// (Codex·Claude Code·Antigravity) 또는 셸을 실행한다. 채팅 UI는 없고, 모든 에이전트는 터미널(TUI)에서 쓴다.
// 대화를 이어 갈 수 있게 Claude는 작업마다 세션 ID(task.sessionId)를, Codex는 thread ID(task.threadId)를 기억한다.
const taskKey = 'agent-workbench-tasks-v1';
// 지운 새 작업 세션의 worktree 기본값
localStorage.removeItem('agent-task-worktree');
let tasks;
try { tasks = JSON.parse(localStorage.getItem(taskKey) ?? '[]'); } catch { tasks = []; }
if (!Array.isArray(tasks)) tasks = [];
// 예전 채팅 작업의 필드(items·approvals·queue·draft·handoffSchedule 등)는 읽지 않고 그대로 둔다(지우지 않는다).
tasks = tasks.filter(task => task && typeof task.id === 'string' && typeof task.cwd === 'string');
const runtimes = new Map();
const openTasksKey = 'agent-open-tasks';
let openTasks;
try { openTasks = new Set(JSON.parse(localStorage.getItem(openTasksKey) ?? '[]')); }
catch { openTasks = new Set(); }
const closedTasksKey = 'agent-closed-tasks';
let closedTasks;
try { closedTasks = new Set(JSON.parse(localStorage.getItem(closedTasksKey) ?? '[]')); }
catch { closedTasks = new Set(); }
const foldedProjectsKey = 'hermit-folded-spaces-v1';
let foldedProjects;
try { foldedProjects = new Set(JSON.parse(localStorage.getItem(foldedProjectsKey) ?? '[]')); }
catch { foldedProjects = new Set(); }
const projectFolds = foldedProjects;
function saveFoldedProjects() {
  try { localStorage.setItem(foldedProjectsKey, JSON.stringify([...projectFolds])); } catch {}
}
const projectFoldersKey = 'agent-project-folders';
let projectFolders;
try { projectFolders = new Set(JSON.parse(localStorage.getItem(projectFoldersKey) ?? '[]')); }
catch { projectFolders = new Set(); }
const removedProjectsKey = 'agent-removed-projects';
let removedProjects;
try { removedProjects = new Set(JSON.parse(localStorage.getItem(removedProjectsKey) ?? '[]')); }
catch { removedProjects = new Set(); }
// 지금 도는 실행(main 실행 기록의 run-update). 왼쪽 목록·작업 상태가 함께 읽는다. 끝난 실행은 뺀다.
const liveRuns = new Map();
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
let chosenPatch;
// 변경 목록: 마지막으로 가운데 diff 탭으로 연 파일(목록의 선택 표시), 접은 묶음.
let openedChange;
const collapsedChangeGroups = new Set();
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
  return task?.provider === 'shell' ? '셸' : hermitAgents.name(task?.provider) || 'Codex';
}
// 폴더 경로의 마지막 이름(프로젝트 이름으로 쓴다).
function projectNameOf(folder) { return folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder; }
function agentShortName(provider) {
  return provider === 'shell' ? '셸' : hermitAgents.short(provider) || 'Codex';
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

// 작은 패널에서 파일 목록과 패치를 동시에 압축하지 않는다.
{
  const view = byId('changes-view'), patch = byId('patch-review'), toggle = byId('changes-switch');
  const select = name => {
    view.dataset.body = name;
    [...toggle.children].forEach((button, i) => button.setAttribute('aria-pressed', String((i === 0) === (name === 'list'))));
  };
  toggle.firstElementChild.onclick = () => select('list');
  toggle.lastElementChild.onclick = () => select('diff');
  const commitBox = byId('commit-box');
  const setCompact = compact => {
    toggle.hidden = !compact;
    view.classList.toggle('compact-changes', compact);
  };
  const fit = () => {
    if (patch.hidden) { setCompact(false); return; }
    const reserved = [...view.children].filter(el => ![toggle,patch,byId('changes-list')].includes(el))
      .reduce((sum, el) => sum + el.offsetHeight, 0);
    if (view.clientHeight - reserved < 350) { setCompact(true); return; }
    // 350px는 어림값이라 글꼴 크기에 따라 넘칠 수 있다(CI 1024×620에서 커밋 상자가 상태줄 아래로 11px 밀렸다).
    // 목록·패치를 함께 둔 모양을 실제로 놓아 보고, 커밋 상자가 보기 밖으로 밀리면 좁은 모드로 바꾼다.
    setCompact(false);
    setCompact(commitBox.getBoundingClientRect().bottom > view.getBoundingClientRect().bottom + 0.5);
  };
  const observer = new ResizeObserver(fit);
  observer.observe(view);
  observer.observe(commitBox);
  new MutationObserver(() => { select('diff'); fit(); }).observe(patch, {attributes:true, attributeFilter:['hidden']});
  byId('changes-list').addEventListener('click', event => {
    if (event.target.closest('.diff-preview')) select('diff');
  });
  select('diff');
}

function setReview(mode, manual = true) {
  const panel = byId('results-panel');
  panel.dataset.review = mode;
  // '활동'은 '실행' 탭 안의 하위 화면이라 그때도 '실행' 탭이 눌린 것으로 보인다(dock-rail.mjs dockTabFor).
  const tabMode = mode === 'activity' ? 'execution' : mode;
  for (const button of panel.querySelectorAll('.review-tabs button')) {
    button.setAttribute('aria-pressed', String(button.id === 'review-' + tabMode));
  }
  if (manual && mode !== 'planner') localStorage.setItem('hermit-review-tab', mode);
  if (mode === 'results') renderResults();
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

// 트레이 툴팁·메뉴에 보여 줄 작업 수(작업 중·입력 대기)와, 유휴 자동 업데이트를 미룰 일(busy). 상태가 바뀔 때 잠깐 모아서 보낸다.
// 작업 세션만 세면 프로필로 연 에이전트·셸 명령·파이프라인이 빠져, 그것들이 도는 중에도 업데이트가 앱을 다시 시작할 수 있었다.
// 그래서 왼쪽 목록과 같은 터미널 모델(열린 터미널 전체)로 센다(terminal-model.mjs의 activityCounts).
let trayTimer = 0;
let lastTray = '';
function scheduleTrayState() {
  if (trayTimer) return;
  trayTimer = setTimeout(() => {
    trayTimer = 0;
    const model = window.hermitTerminalModel;
    if (!model?.activityCounts) return;
    const value = model.activityCounts(terminalItems(), window.hermitOrchestrator?.getRuns?.() ?? []);
    const key = JSON.stringify(value);
    if (key !== lastTray) { lastTray = key; api.setTrayState(value).catch(() => {}); }
  }, 300);
}

function markTaskSeen(task) {
  if (!task || !runtimes.has(task.id)) return;
  const state = runtime(task);
  if (!state.unreadDone) return;
  state.unreadDone = false;
  clearTimeout(state.seenTimer);
  state.seenTimer = 0;
  if (state.pane?.runId) seeRun(state.pane.runId);
  updateTaskStatus(task);
}

// 실행의 결과를 봤다: main 기록과 왼쪽 목록의 복사본을 함께 바꾼다.
function seeRun(runId) {
  const run = liveRuns.get(runId);
  api.runSeen(runId).catch(() => {});
  if (run?.unseen) { run.unseen = false; scheduleSidebarRuns(); }
}
let sidebarRunsTimer = 0;
function scheduleSidebarRuns() {
  if (sidebarRunsTimer) return;
  sidebarRunsTimer = setTimeout(() => { sidebarRunsTimer = 0; tasksSidebar(); }, 150);
}
function trackRun(run) {
  // T02: 훅이 먼저 와 연 임시 실행이 실제 실행 ID로 바뀌었다(previousId). 옛 ID 항목을 지운다.
  if (run.previousId) liveRuns.delete(run.previousId);
  if (run.status === 'ended' || !run.paneId || !panes.has(run.paneId)) liveRuns.delete(run.id);
  else liveRuns.set(run.id, run);
  const target = window.hermitReviewPin?.getPane?.() ?? currentPane();
  if (target && target.id === run.paneId && byId('commands')?.querySelector('.agent-result-summary')) {
    renderAgentSummary(target, byId('commands'));
  }
  scheduleSidebarRuns();
}

function scheduleMarkTaskSeen(task) {
  if (!task || !runtimes.has(task.id)) return;
  const state = runtime(task);
  if (!state.unreadDone || state.seenTimer) return;
  state.seenTimer = setTimeout(() => {
    state.seenTimer = 0;
    const tab = sessionTabs.get(task.id);
    if (!document.hidden && tab?.workArea?.current === tab) markTaskSeen(task);
  }, 1000);
}

function updateTaskStatus(task) {
  scheduleTrayState();
  const tab = sessionTabs.get(task.id);
  if (tab?.workArea) renderWorkArea(tab.workArea);
  // 왼쪽 터미널 목록은 터미널 모델로 다시 그린다(같은 순간에 여러 번 와도 한 번).
  scheduleSidebarRuns();
  window.scheduleAgentsBoard?.();
}

// One glyph vocabulary everywhere (Orca's state indicators): working, waiting on you, done, failed.
function taskState(state) {
  // 끝난 프로세스는 늦게 남은 훅 신호보다 종료가 앞선다(terminal-model.mjs의 classify와 같은 순서).
  if (state.pane?.exited && state.pane.exitCode) return 'failed';
  const live = !state.pane?.exited;
  if (live && state.tuiState === 'waiting') return 'waiting';
  if (live && state.tuiState === 'working') return 'working';
  if (state.tuiState === 'done') return 'done';
  // 훅이 알린 실패(agent-hooks.cjs의 agy-error·agy-quota). 기본 agy 훅 묶음에는 아직 등록되지 않았지만,
  // 이 이벤트가 오면 프로세스가 끝나지 않아도 실패로 보인다.
  if (state.tuiState === 'failed') return 'failed';
  if (state.pane?.exited && state.pane.exitCode) return 'failed';
  // 턴 신호가 없는 CLI(훅 없는 agy·사용자 정의 CLI)는 실행 중으로만 보인다.
  if (state.pane?.runId && liveRuns.get(state.pane.runId)?.status === 'running') return 'running';
  return 'idle';
}
const stateTitles = {
  working: '작업 중',
  waiting: '확인 필요',
  question: '질문 대기',
  approval: '승인 대기',
  confirm: '확인 필요',
  done: '완료',
  failed: '실패',
  running: 'CLI 실행 중',
  exited: '종료됨',
  idle: ''
};

// 공용 상태 아이콘(B1·B7 glyphs.mjs)을 12px 상자에 그린다.
// state는 모델 상태(waiting 등), displayKind는 B1 세부 아이콘(question/approval/confirm/exited).
function stateGlyph(kind, displayKind = kind) {
  const visual = displayKind || kind;
  const glyph = document.createElement('span');
  glyph.className = 'state-glyph';
  glyph.dataset.state = kind;
  glyph.dataset.displayState = visual;
  if (visual !== 'idle') {
    if (window.hermitGlyphs?.stateIconSvg) {
      glyph.append(window.hermitGlyphs.stateIconSvg(visual, { size: 12 }));
    } else if (kind === 'waiting' || visual === 'question' || visual === 'approval' || visual === 'confirm') {
      setPanelIcon(glyph, 'question');
    }
  }
  const title = window.hermitGlyphs?.stateDisplayLabel ? window.hermitGlyphs.stateDisplayLabel(visual) : (stateTitles[visual] ?? stateTitles[kind] ?? '');
  glyph.title = title;
  glyph.setAttribute('aria-label', title);
  glyph.hidden = visual === 'idle';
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
  const hook = { working: '작업 중', waiting: '입력 대기', done: '완료', failed: '실패' }[state.tuiState];
  if (hook) return hook;
  if (state.prFeedback) return 'PR 피드백';
  if (state.pane?.exited) return '종료됨';
  if (state.pane?.runId && liveRuns.get(state.pane.runId)?.status === 'running') return 'CLI 실행 중';
  return '';
}

// 실행이 속한 프로젝트: 작업이면 그 작업의 프로젝트, 아니면 실행 폴더를 품는 가장 깊은 프로젝트 폴더(없으면 실행 폴더 자체).
function taskProjectFolder(task) {
  return task.worktree?.root ?? task.handoffRoot ?? task.cwd;
}
// 셸이 알린 폴더(run.cwd)는 8.3 짧은 이름처럼 프로젝트 폴더와 다른 모양일 수 있어, 패널을 연 폴더로도 찾아본다.
function runProjectFolder(run, folders) {
  const places = [run.cwd, panes.get(run.paneId)?.cwd].filter(Boolean);
  for (const place of places) {
    const key = projectKey(place);
    let best = null;
    for (const folder of folders) {
      const candidate = projectKey(folder);
      if ((key === candidate || key.startsWith(candidate + '\\')) && (!best || candidate.length > projectKey(best).length)) best = folder;
    }
    if (best) return best;
  }
  return places[0] ?? '';
}
function runTask(run) {
  return panes.get(run.paneId)?.tab.task ?? null;
}
function runName(run) {
  return runTask(run)?.name ?? run.label ?? '셸';
}

// 실행의 터미널로 간다(작업 영역 탭이든 스크래치든). 결과를 본 것으로 표시한다.
function goToRun(run) {
  const pane = panes.get(run.paneId);
  if (!pane) { toast('이 실행의 터미널이 이미 닫혔습니다.', { kind: 'warn' }); return; }
  goToTerminal({ pane, tab: pane.tab, task: pane.tab.task ?? null });
}

// ── 터미널 목록(왼쪽 패널, 설계 §3.1·§3.2) ─────────────────────────────────
// 한 줄 = 지금 열린 터미널(패널) 하나. 상태 규칙은 renderer/core/terminal-model.mjs 하나를 쓴다.
// 작업(task)은 터미널에 붙는 정보다. 닫은 작업은 `기록` 보기에 있다.

// 터미널 폴더의 저장소 뿌리·브랜치(.git/HEAD만 읽는다). 15초 동안 다시 쓰고, 바뀌면 목록을 다시 그린다.
const gitHeads = new Map();
function gitHeadFor(cwd) {
  if (!cwd) return null;
  const key = projectKey(cwd);
  let cached = gitHeads.get(key);
  if (!cached || (!cached.pending && Date.now() - cached.at > 15000)) {
    const entry = { value: cached?.value ?? null, at: Date.now(), pending: true };
    gitHeads.set(key, entry);
    api.gitHead(cwd).then(value => {
      const changed = JSON.stringify(value ?? null) !== JSON.stringify(entry.value);
      entry.value = value ?? null;
      entry.pending = false;
      entry.at = Date.now();
      if (changed) scheduleSidebarRuns();
    }).catch(() => { entry.pending = false; });
    cached = entry;
  }
  return cached.value;
}
api.onGitChanged?.(root => {
  const key = projectKey(String(root ?? ''));
  for (const [cwd, entry] of gitHeads) if (cwd === key || cwd.startsWith(key + '\\')) entry.at = 0;
  scheduleSidebarRuns();
});

// 터미널 폴더의 프로젝트: 등록한 프로젝트 폴더 중 가장 깊은 것 → 저장소 뿌리 → 그 폴더.
function folderProject(cwd, head) {
  const key = projectKey(cwd);
  let best = null;
  for (const folder of projectFolders) {
    const candidate = projectKey(folder);
    if ((key === candidate || key.startsWith(candidate + '\\')) && (!best || candidate.length > projectKey(best).length)) best = folder;
  }
  return best ?? head?.root ?? cwd;
}

// 위치: 작업 영역의 몇 번째 패널인지, 스크래치인지.
function terminalLocation(tab) {
  if (!tab?.workArea) return '스크래치';
  const index = [...panelTree.querySelectorAll('.workspace-panel')].indexOf(tab.workArea.panel);
  return index >= 0 ? '패널 ' + (index + 1) : '숨긴 패널';
}

// 지금 이 터미널에서 도는 에이전트. 직접 친 CLI(prompt.ps1의 started)가 앞서고, 끝났으면 셸이다.
function paneAgent(pane) {
  if (pane.agentState === 'started') return pane.agentName ?? (isAgentLauncher(pane.launcher) ? pane.launcher : 'custom');
  if (pane.agentState === 'returned' || pane.agentState === 'missing') return 'shell';
  if (hermitAgents.isAgent(pane.launcher)) return pane.launcher;
  if (pane.launcher === 'custom' && pane.runId && liveRuns.has(pane.runId)) return 'custom';
  return 'shell';
}

// 열린 터미널 전부를 모델 값으로. 아직 시작하지 않은 작업 탭(배치 복원 뒤 처음 볼 때 연다)도 한 줄로 넣는다.
function terminalItems() {
  const model = window.hermitTerminalModel;
  if (!model) return [];
  const items = [];
  for (const pane of panes.values()) {
    const item = paneItem(pane);
    if (item) items.push(item);
  }
  for (const [taskId, tab] of sessionTabs) {
    if (tab.activePane || tab.panes?.length || !tab.workArea) continue;
    const task = tab.task ?? tasks.find(item => item.id === taskId);
    if (!task) continue;
    const projectFolder = taskProjectFolder(task);
    items.push({
      id: 'task:' + task.id, pane: null, tab, task, cwd: task.cwd, agent: task.provider || 'shell',
      project: projectNameOf(projectFolder), projectFolder, branch: task.worktree?.branch ?? '',
      location: terminalLocation(tab), name: task.name,
      state: 'idle', text: '열지 않음', since: task.activeAt ?? task.createdAt ?? null, timeKind: 'activity', signalAt: 0
    });
  }
  items.push(...chatItems());
  const distinguished = model.distinguish(items);
  return window.hermitSidebarModel?.markDuplicateRowNames
    ? window.hermitSidebarModel.markDuplicateRowNames(distinguished, model.agentLabel)
    : distinguished;
}

// B10: 채팅 UI 탭도 같은 항목(작업 중·승인 대기·완료·실패)으로 넣어 응답 필요·현황판·분할 지도가 함께 읽는다.
// 패인이 없으므로(pane: null) 키 보내기·중단 같은 터미널 동작은 붙지 않는다. 사이드바 줄은 chatSidebarRow가 그린다.
const chatStateTexts = { working: '작업 중', waiting: '승인 대기', done: '완료', failed: '실패', idle: '대기' };
function chatItems() {
  const out = [];
  for (const ctl of window.hermitAgentChat?.activeChats?.values?.() ?? []) {
    const tab = ctl.tab;
    if (!tab?.workArea) continue;
    const status = ctl.status?.() ?? { state: 'idle' };
    const info = ctl.getState?.() ?? {};
    const cwd = info.cwd || tab.cwd || '';
    const head = cwd ? gitHeadFor(cwd) : null;
    const projectFolder = cwd ? folderProject(cwd, head) : '';
    out.push({
      id: 'chat:' + ctl.chatId, isChat: true, pane: null, tab, task: null, cwd,
      agent: info.provider || tab.provider || 'custom',
      project: projectFolder ? projectNameOf(projectFolder) : '', projectFolder,
      branch: info.branch || head?.branch || '', location: terminalLocation(tab), name: tab.name || '',
      state: status.state, waitKind: status.waitKind ?? null, text: chatStateTexts[status.state] ?? '',
      since: status.since ?? null, timeKind: status.state === 'working' || status.state === 'waiting' ? 'elapsed' : 'activity',
      waitingSince: status.state === 'waiting' ? status.since ?? null : null,
      unseen: Boolean(status.unseen), signalAt: status.since ?? 0
    });
  }
  return out;
}
function chatItemFor(tab) {
  return chatItems().find(item => item.tab === tab) ?? null;
}

// 터미널 하나를 모델 값으로(왼쪽 목록·탭 기호·세션 현황이 같은 상태를 읽는다).
const isScreenBusyAgent = agent => agent === 'claude' || agent === 'codex';
function paneItem(pane) {
  const model = window.hermitTerminalModel;
  const tab = pane?.tab;
  if (!model || !tab) return null;
  const task = tab.task ?? null;
  const state = task ? runtime(task) : null;
  const run = pane.runId ? liveRuns.get(pane.runId) : null;
  const cwd = pane.promptDirectory || pane.cwd || task?.cwd || '';
  const head = gitHeadFor(cwd);
  const projectFolder = task ? taskProjectFolder(task) : folderProject(cwd, head);
  const hookTui = (task ? state.tuiState : pane.hookState) ?? pane.detectedState;
  // B13: 훅이 '완료'를 먼저 보냈어도 화면 바닥에 'esc to interrupt'가 보이면 아직 턴이 도는 중이다(Codex 실측).
  const tui = pane.screenBusy && (hookTui === 'done' || hookTui == null) && isScreenBusyAgent(paneAgent(pane)) ? 'working' : hookTui;
  const waitKind = tui === 'waiting'
    ? (pane.detectedWaitKind ?? (paneAgent(pane) === 'claude' ? run?.waitKind : null) ?? 'waiting')
    : null;
  const waitingSince = tui === 'waiting'
    ? (pane.detectedWaitingSince ?? run?.waitingSince ?? run?.lastEventAt ?? null)
    : null;
  // T06: 받은 인계의 상태(상단·좌측·현황·알림이 같은 규칙으로 읽는다).
  const status = window.hermitHandoffStatus;
  const delivery = task && status ? status.latestReceived(window.hermitDeliveries?.list() ?? [], task.id) : null;
  const handoff = delivery ? status.handoffView(delivery, pane.failure ?? null) : null;
  const raw = {
    id: pane.id, pane, tab, task, cwd,
    agent: paneAgent(pane),
    tui,
    waitKind,
    waitingSince,
    detectedSummary: pane.detectedSummary || run?.waitDetail || run?.detail || '',
    runStatus: run?.status,
    evidenceSource: (task ? state?.tuiState : pane.hookState) ? 'hook' : (pane.detectedState ? 'screen' : (run?.status === 'running' ? 'process' : 'none')),
    confidence: (task ? state?.tuiState : pane.hookState) ? 'authoritative' : (pane.detectedState ? 'inferred' : (run?.status === 'running' ? 'observed' : 'unknown')),
    providerCaps: window.hermitSessionState?.getProviderCapabilities?.(paneAgent(pane)) ?? null,
    failure: pane.failure ?? null,
    handoff,
    handoffFailed: !!handoff && status.handoffBlocksState(handoff, delivery, run?.startedAt),
    unseen: task ? !!state.unreadDone : !!run?.unseen,
    exited: !!pane.exited, exitCode: pane.exitCode,
    commandRunning: pane.commandRunning ?? null,
    lastResult: pane.lastResult ?? null,
    interrupted: Boolean(pane.screenInterrupted),
    backgroundTasks: pane.screenBackground ?? 0,
    shellStartPending: Boolean(pane.shellStartPending && !pane.shellReady),
    shellReady: Boolean(pane.shellReady),
    shellStartElapsedMs: pane.shellStartElapsedMs ?? 0,
    atPrompt: Boolean(pane.atPrompt),
    noProfile: Boolean(pane.noProfile),
    turnStartedAt: run?.turnStartedAt ?? state?.workingSince ?? null,
    startedAt: run?.startedAt ?? pane.shellStartAt ?? null,
    lastActivityAt: Math.max(run?.lastEventAt ?? 0, pane.lastResult?.at ?? 0, task?.activeAt ?? 0) || null,
    project: projectNameOf(projectFolder), projectFolder,
    branch: task?.worktree?.branch ?? head?.branch ?? '',
    location: terminalLocation(tab),
    name: task?.name ?? tab.name ?? '',
    customName: tab.customName ?? '',
    terminalTitle: tab.terminalTitle ?? ''
  };
  const view = model.classify(raw);
  if (pane.agentState === 'missing' && task?.handoffGroup) view.state = 'failed';
  const session = window.hermitSessions?.get?.(pane.id) ?? null;
  return { ...raw, ...view, session, signalAt: run?.lastEventAt ?? pane.commandRunning?.at ?? pane.lastResult?.at ?? 0 };
}

// 목록에서 고르기: 그 터미널의 패널·탭을 앞으로, 터미널에 포커스. 확인하지 않은 완료·실패는 본 것으로.
function goToTerminal(item) {
  const { pane, tab, task } = item;
  if (!pane) {
    if (tab?.workArea) activateWorkAreaTab(tab);
    return;
  }
  if (tab.workArea) activateWorkAreaTab(tab);
  else { setDrawer(true); selectTab(tab, true); }
  selectPane(pane, true);
  if (task) markTaskSeen(task);
  if (pane.runId && liveRuns.get(pane.runId)?.unseen) seeRun(pane.runId);
  markPaneSeen(pane);
}

const terminalGlyphs = { waiting: '?', failed: '✗', done: '✓', working: '◐', running: '●', idle: '·' };
let terminalView = 'terminals';
let projectFilter = '';
let lastTerminalOrder = null;
let projectSectionOpen = localStorage.getItem('hermit-project-section') !== 'closed';

let singleProjectView = false;
let currentSplitSnapshot = { panels: [], rects: [] };

// 분할 패널 위치(행의 위치 글리프용). 예전에는 목록을 그릴 때마다 getBoundingClientRect로 재서, 바로 앞에서
// 바뀐 DOM(탭 전환·상태 칩) 때문에 레이아웃을 강제로 다시 계산했다(탭 13개에서 회당 약 10ms, U3 잔여).
// 이제 패널 구성(순서 포함)이 바뀔 때만 바로 재고, 크기 변화는 ResizeObserver가 레이아웃 뒤에 재서 목록을 다시 그린다.
// 같은 분할 안에서 위치만 바뀌려면 형제 패널의 크기가 바뀌므로 크기 감시로 충분하다.
function measureSplitRects(panels) {
  return panels.length > 1 ? panels.map(p => {
    const r = p.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }) : [];
}
const splitResizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
  const { panels, rects } = currentSplitSnapshot;
  if (!panels.length || panels.some(p => !p.isConnected)) return;
  const next = measureSplitRects(panels);
  if (JSON.stringify(next) === JSON.stringify(rects)) return;
  currentSplitSnapshot = { panels, rects: next };
  scheduleSidebarRuns();
}) : null;
function captureSplitSnapshot() {
  const panels = leaves();
  const previous = currentSplitSnapshot.panels;
  const same = splitResizeObserver && panels.length === previous.length && panels.every((p, i) => p === previous[i]);
  if (same) return;
  if (splitResizeObserver) {
    for (const p of previous) if (!panels.includes(p)) splitResizeObserver.unobserve(p);
    for (const p of panels) if (!previous.includes(p)) splitResizeObserver.observe(p);
  }
  currentSplitSnapshot = { panels, rects: measureSplitRects(panels) };
}

function terminalRow(item) {
  const model = window.hermitTerminalModel;
  const glyphs = window.hermitGlyphs;
  if (window.hermitSidebarRow?.renderTerminalRow) {
    const panelIndex = item.tab?.workArea ? currentSplitSnapshot.panels.indexOf(item.tab.workArea.panel) : -1;
    const tabVisible = Boolean(item.tab?.workArea && item.tab.workArea.current === item.tab);
    return window.hermitSidebarRow.renderTerminalRow(item, {
      model,
      glyphs,
      terminalGlyphs,
      singleProjectView,
      isCurrent: Boolean(item.pane && currentPane() === item.pane),
      leavesCount: currentSplitSnapshot.panels.length,
      panelRects: currentSplitSnapshot.rects,
      panelIndex,
      tabVisible,
      gitHeadFor,
      onSelect: () => goToTerminal(item),
      onClose: () => {
        if (item.task) requestCloseTask(item.task);
        else if (item.tab) closeTab(item.tab);
      },
      onMore: (moreEl, labelEl) => {
        const rect = moreEl.getBoundingClientRect();
        showTerminalMenu(item, rect.right - 180, rect.bottom + 2, labelEl);
      },
      onContextMenu: (event, labelEl) => showTerminalMenu(item, event.clientX, event.clientY, labelEl),
      onOpenPort: (pane, entry) => window.hermitPortBanner?.openPreview?.(pane, entry),
      onPeek: anchor => window.hermitPeek?.open(item, anchor)
    });
  }
  const fallback = document.createElement('div');
  fallback.className = 'terminal-row';
  fallback.dataset.terminalRow = item.id;
  return fallback;
}

// 줄 메뉴: 이동·이름·이어받기·경로·닫기. 작업이 붙은 터미널은 작업 메뉴(고정·태그·채팅·PR 등)를 함께 보인다.
function showTerminalMenu(item, x, y, labelElement) {
  const { pane, tab, task } = item;
  const close = () => task ? requestCloseTask(task) : closeTab(tab);
  const own = [
    ['이 터미널로 이동', () => goToTerminal(item)],
    ['이름 바꾸기', () => editInline(labelElement, name => task ? renameTask(task, name) : renameTab(tab, name))],
    ...(pane && !task ? [null, ...flowMenuItems({ pane }), null] : []),
    // D3: 이 패인(에이전트 실행)의 세션 기준점 이후 변경을 검토 패널에서 본다.
    pane && window.hermitReviewScope?.showRun ? ['이 실행의 변경 보기', () => window.hermitReviewScope.showRun(pane, task)] : null,
    item.cwd ? ['폴더 경로 복사', async () => { await api.copy(item.cwd); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }] : null,
    null,
    ['터미널 닫기', close]
  ];
  const taskItems = task ? (window.hermitTaskMeta?.taskMenuItems(task) ?? []) : [];
  const runItem = own.find(entry => entry?.[0] === '이 실행의 변경 보기');
  showContextMenu(task ? [own[0], own[1], ...(runItem ? [runItem] : []), null, ...taskItems] : own, x, y, item.name || window.hermitTerminalModel?.agentLabel(item.agent) || '터미널');
}

function renderProjects(items) {
  const host = byId('project-rows');
  const model = window.hermitTerminalModel;
  const spaceApi = window.hermitSpaceMeta;
  const summary = new Map(model.projectSummary(items).map(entry => [projectKey(entry.folder || entry.project), entry]));
  // 등록한 프로젝트는 터미널이 없어도 보인다(폴더에서 터미널 열기·메뉴).
  for (const folder of projectFolders) {
    const key = projectKey(folder);
    if (removedProjects.has(key)) continue;
    if (!summary.has(key)) summary.set(key, { project: projectNameOf(folder), folder, total: 0, counts: {} });
  }
  host.replaceChildren();
  // 같은 이름의 저장소가 여럿이면 상위 폴더로 구분해 보인다. 상단 고정(pinned)된 Space를 먼저 배치한다.
  const shown = [...summary].filter(([, entry]) => entry.folder)
    .sort(([ka], [kb]) => Number(Boolean(spaceApi?.get?.(kb)?.pinned)) - Number(Boolean(spaceApi?.get?.(ka)?.pinned)));
  const labels = model.projectLabels(shown.map(([, entry]) => entry));
  for (const [index, [key, entry]] of shown.entries()) {
    const custom = spaceApi?.get?.(key);
    const head = gitHeadFor(entry.folder);
    const topState = model.stateOrder.find(state => entry.counts[state]) ?? 'idle';
    const row = document.createElement('div');
    row.className = 'project-row';
    row.dataset.projectKey = key;
    row.dataset.state = topState;
    row.dataset.active = String(projectFilter === key);
    if (custom?.pinned) row.dataset.pinned = 'true';
    const main = button('', () => {
      projectFilter = projectFilter === key ? '' : key;
      tasksSidebar();
    });
    main.className = 'project-row-main';
    main.title = entry.folder + (head?.branch ? '\n브랜치: ' + head.branch : '') +
      (projectFilter === key ? '\n다시 누르면 거르기를 풉니다.' : '\n누르면 이 프로젝트의 터미널만 보입니다.');
    main.setAttribute('aria-pressed', String(projectFilter === key));

    const topLine = document.createElement('span');
    topLine.className = 'project-row-top';
    const dot = document.createElement('span');
    dot.className = 'space-status-dot';
    dot.dataset.state = topState;
    if (custom?.color) dot.style.setProperty('--space-dot-color', custom.color);
    const name = document.createElement('span');
    name.className = 'project-row-name';
    name.textContent = labels[index];
    const counts = document.createElement('span');
    counts.className = 'project-row-counts';
    counts.textContent = model.stateOrder.filter(state => entry.counts[state])
      .map(state => terminalGlyphs[state] + ' ' + entry.counts[state]).join(' · ');
    topLine.append(dot, name, counts);

    const subLine = document.createElement('span');
    subLine.className = 'project-row-branch';
    subLine.textContent = head?.branch || (entry.total ? '세션 ' + entry.total : '');
    main.append(topLine, subLine);

    const spawn = button('', () => newShellTab(entry.folder, workAreaFor()));
    spawn.className = 'icon-button project-row-spawn';
    spawn.title = spawn.ariaLabel = entry.project + '에서 새 터미널 열기';
    setPanelIcon(spawn, 'plus');

    const more = button('', () => {
      const rect = more.getBoundingClientRect();
      showProjectMenu(key, entry.folder, entry.project, rect.right - 200, rect.bottom + 2);
    });
    more.className = 'icon-button project-row-more';
    more.title = more.ariaLabel = entry.project + ' 메뉴';
    setPanelIcon(more, 'more');
    row.oncontextmenu = event => { event.preventDefault(); showProjectMenu(key, entry.folder, entry.project, event.clientX, event.clientY); };
    row.append(main, spawn, more);
    host.append(row);
  }
  byId('project-section').hidden = !host.children.length;
  byId('project-section').dataset.open = String(projectSectionOpen);
  byId('project-section-toggle').setAttribute('aria-expanded', String(projectSectionOpen));
  host.hidden = !projectSectionOpen;
  renderSpaceRunBar(shown);
}

// Phase C: 활성 프로젝트에 저장된 실행 프로필이 있으면 Spaces 아래 1클릭 실행 칩(▶ test 등) 표시.
function renderSpaceRunBar(shown) {
  const bar = byId('space-run-bar');
  if (!bar || typeof loadToolSettings !== 'function' || typeof runProfilesKey === 'undefined') return;
  const activeCwd = currentPane()?.promptDirectory || currentPane()?.cwd || shown[0]?.[1]?.folder || '';
  const key = activeCwd && typeof terminalFolderKey === 'function' ? terminalFolderKey(activeCwd) : '';
  const profiles = (key ? loadToolSettings(runProfilesKey)[key] : null) ?? [];
  if (!profiles.length || !projectSectionOpen) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }
  bar.hidden = false;
  bar.replaceChildren(...profiles.slice(0, 6).map(prof => {
    const chip = button('▶ ' + prof.name, async () => {
      const target = currentPane();
      if (target?.running && !window.hermitTerminalConfig?.isAgentTerminal?.(target)) {
        await api.input(target.id, prof.command + '\r').catch(report);
        target.terminal?.focus?.();
      } else {
        const pane = await newShellTab(activeCwd, workAreaFor());
        if (pane?.running) setTimeout(() => api.input(pane.id, prof.command + '\r').catch(() => {}), 500);
      }
    });
    chip.className = 'space-run-chip';
    chip.title = prof.command + '\n클릭해 즉시 실행';
    return chip;
  }));
}

// 기록: 닫은 작업(고정·아카이브·태그 필터는 task-manager.mjs가 #history-panel에 붙인다).
function renderHistory() {
  const list = byId('history-list');
  const query = byId('project-search').value.trim().toLowerCase();
  list.replaceChildren();
  const closed = tasks.filter(task => closedTasks.has(task.id))
    .filter(task => (task.name + ' ' + agentName(task) + ' ' + taskProjectFolder(task) + ' ' + (task.worktree?.branch ?? '')).toLowerCase().includes(query))
    .sort((a, b) => (b.closedAt ?? b.activeAt ?? b.createdAt ?? 0) - (a.closedAt ?? a.activeAt ?? a.createdAt ?? 0));
  for (const task of closed) {
    const row = document.createElement('div');
    row.className = 'terminal-row history-row';
    row.dataset.taskRow = task.id;
    row.dataset.dormant = 'true';
    // 다시 열면 터미널 목록으로 돌아간다(연 터미널이 거기 보인다).
    const main = button('', () => { terminalView = 'terminals'; chooseTask(task); });
    main.className = 'terminal-row-main';
    main.title = task.name + ' 다시 열기 · ' + task.cwd;
    const agent = document.createElement('span');
    agent.className = 'terminal-agent';
    agent.textContent = task.name;
    const age = document.createElement('span');
    age.className = 'terminal-age';
    age.textContent = timeAgo(task.closedAt ?? task.activeAt ?? task.createdAt);
    age.title = '닫은 시각';
    const line = document.createElement('span');
    line.className = 'terminal-row-line';
    const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(task.provider, { size: 18 }) : agentMark(task.provider);
    line.append(tile, agent, age);
    const meta = document.createElement('span');
    meta.className = 'terminal-row-meta';
    meta.textContent = [projectNameOf(taskProjectFolder(task)), task.worktree?.branch, agentShortName(task.provider)].filter(Boolean).join(' · ');
    main.append(line, meta);
    const more = button('', () => {
      const rect = more.getBoundingClientRect();
      showContextMenu(window.hermitTaskMeta?.taskMenuItems(task) ?? [['다시 열기', () => chooseTask(task)]], rect.right - 180, rect.bottom + 2, task.name);
    });
    more.className = 'icon-button terminal-row-more';
    more.title = more.ariaLabel = task.name + ' 더 보기';
    setPanelIcon(more, 'more');
    row.append(main, more);
    list.append(row);
  }
  if (!closed.length) {
    const empty = document.createElement('p');
    empty.className = 'empty sidebar-empty';
    empty.textContent = query ? '“' + query + '”와 맞는 닫은 작업이 없습니다.' : '닫은 작업이 없습니다. 작업이 붙은 터미널을 닫으면 여기에 남고, 다시 열면 같은 대화로 이어 갑니다.';
    list.append(empty);
  }
  window.decorateTaskList?.();
}

// 상태 거르기(UI-L03). 앱을 다시 켜도 고른 것을 지킨다.
const terminalStateFilterKey = 'hermit-terminal-state-filter-v1';
// 모델 모듈은 이 스크립트 뒤에 읽히므로 값 확인은 그릴 때 한다.
let terminalStateFilter = localStorage.getItem(terminalStateFilterKey) || 'all';
function setTerminalStateFilter(id) {
  terminalStateFilter = window.hermitTerminalModel?.normalizeStateFilter(id) ?? 'all';
  localStorage.setItem(terminalStateFilterKey, terminalStateFilter);
  tasksSidebar();
}
function renderStateFilter(counts, items = []) {
  const host = byId('terminal-state-filter');
  const model = window.hermitTerminalModel;
  if (!host || !model) return;
  terminalStateFilter = model.normalizeStateFilter(terminalStateFilter);
  if (window.hermitSidebarChips?.render) {
    window.hermitSidebarChips.render({
      host,
      items,
      activeFilter: terminalStateFilter,
      onSelect: id => setTerminalStateFilter(id)
    });
    return;
  }
  if (!host.children.length) {
    for (const filter of model.stateFilters) {
      const chip = button('', () => setTerminalStateFilter(terminalStateFilter === filter.id && filter.id !== 'all' ? 'all' : filter.id));
      chip.className = 'state-chip';
      chip.dataset.filter = filter.id;
      const name = document.createElement('span');
      name.textContent = filter.label;
      const count = document.createElement('span');
      count.className = 'state-chip-count';
      chip.append(name, count);
      host.append(chip);
    }
    const next = button('', () => focusNextAttention(1));
    next.className = 'icon-button state-next';
    setPanelIcon(next, 'arrow-down');
    host.append(next);
  }
  for (const chip of host.querySelectorAll('.state-chip')) {
    const id = chip.dataset.filter;
    const label = model.stateFilters.find(filter => filter.id === id)?.label ?? id;
    chip.setAttribute('aria-pressed', String(id === terminalStateFilter));
    chip.querySelector('.state-chip-count').textContent = counts[id] ? String(counts[id]) : '';
    chip.dataset.empty = String(!counts[id]);
    chip.title = label + ' 터미널 ' + (counts[id] ?? 0) + '개' + (id === 'attention' ? ' (입력 대기·실패·확인하지 않은 완료)' : '');
    chip.setAttribute('aria-label', chip.title);
  }
  const next = host.querySelector('.state-next');
  const keys = window.hermitKeybindings?.keysFor?.('terminal.nextAttention');
  next.title = next.ariaLabel = '다음 실패·입력 대기 터미널로' + (keys ? ' (' + keys + ')' : '');
  next.disabled = !counts.attention;
}

// 목록 부분 갱신(UI-L01): 줄(터미널·파이프라인 묶음)마다 새로 만든 것과 화면에 있는 것이 같으면 화면의 것을 그대로 둔다.
// 바뀐 줄만 갈아 끼우고 순서가 다른 줄만 옮기므로, 포커스·스크롤·호버가 갱신 때마다 흔들리지 않는다.
const sidebarStats = window.hermitSidebarStats = { renders: 0, built: 0, reused: 0 };
let virtualLastNodes = null;
function sidebarRowKey(node) {
  return node.dataset?.vspacer ? 'vspacer:' + node.dataset.vspacer
    : node.dataset?.terminalRow ? 'row:' + node.dataset.terminalRow
      : node.dataset?.spaceHead ? 'space:' + node.dataset.spaceHead
        : node.dataset?.pipelineGroup ? 'group:' + node.dataset.pipelineGroup
          : node.dataset?.key ? 'key:' + node.dataset.key
            : 'node:' + node.className;
}
function applySidebarWindow(host, nodes) {
  const vlist = window.hermitVirtualList;
  let renderNodes = nodes;
  if (vlist && nodes.length > vlist.VIRTUAL_THRESHOLD) {
    virtualLastNodes = nodes;
    if (!host.dataset.vscrollBound) {
      host.dataset.vscrollBound = 'true';
      host.addEventListener('scroll', () => {
        if (virtualLastNodes && virtualLastNodes.length > vlist.VIRTUAL_THRESHOLD) {
          applySidebarWindow(host, virtualLastNodes);
        }
      }, { passive: true });
    }
    const focused = document.activeElement?.closest?.('#terminal-rows > *');
    const pinnedKey = focused ? sidebarRowKey(focused) : null;
    const win = vlist.computeVirtualWindow({
      items: nodes,
      scrollTop: host.scrollTop || 0,
      viewportHeight: host.clientHeight || 600,
      getKey: n => sidebarRowKey(n),
      getHeight: n => n.classList?.contains('space-group-head') ? 64 : (host.dataset.oneLine === 'true' ? 34 : 58),
      pinnedKey
    });
    if (win.virtualized) {
      renderNodes = [];
      if (win.topSpacer > 0) {
        const top = document.createElement('div');
        top.dataset.vspacer = 'top';
        top.style.height = win.topSpacer + 'px';
        top.setAttribute('aria-hidden', 'true');
        renderNodes.push(top);
      }
      for (const idx of win.visibleIndices) renderNodes.push(nodes[idx]);
      if (win.bottomSpacer > 0) {
        const bot = document.createElement('div');
        bot.dataset.vspacer = 'bottom';
        bot.style.height = win.bottomSpacer + 'px';
        bot.setAttribute('aria-hidden', 'true');
        renderNodes.push(bot);
      }
      sidebarStats.virtualized = true;
      sidebarStats.renderedRows = win.visibleIndices.length;
      sidebarStats.totalRows = nodes.length;
    }
  } else {
    virtualLastNodes = null;
    sidebarStats.virtualized = false;
    sidebarStats.renderedRows = nodes.length;
    sidebarStats.totalRows = nodes.length;
  }
  const previous = new Map([...host.children].map(child => [sidebarRowKey(child), child]));
  const next = renderNodes.map(node => {
    const old = previous.get(sidebarRowKey(node));
    if (old && old.isEqualNode(node)) { sidebarStats.reused++; return old; }
    sidebarStats.built++;
    return node;
  });
  next.forEach((node, index) => { if (host.children[index] !== node) host.insertBefore(node, host.children[index] ?? null); });
  while (host.children.length > next.length) host.lastElementChild.remove();
}
function syncSidebarRows(host, nodes) {
  sidebarStats.renders++;
  applySidebarWindow(host, nodes);
}

// 목록 키보드 이동(UI-L05): 위·아래·Home·End로 줄 사이를 옮기고 Enter·Space로 연다(줄은 단추다).
byId('terminal-rows').addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey) return;
  const rows = [...byId('terminal-rows').querySelectorAll('.terminal-row-main')].filter(node => node.offsetParent);
  if (!rows.length) return;
  const at = rows.indexOf(document.activeElement);
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
    : Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
  event.preventDefault();
  rows[target].focus();
  rows[target].scrollIntoView({ block: 'nearest' });
});

// 다음 실패·입력 대기 터미널로(분할·탭 어디에 있든). 상태 거르기와 검색은 보지 않는다(가려진 터미널도 찾는다).
function focusNextAttention(direction = 1) {
  const model = window.hermitTerminalModel;
  if (!model) return null;
  const items = model.sortTerminals(model.filterTerminals(terminalItems(), model.listPrefs.get()));
  const current = currentPane();
  const target = model.nextAttention(items, current?.id ?? null, direction);
  if (!target) { toast('실패하거나 입력을 기다리는 터미널이 없습니다.', { kind: 'info', timeout: 2500 }); return null; }
  goToTerminal(target);
  return target.id;
}
window.focusNextAttention = focusNextAttention;

// 읽음 동기화: 터미널을 실제로 보면(패널 선택·탭 전환·창 포커스) 목록·탭 기호·현황판·상태바가 같은 순간에 '봄'으로 바뀐다.
// 예전에는 목록에서 고를 때만 작업·실행 기록의 '확인하지 않은 완료'를 지웠다.
window.hermitSeePane = pane => {
  if (!pane || document.hidden) return;
  if (pane.tab?.task) markTaskSeen(pane.tab.task);
  if (pane.runId && liveRuns.get(pane.runId)?.unseen) seeRun(pane.runId);
};

let sessionView = 'projects';
let showHiddenIdleShells = false;
let openEmptyProjectKey = null;
let attentionExpanded = false;
const sessionViews = new Map();
for (const control of byId('session-views').children) {
  control.onclick = () => {
    const search = byId('project-search');
    const host = byId('terminal-rows');
    sessionViews.set(sessionView, {
      query: search.value,
      top: host.scrollTop,
      projectFilter,
      stateFilter: terminalStateFilter,
      folds: new Set(foldedProjects),
      showHiddenIdleShells,
      openEmptyProjectKey
    });
    sessionView = control.dataset.view;
    const saved = sessionViews.get(sessionView);
    foldedProjects = saved?.folds ? new Set(saved.folds) : new Set();
    search.value = saved?.query ?? '';
    projectFilter = saved?.projectFilter ?? '';
    terminalStateFilter = saved?.stateFilter ?? 'all';
    showHiddenIdleShells = Boolean(saved?.showHiddenIdleShells);
    openEmptyProjectKey = saved?.openEmptyProjectKey ?? null;
    for (const btn of control.parentElement.children) btn.setAttribute('aria-pressed', String(btn === control));
    tasksSidebar();
    host.scrollTop = saved?.top ?? 0;
  };
}

function updateAttentionBanner(all) {
  const host = byId('terminal-view');
  if (!host) return;
  let box = byId('sidebar-attention-box');
  if (!box) {
    box = document.createElement('section');
    box.id = 'sidebar-attention-box';
    box.className = 'sidebar-attention-box';
    box.setAttribute('aria-label', '응답 필요');
    byId('session-views')?.after(box);
  }
  // 08.1: 승인과 질문(state === 'waiting')만 응답 필요에 합친다. 실패·완료·편집 경고는 제외.
  window.hermitInbox?.syncFromItems?.(all);
  const waitingItems = all
    .filter(item => item.state === 'waiting')
    .sort((a, b) => (a.waitingSince || a.signalAt || 0) - (b.waitingSince || b.signalAt || 0));
  // 이벤트 키 기준 중복 제거
  const seenKeys = new Set();
  const deduped = [];
  for (const item of waitingItems) {
    const key = window.hermitInbox?.store ? (item.pane?.runId ? `req:${item.id}:${item.pane.runId}:${item.waitSeq ?? 0}` : `ev:${item.id}:waiting`) : item.id;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(item);
  }
  if (!deduped.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'sidebar-attention-head';
  head.setAttribute('aria-expanded', String(attentionExpanded));
  head.textContent = `응답 필요 ${deduped.length}`;
  const caret = document.createElement('span');
  caret.textContent = attentionExpanded ? '▾' : '▸';
  head.append(caret);
  head.onclick = () => {
    attentionExpanded = !attentionExpanded;
    updateAttentionBanner(all);
  };
  // 응답 필요가 보이는 동안 따로 있던 '확인함 (N)' 버튼은 숨기고(sidebar.css), 같은 줄 오른쪽에서 연다(배너 한 겹).
  const row = document.createElement('div');
  row.className = 'sidebar-attention-row';
  row.append(head);
  const inboxEvents = window.hermitInbox?.counts?.()?.badgeEvents ?? 0;
  if (window.hermitInbox?.toggle && inboxEvents > 0) {
    const inbox = document.createElement('button');
    inbox.type = 'button';
    inbox.className = 'sidebar-attention-inbox';
    inbox.textContent = `확인함 ${inboxEvents}`;
    inbox.title = `미해결·미확인 사건 ${inboxEvents}건 · 확인함 열기`;
    inbox.onclick = () => window.hermitInbox.toggle();
    row.append(inbox);
  }
  const children = [row];
  if (attentionExpanded) {
    const list = document.createElement('div');
    list.className = 'sidebar-attention-list';
    for (const item of deduped.slice(0, 3)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sidebar-attention-item';
      const pNum = window.hermitReviewPin?.paneIndexOf?.(item.pane) || 0;
      const kindLabel = item.waitKind === 'approval' || item.waitKind === 'permission' ? '승인' : '질문';
      const age = window.hermitSidebarModel?.formatRowAge?.(item.waitingSince || item.signalAt || Date.now(), Date.now(), { waiting: true }) || '';
      const line1 = document.createElement('strong');
      line1.textContent = `${pNum ? '#' + pNum + ' ' : ''}${item.project || item.name || '세션'} · ${kindLabel}`;
      const line2 = document.createElement('span');
      line2.textContent = [item.detectedSummary || '원문 확인 필요', age].filter(Boolean).join(' · ');
      btn.append(line1, line2);
      // 08.2: 클릭은 원문 이동만 수행한다(열람만으로 해결되지 않음).
      btn.onclick = () => goToTerminal(item);
      list.append(btn);
    }
    if (deduped.length > 3) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'sidebar-attention-more';
      more.textContent = `모두 보기 (${deduped.length}건) →`;
      more.onclick = () => window.hermitInbox?.open?.();
      list.append(more);
    }
    children.push(list);
  }
  box.replaceChildren(...children);
}

function updateSessionViewCounts(all, activeChatsList, totalProjects) {
  const nav = byId('session-views');
  if (!nav) return;
  const agentCount = all.filter(it => it.agent !== 'shell').length + activeChatsList.length;
  const shellCount = all.filter(it => it.agent === 'shell').length;
  const counts = { projects: totalProjects, agents: agentCount, shells: shellCount };
  const labels = { projects: '프로젝트', agents: '에이전트', shells: '셸' };
  for (const btn of nav.children) {
    const view = btn.dataset.view;
    if (!view || !(view in labels)) continue;
    let cnt = btn.querySelector('.sidebar-tab-cnt');
    if (!cnt) {
      btn.textContent = labels[view];
      cnt = document.createElement('span');
      cnt.className = 'sidebar-tab-cnt';
      btn.append(cnt);
    }
    const nextText = String(counts[view] ?? 0);
    if (cnt.textContent !== nextText) cnt.textContent = nextText;
  }
}

function tasksSidebar() {
  scheduleTrayState();
  refreshTabGlyphs();
  window.scheduleAgentsBoard?.();
  const history = terminalView === 'history';
  byId('terminal-view').hidden = history;
  byId('history-panel').hidden = !history;
  byId('show-history').setAttribute('aria-pressed', String(history));
  if (history) { renderHistory(); return; }
  const model = window.hermitTerminalModel;
  if (!model) return;
  const rowsHost = byId('terminal-rows');
  const query = byId('project-search').value.trim().toLowerCase();
  const all = terminalItems();
  for (const item of all) {
    const strip = item.pane && window.hermitAgentStrip?.getController(item.pane.id)?.el;
    if (strip && strip.dataset.sessionState !== item.state) {
      strip.dataset.sessionState = item.state;
      window.hermitAgentStrip.syncPane(item.pane,{onlyIfVisible:true});
    }
  }
  // L00·L03: 전역 일반 셸 숨김 설정으로 제외된 수를 검색 범위 안에서 계산한다(이번 보기에서만 임시 표시 가능).
  const rawPrefs = model.listPrefs.get();
  const effectivePrefs = (sessionView === 'shells' && showHiddenIdleShells)
    ? { ...rawPrefs, showShells: true, hideIdleShells: false }
    : rawPrefs;
  const scopedAll = all.filter(item => !item.isChat && (!projectFilter || projectKey(item.projectFolder || '') === projectFilter));
  const queryMatches = item => !query || [model.agentLabel(item.agent), item.text, item.name, item.project, item.branch, item.location, item.cwd]
    .join(' ').toLowerCase().includes(query);
  const shellsInQuery = scopedAll.filter(item => item.agent === 'shell' && queryMatches(item));
  const shownShellsInQuery = model.filterTerminals(shellsInQuery, effectivePrefs);
  const hiddenIdleShellCount = Math.max(0, shellsInQuery.length - shownShellsInQuery.length);

  let items = model.filterTerminals(scopedAll, effectivePrefs);
  if (sessionView !== 'projects') items = items.filter(item => (item.agent === 'shell') === (sessionView === 'shells'));
  if (query) items = items.filter(queryMatches);
  // 상태 칩 4개(작업 중·입력 대기·실패·완료): 개수는 검색·프로젝트 거르기까지 한 뒤의 목록 기준.
  renderStateFilter(model.stateFilterCounts(items), items);
  items = model.filterByState(items, terminalStateFilter);
  // B8: 상태가 700ms 이상 유지되어야 행 순서를 바꾼다(유휴는 맨 아래 유지).
  if (!window.__hermitSortStabilizer && model.createSortStabilizer) {
    window.__hermitSortStabilizer = model.createSortStabilizer();
  }
  let ordered;
  if (window.__hermitSortStabilizer) {
    const res = window.__hermitSortStabilizer.stabilize(items);
    ordered = res.ordered;
    clearTimeout(window.__hermitSortDwellTimer);
    window.__hermitSortDwellTimer = 0;
    if (res.nextDueMs !== null) {
      window.__hermitSortDwellTimer = setTimeout(() => {
        window.__hermitSortDwellTimer = 0;
        scheduleTerminalList();
      }, Math.max(16, Math.ceil(res.nextDueMs)));
    }
  } else {
    ordered = model.sortTerminals(items);
  }
  // 목록에 포커스가 있으면 순서를 지킨다(눈앞에서 줄이 뛰지 않게). 포커스가 나가면 다시 정렬한다.
  const focusedRow = document.activeElement?.closest?.('#terminal-rows [data-terminal-row]');
  if (focusedRow && lastTerminalOrder) ordered = model.keepOrder(ordered, lastTerminalOrder);
  lastTerminalOrder = ordered.map(item => item.id);
  const spaceApi = window.hermitSpaceMeta;
  const viewMode = spaceApi?.getMode?.().view ?? 'spaces';
  const terminalViewEl = byId('terminal-view');
  if (terminalViewEl) terminalViewEl.dataset.view = viewMode;
  const distinctProjects = new Set(ordered.map(item => projectKey(item.projectFolder || item.project || ''))).size;
  const activePane = currentPane();
  const filtering = Boolean(sessionView !== 'projects' || projectFilter || terminalStateFilter !== 'all' || query);
  singleProjectView = Boolean(projectFilter || viewMode === 'spaces' || distinctProjects <= 1);
  captureSplitSnapshot();
  const allActiveChats = [...(window.hermitAgentChat?.activeChats.values() || [])];
  const chatMatchesFilter = ctl => {
    if (terminalStateFilter === 'all') return true;
    // B10: 채팅 컨트롤러가 계산한 상태로 거른다(예전에는 없는 값 ctl.streaming을 읽어 늘 '알 수 없음'이었다).
    const st = ctl.status?.().state ?? 'idle';
    return model.filterByState([{ state: st }], terminalStateFilter).length > 0;
  };
  const chats = sessionView === 'shells' ? [] :
    allActiveChats.filter(ctl => {
      const tab = ctl.tab;
      if (!tab) return false;
      if (projectFilter && projectKey(tab.cwd || '') !== projectFilter) return false;
      if (query && ![tab.name, tab.provider, tab.cwd].join(' ').toLowerCase().includes(query)) return false;
      return chatMatchesFilter(ctl);
    }).map(c => c.tab);
  const nodes = (viewMode === 'spaces' && spaceApi && sessionView === 'projects')
    ? buildSpaceTreeNodes(ordered, { filtering, chats })
    : [...groupPipelineRows(ordered), ...chats.map(chatSidebarRow)];
  // L03.3·L03.4: 셸 탭에서 선택된 셸의 최근 결과·지연 카드와 숨겨진 유휴 셸 안내를 표시한다.
  if (sessionView === 'shells') {
    const selectedShell = activePane ? ordered.find(it => it.id === activePane.id) : null;
    if (selectedShell) {
      const sr = model.shellReadiness ? model.shellReadiness(selectedShell) : null;
      const card = document.createElement('div');
      card.className = 'shell-selected-card';
      card.dataset.key = 'shell-selected-' + selectedShell.id;
      if (sr?.starting && sr.delayed) {
        const title = document.createElement('strong');
        title.textContent = '첫 프롬프트 대기 중';
        const p = document.createElement('span');
        p.textContent = `${(sr.elapsedMs / 1000).toFixed(1)}초 경과 · 프로필 로딩 중일 수 있습니다. 현재 셸은 유지합니다.`;
        card.append(title, p);
        if (!sr.noProfile) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = '프로필 없이 새 셸 열기';
          btn.onclick = () => window.newShellTabNoProfile?.(selectedShell.cwd, selectedShell.tab?.workArea, selectedShell.pane?.launcher);
          card.append(btn);
        }
        nodes.push(card);
      } else if (selectedShell.lastResult && sr?.lastFailed) {
        const title = document.createElement('strong');
        title.textContent = (sr.inputReady ? '입력 가능 · ' : '') + `직전 종료 ${sr.lastExitCode ?? 1}`;
        const code = document.createElement('div');
        code.className = 'shell-selected-code';
        code.textContent = (selectedShell.lastResult.command || '최근 명령 실패').slice(0, 120);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = '결과에서 보기 →';
        btn.onclick = () => {
          // L03.4: 오른쪽이 다른 대상(#2)에 고정돼 있으면 고정을 유지한 채 중앙에서 #3 결과를 미리 본다.
          const pinned = window.hermitReviewPin?.getPane?.();
          if (pinned && pinned.id !== selectedShell.id && window.hermitTextViewer?.open) {
            window.hermitTextViewer.open({
              title: `결과 미리보기 · ${selectedShell.name || 'PowerShell'}`,
              source: `직전 종료 ${sr.lastExitCode ?? 1} · 고정 검토 대상 유지`,
              text: String(selectedShell.lastResult.output || selectedShell.lastResult.command || '(출력 없음)'),
              area: workAreaFor()
            });
          } else {
            openReview('results');
          }
        };
        card.append(title, code, btn);
        nodes.push(card);
      }
    }
    if (hiddenIdleShellCount > 0) {
      const notice = document.createElement('div');
      notice.className = 'shell-hidden-notice';
      notice.dataset.key = 'hidden-idle-shells';
      const msg = document.createElement('span');
      msg.textContent = `설정으로 유휴 셸 ${hiddenIdleShellCount}개 숨김`;
      const showBtn = document.createElement('button');
      showBtn.type = 'button';
      showBtn.textContent = '이번 보기에서 표시';
      showBtn.onclick = () => { showHiddenIdleShells = true; tasksSidebar(); };
      notice.append(msg, showBtn);
      nodes.push(notice);
    }
  }
  if (!ordered.length && !chats.length && (!nodes.length || filtering)) {
    const empty = document.createElement('p');
    empty.className = 'empty sidebar-empty';
    const filterLabel = window.hermitSidebarModel?.stateChipDefs?.find(d => d.id === terminalStateFilter)?.label
      ?? model.stateFilters.find(filter => filter.id === terminalStateFilter)?.label ?? terminalStateFilter;
    empty.textContent = terminalStateFilter !== 'all' ? '‘' + filterLabel + '’에 맞는 항목이 없습니다.'
      : query || projectFilter ? '일치하는 항목이 없습니다.'
      : sessionView === 'shells' ? '열린 셸이 없습니다. + 로 셸을 엽니다.'
      : sessionView === 'agents' ? '실행 중인 에이전트가 없습니다. + 로 Claude·Codex 세션을 엽니다.'
      : '열린 터미널이 없습니다. + 로 터미널을 엽니다.';
    nodes.push(empty);
  }
  // 활성 터미널이 현재 필터 밖에 있으면 포커스를 빼앗지 않고 필터 해제 동작을 제공한다(Phase 6A).
  // B7: 보기 전환(에이전트·셸)만으로 빠진 것은 '필터 밖' 안내를 띄우지 않는다(빈 상태 문구와 함께 모순되게 나왔다).
  const userFiltering = Boolean(projectFilter || terminalStateFilter !== 'all' || query);
  if (userFiltering && activePane && !ordered.some(it => it.id === activePane.id)) {
    const notice = document.createElement('div');
    notice.className = 'sidebar-filter-notice';
    notice.dataset.key = 'active-filtered-out';
    const msg = document.createElement('span');
    msg.textContent = '활성 터미널이 필터 밖에 있습니다';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ghost';
    clearBtn.textContent = '필터 해제';
    clearBtn.onclick = () => {
      if (sessionView !== 'projects') byId('session-views').firstElementChild.click();
      projectFilter = '';
      setTerminalStateFilter('all');
      const searchEl = byId('project-search');
      if (searchEl && searchEl.value) searchEl.value = '';
      tasksSidebar();
    };
    notice.append(msg, clearBtn);
    nodes.unshift(notice);
  }
  if (window.hermitInbox?.isOpen?.()) {
    window.hermitInbox.syncFromItems(all);
    window.hermitInbox.renderInboxInto(rowsHost, {
      onClose: () => tasksSidebar(),
      onJump: ev => {
        const match = all.find(it => it.id === ev.sessionId);
        if (match) goToTerminal(match);
      }
    });
    return;
  }
  syncSidebarRows(rowsHost, nodes);
  if (focusedRow && !rowsHost.contains(focusedRow)) rowsHost.querySelector('[data-terminal-row="' + CSS.escape(focusedRow.dataset.terminalRow) + '"] .terminal-row-main')?.focus({ preventScroll: true });
  const totalProjects = new Set([
    ...all.map(item => projectKey(item.projectFolder || item.project || '')),
    ...[...projectFolders].filter(f => !removedProjects.has(projectKey(f))).map(f => projectKey(f))
  ].filter(Boolean)).size;
  // 채팅 항목(B10)은 응답 필요·프로젝트 집계에는 들어가지만, 터미널 개수·외부 상태 목록·좁은 막대에서는 뺀다(채팅은 따로 센다).
  const termAll = all.filter(item => !item.isChat);
  updateSessionViewCounts(termAll, allActiveChats, totalProjects);
  updateAttentionBanner(all);
  const countEl = byId('terminal-count');
  countEl.dataset.projectCount = String(totalProjects);
  countEl.dataset.terminalCount = String(termAll.length);
  // B7: 에이전트·셸 보기에서도 구역 제목이 '프로젝트 N'으로 남던 문제. 보기에 맞는 제목과 개수를 보인다.
  const viewCount = sessionView === 'agents' ? termAll.filter(item => item.agent !== 'shell').length + allActiveChats.length
    : sessionView === 'shells' ? termAll.filter(item => item.agent === 'shell').length : 0;
  countEl.textContent = sessionView === 'agents' ? '에이전트   ' + viewCount
    : sessionView === 'shells' ? '셸   ' + viewCount
    : viewMode === 'spaces' ? '프로젝트   ' + totalProjects : '터미널   ' + termAll.length;
  countEl.title = '터미널 ' + termAll.length + '개 · 채팅 ' + (window.hermitAgentChat?.activeChats.size || 0) + '개';
  const filter = byId('terminal-state-filter');
  const heading = countEl.parentElement;
  if (filter.dataset.single === 'true' && !filter.hidden) {
    if (filter.parentElement !== heading) countEl.after(filter);
  } else if (filter.parentElement === heading) rowsHost.before(filter);
  // §3.4: 대기 상태가 하나라도 있으면 진행 링 대비를 낮춰 대기 우선순위를 지킨다.
  document.documentElement.dataset.hasWaiting = String(all.some(item => item.state === 'waiting'));
  renderProjects(all);
  renderCompactRail(termAll);
  pushStatusSnapshot(model.sortTerminals(model.filterTerminals(termAll, model.listPrefs.get())));
  // 오른쪽 머리줄·글로벌 승인 바·컴포저 큐도 같은 상태를 본다.
  window.hermitReviewHeader?.schedule();
  window.hermitApprovalDock?.sync?.();
  window.hermitComposerDock?.onStateChange?.();
}

function chatSidebarRow(tab) {
  const row = document.createElement('div');
  row.className = 'terminal-row terminal-row-2l';
  row.dataset.key = tab.id;
  row.dataset.current = String(workAreaFor()?.current === tab);
  const main = button('', () => activateWorkAreaTab(tab));
  main.className = 'terminal-row-main';
  const line = document.createElement('span');
  line.className = 'terminal-row-line';
  const title = document.createElement('span');
  title.className = 'terminal-agent';
  title.textContent = tab.name.split(' · ')[0];
  main.title = tab.name;
  const icon = window.hermitGlyphs?.agentTile(tab.provider,{size:18,tile:true,chat:true});
  if (icon) line.append(icon);
  line.append(title);
  // B10: 터미널 줄처럼 상태 기호와 상태 글자를 보인다('네이티브 채팅'만 보이던 것).
  const item = chatItemFor(tab);
  const state = item?.state ?? 'idle';
  row.dataset.state = state;
  if (item?.unseen) row.dataset.unseen = 'true';
  if (state !== 'idle' && typeof stateGlyph === 'function') line.append(stateGlyph(state, state === 'waiting' ? 'approval' : state));
  const sub = document.createElement('span');
  sub.className = 'terminal-row-sub';
  sub.textContent = [hermitAgents.name(tab.provider), '채팅', state !== 'idle' ? chatStateTexts[state] : ''].filter(Boolean).join(' · ');
  main.append(line,sub);
  row.append(main);
  return row;
}

function buildSpaceTreeNodes(ordered, { filtering = false, chats = [] } = {}) {
  const spaceApi = window.hermitSpaceMeta;
  const model = window.hermitTerminalModel;
  const groups = spaceApi.groupBySpace(ordered);
  for (const tab of chats) {
    const folder = tab.cwd || '';
    const key = projectKey(folder);
    let group = groups.find(g => projectKey(g.folder || '') === key);
    if (!group) {
      group = { key:'folder:' + key, project:projectNameOf(folder) || '채팅', folder, items:[], counts:{}, topRank:99 };
      groups.push(group);
    }
    (group.chats ??= []).push(tab);
  }
  // 필터가 없을 때는 등록해 둔 빈 프로젝트 폴더도 Spaces 트리에 함께 보여 [+]로 바로 터미널을 열 수 있게 한다.
  if (!filtering) {
    const seenKeys = new Set(groups.map(g => g.folder ? projectKey(g.folder) : g.key));
    for (const folder of projectFolders) {
      const k = projectKey(folder);
      if (removedProjects.has(k) || seenKeys.has(k)) continue;
      seenKeys.add(k);
      groups.push({ key: 'folder:' + k, project: projectNameOf(folder), folder, items: [], counts: {}, topRank: 99 });
    }
  }
  // 긴급 상태(대기·실패 등 topRank)를 최우선으로 유지하고, 같은 등급 안에서는 고정(★)된 Space를 먼저 배치한다.
  groups.sort((a, b) => {
    const ka = a.folder ? projectKey(a.folder) : a.key;
    const kb = b.folder ? projectKey(b.folder) : b.key;
    const rankDiff = a.topRank - b.topRank;
    if (rankDiff !== 0) return rankDiff;
    const pinDiff = Number(Boolean(spaceApi.get(kb)?.pinned)) - Number(Boolean(spaceApi.get(ka)?.pinned));
    if (pinDiff !== 0) return pinDiff;
    return a.project.localeCompare(b.project, 'ko');
  });
  const displayLabels = model.projectLabels ? model.projectLabels(groups) : groups.map(g => g.project);
  const out = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const group = { ...groups[gi], displayLabel: displayLabels[gi] || groups[gi].project };
    const metaKey = group.folder ? projectKey(group.folder) : group.key;
    const custom = spaceApi.get(metaKey);
    const headInfo = group.folder ? gitHeadFor(group.folder) : null;
    const topState = model.stateOrder.find(st => group.counts[st]) ?? 'idle';
    const folded = !filtering && foldedProjects.has(metaKey);

    const head = window.hermitSidebarProjectHead
      ? window.hermitSidebarProjectHead.renderSpaceHead({
        group, metaKey, custom, headInfo, topState, folded,
        onToggle: () => {
          const isEmpty = group.items.length === 0 && !(group.chats?.length);
          if (isEmpty) {
            openEmptyProjectKey = openEmptyProjectKey === metaKey ? null : metaKey;
            tasksSidebar();
            return;
          }
          if (foldedProjects.has(metaKey)) foldedProjects.delete(metaKey);
          else foldedProjects.add(metaKey);
          saveFoldedProjects();
          tasksSidebar();
        },
        onSpawn: () => newShellTab(group.folder, workAreaFor()),
        onWorktree: () => openLaunchDialog(workAreaFor(), group.folder, { worktree: true }),
        onMore: moreEl => {
          const rect = moreEl.getBoundingClientRect();
          showProjectMenu(metaKey, group.folder, group.project, rect.right - 200, rect.bottom + 2);
        },
        onContextMenu: event => {
          event.preventDefault();
          if (group.folder) showProjectMenu(metaKey, group.folder, group.project, event.clientX, event.clientY);
        }
      })
      : (() => {
        const el = document.createElement('div');
        el.className = 'space-group-head';
        el.dataset.spaceHead = metaKey;
        el.dataset.folded = String(folded);
        return el;
      })();
    out.push(head);
    const isEmpty = group.items.length === 0 && !(group.chats?.length);
    if (isEmpty && openEmptyProjectKey === metaKey && group.folder) {
      const box = document.createElement('div');
      box.className = 'space-empty-actions';
      box.dataset.key = 'empty-actions-' + metaKey;
      const cap = document.createElement('span');
      cap.textContent = '열린 세션 없음 · 이 폴더에서 바로 시작';
      const rowBtns = document.createElement('div');
      rowBtns.className = 'space-empty-actions-row';
      const shBtn = document.createElement('button');
      shBtn.type = 'button';
      shBtn.textContent = '새 셸';
      shBtn.onclick = () => newShellTab(group.folder, workAreaFor());
      const codexBtn = document.createElement('button');
      codexBtn.type = 'button';
      codexBtn.textContent = 'Codex';
      codexBtn.onclick = () => openWorkspace(group.folder, 'codex', undefined, localStorage.getItem('agent-exe-codex') || undefined, workAreaFor());
      const claudeBtn = document.createElement('button');
      claudeBtn.type = 'button';
      claudeBtn.textContent = 'Claude Code';
      claudeBtn.onclick = () => openWorkspace(group.folder, 'claude', undefined, localStorage.getItem('agent-exe-claude') || undefined, workAreaFor());
      rowBtns.append(shBtn, codexBtn, claudeBtn);
      box.append(cap, rowBtns);
      out.push(box);
    } else if (!folded) {
      for (const chat of group.chats || []) out.push(chatSidebarRow(chat));
      for (const node of groupPipelineRows(group.items)) {
        if (node.classList?.contains('terminal-row')) node.dataset.inSpace = 'true';
        out.push(node);
      }
    }
  }
  return out;
}

function renderCompactRail(allItems) {
  const rail = byId('compact-rail');
  const spaceApi = window.hermitSpaceMeta;
  if (!rail || !spaceApi) return;
  const pack = window.hermitIconPack?.getPack?.() ?? 'sharp-svg';
  const groups = spaceApi.groupBySpace(allItems);
  const current = currentPane();
  const nodes = groups.map(group => {
    const metaKey = group.folder ? projectKey(group.folder) : group.key;
    const custom = spaceApi.get(metaKey);
    const btn = button('', () => {
      const first = group.items[0];
      if (first) goToTerminal(first);
    });
    btn.className = 'compact-rail-btn';
    if (pack === 'sharp-svg') setPanelIconSvg(btn, spaceApi.resolveSpaceIcon(custom, 'sharp-svg'));
    else btn.textContent = spaceApi.resolveSpaceIcon(custom, pack);
    if (custom?.color) btn.style.color = custom.color;
    btn.dataset.active = String(group.items.some(it => it.pane && it.pane === current));
    btn.title = group.project + ' (' + group.items.length + ')';
    const topState = group.items[0]?.state;
    if (topState && topState !== 'idle') {
      const dot = document.createElement('span');
      dot.className = 'compact-rail-dot';
      dot.dataset.state = topState;
      btn.append(dot);
    }
    return btn;
  });
  const addBtn = button('', () => {
    if (typeof window.openQuickLauncher === 'function') window.openQuickLauncher();
    else openLaunchDialog();
  });
  addBtn.className = 'compact-rail-btn';
  setPanelIcon(addBtn, 'plus');
  addBtn.title = '새 터미널 열기';
  nodes.push(addBtn);
  rail.replaceChildren(...nodes);
}

function openSpaceCustomizer(key, name) {
  const spaceApi = window.hermitSpaceMeta;
  if (!spaceApi) return;
  const pack = window.hermitIconPack?.getPack?.() ?? 'sharp-svg';
  const content = toolDialog('Space 꾸미기 · ' + name);
  const iconGrid = document.createElement('div');
  iconGrid.className = 'space-picker-grid';
  const renderIcons = () => {
    const current = spaceApi.get(key)?.icon || 'folder';
    iconGrid.replaceChildren(...spaceApi.spaceIcons.map(entry => {
      const btn = button('', () => { spaceApi.set(key, { icon: entry.id }); renderIcons(); tasksSidebar(); });
      if (pack === 'sharp-svg') setPanelIconSvg(btn, entry.svg || 'folder');
      else btn.textContent = pack === 'ascii' ? entry.ascii : entry.glyph;
      btn.className = 'space-picker-cell';
      btn.title = entry.label;
      btn.setAttribute('aria-pressed', String(current === entry.id));
      return btn;
    }));
  };
  const colorRow = document.createElement('div');
  colorRow.className = 'space-color-row';
  const renderColors = () => {
    const current = spaceApi.get(key)?.color || '';
    colorRow.replaceChildren(...spaceApi.spaceColors.map(hex => {
      const btn = button(hex ? '' : '×', () => { spaceApi.set(key, { color: hex }); renderColors(); tasksSidebar(); });
      btn.className = 'space-color-dot';
      btn.title = hex || '기본 색';
      if (hex) btn.style.background = hex;
      btn.setAttribute('aria-pressed', String(current === hex));
      return btn;
    }));
  };
  renderIcons();
  renderColors();
  const h1 = document.createElement('p');
  h1.className = 'tool-muted';
  h1.textContent = '아이콘';
  const h2 = document.createElement('p');
  h2.className = 'tool-muted';
  h2.textContent = '배지 색상';
  content.append(h1, iconGrid, h2, colorRow);
}

// 사이드바 트리 보기 ↔ 긴급 상태 우선순위 보기. 예전에는 숨긴 '트리' 단추에만 있어 닿을 수 없었다(꾸미기 2차 분석). 명령 팔레트에서 부른다.
function toggleSidebarView() {
  const spaceApi = window.hermitSpaceMeta;
  if (!spaceApi) return;
  const next = spaceApi.getMode().view === 'spaces' ? 'priority' : 'spaces';
  spaceApi.setMode({ view: next });
  tasksSidebar();
  toast(next === 'spaces' ? '사이드바: 프로젝트 트리 보기' : '사이드바: 긴급 상태 우선순위 보기', { kind: 'info', timeout: 1800 });
}

function cycleSidebarRail() {
  const panel = byId('workspaces-panel');
  const collapsed = panel.dataset.collapsed === 'true';
  const compact = document.body.classList.contains('compact-workspaces-panel');
  if (!collapsed && !compact) {
    document.body.classList.add('compact-workspaces-panel');
    window.hermitSpaceMeta?.setMode({ rail: 'compact' });
    scheduleFit();
  } else if (compact) {
    document.body.classList.remove('compact-workspaces-panel');
    toggleSidebar('workspaces-panel', true);
    window.hermitSpaceMeta?.setMode({ rail: 'hidden' });
  } else {
    document.body.classList.remove('compact-workspaces-panel');
    toggleSidebar('workspaces-panel', false);
    window.hermitSpaceMeta?.setMode({ rail: 'expanded' });
  }
}
window.cycleSidebarRail = cycleSidebarRail;
window.scheduleTerminalList = () => scheduleSidebarRuns();
// 앱 밖 `hermit status`(main/status-pipe.cjs)가 읽을 목록: 왼쪽 목록과 같은 항목·순서(목록 설정의 거르기까지, 검색·프로젝트 거르기는 빼고).
// 바뀔 때마다 보내되 0.5초에 한 번까지.
let statusSnapshotTimer = 0;
let statusSnapshotItems = [];
function pushStatusSnapshot(items) {
  statusSnapshotItems = items;
  if (statusSnapshotTimer) return;
  statusSnapshotTimer = setTimeout(() => {
    statusSnapshotTimer = 0;
    const model = window.hermitTerminalModel;
    const current = currentPane();
    const orchestrator = window.hermitOrchestrator;
    const terminals = statusSnapshotItems.slice(0, 200).map(item => {
      const found = item.task && orchestrator?.runForTask(item.task.id);
      return {
        id: item.id, agent: model.agentLabel(item.agent), agentId: item.agent, state: item.state, text: item.text, name: item.name,
        project: item.project, branch: item.branch, location: item.location, cwd: item.cwd,
        since: Number.isFinite(item.since) ? item.since : null, timeKind: item.timeKind ?? null,
        current: !!item.pane && item.pane === current,
        pipeline: found ? (found.stepIndex + 1) + '/' + found.run.steps.length : null
      };
    });
    // 진행 중인 것 전부(최대 20)와 최근에 끝난 것 5개. 단계·최근 사건은 `hermit pipeline <ID>`(읽기 전용)만 보인다.
    const runs = orchestrator?.getRuns() ?? [];
    const finished = run => ['completed', 'aborted', 'failed'].includes(run.status);
    const pipelines = [...runs.filter(run => !finished(run)).slice(0, 20), ...runs.filter(finished).slice(0, 5)]
      .map(run => ({ id: run.id, goal: run.goal.split(/\r?\n/, 1)[0].slice(0, 80), status: run.status, text: orchestrator.statusText(run), cwd: run.cwd,
        updatedAt: run.updatedAt,
        steps: run.steps.map((step, index) => ({ index: index + 1, title: step.title, kind: step.kind, status: step.status,
          who: step.kind === 'verify' ? (step.profileName || '테스트') : step.kind === 'parallel' ? (step.providers ?? []).join('·') : step.provider,
          attempts: step.attempts ?? 0, error: (step.error ?? '').split(/\r?\n/, 1)[0].slice(0, 200) })),
        events: (orchestrator.timeline?.(run) ?? []).slice(-15).map(row => ({ at: row.at, text: row.text })) }));
    // T24-b: DAG 실행도 hermit pipelines·pipeline에 보이고 hermit pipeline cancel·approve를 받는다(kind:'dag').
    const dag = window.hermitDag;
    const dagRuns = dag?.getRuns?.() ?? [];
    for (const run of [...dagRuns.filter(run => !finished(run)).slice(0, 20), ...dagRuns.filter(finished).slice(0, 5)]) {
      pipelines.push({ id: run.id, kind: 'dag', goal: String(run.goal ?? '').split(/\r?\n/, 1)[0].slice(0, 80), status: run.status, text: String(dag.progress?.(run) ?? ''), cwd: run.cwd,
        updatedAt: run.updatedAt,
        steps: (run.nodes ?? []).map((node, index) => ({ index: index + 1, id: node.id, title: node.title, kind: 'node', status: node.status, reason: node.blockedReason ?? null,
          who: node.provider ?? null, attempts: node.attempt ?? 0, error: '' })),
        events: [] });
    }
    api.statusSnapshot?.({ at: Date.now(), terminals, pipelines });
  }, 150);
}
document.addEventListener('hermit-pipeline-change', () => pushStatusSnapshot(statusSnapshotItems));
// 외부 `hermit close`(제어 허용을 켠 경우만 main이 보낸다): 확인 없이 그 터미널을 닫는다.
api.onExternalClose?.(id => { const pane = panes.get(id); if (pane) closePane(pane, { confirm: false }).catch(report); });
api.onExternalAction?.(action => {
  if (!action || typeof action !== 'object') return;
  if (action.op === 'layout') window.hermitLayoutModes?.set(action.mode);
  else if (action.op === 'focus') {
    const pane = panes.get(action.pane);
    if (pane) {
      if (pane.tab.workArea) activateWorkAreaTab(pane.tab);
      selectPane(pane, true);
    }
  } else if (action.op === 'focus-direction') {
    window.hermitPrefix?.focusDirection?.(action.direction);
  } else if (action.op === 'browser') {
    window.hermitPortBanner?.openPreviewSplit?.(currentPane(), action.url, action.split || 'right');
  } else if (action.op === 'rename') {
    const pane = panes.get(action.pane);
    if (pane && action.name) {
      if (pane.tab?.task) renameTask(pane.tab.task, action.name);
      else if (pane.tab) renameTab(pane.tab, action.name);
    }
  } else if (action.op === 'pipeline-control') {
    // T24-b: hermit pipeline cancel·approve·resume. 상태 파이프가 상태를 확인한 뒤 넘긴다.
    const label = { cancel: '취소', approve: '승인', resume: '재개' }[action.action] ?? action.action;
    let ok = false;
    if (action.kind === 'dag') {
      const dag = window.hermitDag;
      const run = dag?.getRun?.(action.id);
      if (action.action === 'cancel') ok = !!dag?.abortRun?.(action.id);
      else if (action.action === 'approve' && run) {
        const gates = run.nodes.filter(node => node.status === 'blocked' && node.blockedReason === 'gate' && (!action.node || node.id === action.node));
        ok = gates.length > 0 && gates.map(node => dag.approveGate(run.id, node.id, node.attempt)).every(Boolean);
      }
    } else {
      const orchestrator = window.hermitOrchestrator;
      if (action.action === 'cancel') orchestrator?.abortRun?.(action.id);
      else if (action.action === 'approve') orchestrator?.approve?.(action.id);
      else if (action.action === 'resume') orchestrator?.resume?.(action.id);
      ok = !!orchestrator;
    }
    toast(ok ? `CLI가 파이프라인을 ${label}했습니다.` : `CLI의 파이프라인 ${label} 요청을 처리하지 못했습니다.`, { kind: ok ? 'info' : 'warn', timeout: 5000 });
  } else if (action.op === 'cap-spawn') {
    const result = window.hermitDag?.addCliNode?.(action.runId, action);
    if (!result?.ok) toast(`리드 CLI의 노드 추가를 거절했습니다(${result?.error ?? 'unavailable'}).`, { kind: 'warn', timeout: 6000 });
  } else if (action.op === 'spawn') {
    const cwd = action.cwd || currentPane()?.cwd || actionTask()?.cwd;
    if (action.worktree && cwd) openWorktreeTerminal({ folder: cwd, launcher: action.launcher || 'shell', position: action.split || 'tab' }).catch(report);
    else if (action.split === 'right' || action.split === 'down') newSplitTerminal(workAreaFor().panel, action.split, cwd, action.launcher || 'shell').catch(report);
    else openWorkspace(cwd, action.launcher || 'shell', undefined, undefined, workAreaFor()).catch(report);
  }
});
// 외부 제어 허용(설정 > 작업공간 '외부 PowerShell 연결'). 기본 꺼짐.
// 에이전트 터미널(에이전트를 띄운 터미널, 셸에서 에이전트가 도는 동안의 터미널)은 따로 켜야 제어를 받는다(기본 꺼짐).
// 앱 안의 에이전트도 같은 사용자로 돌아 토큰 파일을 읽을 수 있으므로, 다른 에이전트의 승인 화면에 입력하지 못하게 한다.
const statusControlKey = 'hermit-status-control-v1';
const statusControlAgentsKey = 'hermit-status-control-agents-v1';
// 터미널별 규칙(Phase 4): 터미널 메뉴에서 이 터미널만 허용·차단. 터미널 ID는 그 실행 동안만이라 저장하지 않는다.
const statusPaneRules = new Map();
// T24: 기준은 main의 control.json. 시작할 때 예전 localStorage 값을 한 번 넘겨(옮기기) 받은 값으로 화면 값을 맞춘다.
// 그 뒤 켜고 끄기는 control-set으로만 보내 창이 꺼진 동안 CLI로 바꾼 값을 덮지 않는다.
let controlState = null;
const mirrorControl = state => {
  if (!state?.stored) return state;
  controlState = state;
  localStorage.setItem(statusControlKey, state.stored.input ? 'on' : 'off');
  localStorage.setItem(statusControlAgentsKey, state.stored.agentPanes ? 'on' : 'off');
  return state;
};
const syncStatusControl = () => api.statusControl?.({ panes: Object.fromEntries([...statusPaneRules].filter(([id]) => panes.has(id))) });
api.statusControl?.({
  enabled: localStorage.getItem(statusControlKey) === 'on',
  agents: localStorage.getItem(statusControlAgentsKey) === 'on',
  panes: {}
}).then(() => api.controlGet?.()).then(mirrorControl).catch(() => {});
const setControlItem = (key, enabled) => api.controlSet?.({ [key]: enabled === true }).then(mirrorControl);
window.hermitStatusControl = {
  get: () => localStorage.getItem(statusControlKey) === 'on',
  set: enabled => setControlItem('input', enabled),
  getAgents: () => localStorage.getItem(statusControlAgentsKey) === 'on',
  setAgents: enabled => setControlItem('agentPanes', enabled),
  // 실행 시작·독립 작업 등 다른 항목. refresh는 설정 화면을 열 때 파일 값을 다시 읽는다.
  state: () => controlState,
  refresh: () => api.controlGet?.().then(mirrorControl),
  setItem: setControlItem,
  paneRule: id => statusPaneRules.get(id) ?? null,
  setPaneRule: (id, rule) => {
    if (rule === 'allow' || rule === 'deny') statusPaneRules.set(id, rule); else statusPaneRules.delete(id);
    return syncStatusControl();
  }
};
// 인계 첫 요청: 'paste'(붙여 넣기만, 기본 — 사용자가 확인하고 Enter) 또는 'submit'(준비되면 보내기).
// 파이프라인 단계는 사용자가 시작한 자동화라 설정과 무관하게 보낸다(들어간 것을 확인할 때만, pty-bridge).
const initialPromptKey = 'hermit-initial-prompt-v1';
window.hermitInitialPrompt = {
  get: () => localStorage.getItem(initialPromptKey) === 'submit' ? 'submit' : 'paste',
  set: mode => localStorage.setItem(initialPromptKey, mode === 'submit' ? 'submit' : 'paste')
};
// 파이프라인 단계 터미널은 묶음 머리줄(파이프라인 · 2/3 · 승인 대기) 아래 단계 순으로 모은다(설계 §7.2 '표시').
// 묶음은 그 파이프라인의 첫 터미널이 정렬된 자리에 둔다. 승인·고르기가 필요하면 머리줄에 단추를 둔다.
function groupPipelineRows(ordered) {
  const orchestrator = window.hermitOrchestrator;
  if (!orchestrator) return ordered.map(terminalRow);
  // U5-F: DAG 노드 터미널(스레드)은 실행별로 묶고, 머리줄은 리드 줄이다(renderer/views/dag-view.mjs).
  const dagOf = item => (item.task && window.hermitDag?.nodeForTask(item.task.id)) || null;
  const dagGroups = new Map();
  for (const item of ordered) {
    const found = dagOf(item);
    if (!found) continue;
    if (!dagGroups.has(found.run.id)) dagGroups.set(found.run.id, { run: found.run, items: [] });
    dagGroups.get(found.run.id).items.push({ item, order: found.run.order.indexOf(found.node.id) });
  }
  const groups = new Map();
  for (const item of ordered) {
    if (dagOf(item)) continue;
    const found = item.task && orchestrator.runForTask(item.task.id);
    if (!found) continue;
    if (!groups.has(found.run.id)) groups.set(found.run.id, { run: found.run, items: [] });
    groups.get(found.run.id).items.push({ item, order: found.stepIndex * 10 + (found.lane ?? 0) });
  }
  const placed = new Set();
  const nodes = [];
  for (const item of ordered) {
    const dagFound = dagOf(item);
    if (dagFound && window.hermitDagView?.leftGroupHead) {
      if (placed.has(dagFound.run.id)) continue;
      placed.add(dagFound.run.id);
      const group = dagGroups.get(dagFound.run.id);
      const box = document.createElement('div');
      box.className = 'terminal-group dag-group';
      box.dataset.pipelineGroup = group.run.id;
      box.dataset.status = group.run.status;
      box.append(...window.hermitDagView.leftGroupHead(group.run), ...group.items.sort((a, b) => a.order - b.order).map(entry => terminalRow(entry.item)));
      nodes.push(box);
      continue;
    }
    const found = item.task && orchestrator.runForTask(item.task.id);
    if (!found) { nodes.push(terminalRow(item)); continue; }
    if (placed.has(found.run.id)) continue;
    placed.add(found.run.id);
    const group = groups.get(found.run.id);
    const box = document.createElement('div');
    box.className = 'terminal-group';
    box.dataset.pipelineGroup = group.run.id;
    box.dataset.status = group.run.status;
    const head = document.createElement('div');
    head.className = 'terminal-group-head';
    const open = button('', () => { window.openOrchestration?.(); window.hermitOrchestrationView?.reveal?.(group.run.id); });
    open.className = 'terminal-group-title';
    open.title = '오케스트레이션에서 보기';
    // O8: 실행 카드와 같은 상태 아이콘.
    const displayState = window.hermitRunCard?.pipelineRunState?.(group.run) ?? 'idle';
    const glyph = window.hermitRunCard?.stateIcon?.(displayState, 12);
    if (glyph) { glyph.classList.add('terminal-group-glyph'); open.append(glyph); }
    head.dataset.displayState = displayState;
    const name = document.createElement('span');
    name.textContent = '파이프라인 · ' + (group.run.goal.split(/\r?\n/, 1)[0].slice(0, 30) || group.run.presetName);
    const state = document.createElement('span');
    state.className = 'terminal-group-status';
    state.textContent = orchestrator.statusText(group.run);
    open.append(name);
    head.append(open);
    // 둘째 줄: 진행 상태와 승인·고르기 단추(좁은 왼쪽 패널에서도 이름을 가리지 않게).
    const sub = document.createElement('div');
    sub.className = 'terminal-group-sub';
    sub.append(state);
    // 응답이 필요한 실행은 카드의 주 동작을 같은 이름으로 둔다(O8: 승인·고르기·재개·다시 실행).
    if (['awaiting_gate', 'awaiting_choice', 'interrupted', 'failed'].includes(group.run.status)) {
      const primary = orchestrator.runActions(group.run.id).find(node => node.classList?.contains('primary'));
      if (primary) { primary.className = 'terminal-group-action'; sub.append(primary); }
    }
    box.append(head, sub, ...group.items.sort((a, b) => a.order - b.order).map(entry => terminalRow(entry.item)));
    nodes.push(box);
  }
  return nodes;
}
document.addEventListener('hermit-pipeline-change', () => scheduleSidebarRuns());
window.hermitTerminalModel?.listPrefs.onChange(() => { applyTerminalListWidth(); tasksSidebar(); });
// 넓을 때 한 줄: 왼쪽 패널이 넉넉하면(420px 이상) 둘째 줄을 첫 줄 뒤에 붙인다(설정에서 켤 때만).
function applyTerminalListWidth() {
  const rows = byId('terminal-rows');
  const wide = byId('workspaces-panel').getBoundingClientRect().width >= 420;
  rows.dataset.oneLine = String(!!window.hermitTerminalModel?.listPrefs.get().wideOneLine && wide);
}
if (typeof ResizeObserver === 'function') new ResizeObserver(applyTerminalListWidth).observe(byId('workspaces-panel'));

byId('show-history').onclick = () => { terminalView = terminalView === 'history' ? 'terminals' : 'history'; tasksSidebar(); };
byId('project-section-toggle').onclick = () => {
  projectSectionOpen = !projectSectionOpen;
  localStorage.setItem('hermit-project-section', projectSectionOpen ? 'open' : 'closed');
  tasksSidebar();
};
// 포커스가 목록을 떠나면 미뤄 둔 정렬을 적용한다.
byId('terminal-rows').addEventListener('focusout', event => {
  if (!byId('terminal-rows').contains(event.relatedTarget)) { lastTerminalOrder = null; scheduleSidebarRuns(); }
});
// 시간 글자(5m, 2h)를 새로 쓴다. 창이 가려져 있으면 쉰다.
// 07·08.5·L00.4: 시간 문구만 바뀔 때는 보이는 행의 .terminal-age 텍스트만 제자리 갱신하고 전체 목록을 재생성하지 않는다.
function refreshVisibleSidebarAges() {
  if (document.hidden || byId('workspaces-panel')?.dataset.collapsed === 'true') return;
  const rowsHost = byId('terminal-rows');
  const fmtAge = window.hermitSidebarModel?.formatRowAge;
  if (!rowsHost || !fmtAge) return;
  const now = Date.now();
  for (const row of rowsHost.querySelectorAll('.terminal-row[data-terminal-row]')) {
    const since = Number(row.dataset.since);
    if (!Number.isFinite(since) || since <= 0) continue;
    const ageEl = row.querySelector('.terminal-age');
    if (!ageEl) continue;
    const next = fmtAge(since, now, { waiting: row.dataset.state === 'waiting' });
    if (ageEl.textContent !== next) ageEl.textContent = next;
  }
}
window.hermitRefreshSidebarAges = refreshVisibleSidebarAges;
setInterval(refreshVisibleSidebarAges, 15000);
// 창으로 돌아오면 지금 보이는 터미널의 결과를 본 것으로 한다.
window.addEventListener('focus', () => { const pane = currentPane(); if (pane) markPaneSeen(pane); });

// 프로젝트 우클릭 메뉴: 상단 고정·에이전트/셸 빠른 실행·worktree·꾸미기·제거.
function showProjectMenu(key, folder, name, x, y) {
  const spaceApi = window.hermitSpaceMeta;
  const isPinned = Boolean(spaceApi?.get?.(key)?.pinned);
  const openAgent = provider => openWorkspace(folder, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, workAreaFor());
  showContextMenu([
    ['터미널 열기 (PowerShell)', () => newShellTab(folder)],
    ['Claude Code 열기', () => openAgent('claude')],
    ['Codex CLI 열기', () => openAgent('codex')],
    ['지난 대화 보기', () => window.hermitTranscripts?.open({ folder })],
    ['새 worktree에서 터미널 열기…', () => openLaunchDialog(workAreaFor(), folder, { worktree: true })],
    ['경쟁 실행 (Claude vs Codex)…', () => window.openOrchestration?.({ compose: true, cwd: folder, presetId: 'parallel-compare-verify' })],
    ['리드로 시작 (계획 → 스레드)…', () => window.hermitAgentChat?.chooseLead?.({ cwd: folder, x, y })],
    null,
    [isPinned ? '상단 고정 해제' : '상단에 고정', () => { spaceApi?.set(key, { pinned: !isPinned }); tasksSidebar(); }],
    ['아이콘·색상 꾸미기…', () => openSpaceCustomizer(key, name)],
    ['worktree 환경 설정…', () => showWorktreeSetup(folder)],
    // v2 C4: 명령이 돌지 않고 보이지 않는 셸만 묻고 닫는다(sidebar-cleanup.mjs).
    ...(window.hermitSidebarCleanup ? [[`유휴 셸 닫기 (${window.hermitSidebarCleanup.candidates(folder).length})`, () => window.hermitSidebarCleanup.closeIdle(folder, name)]] : []),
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
  return hermitAgents.isAgent(task.provider) ? task.provider : 'shell';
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

// 작업 세션 탭을 연다(이미 있으면 그 탭으로). prompt가 있으면 에이전트가 준비되면 붙여 넣고, submit이면 보낸다.
async function openTaskSession(task, { area, activate = true, prompt, submit = true } = {}) {
  const existing = sessionTabs.get(task.id);
  if (existing?.workArea && !existing.placeholder) {
    if (activate) activateWorkAreaTab(existing);
    if (prompt) deliverInitialPrompt(existing.activePane, prompt, task, { submit });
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
  if (prompt) deliverInitialPrompt(pane, prompt, task, { submit });
  return pane.tab;
}

// 앱을 다시 열 때 복원한 작업 탭은 바로 실행하지 않고 자리만 잡아 둔다. 처음 볼 때 에이전트를 띄운다.
// 복원 직후 보이는 패널이 많아도 동시에 열리는 작업은 두 개까지다.
const pendingRestores=[];
let openingRestores=0;
function scheduleRestore(open) {
  pendingRestores.push(open);
  function drain() {
    while (openingRestores<2 && pendingRestores.length) {
      const next=pendingRestores.shift();
      openingRestores++;
      Promise.resolve().then(next).catch(report).finally(()=>{openingRestores--;drain();});
    }
  }
  drain();
}

function createSessionPlaceholder(task, area) {
  const host = document.createElement('section');
  host.className = 'work-document session-placeholder';
  const title = document.createElement('strong');
  title.textContent = task.name;
  const detail = document.createElement('p');
  detail.textContent = agentName(task) + ' · ' + (task.worktree?.branch ?? task.cwd);
  const start = button('세션 열기', () => openTaskSession(task, { area: tab.workArea }));
  start.className = 'primary';
  const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(task.provider, { size: 28 }) : agentMark(task.provider);
  host.append(tile, title, detail, start);
  // C1: 저장해 둔 이전 세션 기록이 있으면 실행하지 않고 읽기만 할 수 있다.
  if (savedHistoryIds.has(task.id)) {
    host.append(button('기록만 보기', () => viewSavedHistory(task.id, task.name, tab.workArea).catch(report)));
  }
  const tab = { task, name: task.name, host, icon: 'terminal', cwd: task.cwd, placeholder: true,
    onShow: () => {
      if (!tab.workArea || tab.opening || restoringLayout) return;
      tab.opening=true;
      scheduleRestore(async()=>{
        try {
          if (sessionTabs.get(task.id)===tab && tab.workArea?.current===tab)
            await openTaskSession(task,{area:tab.workArea});
        } finally { tab.opening=false; }
      });
    } };
  sessionTabs.set(task.id, tab);
  attachWorkAreaTab(tab, area, false);
  return tab;
}

// 에이전트 TUI가 뜨고 출력이 잠시 멈추면(입력을 받을 준비) 첫 요청을 붙여 넣고 Enter를 보낸다. 셸 작업은 붙여 넣기만 한다.
// submit: false(인계 첫 요청을 '붙여 넣기만'으로 둔 경우)면 붙여 넣고 그 터미널로 초점을 옮긴 뒤 사용자가 보낸다.
// 30초 안에 준비 신호가 확인되지 않으면 임의로 전송하지 않고 대기 배너와 '지금 보내기'를 표시한다.
function deliverInitialPrompt(pane, text, task, { submit: autoSubmit = true } = {}) {
  if (!pane || !text) return;
  const agent = pane.launcher !== 'shell';
  const submit = agent && autoSubmit;
  const label = '첫 요청' + (task ? ' · ' + task.name : '');
  pane.cancelInitialPrompt?.();
  // T04: 처음 기대한 대상(터미널 실행기·에이전트·실행). 실행 ID가 아직 없으면 에이전트가 시작될 때 묶는다.
  const expected = { launcher: pane.launcher, agent, runId: pane.runId ?? null };
  let timer, cancelled = false;
  const started = Date.now();
  let banner = null;

  const clearBanner = () => {
    banner?.remove();
    banner = null;
  };

  const fail = (reason = 'cancelled') => {
    if (cancelled) return;
    cancelled = true;
    clearTimeout(timer);
    if (pane.cancelInitialPrompt === fail) delete pane.cancelInitialPrompt;
    if (pane.revalidateInitialPrompt === revalidate) delete pane.revalidateInitialPrompt;
    clearBanner();
    if (task?.pendingDelivery) pane.initialPromptFailed = typeof reason === 'string' ? reason : 'cancelled'; // 인계 실패 알림이 이 실행의 시작 실패를 대신한다
    if (task?.pendingDelivery) {
      window.hermitDeliveries?.update(task.pendingDelivery, 'failed', undefined, typeof reason === 'string' ? reason : 'cancelled');
      window.hermitAgentTurns?.finishTransfer(task.id, false);
      delete task.pendingDelivery;
      runtime(task).tuiState = 'failed';
      tasksSidebar();
      updateTaskStatus(task);
      const source = tasks.find(t=>t.id===task.handoffFrom);
      const why = window.hermitInitialPromptGuard?.blockLabels?.[reason] ?? '';
      // T05: 인계 실패의 복구 동작 — 원본 열기·같은 에이전트로 다시 인계·상세(사유와 원본 대기열 수).
      const actions = window.hermitNoticeRules?.buildActions('handoff', {
        source: source ? () => window.hermitHandoff.returnToSource(task) : null,
        'retry-handoff': source ? () => window.hermitHandoff.retry(task) : null,
        detail: () => {
          const body = toolDialog('인계 실패 · ' + task.name);
          body.textContent = [why && '사유: ' + why, source && '원본: ' + source.name + ' · 대기열 ' + (window.hermitAgentTurns?.getQueue(source.id).length ?? 0) + '건 유지', '받는 작업: ' + task.name].filter(Boolean).join('\n');
          body.style.whiteSpace = 'pre-wrap';
        }
      }) ?? [];
      toast('인계 실패' + (why ? ' · ' + why : '') + ' · 원본 대기열을 유지합니다.', {kind:'warn',eventKey:'handoff:'+task.id, target:{taskId:task.id},
        action: actions[0], actions: actions.slice(1)});
    }
  };
  pane.cancelInitialPrompt = fail;
  const blockReason = () => {
    window.hermitInitialPromptGuard?.bindRun(expected, pane);
    return window.hermitInitialPromptGuard?.block(pane, expected, { live: panes.get(pane.id) === pane, task }) ??
      ((expected.runId && pane.runId !== expected.runId) || panes.get(pane.id) !== pane || pane.launcher !== expected.launcher || (task && pane.tab?.task !== task) || pane.exited || (agent && ['returned','missing'].includes(pane.agentState)) ? 'target-changed' : null);
  };
  const unavailable = () => cancelled || !!blockReason();
  // 대상이 바뀌는 사건(에이전트 시작·종료 표지)에서 곧바로 다시 본다: 다음 확인 주기까지 기다리지 않고 타이머·배너를 정리한다.
  const revalidate = () => { if (!cancelled && blockReason()) fail(blockReason()); };
  pane.revalidateInitialPrompt = revalidate;
  const sendNow = (focus = false) => {
    clearTimeout(timer);
    clearBanner();
    if (unavailable()) return fail(blockReason() ?? 'cancelled');
    const executionId = pane.runId;
    if (agent && pane.agentState !== 'started') return fail('cli-missing');
    const deliveryId = task?.pendingDelivery;
    const guard = () => (!deliveryId || window.hermitDeliveries?.canSubmit(deliveryId)) &&
      !unavailable() && pane.runId === executionId && (!agent || pane.agentState === 'started');
    const manual = agent && !submit;
    window.ptyBridge.pasteToActiveTerminal(text, { pane, submit, focus: focus || manual, label, guard, deliveryId }).then(pasted => {
      if (!pasted) return fail(blockReason() ?? 'paste-failed');
      if (task?.pendingDelivery) {
        window.hermitDeliveries?.update(task.pendingDelivery, executionId ? 'pasted' : 'uncertain', executionId, executionId ? null : 'no-execution');
        if (!executionId) window.hermitAgentTurns?.finishTransfer(task.id, null);
        delete task.pendingDelivery;
      }
      if (pane.cancelInitialPrompt === fail) delete pane.cancelInitialPrompt;
      if (pane.revalidateInitialPrompt === revalidate) delete pane.revalidateInitialPrompt;
      if (manual && pasted) toast(label + '을 붙여 넣었습니다. 확인한 뒤 Enter로 보내세요.', { kind: 'info', timeout: 6000 });
    }).catch(error => { fail('paste-failed'); report(error); });
  };

  const showPendingBanner = () => {
    if (banner || !pane.section || !panes.has(pane.id) || pane.exited) return;
    banner = document.createElement('div');
    banner.className = 'pending-prompt-banner';
    banner.setAttribute('role', 'status');
    const msg = document.createElement('span');
    msg.className = 'pending-prompt-text';
    msg.textContent = submit ? '에이전트 입력 대기 중 · 준비되면 지금 보내기를 누르세요' : '에이전트 입력 대기 중 · 준비되면 붙여 넣기를 누르세요';
    msg.title = text.length > 300 ? text.slice(0, 300) + '…' : text;
    const sendBtn = button(submit ? '지금 보내기' : '붙여 넣기', () => sendNow(true));
    sendBtn.className = 'primary';
    const cancelBtn = button('취소', () => fail('cancelled'));
    cancelBtn.className = 'ghost';
    banner.append(msg, sendBtn, cancelBtn);
    pane.section.append(banner);
  };

  const check = () => {
    if (unavailable()) return fail(blockReason() ?? 'cancelled');
    const quiet = pane.lastOutputAt && Date.now() - pane.lastOutputAt > 1200;
    // 여러 줄 요청은 Claude·Codex가 bracketed paste 모드를 켠 뒤에 보낸다(켜기 전엔 줄바꿈이 Enter로 들어가 앞부분만 보내진다).
    const pasteReady = !/[\r\n]/.test(text) || !['claude', 'codex'].includes(pane.launcher) || pane.terminal?.modes?.bracketedPasteMode;
    const ready = !agent || (pane.agentState === 'started' && quiet && pasteReady && Date.now() - started > 2500);
    if (ready && !banner) { sendNow(false); return; }
    if (Date.now() - started < handoffWait.bannerMs) { timer = setTimeout(check, 300); return; }
    showPendingBanner();
    timer = setTimeout(() => {
      if (unavailable()) fail(blockReason() ?? 'cancelled');
      else if (banner) check();
    }, 500);
  };
  timer = setTimeout(check, 500);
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
    if (!next?.activePane?.running || next.activePane.exited || next.activePane.agentState==='missing') {
      sessionTabs.set(task.id,tab);
      runtime(task).pane=tab.activePane;
      activateWorkAreaTab(tab);
      return null;
    }
    if (next && order >= 0) { area.tabOrder = [...area.tabOrder.filter(item => item !== next).slice(0, order), next, ...area.tabOrder.filter(item => item !== next).slice(order)]; }
    await closeTab(tab, { confirm: false });
    if (next?.workArea) renderWorkArea(next.workArea);
    return next;
  }
  return openTaskSession(task, { area });
}

// E3: 대화를 이어서 재시작(작업 세션과 일반 에이전트 터미널 모두 기존 main + prompt.ps1 검증 경로 사용).
window.hermitRestartResumePane = async function restartResumePane(pane, { provider, sessionId, patch } = {}) {
  if (!pane) return null;
  const task = pane.tab?.task ?? null;
  if (task) {
    if (provider === 'codex' && sessionId && uuidPattern.test(sessionId) && task.threadId !== sessionId) {
      task.threadId = sessionId;
      persist();
    } else if (provider === 'claude' && sessionId && uuidPattern.test(sessionId) && task.sessionId !== sessionId) {
      task.sessionId = sessionId;
      persist();
    }
    const nextTab = await reopenTaskSession(task);
    return nextTab?.activePane ?? null;
  }
  const tab = pane.tab;
  const area = tab?.workArea ?? workAreaFor();
  const order = area?.tabOrder ? area.tabOrder.indexOf(tab) : -1;
  const cwd = pane.promptDirectory || pane.cwd || '';
  const launcher = hermitAgents.isAgent(provider) ? provider : pane.launcher;
  const executable = localStorage.getItem('agent-exe-' + launcher) || undefined;
  const session = sessionId && uuidPattern.test(sessionId) ? { id: sessionId } : undefined;
  const nextPane = await openWorkspace(cwd, launcher, session, executable, area, true, tab => { tab.resumeConfig = patch; });
  if (!nextPane?.running || nextPane.exited || nextPane.agentState==='missing') return null;
  if (tab?.customName) nextPane.tab.customName = tab.customName;
  if (area?.tabOrder && order >= 0) {
    const others = area.tabOrder.filter(item => item !== nextPane.tab && item !== tab);
    area.tabOrder = [...others.slice(0, order), nextPane.tab, ...others.slice(order)];
  }
  if (tab) await closeTab(tab, { confirm: false });
  if (nextPane.tab?.workArea) renderWorkArea(nextPane.tab.workArea);
  return nextPane;
};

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

// ── O6: 터미널 하나에 대한 흐름 4개(이어받기·대기열·교차 검토·턴 기록) ─────────────────
// 실행 줄 ⋯, 탭 메뉴, 왼쪽 행 메뉴, 팔레트가 같은 목록을 쓴다. 대기열·교차 검토·턴 기록은 작업 세션이 있어야 한다.
const flowLabels = ['다른 에이전트로 이어받기…', '끝나면 보내기(대기열)…', '다른 에이전트에게 검토…', '턴 기록·되돌리기…'];
function flowMenuItems({ task = null, pane = null } = {}) {
  const agent = pane ? (window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher) : task?.provider;
  const canHandoff = Boolean(task || (agent && hermitAgents.isAgent(agent)));
  const turns = window.hermitAgentTurns;
  const needTask = task ? '' : ' (작업 세션에서만)';
  return [
    [flowLabels[0], () => openHandoff(task ?? pane, { pane }), !canHandoff],
    [flowLabels[1] + needTask, () => turns?.showQueueDialog(task), !task],
    [flowLabels[2] + needTask, () => turns?.showCrossReviewDialog(task), !task],
    [flowLabels[3] + needTask, () => turns?.showTurnHistory(task), !task]
  ];
}

// 팔레트에서: 대상 터미널을 먼저 고른다(기본값은 현재 터미널, 맨 위). 에이전트가 붙은 터미널만 보인다.
function pickFlowTarget(index) {
  const owner = panel => panel?.workArea?.current ?? null;
  const currentTab = owner(focusedPanel) ?? owner(lastFocusedPanel);
  const currentPane = currentTab?.activePane ?? null;
  const currentTask = currentTab?.task ?? actionTask();
  const agentOf = item => item.pane ? (window.hermitTerminalConfig?.runningAgent?.(item.pane) ?? item.pane.launcher) : item.task?.provider;
  const candidates = terminalItems().filter(item => !item.isChat && (item.task || hermitAgents.isAgent(agentOf(item))));
  const isCurrent = item => (currentPane && item.pane === currentPane) || (!currentPane && currentTask && item.task === currentTask);
  candidates.sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)));
  if (!candidates.length) { status('에이전트가 실행 중인 터미널이나 작업 세션이 없습니다.'); return; }
  const entries = candidates.slice(0, 20).map(item => {
    const target = { task: item.task ?? null, pane: item.pane ?? null };
    const [, run, disabled] = flowMenuItems(target)[index];
    const name = item.name || hermitAgents.short?.(agentOf(item)) || '터미널';
    return [`${isCurrent(item) ? '현재: ' : ''}${name}${item.project ? ' · ' + item.project : ''}`, run, disabled];
  });
  showContextMenu(entries, Math.max(8, Math.round(innerWidth / 2 - 160)), 72, `${flowLabels[index].replace('…', '')} · 대상 터미널`);
}
window.hermitFlows = { items: flowMenuItems, pick: pickFlowTarget, labels: flowLabels };

// ── 터미널 에이전트(TUI) 상태 ─────────────────────────────────────────
// 훅(Claude hooks·Codex notify·agy)과 터미널 마커는 main의 실행 기록(main/runs.cjs)이 받아 정상화한다.
// 여기서는 그 결과(run-update)를 패널 배지와 작업 상태(runtime)에 옮겨 적고, 알림을 띄운다.
function applyAgentExit(pane,details) {
  const failure = window.hermitTerminalModel.agentFailure(details);
  pane.failure = failure;
  pane.hookState = failure ? 'failed' : undefined;
  if (failure) setPaneBadge(pane, failure.label, 'error');
  const task = pane.tab?.task;
  // T05: 시작 실패·비정상 종료도 대상별 알림(복구 동작 포함). 표지와 실행 기록 두 경로가 같은 사건 ID라 한 번만 뜬다.
  if (failure && failure.kind !== 'turn' && !pane.initialPromptFailed) {
    const name = task?.name ?? pane.tab?.name ?? '터미널';
    notifyTask(task ?? { name, paneId: pane.id }, failure.label, failure.kind === 'launch' ? 'CLI를 시작하지 못했습니다. 실행 파일 경로를 확인하세요.' : '에이전트가 비정상 종료했습니다.',
      'exit:' + pane.id + ':' + (pane.executionStartedAt ?? pane.runId ?? ''), { failure, pane,
        // 3차 분석 C3: 같은 종류의 실패가 여럿이면 알림 한 장에 묶는다(예: 시작 실패 2개).
        group: { key: 'failure:' + (failure.kind ?? 'other'), item: name,
          summary: names => names.length + '개 터미널 · ' + failure.label + ' · ' + names.join(', '),
          open: () => { if (!window.hermitInbox?.isOpen?.()) window.hermitInbox?.toggle?.(); } } }).catch(() => {});
  }
  if (task && (!runtime(task).pane || runtime(task).pane === pane)) {
    runtime(task).tuiState = pane.hookState;
    runtime(task).workingSince = undefined;
    updateTaskStatus(task);
  }
  window.scheduleTerminalList?.();
}
// 턴 끝(완료·실패) 알림과 Git 새로고침. B13: 화면이 아직 돌면 window.hermitScreenBusy가 나중에 부른다.
function announceDone(pane, hookState, task, announce) {
  // A7: 턴 끝 변경 요약(git diff --shortstat 1회)을 알림·툴팁에 붙인다.
  api.gitShortstat(pane.cwd).then(stat => {
    const summary = stat?.summary || '';
    if (task && summary) {
      runtime(task).lastDiffSummary = summary;
      updateTaskStatus(task);
    }
    const body = summary ? `${hookState === 'failed' ? '실패' : '완료'} · ${summary}` : (hookState === 'failed' ? '에이전트가 오류로 멈췄습니다.' : '에이전트가 답을 마쳤습니다.');
    announce(hookState === 'failed' ? '작업 실패' : '작업 완료', body);
  }).catch(() => {
    announce(hookState === 'failed' ? '작업 실패' : '작업 완료', '에이전트가 답을 마쳤습니다.');
  });
  if (terminalFolderKey(reviewCwd()) === terminalFolderKey(pane.cwd)) refreshGit(!chosenPatch?.selected.size);
}
const hookLabels = { working: '작업 중', waiting: '입력 대기', done: '완료', failed: '실패' };
api.onRunUpdate((run, change) => {
  const pane = panes.get(run.paneId);
  if (!pane) { trackRun(run); return; }
  if (pane.runId === run.id && Number.isInteger(run.seq) && pane.executionSeq >= run.seq) return;
  if (pane.runId && pane.runId !== run.id && pane.runId !== run.previousId) {
    if (run.status === 'ended' || (pane.executionStartedAt && run.startedAt < pane.executionStartedAt)) return;
    window.hermitDeliveries?.detach(pane.id);
  }
  trackRun(run);
  pane.executionSeq = run.seq;
  pane.executionStartedAt = run.startedAt;
  if (pane.modelReservation && (pane.modelReservation.runId!==run.id || run.status==='ended')) delete pane.modelReservation;
  pane.runId = run.id;
  pane.revalidateInitialPrompt?.();
  const task = pane.tab.task;
  if (run.status === 'ended') {
    applyAgentExit(pane,{missing:run.endReason === 'missing',exitCode:run.exitCode,previous:change?.from,reason:run.endReason});
    if (!task && pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: 'ended', event: change?.event, task, run } }));
    return;
  }
  if (change?.kind === 'run-start') {
    pane.failure = null;
    pane.hookState = undefined;
    if (task) runtime(task).tuiState = undefined;
  }
  if (run.status === 'running' && change?.changed) {
    if (change.kind === 'turn-idle') {
      pane.hookState = undefined;
      setPaneBadge(pane, launcherName(run.agent, true) + ' 실행 중');
      if (task) {
        runtime(task).tuiState = undefined;
        runtime(task).workingSince = undefined;
      }
    }
    if (task) updateTaskStatus(task);
    else if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    if (change.kind === 'turn-idle') {
      document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: 'running', event: change.event, task, run } }));
    }
  }
  const hookState = hookLabels[run.status] ? run.status : null;
  // 실행만 시작됐거나(턴 신호 없음) 같은 상태가 다시 온 것이면 바꿀 것이 없다.
  if (!hookState || !change?.changed) return;
  pane.hookState = hookState;
  setPaneBadge(pane, launcherName(run.agent, true) + ' · ' + hookLabels[hookState], hookState === 'waiting' ? 'attention' : hookState === 'failed' ? 'error' : 'info');
  const label = (task?.name ?? pane.tab?.name ?? '터미널') + ' · ' + launcherName(run.agent);
  if (task) {
    // Codex는 첫 턴이 끝날 때 thread ID를 알려 준다. 다음에 이 작업을 열면 codex resume으로 이어 간다.
    if (run.session && run.agent === 'codex' && pane.launcher === 'codex' && task.threadId !== run.session) task.threadId = run.session;
    task.activeAt = Date.now();
    persist();
    const state = runtime(task);
    // 경과 시간은 같은 턴의 시작 시각(입력 대기 동안에도 유지).
    state.workingSince = run.turnStartedAt ?? undefined;
    if (hookState === 'working') state.unreadDone = false;
    state.tuiState = hookState;
    // A2: 완료·실패 시 현재 보고 있지 않으면 확인 안 한 완료 표시. 보고 있으면 바로 확인 처리.
    if (hookState === 'done' || hookState === 'failed') {
      const visible = !document.hidden && pane.tab.workArea?.current === pane.tab && focusedPanel === pane.tab.workArea?.panel;
      if (visible) seeRun(run.id);
      else state.unreadDone = true;
    }
    updateTaskStatus(task);
  } else {
    if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    // 셸 실행: 지금 보고 있는 터미널에서 끝났으면 바로 확인 처리.
    if ((hookState === 'done' || hookState === 'failed') && !document.hidden && active === pane.tab && pane.tab.activePane === pane) seeRun(run.id);
  }
  const noticeTarget = task ?? {name:label, paneId:pane.id};
  const eventKey = [run.id,run.turnId ?? run.seq,hookState,run.waitSeq].join('/');
  const announce = (heading,body) => notifyTask(noticeTarget,heading,body,eventKey,{pane, failure: hookState === 'failed' ? (pane.failure ?? { kind: 'turn' }) : null});
  pane.deferredDone = null;
  if (hookState === 'done' && pane.screenBusy && isScreenBusyAgent(run.agent)) {
    // B13: 화면이 아직 돌고 있으면 완료 알림을 화면이 멈출 때로 미룬다(window.hermitScreenBusy).
    pane.deferredDone = () => announceDone(pane, hookState, task, announce);
  } else if (hookState === 'done' || hookState === 'failed') announceDone(pane, hookState, task, announce);
  if (hookState === 'waiting') announce('입력 대기', '에이전트가 승인이나 입력을 기다립니다.');
  document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: hookState, event: change.event, task, run } }));
});
// B12·B13: 화면 바닥의 'esc to interrupt'(작업 중 표지)가 사라질 때 부른다(renderer/core/agent-detector.mjs).
const SCREEN_IDLE_MS = 5000;
const ESC_IDLE_WINDOW_MS = 10 * 60_000;
function scheduleScreenIdleCheck(pane) {
  clearTimeout(pane.screenIdleTimer);
  pane.screenIdleTimer = setTimeout(() => {
    pane.screenIdleTimer = null;
    const run = pane.runId ? liveRuns.get(pane.runId) : null;
    if (!run || run.agent !== 'claude' || run.status !== 'working' || pane.screenBusy || pane.exited) return;
    if (!pane.escAt || Date.now() - pane.escAt > ESC_IDLE_WINDOW_MS) return;
    api.runReport({ kind: 'turn-idle', paneId: pane.id, runId: run.id, source: 'screen' }).catch(() => {});
  }, SCREEN_IDLE_MS);
}
window.hermitScreenBusy = (pane, changed) => {
  if (!changed || pane.screenBusy) return;
  if (pane.deferredDone) {
    const announceLater = pane.deferredDone;
    pane.deferredDone = null;
    announceLater();
  }
  if (pane.escAt) scheduleScreenIdleCheck(pane);
};
// Codex는 턴 완료만 알려 주므로, 그 터미널에서 Enter를 누르면 턴이 시작된 것으로 실행 기록에 알린다.
// Claude는 권한 요청(waiting)에 사용자가 TUI에서 직접 결정 키(Enter·Esc·1-9·y·n)를 치면 waiting을 풀고 turn-start를 알린다.
// 둘 다 단일 키 입력만 세며 붙여넣기(여러 글자)는 세지 않는다.
document.addEventListener('workbench-terminal-input', event => {
  const pane = panes.get(event.detail?.id);
  const data = event.detail?.data;
  if (!pane || typeof data !== 'string') return;
  window.hermitDeliveries?.input(pane, data, event.detail.automated, event.detail.deliveryId ?? null);
  // U4-B: 사용자 직접 키 입력의 inputDirty 판정(결정 키 판정과 같은 단일 지점).
  window.hermitModelSwitch?.recordUserInput?.(pane.id, data);
  // B11: 폴더 신뢰 질문에 답하는 Enter는 턴 시작이 아니다.
  if (pane.launcher === 'codex' && pane.agentState === 'started' && data === '\r' && pane.detectedSummary !== '폴더 신뢰 확인') {
    api.runReport({ kind: 'turn-start', paneId: pane.id }).catch(() => {});
    return;
  }
  const run = pane.runId ? liveRuns.get(pane.runId) : null;
  // B12: Claude는 승인 거절·턴 중단(Esc) 뒤에 Stop 훅을 보내지 않는다. 화면이 멈춰 있으면 유휴로 돌린다.
  if (run && run.agent === 'claude' && data === '\x1b' && (run.status === 'waiting' || run.status === 'working')) {
    pane.escAt = Date.now();
    scheduleScreenIdleCheck(pane);
  }
  if (run && run.agent === 'claude' && run.status === 'waiting' && data.length === 1 && (data === '\r' || data === '\x1b' || /^[1-9yn]$/i.test(data))) {
    api.runReport({ kind: 'turn-start', paneId: pane.id, runId: run.id, source: 'input' }).catch(() => {});
  }
});

// ── Windows 알림 ─────────────────────────────────────────────────────
// 메인 프로세스가 창이 포커스되지 않았을 때만 띄운다.
const notifiedEvents = new Set();
// task: 실제 작업이거나 { name, paneId }(작업 없는 셸 터미널). failure: 실패면 그 종류(launch·process·turn) — 복구 동작을 고른다.
async function notifyTask(task,label,body,eventKey = crypto.randomUUID(),{failure = null, pane = null, group} = {}) {
  if (!label || notifiedEvents.has(eventKey)) return;
  notifiedEvents.add(eventKey);
  if (notifiedEvents.size>500) notifiedEvents.delete(notifiedEvents.values().next().value);
  const realTask = task.id && tasks.includes(task) ? task : null;
  const targetPane = pane ?? panes.get(task.paneId) ?? (realTask ? runtime(realTask).pane : null);
  const target = { ...(realTask ? { taskId: realTask.id } : {}), ...(targetPane ? { paneId: targetPane.id } : {}) };
  const open = () => window.hermitNotices.openTarget(target);
  const kind = failure || label.includes('실패') ? 'error' : label.includes('대기') ? 'warn' : 'info';
  const actions = failure ? window.hermitNoticeRules?.buildActions(failure.kind ?? failure, failureHandlers(realTask, targetPane, open)) : null;
  await notifyEvent({
    title: (task.name + ' · ' + label).slice(0,200), body, kind, target, eventKey, enabled: appPreferences.notifications,
    looking: !!targetPane && paneInView(targetPane),
    action: actions?.[0] ?? { label: '작업 열기', run: open }, actions: actions?.slice(1) ?? undefined, group
  });
}
// 오류 종류별 복구 동작에 붙일 함수(T05, renderer/core/notices.mjs recoveryActions).
function failureHandlers(task, pane, open) {
  const provider = task?.provider ?? pane?.launcher;
  return {
    open,
    settings: () => { openAppSettings(); window.hermitSettingsHub?.selectTab('profiles'); },
    retry: task ? () => reopenTaskSession(task) : null,
    output: pane ? () => { selectTab(pane.tab, true); pane.terminal?.scrollToBottom?.(); } : null,
    handoff: task && hermitAgents.isAgent(provider) ? () => openHandoff(task) : null
  };
}

// 업데이트 준비 안내(표시줄 버튼·토스트)는 renderer/views/update-notice.mjs가 맡는다.

// Windows 알림을 누르면 같은 사건 ID의 이력 항목을 읽음으로 바꾸고 그 대상(작업·터미널)으로 간다.
api.onNotificationOpen((taskId, eventKey, paneId) => {
  const fallback = taskId || paneId ? { ...(taskId ? { taskId } : {}), ...(paneId ? { paneId } : {}) } : null;
  window.hermitNotices.open(eventKey, fallback);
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

// G3: 저장소당 gh pr list 1회로 열린 PR·CI·리뷰 상태를 모으고, headRefOid나 CI가 바뀐 작업만 상세 피드백을 조회한다.
async function watchPullRequests() {
  const rp = byId('results-panel');
  if (document.hidden || prWatchRunning || !appPreferences.watchPullRequests || rp?.dataset.collapsed === 'true' || rp?.dataset.review !== 'github') return;
  prWatchRunning = true;
  try {
    const repoCache = new Map();
    const feedbackCache = new Map();
    const getRepoPrs = cwd => {
      const rootKey = terminalFolderKey(projectDirectory(cwd));
      if (!repoCache.has(rootKey)) repoCache.set(rootKey, api.gitRepoPrs(cwd).catch(() => ({ repository: null, pulls: [] })));
      return repoCache.get(rootKey);
    };
    const lookupFeedback = cwd => {
      const key = terminalFolderKey(cwd);
      if (!feedbackCache.has(key)) feedbackCache.set(key, api.githubPrFeedback(cwd));
      return feedbackCache.get(key);
    };
    for (const task of tasks.filter(item => openTasks.has(item.id) && item.cwd)) {
      if (document.hidden || !appPreferences.watchPullRequests) break;
      const state = runtime(task);
      const repoData = await getRepoPrs(task.cwd);
      const branch = task.worktree?.branch;
      const matched = branch ? (repoData?.pulls ?? []).find(pr => pr.headRefName === branch) : null;
      if (matched) {
        const prevSig = state.prSig;
        const nextSig = `${matched.number}:${matched.headRefOid}:${matched.ciState}:${matched.reviewDecision}`;
        state.pullRequest = {
          number: matched.number, title: matched.title, repository: repoData.repository,
          ciState: matched.ciState, reviewDecision: matched.reviewDecision, isDraft: matched.isDraft, url: matched.url
        };
        state.prSig = nextSig;
        updateTaskStatus(task);
        if (prevSig !== nextSig) await checkPullRequestFeedback(task, lookupFeedback);
      } else if (!branch) {
        await checkPullRequestFeedback(task, lookupFeedback);
      } else if (state.pullRequest) {
        state.pullRequest = null;
        state.prSig = '';
        updateTaskStatus(task);
      }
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
    window.hermitDeliveries?.record({ kind: 'feedback', label: 'PR #' + pending.feedback.number, pane: tab.activePane, task });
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

// ── 작업 이름 ───────────────────────────────────────────────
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

// 새 worktree에서 터미널 열기(터미널 열기 화면의 선택). 고른 폴더의 저장소에 agent/<이름> 브랜치와 worktree를 만들고,
// 그 정보를 붙인 터미널을 연다(작업 정보는 터미널에 붙는다. 닫을 때 worktree를 정리할 수 있다).
async function openWorktreeTerminal({ folder, launcher, area = workAreaFor(), position = 'tab' }) {
  const provider = hermitAgents.isAgent(launcher) ? launcher : 'shell';
  const id = crypto.randomUUID();
  const name = uniqueTaskName(projectNameOf(folder) + ' · ' + (provider === 'shell' ? '셸' : agentShortName(provider)));
  const created = await api.taskWorktreeCreate(folder, name, id);
  const worktree = { root: created.root, path: created.path, branch: created.branch, base: created.base, head: created.head };
  const entry = { id, name, provider, cwd: created.path, worktree };
  // .worktreeinclude 복사·정션 공유(renderer/views/worktree-setup.mjs)
  if (window.worktreeSetup) entry.setup = await window.worktreeSetup.prepare(created);
  const task = { id, name, cwd: created.path, provider, createdAt: Date.now(), worktree,
    ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {}) };
  setProjectRemoved(projectKey(worktree.root), false);
  tasks.push(task);
  persist();
  let target = area && panelTree.contains(area.panel) ? area : workAreaFor();
  if (position !== 'tab') {
    const leaf = document.createElement('section');
    placeWorkspacePanel(leaf, target.panel, position);
    target = workArea(leaf);
  }
  await openTaskSession(task, { area: target });
  tasksSidebar();
  window.worktreeSetup?.afterCreate([entry]).catch(report);
  return task;
}

// 프로젝트 폴더 추가: 사이드바 머리의 단추 하나(#nav-add-space)와 명령 팔레트·빈 화면이 이 함수를 부른다.
// 예전에는 프로젝트 영역 머리에도 같은 단추(#add-workspace)가 있어 에이전트·셸 보기에서 두 개가 보였다.
byId('nav-add-space')?.addEventListener('click', () => addProjectFolder());
async function addProjectFolder() {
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
}
async function copyTerminalDraft(text) {
  await api.copy(text);
  toast('초안을 복사했습니다. 터미널에 직접 붙여 넣을 수 있습니다.',{kind:'info',timeout:2400});
}

function syncTaskShortcut() {
  const shortcut = window.hermitKeybindings?.keysFor('task.switch');
  byId('search-tasks').textContent = shortcut || '';
  byId('search-tasks').hidden = !shortcut;
}
byId('search-tasks').onclick = () => openPalette('tasks');
document.addEventListener('hermit-keybindings-change',syncTaskShortcut);
document.addEventListener('DOMContentLoaded',syncTaskShortcut,{once:true});
syncTaskShortcut();
byId('project-search').oninput = () => { tasksSidebar(); renderSidebar(); };
// ── 결과 비교: renderer/views/compare.mjs로 옮겼다(Phase 4 대형 모듈 분리). openCompare는 window에 있다. ──
// ── 이어받기: 지금 작업(또는 일반 에이전트 터미널 탭)의 맥락(세션 JSONL·Git 변경·터미널 최근 출력·플래너 메모·대기열)을 다른 에이전트의 새 작업 세션에 넘긴다 ─────
function resolveHandoffSource(source, explicitPane) {
  const isAgent = value => hermitAgents.isAgent(value);
  const paneProvider = pane => {
    const running = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane?.launcher;
    return isAgent(running) ? running : null;
  };
  if (source && typeof source === 'object' && 'terminal' in source) {
    const task = source.tab?.task ?? null;
    const provider = task?.provider ?? paneProvider(source) ?? 'shell';
    return {
      task,
      pane: source,
      provider,
      cwd: task?.cwd ?? source.promptDirectory ?? source.cwd,
      name: task?.name ?? source.tab?.name ?? (source.cwd?.split(/[\\/]/).filter(Boolean).at(-1) || '작업'),
      area: source.tab?.workArea ?? workAreaFor()
    };
  }
  const task = source && typeof source === 'object' && 'id' in source ? source : null;
  if (task) {
    const pane = explicitPane ?? (runtime(task).pane && panes.has(runtime(task).pane.id) ? runtime(task).pane : null);
    return {
      task,
      pane,
      provider: task.provider || paneProvider(pane) || 'codex',
      cwd: task.cwd,
      name: task.name,
      area: pane?.tab?.workArea ?? sessionTabs.get(task.id)?.workArea ?? workAreaFor()
    };
  }
  const focusedTab = focusedPanel?.workArea?.current ?? lastFocusedPanel?.workArea?.current;
  if (focusedTab?.task) return resolveHandoffSource(focusedTab.task, explicitPane);
  if (focusedTab?.activePane && paneProvider(focusedTab.activePane)) return resolveHandoffSource(focusedTab.activePane);
  const fallbackTask = actionTask();
  if (fallbackTask) return resolveHandoffSource(fallbackTask, explicitPane);
  return null;
}

// 이어받기 맥락 재료: 세션 기록·Git(세션 기준점 우선)·검증·메모·연결한 노트·최근 출력·대기열. 고르기(07.5+E5)는 이 값을 걸러 만든다.
// excerpt: { label, text } — 명령 블록 하나만 옮길 때(C3 '인계에 이 블록만'). 최근 출력 대신 그 블록을 넣고 기본으로 켠다.
async function collectHandoffInputs(resolved, { reason = 'manual', resetText = '', toProvider = '', excerpt = null } = {}) {
  const { task, pane, provider, cwd, name } = resolved;
  const recent = excerpt ? String(excerpt.text ?? '') : pane && panes.has(pane.id) ? recentContext(pane).text : '';
  const queuedPrompts = task ? (window.hermitAgentTurns?.getQueue?.(task.id) ?? []) : [];
  let notesError = '';
  const notes = (await Promise.all((task?.noteRefs ?? []).slice(0, 5).map(ref => api.noteRead(ref.file)
    .then(note => ({ name: note.name, text: note.text }))
    .catch(() => { notesError = '연결한 노트를 읽지 못했습니다(옮겼거나 지웠을 수 있습니다)'; return null; })))).filter(Boolean);

  // E5: 세션 기준점이 있으면 기준점 이후 변경 파일만 추출한다(다른 작업·untracked 문서 배제).
  let baselineRef = null;
  if (task?.id) {
    const turns = window.hermitAgentTurns?.getTurns?.(task.id) ?? [];
    if (turns[0]?.ref) baselineRef = { taskId: task.id, ref: turns[0].ref, commit: turns[0].commit ?? '' };
  }
  if (!baselineRef && pane?.baselineCheckpoint?.ref && pane.baselineCheckpoint.taskId) {
    baselineRef = pane.baselineCheckpoint;
  }

  const [context, snapshot, baselinePreview] = await Promise.all([
    api.handoffContext?.({
      cwd,
      provider,
      sessionId: task?.sessionId ?? '',
      threadId: task?.threadId ?? '',
      baseBranch: task?.worktree?.base ?? ''
    }).catch(() => null),
    api.gitStatus(cwd).catch(() => null),
    baselineRef && cwd && api.checkpointPreview
      ? api.checkpointPreview(cwd, baselineRef.taskId, baselineRef.ref).catch(() => null)
      : Promise.resolve(null)
  ]);

  let baseline = null;
  if (baselineRef && baselinePreview) {
    const files = [...new Set([
      ...(baselinePreview.remove ?? []),
      ...(baselinePreview.added ?? []),
      ...(baselinePreview.restore ?? [])
    ])].sort();
    baseline = {
      sha: baselineRef.commit || baselinePreview.tree || '',
      ref: baselineRef.ref,
      files
    };
  }

  // A5: 보낸 에이전트의 현재 표시 모델 이름(알려져 있을 때만).
  const sessionInfo = pane?.id ? window.hermitSessions?.get?.(pane.id) : null;
  const rawModel = sessionInfo?.model || '';
  const resolvedAlias = rawModel ? (window.hermitSessions?.resolveAlias?.(provider, rawModel) ?? null) : null;
  const fromModel = rawModel && window.hermitAgents?.displayModel
    ? window.hermitAgents.displayModel(provider, rawModel, { resolved: resolvedAlias })
    : '';

  return {
    taskName: name,
    fromProvider: provider,
    fromModel,
    toProvider,
    isWorktree: Boolean(task?.worktree),
    cwd,
    reason,
    resetText,
    context,
    baseline,
    comparePrompt: task?.comparePrompt ?? '',
    planner: legacyPlanner(task),
    verification: task?.verification ?? null,
    gitSnapshot: snapshot,
    recentTerminal: recent,
    ...(excerpt ? { terminalExcerpt: true, terminalTitle: '명령 블록 · ' + String(excerpt.label ?? '').slice(0, 80) } : {}),
    queuedPrompts,
    notes,
    notesError
  };
}

async function buildHandoffPromptForSource(resolved, { reason = 'manual', resetText = '', toProvider = '' } = {}) {
  const inputs = await collectHandoffInputs(resolved, { reason, resetText, toProvider });
  const quota = window.hermitQuotaWatch;
  if (quota?.formatHandoffPrompt) {
    const result = window.hermitHandoffFormat.prepareContext(inputs, quota.defaultSelectedHandoffItems(inputs), toProvider, quota);
    resolved.manifest = result.manifest;
    return result.text;
  }
  const { task, cwd, name } = resolved;
  const { gitSnapshot: snapshot, recentTerminal: recent } = inputs;
  return [
    `같은 작업 폴더에서 "${name}" 작업을 이어서 진행하세요. 현재 변경 사항을 검토한 뒤 남은 작업을 수행하세요.`,
    `작업 폴더: ${cwd}`,
    snapshot?.branch && `브랜치: ${snapshot.branch}`,
    task?.comparePrompt && `원래 요청:\n${task.comparePrompt.slice(0, 4000)}`,
    snapshot?.files?.length && '현재 변경 파일:\n' + snapshot.files.slice(0, 80).map(file => '- ' + file.name).join('\n'),
    task?.verification && `기록된 검증: ${task.verification.profile ?? ''} ${task.verification.result ?? ''}`,
    legacyPlanner(task) && `작업 메모 및 남은 일:\n${legacyPlanner(task).slice(0, 3000)}`,
    recent && `이전 에이전트 터미널의 최근 출력:\n${recent.slice(-6000)}`
  ].filter(Boolean).join('\n\n');
}

// 인계 첫 요청: 에이전트가 준비되지 않은 채 이 시간이 지나면 '지금 보내기' 대기 배너로 바꾼다. 시험에서 줄일 수 있게 밖에 둔다.
const handoffWait = window.hermitHandoffWait = { bannerMs: 30000 };
function executeHandoff(resolved, provider, promptText, { migrateQueue = true } = {}) {
  const { task, cwd, name, area } = resolved;
  promptText = window.hermitHandoffFormat.protectHandoff(promptText);
  const hadGroup = Boolean(task?.handoffGroup);
  const groupId = task ? (task.handoffGroup ??= task.id) : crypto.randomUUID();
  const handoffId = crypto.randomUUID();
  const next = {
    id: handoffId,
    name: name + ' · ' + agentShortName(provider),
    provider,
    cwd,
    createdAt: Date.now(),
    handoffFrom: task?.id,
    handoffGroup: groupId,
    handoffContext: {
      manifest: resolved.manifest,
      version: 2, id: handoffId, source: resolved.pane?.runId ?? null,
      turnId: liveRuns.get(resolved.pane?.runId)?.turnId ?? null,
      from: task?.id ?? null, to: provider,
      sourceKind: task?.provider ?? (resolved.pane ? paneAgent(resolved.pane) : 'shell'),
      createdAt: Date.now(), characters: promptText.length,
      estimatedTokens: window.hermitHandoffFormat?.estimateTokens(promptText),
      migrateQueue
    },
    handoffRoot: task?.worktree?.root ?? task?.handoffRoot ?? cwd,
    ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {})
  };
  tasks.push(next);
  persist();
  const turns = window.hermitAgentTurns;
  // T04: 인계 기록은 탭을 열기 전(준비 단계)에 만든다. 같은 ID가 준비·붙여넣기·제출·수락·완료를 모두 잇는다.
  next.pendingDelivery = window.hermitDeliveries?.record({ id: next.id, preparing: true, kind: 'handoff', label: agentShortName(provider), task: next, from: task })?.id;
  const restore = error => {
    if (next.pendingDelivery) window.hermitDeliveries?.update(next.pendingDelivery, 'failed', undefined, 'open-failed');
    delete next.pendingDelivery;
    turns?.finishTransfer(next.id, false);
    const index = tasks.indexOf(next);
    if (index >= 0) tasks.splice(index, 1);
    if (task && !hadGroup) delete task.handoffGroup;
    openTasks.delete(next.id);
    saveOpenTasks();
    persist();
    tasksSidebar();
    toast('이어받기를 열지 못해 원래 실행과 대기열을 그대로 두었습니다' + (error ? ' · ' + ipcMessage(error) : '.'), { kind: 'warn', timeout: 8000 });
    return null;
  };
  if (migrateQueue && task && turns && !turns.reserveTransfer(task.id, next.id)) {
    return restore(new Error('대기열 전송 또는 모델 변경이 진행 중입니다.'));
  }
  return openTaskSession(next, { area, prompt: promptText, submit: window.hermitInitialPrompt.get() === 'submit' }).then(tab => {
    if (!tab) return restore();
    // 전달 확인(renderer/agents/deliveries.mjs): 새 에이전트가 그 뒤 턴을 시작하면 확인됨, 끝나면 실행됨.
    if (next.pendingDelivery) window.hermitDeliveries?.attach(next.pendingDelivery, tab.activePane);
    window.attachPreviousHistory?.(tab.activePane, resolved);
    return tab;
  }, restore);
}

// T06 인계 복구 동작의 단일 경로: 토스트·상단 메뉴·세션 현황 카드가 모두 이 세 함수를 부른다.
// 원본 대기열은 실패한 인계에서 이미 원본으로 돌아와 있다(T03 finishTransfer(false)). 다시 인계하면 새 보류가 그 항목을 다시 잡는다.
window.hermitHandoff = {
  sourceOf: task => (task?.handoffFrom ? tasks.find(item => item.id === task.handoffFrom) ?? null : null),
  // 원본으로 돌아가기: 원본 작업을 열고, 인계 실패로 멈춘 원본 대기열이 있으면 재개를 묻는다.
  returnToSource(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못했습니다(닫혔거나 지워짐).'); return null; }
    const turns = window.hermitAgentTurns;
    const queued = turns?.getQueue(source.id).length ?? 0;
    const opened = chooseTask(source);
    if (queued && turns.isPaused(source.id)) {
      toast(source.name + ' · 대기열 ' + queued + '건이 일시정지 상태입니다.', { kind: 'info', eventKey: 'source-paused:' + source.id, target: { taskId: source.id },
        action: { label: '대기열 재개', run: () => turns.setPaused(source.id, false) } });
    }
    return opened;
  },
  // 같은 에이전트로 다시 인계(원본 대기열 그대로 다시 보류).
  retry(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못해 다시 인계할 수 없습니다.'); return null; }
    return handoffToProvider(source, task.provider, { reason: 'manual', migrateQueue: true });
  },
  // 대상 바꾸기: 원본에서 인계 창을 다시 연다(에이전트를 고른다).
  retarget(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못해 대상을 바꿀 수 없습니다.'); return null; }
    return openHandoff(source, { reason: 'manual' });
  },
  // 받은 인계가 실패·확인 필요일 때 보일 동작([라벨, 함수]).
  actions(task) {
    const status = window.hermitHandoffStatus;
    const delivery = task && status ? status.latestReceived(window.hermitDeliveries?.list() ?? [], task.id) : null;
    const view = delivery ? status.handoffView(delivery, runtime(task).pane?.failure ?? null) : null;
    if (!view || !['failed', 'uncertain'].includes(view.state) || !this.sourceOf(task)) return [];
    return [['원본으로 돌아가기', () => this.returnToSource(task)], ['같은 에이전트로 다시 인계', () => this.retry(task)], ['다른 에이전트로 다시 인계…', () => this.retarget(task)]];
  }
};
document.addEventListener('hermit-deliveries-change', () => scheduleSidebarRuns());

async function handoffToProvider(source, provider, { reason = 'quota', resetText = '', migrateQueue = true, pane } = {}) {
  const resolved = resolveHandoffSource(source, pane);
  if (!resolved) { status('이어받을 에이전트 세션을 찾지 못했습니다.'); return null; }
  try {
    toast(`${agentShortName(provider)}로 이어받기 맥락을 준비하는 중…`, { kind: 'info', timeout: 2500 });
    const prompt = await buildHandoffPromptForSource(resolved, { reason, resetText, toProvider: provider });
    return await executeHandoff(resolved, provider, prompt, { migrateQueue });
  } catch (error) {
    report(error);
    return null;
  }
}

async function openHandoff(source, { reason = 'manual', resetText = '', pane, excerpt = null } = {}) {
  const resolved = resolveHandoffSource(source, pane);
  if (!resolved) { status('이어받을 에이전트 세션이나 터미널을 먼저 선택하세요.'); return; }
  const dialog = byId('handoff-dialog');
  if (dialog.open) return;

  const usage = window.hermitAgentUsage?.state ?? {};
  const prefs = window.hermitQuotaWatch?.getPrefs?.() ?? {};
  const ranked = window.hermitQuotaWatch?.pickFallbackProvider?.(resolved.provider, {
    fallbackOrder: prefs.fallbackOrder,
    usageData: usage.data,
    agyExhausted: usage.agyExhausted
  });
  const candidates = ranked?.candidates?.length
    ? ranked.candidates
    : otherProviders(resolved.provider).map(id => ({ id, label: agentName({ provider: id }), remaining: null, exhausted: false }));

  const select = byId('handoff-provider');
  select.replaceChildren(...candidates.map(cand => {
    const suffix = cand.exhausted ? ' (한도 소진)' : cand.remaining !== null ? ` (잔여 ${cand.remaining}%)` : '';
    return new Option(agentName({ provider: cand.id }) + suffix, cand.id);
  }));
  select.value = ranked?.recommended || (resolved.provider === 'claude' ? 'codex' : 'claude');

  const syncContext = () => {
    byId('handoff-context').textContent = `${agentName({ provider: resolved.provider })} → ${agentName({ provider: select.value })} · ${resolved.cwd}`;
  };
  select.onchange = syncContext;
  syncContext();

  const queueWrap = byId('handoff-queue-wrap');
  const queueCheck = byId('handoff-migrate-queue');
  const queueLabel = byId('handoff-queue-label');
  const queuedCount = resolved.task ? (window.hermitAgentTurns?.getQueue?.(resolved.task.id)?.length ?? 0) : 0;
  if (queueWrap && queueCheck && queueLabel) {
    queueWrap.hidden = queuedCount === 0;
    queueCheck.checked = queuedCount > 0;
    queueLabel.textContent = `대기 중인 후속 요청 ${queuedCount}건도 새 에이전트로 옮기기`;
  }

  const input = byId('handoff-text');
  const lengthBadge = byId('handoff-length');
  const syncLength = () => {
    if (!lengthBadge) return;
    lengthBadge.textContent = window.hermitHandoffFormat?.formatLengthBadge
      ? window.hermitHandoffFormat.formatLengthBadge(input.value)
      : `예상 길이 ${input.value.length.toLocaleString()}자`;
  };
  const ticket = crypto.randomUUID();
  dialog.dataset.request = ticket;
  const prepare = byId('handoff-prepare');
  prepare.disabled = true;
  input.readOnly = true;
  input.value = '세션 기록과 Git 변경 맥락을 수집하는 중…';
  if (lengthBadge) lengthBadge.textContent = '';
  // 옮길 맥락 고르기(07.5+E5): 항목을 켜고 끄면 내용을 다시 만든다. 직접 고친 뒤에는 덮어쓰지 않고 '다시 만들기'를 보인다.
  const itemsBox = byId('handoff-items');
  const rebuild = byId('handoff-rebuild');
  let inputs = null;
  let edited = false;
  const selected = () => new Set([...itemsBox.querySelectorAll('input[type=checkbox]:checked')].map(box => box.value));
  const compose = () => {
    if (!inputs) return;
    const quota = window.hermitQuotaWatch;
    const result = window.hermitHandoffFormat.prepareContext(inputs, selected(), select.value, quota);
    resolved.manifest = result.manifest;
    input.value = result.text;
    edited = false;
    rebuild.hidden = true;
    syncLength();
  };
  select.onchange = () => {
    syncContext();
    if (!inputs) return;
    if (edited) rebuild.hidden = false;
    else compose();
  };
  input.oninput = () => { edited = true; syncLength(); };
  rebuild.onclick = compose;
  itemsBox.replaceChildren();
  itemsBox.hidden = true;
  rebuild.hidden = true;
  dialog.querySelector('form').onsubmit = event => {
    if (event.submitter?.value !== 'prepare') return;
    event.preventDefault();
    if (prepare.disabled || dialog.dataset.request !== ticket || !input.value.trim()) return;
    const provider = select.value;
    const migrateQueue = Boolean(queueCheck?.checked && queuedCount > 0);
    dialog.close();
    if (inputs) resolved.manifest = {...resolved.manifest,target:provider,edited};
    executeHandoff(resolved, provider, input.value, { migrateQueue }).catch(report);
  };
  dialog.showModal();

  if (!window.hermitQuotaWatch?.handoffItems) {
    const prompt = await buildHandoffPromptForSource(resolved, { reason, resetText, toProvider: select.value });
    if (dialog.open && dialog.dataset.request === ticket) { prepare.disabled = input.readOnly = false; input.value = prompt; syncLength(); }
    return;
  }
  inputs = await collectHandoffInputs(resolved, { reason, resetText, toProvider: select.value, excerpt });
  if (!dialog.open || dialog.dataset.request !== ticket) return;
  prepare.disabled = input.readOnly = false;
  const legend = document.createElement('legend');
  legend.textContent = '옮길 맥락';
  itemsBox.replaceChildren(legend, ...window.hermitQuotaWatch.handoffItems(inputs).map(item => {
    const row = document.createElement('label');
    row.className = 'handoff-item';
    row.dataset.item = item.id;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = item.id;
    box.checked = item.defaultChecked ?? item.available;
    box.disabled = !item.available;
    box.onchange = () => { if (edited) rebuild.hidden = false; else compose(); };
    const body = document.createElement('span');
    body.className = 'handoff-item-body';
    const head = document.createElement('span');
    head.className = 'handoff-item-head';
    const text = document.createElement('span');
    text.textContent = item.label;
    head.append(text);
    if (item.source) {
      const src = document.createElement('span');
      src.className = 'handoff-item-source';
      src.textContent = item.source;
      src.title = item.source;
      head.append(src);
    }
    const note = document.createElement('small');
    note.textContent = item.available ? item.detail : item.reason;
    note.title = note.textContent;
    body.append(head, note);
    row.append(box, body);
    return row;
  }));
  itemsBox.hidden = false;
  compose();
}
window.openHandoff = openHandoff;
window.handoffToProvider = handoffToProvider;
window.findTaskById = id => tasks.find(item => item.id === id) ?? null;
// 파이프라인 단계 터미널(renderer/agents/orchestrator.mjs). worktree면 저장소에 agent/<이름> 브랜치와 worktree를 따로 만들고
// 같은 compareGroup으로 묶어 끝난 뒤 비교 화면에서 고른다(병렬 단계).
// U5 DAG: worktreeInfo(main/dag-git.cjs가 이미 만든 worktree)를 주면 새로 만들지 않고 그 폴더로 연다(taskId는 그 worktree의 ID).
// model·effort는 다음 시작 인수로 넘어간다(renderer.js spawn launchOptions).
window.createPipelineTaskSession = async ({ name, provider, cwd, handoffGroup, pipelineId, area, prompt, worktree = false, worktreeInfo = null, taskId = null, model = null, effort = null, permission = null, compareGroup, comparePrompt, activate = true, submit = true }) => {
  const id = typeof taskId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(taskId) && !tasks.some(item => item.id === taskId) ? taskId : crypto.randomUUID();
  const taskName = uniqueTaskName(name);
  let folder = cwd;
  let tree = null;
  let setup = null;
  if (worktreeInfo?.path) {
    tree = { root: worktreeInfo.root, path: worktreeInfo.path, branch: worktreeInfo.branch, base: worktreeInfo.base, head: worktreeInfo.head };
    folder = worktreeInfo.path;
    if (window.worktreeSetup) setup = await window.worktreeSetup.prepare(tree);
  } else if (worktree) {
    const created = await api.taskWorktreeCreate(cwd, taskName, id);
    tree = { root: created.root, path: created.path, branch: created.branch, base: created.base, head: created.head };
    folder = created.path;
    if (window.worktreeSetup) setup = await window.worktreeSetup.prepare(created);
  }
  const next = {
    id,
    name: taskName,
    provider,
    cwd: folder,
    createdAt: Date.now(),
    handoffGroup,
    handoffRoot: cwd,
    ...(pipelineId ? { pipelineId } : {}),
    ...(tree ? { worktree: tree } : {}),
    ...(compareGroup ? { compareGroup, comparePrompt: comparePrompt ?? '' } : {}),
    ...(typeof model === 'string' && model ? { model } : {}),
    ...(typeof effort === 'string' && effort ? { effort } : {}),
    ...(['plan', 'acceptEdits', 'auto'].includes(permission) ? { permission } : {}),
    ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {})
  };
  tasks.push(next);
  persist();
  // submit: 파이프라인 단계는 보낸다(기본). 위임(delegate.mjs)은 '첫 요청' 설정을 따른다.
  const tab = await openTaskSession(next, { area: area && panelTree.contains(area.panel) ? area : workAreaFor(), prompt, activate, submit });
  tasksSidebar();
  if (setup) window.worktreeSetup?.afterCreate([{ id, name: taskName, worktree: tree, setup }]).catch(report);
  return { task: next, tab };
};
// 파이프라인이 단계 터미널을 확인할 때: 열려 있는가, 에이전트가 살아 있는가, 지금 턴을 도는가(중복 실행 방지).
window.taskSessionInfo = taskId => {
  const task = tasks.find(item => item.id === taskId) ?? null;
  if (!task) return null;
  const tab = sessionTabs.get(taskId);
  const open = !!(tab?.workArea && !tab.placeholder && panelTree.contains(tab.workArea.panel));
  const pane = open ? tab.activePane ?? null : null;
  const run = pane?.runId ? liveRuns.get(pane.runId) : null;
  const alive = !!(pane && !pane.exited && run && run.status !== 'ended');
  return { task, tab: open ? tab : null, pane, open, alive, busy: alive && run.status === 'working' };
};
// 이미 있는 단계 터미널에 다시 지시를 보낸다(검증 실패 뒤 재시도). 닫혀 있으면 다시 연다(세션 이어서).
window.resumeTaskSession = async (taskId, { prompt, area, activate = true } = {}) => {
  const task = tasks.find(item => item.id === taskId);
  if (!task) return null;
  const tab = await openTaskSession(task, { area, prompt, activate });
  return { task, tab };
};
window.openCompareForTask = taskId => {
  const task = tasks.find(item => item.id === taskId);
  if (task?.compareGroup) openCompare(task).catch(report);
};

// ── 작업 영역 배치 저장·복원 ──────────────────────────────────────────────
// 분할 트리와 잎마다의 탭(작업 세션·셸·노트·미리보기·소스·diff·현황판)을 저장한다. 작업 세션은 다시 열 때 실행한다.
const workspaceLayoutKey = 'agent-workspace-layout-v3';
let restoringLayout = false;

function describeWorkTab(tab) {
  if (tab.task) return { type: 'session', id: tab.task.id };
  if (tab.historyPlaceholder) {
    return { type: 'shell', cwd: tab.cwd, launcher: tab.historyMeta.launcher, profileId: tab.profileId, historyId: tab.historyId, ...(tab.customName ? { customName: tab.customName } : {}) };
  }
  if (tab.panes) {
    const pane = tab.activePane;
    return pane && pane.launcher !== 'claude-login' ? { type: 'shell', cwd: pane.promptDirectory || pane.cwd, launcher: pane.launcher, profileId: tab.profileId, historyId: historyIdFor(tab), ...(tab.customName ? { customName: tab.customName } : {}) } : null;
  }
  if (tab.icon === 'note') return { type: 'note', id: tab.id, file: tab.file, ...(tab.file ? {} : { name: tab.name, text: tab.text }), view: tab.host.dataset.view };
  if (tab.icon === 'web') return { type: 'preview', cwd: tab.cwd, address: tab.previewAddress };
  if (tab.agentsBoard) return { type: 'agents' };
  if (tab.orchestration) return { type: 'orchestration' };
  if (tab.fileView) return window.hermitMediaView.describe(tab);
  if (tab.sourceFile) return { type: 'source', root: tab.sourceFile.root, path: tab.sourceFile.path, line: tab.sourceLine, ...(tab.sourceMode ? { mode: tab.sourceMode } : {}) };
  if (tab.diffEntry) return { type: 'diff', ...tab.diffEntry };
  if (tab.isAgentChat) return { type: 'agent-chat', conversationId: tab.conversationId || tab.chatId, provider: tab.provider, cwd: tab.cwd, name: tab.name };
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
  savedHistoryIds = new Set((await api.scrollbackList().catch(() => [])).map(item => item.id));
  // T22: 실행 서비스에 살아 있는 터미널(서비스 모드가 꺼져 있으면 빈 목록).
  await window.hermitServiceLive?.load();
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
          } else if (entry?.type === 'agent-chat' && typeof window.openAgentChatTab === 'function') {
            tab = window.openAgentChatTab({
              conversationId: entry.conversationId,
              provider: entry.provider || 'claude',
              cwd: entry.cwd,
              name: entry.name,
              area
            })?.tab ?? null;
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
  // T22: 배치에 없던(어느 탭도 가져가지 않은) 살아 있는 터미널은 셸 탭으로 다시 붙여 잃지 않게 한다.
  // 가려진 작업 세션 탭은 볼 때 붙으므로 그 작업 ID의 터미널은 남겨 둔다.
  for (const live of window.hermitServiceLive?.remaining(new Set(sessionTabs.keys())) ?? []) {
    try {
      await openWorkspace(live.cwd, ['shell', 'pwsh'].includes(live.meta?.launcher) ? live.meta.launcher : 'shell', undefined, undefined, workAreaFor(), false, next => {
        next.attachLive = live;
        if (uuidPattern.test(live.meta?.historyId ?? '')) next.historyId = live.meta.historyId;
      });
    } catch (error) { report(error); }
  }
  scrollbackReady = true;
  saveWorkbenchLayout();
}

// ── C1: 다시 열기 계약과 스크롤백 보존 ─────────────────────────────────────
// 앱을 닫을 때(그리고 2분마다 바뀐 것이 있으면) 작업 영역 탭마다 마지막 1,000줄을 텍스트로 저장한다(main/scrollback-store.cjs).
// 셸은 다시 열 때 흐린 기록과 구분선 아래에 새 셸을 연다. 에이전트는 자리 표시([대화 재개]·[새로 시작]·[기록만 보기])로 둔다.
// 자리 표시는 패인이 아니라 활성 수(터미널 목록)에 들어가지 않고, '복원됨' 배지도 쓰지 않는다.
let savedHistoryIds = new Set();
let scrollbackReady = false;

function historyIdFor(tab) {
  if (tab.task) return tab.task.id;
  if (!uuidPattern.test(tab.historyId ?? '')) tab.historyId = crypto.randomUUID();
  return tab.historyId;
}

function paneAgentProvider(pane) {
  if (hermitAgents.isAgent(pane.launcher)) return pane.launcher;
  const running = window.hermitTerminalConfig?.runningAgent?.(pane);
  return hermitAgents.isAgent(running) ? running : '';
}

// 대화 기록(transcript)에서 확인한 세션 ID만 쓴다. 화면에서 읽은 값은 검증되지 않았으므로 버린다.
function verifiedSessionId(pane) {
  const session = window.hermitSessions?.get?.(pane.id);
  return session?.sessionId && session.modelSource !== 'screen' && uuidPattern.test(session.sessionId) ? session.sessionId : '';
}

function workAreaTabList() {
  return [...panelTree.querySelectorAll('.workspace-panel')].flatMap(leaf => leaf.workArea?.tabOrder ?? []);
}

function collectScrollback() {
  const entries = [];
  const keep = [];
  for (const tab of workAreaTabList()) {
    const pane = tab.panes ? tab.activePane : null;
    if (pane && pane.launcher !== 'claude-login' && typeof window.paneHistoryText === 'function') {
      const provider = paneAgentProvider(pane);
      entries.push({ id: historyIdFor(tab), text: window.paneHistoryText(pane), meta: {
        cwd: pane.promptDirectory || pane.cwd, name: tab.customName || tab.task?.name || tab.name, launcher: pane.launcher,
        provider, sessionId: provider === 'agy' ? '' : verifiedSessionId(pane)
      } });
    } else if (tab.historyPlaceholder) keep.push(tab.historyId);
    else if (tab.placeholder && tab.task) keep.push(tab.task.id);
  }
  return { entries, keep };
}

function flushScrollback() {
  if (!scrollbackReady || restoringLayout) return 0;
  const { entries, keep } = collectScrollback();
  for (const tab of workAreaTabList()) for (const pane of tab.panes ?? []) pane.historyDirty = false;
  return api.scrollbackSave(entries, keep);
}

let scrollbackShape = '';
setInterval(() => {
  if (!scrollbackReady) return;
  const tabsNow = workAreaTabList();
  const shape = tabsNow.map(tab => tab.task?.id ?? tab.historyId ?? '').join();
  if (shape === scrollbackShape && !tabsNow.some(tab => tab.panes?.some(pane => pane.historyDirty))) return;
  scrollbackShape = shape;
  try { flushScrollback(); } catch (error) { report(error); }
}, 120000);
addEventListener('beforeunload', () => { try { flushScrollback(); } catch {} });

async function viewSavedHistory(id, name, area) {
  const saved = await api.scrollbackLoad(id);
  if (!saved?.text) { toast('저장된 기록이 없습니다.', { kind: 'info', timeout: 2200 }); return; }
  const restore = window.hermitRestoreHistory;
  window.hermitTextViewer.open({ title: name, source: '이전 세션 기록 · ' + restore.historyStamp(saved.savedAt), text: saved.text, area: area ?? workAreaFor() });
}

function createHistoryPlaceholder(entry, saved, area) {
  const restore = window.hermitRestoreHistory;
  const provider = saved.provider;
  const cwd = saved.cwd || entry.cwd;
  const name = entry.customName || saved.name || launcherName(provider);
  const host = document.createElement('section');
  host.className = 'work-document session-placeholder history-placeholder';
  const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(provider, { size: 28 }) : agentMark(provider);
  const title = document.createElement('strong');
  title.textContent = name;
  const detail = document.createElement('p');
  detail.textContent = launcherName(provider) + ' · ' + cwd;
  const divider = document.createElement('p');
  divider.className = 'history-placeholder-divider';
  divider.textContent = restore.dividerLine(restore.historyStamp(saved.savedAt));
  const actions = document.createElement('div');
  actions.className = 'history-placeholder-actions';
  const tab = { name, host, icon: 'terminal', cwd, historyPlaceholder: true, historyId: entry.historyId, profileId: entry.profileId,
    historyMeta: { launcher: entry.launcher || provider, provider, sessionId: saved.sessionId }, ...(entry.customName ? { customName: entry.customName } : {}) };
  const replace = async session => {
    const target = tab.workArea && panelTree.contains(tab.workArea.panel) ? tab.workArea : workAreaFor();
    const order = target.tabOrder.indexOf(tab);
    const executable = localStorage.getItem('agent-exe-' + provider) || undefined;
    const pane = await openWorkspace(cwd, provider, session, executable, target, true, next => {
      next.historyId = tab.historyId;
      next.pendingHistory = saved;
    });
    if (!pane) return;
    if (tab.customName) renameTab(pane.tab, tab.customName);
    if (order >= 0) {
      const others = target.tabOrder.filter(item => item !== pane.tab && item !== tab);
      target.tabOrder = [...others.slice(0, order), pane.tab, ...others.slice(order)];
    }
    removeWorkAreaTab(tab);
    renderWorkArea(target);
  };
  for (const action of restore.restoreActions(saved)) {
    if (action === 'resume') {
      const resume = button('대화 재개', () => replace({ id: saved.sessionId }).catch(report));
      resume.className = 'primary';
      actions.append(resume);
    } else if (action === 'new') actions.append(button('새로 시작', () => replace(undefined).catch(report)));
    else actions.append(button('기록만 보기', () => viewSavedHistory(tab.historyId, name, tab.workArea).catch(report)));
  }
  host.append(tile, title, detail, divider, actions);
  attachWorkAreaTab(tab, area, false);
  return tab;
}

window.hermitHistory = { placeholder: createHistoryPlaceholder, flush: flushScrollback, view: viewSavedHistory, validId: id => uuidPattern.test(id ?? '') };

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
    const gitState = await api.gitStatus(task.worktree.path).catch(() => null);
    const dirtyCount = Array.isArray(gitState?.files) ? gitState.files.length : 0;
    const note = 'worktree 폴더를 지우고, 브랜치는 ' + (task.worktree.base || '기준 브랜치') + '에 병합된 경우에만 지웁니다. 푸시만 했거나 병합되지 않은 브랜치는 남겨 둡니다.' +
      (count ? '\n이 폴더에서 열린 터미널 ' + count + '개(작업 세션 포함)도 닫습니다.' : '');
    const dirtyWarning = dirtyCount > 0
      ? '커밋하지 않은 변경 ' + dirtyCount + '개가 있습니다. 계속하면 이 변경은 사라집니다.'
      : null;
    const choice = await askWorktreeClose(task, note, dirtyWarning, dirtyCount > 0 ? '변경을 버리고 정리' : 'worktree 정리 후 종료');
    if (choice === 'keep') return closeWorkTab(task);
    if (choice !== 'remove') return;
    const session = sessionTabs.get(task.id);
    if (session?.panes && !await closeTab(session)) return;
    for (const pane of worktreePanes(task)) await closePane(pane, { confirm: false });
    await new Promise(resolve => setTimeout(resolve, 600));
    let result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, dirtyCount > 0, task.worktree.base);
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
    // 버린 변경은 원래 저장소의 백업 ref에 남는다(git checkout <ref> -- . 등으로 되살릴 수 있다).
    if (result.backup) toast('버린 변경을 백업해 두었습니다: ' + result.backup, { kind: 'info', timeout: 12000, action: { label: 'ref 복사', run: () => api.copy(result.backup) } });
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
  task.closedAt = Date.now();
  persist();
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
// 스크래치 열기·숨기기(Ctrl+`, 계획 03.2). 숨겨도 PTY와 출력은 그대로다.
//  - 스크래치에 포커스가 있으면 숨기고 작업 영역의 지금 탭으로 포커스를 돌려준다.
//  - 열려 있지만 포커스가 없으면 마지막 셸로 포커스를 옮긴다.
//  - 스크래치가 하나도 없으면 선택 화면 없이 기본 셸을 연다(지금 작업의 worktree → 작업 영역의 폴더 → 홈).
// Ctrl+`: 스크래치 셸 탭으로 가고, 이미 그 탭이면 직전 탭으로 돌아간다. 없으면 새로 연다.
// 예전 서랍이 열려 있으면(다른 경로로 서랍에 열린 셸) 먼저 닫는다.
let scratchReturnTab = null;
async function toggleTerminalPanel() {
  if (!byId('floating-terminal').hidden) { setDrawer(false); returnToWorkArea(); return; }
  const shells = scratchShellTabs();
  const here = shells.find(tab => tab === active);
  if (here) {
    const back = scratchReturnTab && scratchReturnTab !== here && (tabs.has(scratchReturnTab.id) || noteTabs.has(scratchReturnTab.id)) ? scratchReturnTab : null;
    if (back?.workArea) activateWorkAreaTab(back);
    return;
  }
  scratchReturnTab = workAreaFor()?.current ?? null;
  const tab = shells.at(-1);
  if (tab) { activateWorkAreaTab(tab); return; }
  await newDockTerminal(scratchFolder());
}
function scratchFolder() {
  return actionTask()?.cwd || areaFolder(workAreaFor()) || undefined;
}
function returnToWorkArea() {
  const area = workAreaFor();
  const tab = area?.current;
  if (tab && tabs.has(tab.id)) selectTab(tab, true);
  else if (area?.panel) focusWorkspacePanel(area.panel);
}
async function openWorkspaceShell(createNew = false) {
  try {
    const match = createNew ? null : scratchShellTabs().at(-1)?.activePane;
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
  const note = window.scratchNotes?.current;
  if (note) {
    window.scratchNotes.remove(note);
    note.host.hidden = false;
    attachWorkAreaTab(note, workAreaFor());
    activateWorkAreaTab(note);
    return;
  }
  const tab = dockPane()?.tab ?? dockTabs().at(-1);
  setDrawer(false);
  if (!tab) { newShellTab().catch(report); return; }
  const area = workAreaFor();
  // 같은 PTY·스크롤백을 그대로 옮긴다. 셸의 지금 폴더가 작업 영역의 폴더와 다르면 알리기만 하고 cd를 대신 치지 않는다.
  const target = areaFolder(area);
  const shellFolder = tab.activePane?.promptDirectory || tab.activePane?.cwd;
  attachWorkAreaTab(tab, area);
  const same = (a, b) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
  if (target && shellFolder && !same(target, shellFolder)) {
    toast('옮긴 셸은 ' + shellFolder + '에 있습니다. 작업 영역 폴더(' + target + ')로 이동하지 않았습니다.', { kind: 'info' });
  }
  if (!tab.customName && !tab.task && tab.baseName && window.hermitTextUtils) {
    tab.name = window.hermitTextUtils.uniqueTabTitle(tab.baseName, siblingTabNames(tab));
    renderWorkArea(area);
  }
  activateWorkAreaTab(tab);
  byId('empty-terminal').hidden = dockTabs().length > 0;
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
      if (!entry.hidden) matches++;
    }
    // 하위 메뉴(WSL 배포판): 검색 중에는 맞는 항목이 있으면 펼치고, 검색을 지우면 접은 상태로 돌린다.
    for (const sub of group.querySelectorAll('.tab-menu-sub')) {
      const toggle = sub.previousElementSibling;
      sub.hidden = query ? !sub.querySelector('button:not([hidden])') : toggle?.getAttribute('aria-expanded') !== 'true';
      if (query && toggle && !sub.hidden) toggle.hidden = false;
    }
    group.hidden = entries.every(entry => entry.hidden);
  }
  byId('new-tab-no-results').hidden = matches > 0;
}
// 메뉴에서 실제로 보이는 항목(접힌 하위 메뉴 안은 뺀다): 화살표 이동과 Enter가 쓴다.
const visibleTabMenuItems = () => [...tabMenu.querySelectorAll('.tab-menu-group:not([hidden]) button:not([hidden])')].filter(item => !item.closest('.tab-menu-sub[hidden]'));
tabSearch.oninput = filterTabMenu;
tabSearch.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const first = visibleTabMenuItems()[0];
  if (event.key === 'Enter') first?.click();
  else first?.focus();
};
tabMenu.addEventListener('keydown', event => {
  if (event.target === tabSearch) return;
  const items = visibleTabMenuItems();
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
  // 메뉴 첫 줄: 이 메뉴에서 Ctrl+T(기본 셸)를 누르면 열릴 프로필과 폴더.
  const hint = newTerminalHint(tabMenuArea);
  const target = byId('new-tab-target');
  if (target) { target.textContent = hint.text; target.title = hint.folder || ''; }
  filterTabMenu();
  tabMenu.style.removeProperty('left');
  tabMenu.style.removeProperty('top');
  tabMenu.showPopover();
  tabSearch.focus();
}
const tabMenuClose = byId('new-tab-close');
if (tabMenuClose) tabMenuClose.onclick = () => tabMenu.hidePopover();
tabMenu.addEventListener('toggle', () => {
  const open = tabMenu.matches(':popover-open');
  tabMenuTrigger?.setAttribute('aria-expanded', String(open));
  if (!open && document.activeElement === document.body) tabMenuTrigger?.focus();
});
// 스크래치 셸: 작업과 무관한 셸을 지금 작업 영역의 일반 탭으로 연다(2026-12-20, 예전에는 아래 서랍).
// 폴더를 주지 않으면 홈 폴더에서 시작한다(Orca 기본값). tab.scratch로 Ctrl+`가 다시 찾는다.
async function newDockTerminal(folder) {
  scratchChoosing = false;
  const cwd = folder ?? await api.home();
  return openProfileTerminal(cwd, undefined, workAreaFor(), true, tab => { tab.scratch = true; });
}
function scratchShellTabs() {
  return [...tabs.values()].filter(tab => tab.scratch && tab.workArea && tabs.has(tab.id));
}

function menuArea() {
  return tabMenuArea && panelTree.contains(tabMenuArea.panel) ? tabMenuArea : workAreaFor();
}
function areaFolder(area) {
  return area.current?.activePane?.promptDirectory || area.current?.activePane?.cwd || area.current?.cwd || area.current?.task?.cwd;
}
// C7: 다음 +·Ctrl+T가 실제로 쓸 프로필과 폴더. newShellTab·openProfileTerminal과 같은 순서로 고른다
// (프로필의 시작 폴더 → 이 탭 영역의 폴더 → 작업 → 현재 패인 → 홈).
function newTerminalHint(area = workAreaFor()) {
  if (!panelTree.contains(area?.panel)) area = workAreaFor();
  const profile = window.hermitProfiles?.resolve?.(undefined) ?? null;
  const folder = profile?.cwd || (areaFolder(area) ?? actionTask()?.cwd ?? currentPane()?.cwd ?? '');
  const name = folder ? String(folder).replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || folder : '홈 폴더';
  return { text: `새 터미널: ${profile?.name ?? 'Windows PowerShell 5.1'} · ${name}`, folder, profile: profile?.id ?? 'powershell' };
}
window.newTerminalHint = newTerminalHint;

// 기본 셸 프로필로 새 터미널 탭(Ctrl+T, 탭바의 +).
async function newShellTab(folder, area = workAreaFor()) {
  if (!panelTree.contains(area?.panel)) area = workAreaFor();
  const cwd = folder ?? areaFolder(area) ?? actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
  return openProfileTerminal(cwd, undefined, area);
}

// 프로필(셸·에이전트 CLI)로 터미널을 연다. 프로필 매니저가 없으면 Windows PowerShell 5.1.
// 프로필에 시작 폴더가 있으면 그 폴더에서 연다. 탭에는 프로필 id(탭 색·컬러 스킴·배치 저장에 쓴다)와 이름을 붙인다.
async function openProfileTerminal(cwd, profileId, area, activate = true, setup) {
  const profile = window.hermitProfiles?.resolve(profileId);
  const launcher = profile?.launcher ?? 'shell';
  const executable = profile ? window.hermitProfiles.launchExecutable(profile)
    : hermitAgents.isAgent(launcher) ? localStorage.getItem('agent-exe-' + launcher) || undefined : undefined;
  return openWorkspace(profile?.cwd || cwd, launcher, undefined, executable, area ?? null, activate, tab => {
    setup?.(tab);
    if (!profile) return;
    tab.profileId = profile.id;
  });
}

// 새 탭 메뉴의 에이전트: 이 폴더에서 에이전트 CLI를 바로 연다.
async function launchAgentFromMenu(provider) {
  const area = menuArea();
  const cwd = areaFolder(area) ?? actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
  return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
}

// 작업 메모는 노트다(설계 §3.6). 작업마다 메모 노트 하나(task.memoNote)를 두고 연결한 노트(noteRefs)에도 넣는다.
// 옛 플래너 값(task.planner)은 노트 폴더가 정해져 있을 때 처음 한 번 '<작업 이름> 메모.md'로 내보낸다.
// 폴더가 없으면 값을 그대로 두고(옛 화면에서 계속 고친다) 폴더를 고르면 내보낸다. 옛 값은 지우지 않는다(되돌릴 길).
const memoTitle = task => (task.name || '작업') + ' 메모';
async function linkMemo(task, text) {
  const saved = await api.noteWrite({ suggestedTitle: memoTitle(task), text });
  task.memoNote = saved.file;
  if (window.hermitReviewHeader) window.hermitReviewHeader.linkNote(task.id, saved.file, saved.name);
  else persist();
  return saved;
}
async function exportPlanner(task) {
  if (!task?.planner?.trim() || task.memoNote || !window.hermitNotes?.getFolder()) return false;
  await linkMemo(task, task.planner);
  return true;
}
async function exportPlanners() {
  let moved = 0;
  for (const task of tasks) if (await exportPlanner(task).catch(() => false)) moved++;
  if (moved) toast(`작업 메모 ${moved}개를 노트 폴더로 옮겼습니다.`, { kind: 'info', timeout: 4000 });
  return moved;
}
// 이어받기에 넣을 옛 플래너 값: 메모 노트로 옮겼으면 연결한 노트로 들어가므로 비운다.
function legacyPlanner(task) { return task?.memoNote ? '' : task?.planner ?? ''; }

async function openTaskMemo(task = actionTask()) {
  if (!task) { toast('작업 세션을 열면 그 작업의 메모를 적을 수 있습니다.', { kind: 'info', timeout: 3000 }); return; }
  await exportPlanner(task).catch(report);
  // 노트 폴더가 없고 옛 값이 있으면 옛 화면에서 이어 쓴다(폴더를 고르면 옮긴다).
  if (!task.memoNote && task.planner?.trim()) { openReview('planner'); byId('planner-input').focus(); return; }
  if (task.memoNote && !(await api.noteRead(task.memoNote).then(() => true, () => false))) task.memoNote = '';
  if (!task.memoNote) await linkMemo(task, '# ' + memoTitle(task) + '\n\n');
  const name = task.memoNote.split(/[\\/]/).at(-1).replace(/\.md$/i, '');
  showNote({ id: crypto.randomUUID(), file: task.memoNote, name, text: '' }, workAreaFor());
}
function showPlanner() { return openTaskMemo(); }
document.addEventListener('hermit-notes-folder-change', () => { exportPlanners().catch(report); });
setTimeout(() => { exportPlanners().catch(report); }, 3000);
// Orca's floating-terminal empty state: the quick actions that used to live in the corner popover.
byId('quick-scratch-note').onclick = () => newNote('scratch');
byId('floating-new-note').onclick = () => { Promise.resolve().then(() => newNote('scratch')).catch(report); };
byId('floating-open-note').onclick = () => { Promise.resolve().then(() => showMarkdownNotes('scratch')).catch(report); };
byId('floating-preview').onclick = () => { closeScratchChooser(false); Promise.resolve().then(() => openPreviewPanel()).catch(report); };
renderScratchChooser();
for (const [id, action, keywords] of [
  ['menu-shell', () => newShellTab(undefined, menuArea()), 'powershell terminal shell 셸 터미널'],
  ['menu-planner', showPlanner, 'markdown note planner 플래너'],
  ['menu-codex', () => launchAgentFromMenu('codex'), 'codex agent cli terminal 에이전트 터미널'],
  ['menu-codex-chat', () => window.openAgentChatTab?.({ provider: 'codex', cwd: currentPane()?.promptDirectory || currentPane()?.cwd, area: workAreaFor() }), 'codex chat ui 채팅 에이전트'],
  ['menu-claude', () => launchAgentFromMenu('claude'), 'claude agent cli terminal 에이전트 터미널'],
  ['menu-claude-chat', () => window.openAgentChatTab?.({ provider: 'claude', cwd: currentPane()?.promptDirectory || currentPane()?.cwd, area: workAreaFor() }), 'claude chat ui 채팅 에이전트'],
  ['menu-agy', () => launchAgentFromMenu('agy'), 'antigravity agy gemini google agent cli terminal 에이전트 터미널'],
  ['menu-goal-review', () => openGoalPresetPreview('review'), '구현 후 다른 에이전트 검토 review preset 목적별'],
  ['menu-goal-plan', () => openGoalPresetPreview('plan'), '리드와 계획 세우기 lead plan preset 목적별'],
  ['menu-goal-test', () => openGoalPresetPreview('test'), '실패한 테스트 분석 failed test preset 목적별']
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

function openAppSettings() { if (!appSettings.open) appSettings.showModal(); refreshServiceSettings(); window.hermitSettingsControlRefresh?.(); }
byId('open-app-settings').onclick = openAppSettings;
// T22 실행 서비스(실험): 켜고 끄기(다음 시작부터), 지금 상태, 모든 실행 끝내기. 이전 버전 서비스·저장 실패는 알림으로.
const serviceStateLabel = state => !state.enabled ? (state.running ? '꺼짐 · 다음 시작부터 (지금은 켜져 있음)' : '꺼짐')
  : !state.running ? '켜짐 · 다음 시작부터'
  : state.state === 'incompatible' ? '버전이 맞지 않아 쓰지 않음 · 새 터미널은 앱이 직접 띄움'
  : state.state === 'connected' ? '켜짐 · 연결됨' + (state.live ? ' · 붙은 실행 ' + state.live + '개' : '') + (state.mismatch ? ' · 서비스 v' + state.mismatch : '')
  : '켜짐 · 연결 중';
async function refreshServiceSettings() {
  const state = await api.serviceState?.().catch(() => null);
  if (!state) return;
  appSettingsForm.elements['execution-service'].checked = state.enabled;
  byId('execution-service-state').textContent = serviceStateLabel(state);
  byId('execution-service-stop').disabled = !(state.running && state.state === 'connected');
}
byId('execution-service-stop').onclick = () => api.serviceStopAll?.().then(result => {
  if (result?.stopped) toast('실행 서비스의 실행을 끝냈습니다.', { kind: 'info', timeout: 2600 });
  refreshServiceSettings();
}).catch(report);
appSettings.addEventListener('toggle', () => { if (appSettings.open) refreshServiceSettings(); });
{
  let mismatchShown = false, warningShown = false, lostTimer = null, lostShown = false;
  api.onServiceState?.(state => {
    // 연결이 끊겨 다시 붙는 중이 3초를 넘기면 알리고, 다시 붙으면 한 번 더 알린다(설계 §5.2).
    if (state?.state === 'reconnecting' && !lostTimer && !lostShown) {
      lostTimer = setTimeout(() => { lostTimer = null; lostShown = true; toast('실행 서비스 연결이 끊겼습니다. 다시 연결하는 중입니다.', { kind: 'error', timeout: 8000 }); }, 3000);
    } else if (state?.state === 'connected') {
      clearTimeout(lostTimer); lostTimer = null;
      if (lostShown) { lostShown = false; toast('실행 서비스에 다시 연결했습니다.', { kind: 'info', timeout: 3000 }); }
    }
    if (state?.mismatch && !mismatchShown) {
      mismatchShown = true;
      toast('실행 서비스가 이전 버전(v' + state.mismatch + ')으로 돌고 있습니다. 실행이 모두 끝나면 새 버전으로 바뀝니다.', { kind: 'info', timeout: 8000 });
    }
    if (appSettings.open) refreshServiceSettings();
  });
  // 화면 프로세스가 죽어 다시 떴을 때(main.cjs watchRenderer). 터미널은 restoreWorkbenchLayout이 다시 붙인다.
  api.onRendererRecovered?.(info => toast('화면이 멈춰 다시 열었습니다.' + (info?.terminals ? ' 실행 중이던 터미널 ' + info.terminals + '개는 이어집니다.' : ''),
    { kind: 'info', timeout: 10000, action: { label: '진단 보기', run: () => window.hermitDiagnostics?.() } }));
  // T24: CLI·MCP가 연 터미널을 탭으로 받는다(시작 때 살아 있던 것은 restoreWorkbenchLayout이 받는다).
  api.onServiceAdopt?.(live => {
    if (!live?.id || panes.has(live.id)) return;
    openWorkspace(live.cwd, 'shell', undefined, undefined, workAreaFor(), false, next => { next.attachLive = live; })
      .then(() => toast((live.meta?.initiator === 'mcp' ? 'MCP' : 'CLI') + '가 터미널을 열었습니다: ' + (String(live.cwd).split(/[\\/]/).filter(Boolean).at(-1) || live.cwd), { kind: 'info', timeout: 4000 }))
      .catch(report);
  });
  // T23: 이전 서비스가 정리하지 못하고 끝난 실행(장애·재부팅). 자동 재실행은 없고, 탭은 저장된 기록으로 다시 연다.
  api.onServiceRecovered?.(list => {
    const ptys = list.filter(item => item.kind === 'pty');
    const corrupt = list.some(item => item.kind === 'checkpoint' && item.reason === 'corrupt');
    if (ptys.length) {
      const reboot = ptys.every(item => item.reason === 'reboot');
      toast((reboot ? '컴퓨터를 다시 시작해' : '실행 서비스가 비정상 종료되어') + ' 터미널 ' + ptys.length + '개가 끝났습니다. 자동으로 다시 실행하지 않습니다.', { kind: reboot ? 'info' : 'error', timeout: 10000 });
    }
    if (corrupt) toast('실행 서비스 상태 파일이 손상되어 따로 보관했습니다(state.json.corrupt-*).', { kind: 'error', timeout: 10000 });
    // §5.6: 끝난 실행의 폴더에 시작 뒤 Git 변경이 있으면 결과를 확인하라고 알린다(그 탭으로 가서 변경 패널을 연다).
    for (const item of ptys.filter(entry => entry.changed === true).slice(0, 5)) {
      const folder = String(item.cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || item.cwd;
      toast('결과 미확인 · 변경 대조 필요: ' + folder + ' (서비스가 끝나기 전 이 폴더에 Git 변경이 있었습니다)', { kind: 'error', eventKey: 'service-changed:' + item.id, action: { label: '변경 보기', run: () => {
        const tab = workAreaTabList().find(candidate => candidate.panes && historyIdFor(candidate) === item.meta?.historyId);
        if (tab?.workArea) showWorkAreaTab(tab, tab.workArea);
        openReview('changes');
      } } });
    }
  });
  api.onServiceWarning?.(warning => {
    if (warningShown) return;
    warningShown = true;
    toast(warning?.code === 'disk-full' ? '실행 서비스가 기록을 저장하지 못했습니다(저장 공간 부족). 실행은 계속됩니다.' : '실행 서비스가 기록을 저장하지 못했습니다. 실행은 계속됩니다.', { kind: 'error', timeout: 8000 });
  });
}
appSettingsForm.oninput = event => {
  if (event?.target?.name === 'execution-service') {
    api.serviceConfig?.({ enabled: event.target.checked }).then(refreshServiceSettings).catch(report);
    return;
  }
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
  else openReview(panel.dataset.review || 'results');
};
byId('show-agents').onclick = () => openAgentsBoard();
byId('nav-new-terminal').onclick = () => openNewTabMenu(byId('nav-new-terminal'));
// 10.1: 목적별 작업 3종은 구성·미리보기까지만 열고 자동 실행·외부 API 호출을 하지 않는다.
function openGoalPresetPreview(kind) {
  const cwd = currentPane()?.promptDirectory || currentPane()?.cwd || actionTask()?.cwd || '';
  const presets = {
    review: {
      title: '구현 후 다른 에이전트 검토',
      desc: '현재 작업 폴더의 변경 사항을 다른 에이전트로 검토할 초안을 준비합니다. 확인 전까지 실행하지 않습니다.',
      draft: '현재 변경 사항의 경계값, 오류 처리, 회귀 가능성을 파일과 줄 번호 근거로 검토해 줘.'
    },
    plan: {
      title: '리드와 계획 세우기',
      desc: '리드 채팅으로 단계별 계획을 세울 초안을 준비합니다. 확인 전까지 메시지를 보내지 않습니다.',
      draft: '현재 폴더의 구조를 파악하고 구현·검증 단계 계획을 세워 줘.'
    },
    test: {
      title: '실패한 테스트 분석',
      desc: '최근 실패한 테스트 명령과 오류 위치를 기준으로 원인 분석 초안을 준비합니다.',
      draft: '최근 실패한 테스트의 원인과 최소 수정 방안을 분석해 줘.'
    }
  };
  const cfg = presets[kind];
  if (!cfg) return;
  const content = toolDialog(cfg.title + ' (미리보기)');
  if (!content) return;
  const info = document.createElement('p');
  info.className = 'tool-muted';
  info.textContent = cfg.desc + (cwd ? ' · 대상: ' + cwd : '');
  const ta = document.createElement('textarea');
  ta.rows = 5;
  ta.value = cfg.draft;
  ta.setAttribute('aria-label', cfg.title + ' 초안 미리보기');
  const row = document.createElement('div');
  row.className = 'actions';
  const copyBtn = button('초안 복사', async () => {
    await api.copy(ta.value);
    toast('초안을 클립보드에 복사했습니다(자동 실행 없음).', { kind: 'info', timeout: 2200 });
  });
  const openChatBtn = button('새 채팅에 초안 담기', () => {
    window.toolsDialog?.close();
    const ctl = window.openAgentChatTab?.({ provider: kind === 'review' ? 'claude' : 'codex', cwd, area: workAreaFor() });
    if (ctl?.composerBar) ctl.composerBar.setValue?.(ta.value);
  });
  openChatBtn.className = 'primary';
  row.append(copyBtn, openChatBtn);
  content.append(info, ta, row);
}
window.openGoalPresetPreview = openGoalPresetPreview;

const menuLaunchDialog = byId('menu-launch-dialog');
if (menuLaunchDialog) {
  menuLaunchDialog.dataset.search = 'worktree branch 새 브랜치 상세 열기 터미널';
  menuLaunchDialog.onclick = () => { tabMenu.hidePopover(); openLaunchDialog(); };
}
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
  // U4-D: 오른쪽 패널이 특정 패인에 고정돼 있으면 그 패인의 폴더를 따른다.
  const pinned = window.hermitReviewPin?.getPane?.();
  if (pinned?.cwd) return pinned.cwd;
  if (!pinned && !window.hermitReviewPin?.hasClosedPin() && ['document','chat'].includes(window.hermitSelection?.get()?.view?.kind)) return focusedPanel.workArea?.current?.cwd || null;
  if (window.hermitReviewPin?.hasClosedPin()) return null;
  // 터미널을 연 폴더(작업 세션이면 그 worktree)를 기준으로 본다. 셸 안에서 cd해도 검토 대상은 바뀌지 않는다.
  return focusedPanel.terminalTab?.activePane?.cwd || focusedPanel.previewCwd || actionTask()?.cwd || currentPane()?.cwd;
}

function resetGit() {
  gitReviewCwd = reviewCwd();
  gitEpoch++;
  window.hermitChangesSession?.renderSummary(null);
  chosenPatch = undefined;
  openedChange = undefined;
  lastSnapshot = undefined;
  byId('patch-review').hidden = true;
  byId('changes-list').replaceChildren();
  byId('git-branch').textContent = '';
  byId('review-changes-count').textContent = '';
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
  if (window.hermitIssues?.getView?.() === 'issue') {
    list.textContent = 'GitHub Issue 확인 중…';
    try { await window.hermitIssues.render({ list, link, cwd: reviewCwd(), isCurrent: () => epoch === githubEpoch }); }
    catch { if (epoch === githubEpoch) list.textContent = 'Issue 목록을 읽지 못했습니다.'; }
    finally { if (epoch === githubEpoch) refresh.disabled = false; }
    return;
  }
  list.textContent = 'GitHub PR 확인 중…';
  try {
    const cwd = reviewCwd();
    const state = byId('github-state').value;
    const scope = byId('github-scope').value;
    const result = window.hermitPrLinks?.fetchPulls ? await window.hermitPrLinks.fetchPulls(cwd, state, scope) : await api.githubPulls(cwd, state, scope);
    if (epoch !== githubEpoch) return;
    if (!result) {
      list.textContent = 'GitHub origin이 있는 작업 폴더를 선택하세요.';
      return;
    }
    link.textContent = result.repository + ' ↗';
    link.title = result.repository;
    link.onclick = () => api.githubOpen(result.repository).catch(report);
    link.hidden = false;
    const prBadge = byId('review-github-count');
    if (prBadge) prBadge.textContent = result.pulls?.length ? String(result.pulls.length) : '';
    list.textContent = result.error ?? (result.pulls.length ? '' : '선택한 조건의 PR이 없습니다.');
    const links = window.hermitPrLinks?.linkRuns?.(result.pulls ?? []) ?? new Map();
    for (const pr of result.pulls ?? []) {
      const row = button('#' + pr.number + ' ' + pr.title, () => showPullDetails(cwd, result.repository, pr));
      row.className = 'github-pr';
      const detail = document.createElement('small');
      const prState = pr.isDraft && pr.state === 'OPEN' ? '초안' : ({ OPEN: '열림', CLOSED: '닫힘', MERGED: '병합' })[pr.state];
      const review = ({ APPROVED: '승인됨', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '검토 대기' })[pr.reviewDecision];
      detail.textContent = [prState, pr.author?.login, pr.headRefName, review, pr.updatedAt?.slice(0, 10)].filter(Boolean).join(' · ');
      row.dataset.state = pr.state;
      row.append(detail);
      list.append(window.hermitPrLinks?.wrapRow ? window.hermitPrLinks.wrapRow(row, { cwd, repository: result.repository, pr, link: links.get(pr.number) ?? null }) : row);
    }
  } catch {
    if (epoch === githubEpoch) list.textContent = '저장소 정보를 읽지 못했습니다.';
  } finally {
    if (epoch === githubEpoch) refresh.disabled = false;
  }
}
window.refreshGitHub = refreshGitHub;
window.reviewCwd = reviewCwd;

// kind(3차 분석 C1): no-folder·not-repo·clean·error. 보이는 도구줄을 상태에 맞게 줄인다(renderer/styles/round3.css).
function noteChanges(message, kind = 'error', hint = '') {
  const note = document.createElement('p');
  note.className = 'empty';
  note.textContent = message;
  if (hint) {
    const small = document.createElement('small');
    small.className = 'empty-hint';
    small.textContent = hint;
    note.append(small);
  }
  byId('changes-view').dataset.empty = kind;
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
  if (byId('results-panel').dataset.review !== 'changes' ||
      byId('results-panel').dataset.collapsed === 'true') return;
  if (!cwd) {
    byId('git-branch').textContent = '폴더 없음';
    byId('review-changes-count').textContent = '';
    noteChanges('연결된 폴더가 없습니다.', 'no-folder', '프로젝트 폴더에서 연 터미널을 고르면 그 폴더의 변경이 여기에 보입니다.');
    return;
  }
  // 기록한 검토 폴더가 지금 그릴 폴더와 다르면(예: 노트 탭을 닫는 순간 선택 정보가 늦어 null로 기록됨) 먼저 맞춘다.
  // 그대로 두면 다음 포커스 확인에서 폴더가 바뀐 것으로 보아 검토 상태를 지웠다(9d 뒤 9e: 방금 연 파일의 선택 표시가 사라짐).
  if (cwd !== gitReviewCwd) { resetGit(); return; }
  ensureGitWatch(cwd);
  if (gitBusyFor === cwd) { gitRefreshAgain = true; return; }
  const epoch = gitEpoch;
  gitBusyFor = cwd;
  try {
    const visible = chosenPatch;
    const target = visible?.content !== undefined && visible.kind !== 'base' ? { name: visible.name, kind: visible.kind } : undefined;
    const { patch: content, ...snapshot } = await api.gitStatus(cwd, target);
    if (epoch !== gitEpoch || cwd !== reviewCwd()) return;
    const key = JSON.stringify(snapshot);
    let preserve = !!chosenPatch && (!!chosenPatch.selected.size || reviewNoteEditorOpen());
    if (target && chosenPatch === visible) {
      const entry = snapshot.files.find(file => file.name === visible.name && file.kind === visible.kind);
      if (content !== visible.content && preserve) byId('reload-patch').hidden = false;
      else if (entry && content !== visible.content && !force) await openPatch(cwd, entry, byId('changes-list').querySelector('[aria-current=true]'), content);
    }
    // 검토 범위(review-scope.mjs): 바뀐 것이 없어도 파일 내용이 다시 바뀌었을 수 있어 지문은 늘 다시 받는다.
    if (!force && key === lastSnapshot) { window.hermitReviewScope?.refresh(cwd); return; }
    lastSnapshot = key;
    const fileCount = new Set(snapshot.files.map(file => file.name)).size;
    // 브랜치는 머리줄에 있으므로 여기는 개수만. 탭에도 파일 수를 붙인다.
    byId('git-branch').textContent = snapshot.root ? '파일 ' + fileCount +
      (snapshot.files.length > fileCount ? ' · 변경 ' + snapshot.files.length + '건' : '') : 'Git 저장소가 아님';
    byId('review-changes-count').textContent = snapshot.root && fileCount ? String(fileCount) : '';
    if (!window.hermitReviewScope) window.hermitChangesSession?.renderSummary?.(snapshot);
    renderCommitBox(cwd, snapshot);
    renderReviewNotes();
    if (!snapshot.root) { noteChanges('Git 저장소가 아닙니다.', 'not-repo'); return; }
    delete byId('changes-view').dataset.empty;
    // '기준 대비' 범위는 review-scope.mjs가 목록을 그린다(커밋한 변경도 포함하므로 git status와 다르다).
    if (window.hermitReviewScope && window.hermitReviewScope.scope() !== 'uncommitted') { window.hermitReviewScope.refresh(cwd); return; }
    if (!snapshot.files.length) noteChanges('변경된 파일이 없습니다.', 'clean');
    else {
      const list = byId('changes-list');
      const scroll = list.dataset.folder === cwd ? list.scrollTop : 0;
      list.dataset.folder = cwd;
      list.replaceChildren();
      const appendEntryRow = (entry, kind) => {
        const row = button('', () => {
          openedChange = { name: entry.name, kind: entry.kind };
          for (const file of byId('changes-list').querySelectorAll('.change-file')) file.setAttribute('aria-current', String(file === row));
          openDiffTab(cwd, entry).catch(report);
        });
        row.className = 'change-file';
        row.dataset.kind = kind;
        row.dataset.file = entry.name;
        row.title = (entry.from ? entry.from + ' → ' : '') + entry.name;
        const slash = entry.name.lastIndexOf('/');
        const name = document.createElement('span');
        name.className = 'change-name';
        const baseName = entry.name.slice(slash + 1);
        name.textContent = baseName.length > 44 ? baseName.slice(0,19)+'…'+baseName.slice(-22) : baseName;
        name.title = baseName;
        const folder = document.createElement('span');
        folder.className = 'change-folder';
        // T09: 긴 폴더 경로는 가운데를 줄인다(앞 폴더와 바로 위 폴더가 함께 보이게). 전체는 행 툴팁.
        const folderPath = slash > 0 ? entry.name.slice(0, slash) : '';
        folder.textContent = folderPath.length > 40 ? folderPath.slice(0, 14) + '…' + folderPath.slice(-24) : folderPath;
        const code = document.createElement('span');
        code.className = 'change-code';
        code.textContent = kind === 'new' ? '??' : kind === 'conflict' ? 'U' : entry.code ?? 'M';
        code.setAttribute('aria-hidden', 'true');
        const stat = document.createElement('span');
        stat.className = 'change-stat';
        if (Number.isFinite(entry.added)) {
          const added = document.createElement('ins');
          added.textContent = '+' + entry.added;
          const removed = document.createElement('del');
          removed.textContent = '−' + entry.removed;
          stat.append(added, removed);
          if (window.hermitDiffMeter) stat.append(window.hermitDiffMeter(entry.added, entry.removed));
        } else if (entry.added === null) stat.textContent = '바이너리';
        row.append(code, name, folder, stat);
        const current = chosenPatch ?? openedChange;
        row.setAttribute('aria-current', String(current?.name === entry.name && current?.kind === entry.kind));
        const staged = kind === 'staged';
        const toggle = button(staged ? '−' : '+', () => runGitAction(cwd,
          () => staged ? api.gitUnstage(cwd, [entry.name]) : api.gitStage(cwd, [entry.name])));
        toggle.className = 'stage-toggle';
        setPanelIcon(toggle, staged ? 'minus' : 'plus');
        toggle.title = toggle.ariaLabel = entry.name + (staged ? ' 스테이지 취소' : ' 스테이지');
        const previewButton = button('', () => openPatch(cwd, entry, row));
        previewButton.className = 'stage-toggle diff-preview';
        setPanelIcon(previewButton, 'panel-right');
        previewButton.title = previewButton.ariaLabel = entry.name + ' 줄 선택·리뷰 노트 (오른쪽 미리보기)';
        const line = document.createElement('div');
        line.className = 'change-row';
        line.append(row, previewButton, toggle);
        list.append(line);
      };

      const partitioned = window.hermitChangesSession
        ? await window.hermitChangesSession.partitionFiles(cwd, snapshot, key)
        : { hasSessionGroup: false, sessionFiles: [], otherFiles: snapshot.files };
      if (epoch !== gitEpoch || cwd !== reviewCwd()) return;

      if (partitioned.hasSessionGroup) {
        const collapsed = collapsedChangeGroups.has('session');
        const heading = button('세션 기준점 이후 ' + partitioned.sessionFiles.length, () => {
          if (collapsedChangeGroups.has('session')) collapsedChangeGroups.delete('session'); else collapsedChangeGroups.add('session');
          lastSnapshot = undefined;
          refreshGit(true);
        });
        heading.className = 'change-group';
        heading.dataset.kind = 'session';
        heading.setAttribute('aria-expanded', String(!collapsed));
        list.append(heading);
        if (!collapsed) {
          for (const entry of partitioned.sessionFiles) appendEntryRow(entry, entry.kind);
        }
      }

      const restFiles = partitioned.hasSessionGroup ? partitioned.otherFiles : snapshot.files;
      if (partitioned.hasSessionGroup && restFiles.length) {
        const otherHead = document.createElement('div');
        otherHead.className = 'change-group change-group-divider';
        otherHead.textContent = '그 밖의 작업 트리 ' + restFiles.length;
        list.append(otherHead);
      }

      for (const [kind, title] of [['conflict', '충돌'], ['staged', '스테이징됨'], ['unstaged', '작업 트리 변경'], ['new', '새 파일']]) {
        const entries = restFiles.filter(entry => entry.kind === kind);
        if (!entries.length) continue;
        const collapsed = collapsedChangeGroups.has(kind);
        const heading = button(title + ' ' + entries.length, () => {
          if (collapsedChangeGroups.has(kind)) collapsedChangeGroups.delete(kind); else collapsedChangeGroups.add(kind);
          lastSnapshot = undefined;
          refreshGit(true);
        });
        heading.className = 'change-group';
        heading.dataset.kind = kind;
        heading.setAttribute('aria-expanded', String(!collapsed));
        list.append(heading);
        if (collapsed) continue;
        for (const entry of entries) appendEntryRow(entry, kind);
      }
      // T09: 경로 검색·상태 필터를 먼저 적용한 뒤 스크롤을 되돌린다(필터가 나중에 위쪽 행을 숨기면 스크롤 고정이 위치를 당긴다).
      window.hermitChangesTree?.apply?.();
      list.scrollTop = scroll;
    }
    if (openedChange && !snapshot.files.some(f=>f.name===openedChange.name && f.kind===openedChange.kind)) openedChange = undefined;
    if (chosenPatch && chosenPatch.kind !== 'base' && !snapshot.files.some(file => file.name === chosenPatch.name && file.kind === chosenPatch.kind)) {
      chosenPatch = undefined;
      byId('patch-review').hidden = true;
    }
    if (force && chosenPatch && !preserve && chosenPatch === visible) await openPatch(cwd, chosenPatch, byId('changes-list').querySelector('[aria-current=true]'), content);
    window.hermitReviewScope?.refresh(cwd);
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
  byId('attach-chat').disabled = byId('attach-diff').disabled = true;
  byId('add-review-note').disabled = true;
  for (const file of byId('changes-list').querySelectorAll('.change-file')) file.setAttribute('aria-current', String(file === row));
  byId('patch-title').textContent = entry.name + ' · ' + ({ staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[entry.kind] ?? '');
  let content;
  try { content = currentContent ?? await readReviewPatch(cwd,entry); patch.content = content; }
  catch (error) { if (chosenPatch === patch) area.textContent = error.message; return; }
  if (chosenPatch !== patch || cwd !== reviewCwd()) return;
  if (!/^@@ /m.test(content)) {
    area.textContent = content.trim() || '표시할 텍스트 변경이 없습니다.';
    return;
  }
  let oldLine, newLine;
  const fragment = document.createDocumentFragment();
  const wordRows = []; // G4a: 단어 단위 강조할 줄(짝지은 삭제·추가)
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
    line.dataset.index = String(index); // G4c: 헝크·줄 스테이징이 diff 안 위치로 patch를 만든다
    const before = document.createElement('span');
    before.className = 'patch-number';
    before.textContent = oldNumber;
    const after = document.createElement('span');
    after.className = 'patch-number';
    after.textContent = newNumber;
    const body = document.createElement('span');
    body.className = 'patch-code';
    body.textContent = hunk ? '@@ ' + (hunk[3].trim() || '변경 구간 ' + hunk[2] + '행부터') : text;
    wordRows.push({ type: hunk ? 'hunk' : code === '-' ? 'remove' : code === '+' ? 'add' : 'context', text, cell: body });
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
        byId('attach-chat').disabled = byId('attach-diff').disabled = !patch.selected.size;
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
  window.diffView?.annotateWords(wordRows);
  for (const item of wordRows) {
    if (!item.words) continue;
    item.cell.replaceChildren(item.text[0]);
    for (const part of diffView.splitByRanges(item.text.slice(1), 0, item.words)) {
      if (!part.marked) { item.cell.append(part.text); continue; }
      const mark = document.createElement('mark');
      mark.className = 'diff-word';
      mark.textContent = part.text;
      item.cell.append(mark);
    }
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
  byId('attach-chat').disabled = byId('attach-diff').disabled = byId('add-review-note').disabled = true;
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

function readWorkspaceChanges(cwd) {
  return api.gitStatus(cwd);
}

function readReviewPatch(cwd, entry) {
  if (entry.kind === 'base') return window.readBaseDiff(cwd,entry);
  return api.gitDiff(cwd,entry.name ?? entry.file,entry.kind);
}

async function freshSelection(patch) {
  if (!patch?.selected.size || patch !== chosenPatch) return false;
  const version = gitEpoch;
  const selection = [...patch.selected.keys()].join(',');
  const text = await readReviewPatch(patch.cwd,patch);
  if (patch !== chosenPatch || version !== gitEpoch || patch.cwd !== reviewCwd() ||
      selection !== [...patch.selected.keys()].join(',')) return false;
  if (text === patch.content) return true;
  byId('reload-patch').hidden = false;
  toast('선택한 변경이 달라졌습니다. 최신 변경을 다시 보세요.', {kind:'warn'});
  return false;
}

byId('attach-chat').onclick = event => {
  const patch = chosenPatch;
  if (!patch?.selected.size) return;
  const {left,top} = event.currentTarget.getBoundingClientRect();
  const chats = window.hermitAgentChat.activeChats;
  const matches = chat => terminalFolderKey(chat.getState().cwd) === terminalFolderKey(patch.cwd) && !chat.getState().worktree;
  const entries = [...chats.values()].filter(matches).map(chat => [
    (chat.tab.name || chat.getState().provider) + ' · ' + patch.cwd, async () => {
      try {
        if (!await freshSelection(patch) || chats.get(chat.chatId) !== chat || !matches(chat)) return;
        const {range,excerpt} = selectedDiffReference(patch);
        const bar = chat.composerBar;
        const before = bar.getValue();
        bar.setValue((before ? before + '\n\n' : '') + range + '\n\x60\x60\x60diff\n' + excerpt + '\n\x60\x60\x60');
        bar.textarea.dispatchEvent(new Event('input', {bubbles:true}));
        activateWorkAreaTab(chat.tab);
        bar.focus();
      } catch (error) { report(error); }
    }
  ]);
  if (!entries.length) return toast('같은 작업 폴더의 채팅을 먼저 여세요. · ' + patch.cwd, {kind:'info'});
  showContextMenu(entries,left,top,'첨부할 대화');
};

byId('attach-diff').onclick = async () => {
  if (!await freshSelection(chosenPatch).catch(report)) return;
  const { range, excerpt } = selectedDiffReference(chosenPatch);
  const kind = { staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[chosenPatch.kind];
  window.ptyBridge.pasteToActiveTerminal('검토 대상: ' + range + (kind ? ' (' + kind + ')' : '') + '\n```diff\n' + excerpt + '\n```\n\n검토 메모: ',
    { label: 'diff 줄 ' + chosenPatch.selected.size + '개' }).catch(report);
};

// diff 크게 보기: 선택한 파일의 diff를 편집 영역의 diff 탭(한 줄·좌우, hunk 이동)으로 연다. 검토 패널은 그대로 둔다.
byId('expand-diff').onclick = () => {
  if (chosenPatch) window.openDiffTab(chosenPatch.cwd, chosenPatch).catch(report);
};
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
let panelRefreshTimer, reviewOwner;
onWorkspacePanelFocus = (switchOnly = false) => {
  const task = focusedPanel.workArea?.current?.task;
  if (task) {
    scheduleMarkTaskSeen(task);
    if (task !== selectedTask) {
      selectTaskFocus(task);
    }
  }
  // 변경 목록에서 연 diff 탭이 앞에 오면 터미널 탭이 아니어서 주인이 그 diff 탭으로 바뀌었고, 검토 상태를 지워(resetGit)
  // 방금 연 파일의 선택 표시와 목록이 사라졌다(9e-review-views). diff 탭은 주인을 바꾸지 않는다(폴더가 바뀌면 아래에서 여전히 지운다).
  const currentTab = focusedPanel.workArea?.current;
  const owner = window.hermitReviewPin?.pinnedId() ?? focusedPanel.terminalTab?.activePane?.id ?? (currentTab?.diffEntry && reviewOwner ? reviewOwner : currentTab);
  if (reviewOwner !== owner || reviewCwd() !== gitReviewCwd) {
    reviewOwner = owner;
    resetGit();
  }
  clearTimeout(panelRefreshTimer);
  const refresh = () => {
    tasksSidebar();
    renderPlanner();
    updateExportButtons();
    window.filesRootMaybeChanged?.();
    window.hermitGitStatusbar?.refresh();
    window.hermitReviewHeader?.render();
  };
  if (switchOnly === true) panelRefreshTimer = setTimeout(refresh,130);
  else refresh();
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
  if (window.hermitWelcomeTui && !checklist) {
    window.hermitWelcomeTui.render(area, { refresh });
    return;
  }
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
    quickAction('terminal', '터미널 열기', '도구·위치·worktree 선택', () => openLaunchDialog(area), true),
    quickAction('terminal', '셸 바로 열기', 'Ctrl+T · 기본 셸', () => newShellTab(undefined, area)),
    quickAction('folder-plus', '프로젝트 폴더 추가', '사이드바에 고정', () => addProjectFolder())
  );
  for (const provider of hermitAgents.ids) {
    const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(provider, { size: 18 }) : agentMark(provider);
    actions.append(quickAction(tile, agentName({ provider }), '이 패널에서 CLI 바로 열기', async () => {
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
      const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(task.provider, { size: 18 }) : agentMark(task.provider);
      open.append(tile, name, where, age);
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

// 하단 상태바 사용량은 renderer/views/agent-usage.mjs에서 맡는다.
setPanelIcon(byId('sleep-icon'), 'moon');
setPanelIcon(byId('resource-icon'), 'resource');

function showSleepState(state) {
  const label = byId('sleep-label');
  label.textContent = state.mode === 'off' ? '절전 허용'
    : state.active ? '절전 방지 중' : '터미널 대기';
  const btn = byId('sleep-button');
  btn.dataset.active = String(state.active);
  btn.dataset.sleepState = state.mode === 'off' ? 'off' : (state.active ? 'active' : 'standby');
  btn.setAttribute('aria-label', '컴퓨터 절전 방지: ' + label.textContent);
  setPanelIcon(byId('sleep-icon'), state.mode === 'off' ? 'moon' : 'coffee');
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

tasksSidebar();
document.addEventListener('DOMContentLoaded', () => restoreWorkbenchLayout().catch(report).finally(() => {
  const last = tasks.find(task => task.id === localStorage.getItem('agent-last-task'));
  if (last) selectTaskFocus(last);
  renderPlanner();
  resetGit();
  for (const leaf of panelTree.querySelectorAll('.workspace-panel')) if (!leaf.workArea.tabs.size) renderWelcome(leaf.workArea);
  tasksSidebar();
  // 배치(작업 세션 탭)를 다 연 뒤: 파이프라인 복원은 이 신호를 기다려 단계 터미널이 열렸는지 본다.
  window.hermitLayoutRestored = true;
  document.dispatchEvent(new Event('hermit-layout-restored'));
}), { once: true });
