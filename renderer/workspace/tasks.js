// 작업(task) 목록과 실행(run) 상태, 화면 공용 도우미. (1/10)
// renderer/workspace의 고전 스크립트들은 예전 workspace.js 한 파일을 순서대로 나눈 것이다. 전역을 함께 쓰고
// index.html에 적힌 순서로 읽힌다. 읽는 즉시 도는 코드는 뒤 파일의 이름을 쓸 수 없다(test/workspace-order.test.cjs).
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

