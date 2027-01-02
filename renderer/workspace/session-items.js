// 열린 터미널과 채팅 하나하나의 사실을 읽는다. 왼쪽 목록·탭·패널 머리·관제·상태줄이 모두 이 항목을 쓴다. (2/11)
// 여기서는 줄을 그리지 않는다. 줄은 views/side-panel.mjs가 그린다.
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
  if (document.hidden) gitHeadsStale = true;
  else scheduleSidebarRuns();
});
// 창이 숨은 동안 바뀐 것은 다시 보일 때 한 번에 그린다.
let gitHeadsStale = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !gitHeadsStale) return;
  gitHeadsStale = false;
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
// 셸 없이 띄운 칸은 끝나도 돌아갈 셸이 없으므로 그 에이전트로 남는다.
function paneAgent(pane) {
  if (pane.direct && isAgentLauncher(pane.launcher)) return pane.launcher;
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
      state: 'idle', text: tab.slept ? '재움' : '열지 않음', since: task.activeAt ?? task.createdAt ?? null, timeKind: 'activity', signalAt: 0
    });
  }
  // F10: 아직 띄우지 않은 셸 탭도 줄로 보인다(누르면 그때 뜬다).
  for (const tab of workAreaTabList()) {
    if (!tab.shellEntry && !(tab.slept && tab.historyPlaceholder)) continue;
    const head = gitHeadFor(tab.cwd), projectFolder = folderProject(tab.cwd, head);
    items.push({ id: 'tab:' + (tab.shellEntry?.historyId ?? tab.historyId ?? tab.cwd + tab.name), pane: null, tab, task: null, cwd: tab.cwd, agent: tab.historyMeta?.provider ?? 'shell',
      project: projectNameOf(projectFolder), projectFolder, branch: head?.branch ?? '', location: terminalLocation(tab), name: tab.name,
      state: 'idle', text: tab.slept ? '재움' : '열지 않음', since: tab.slept ?? null, timeKind: 'activity', signalAt: 0 });
  }
  items.push(...chatItems());
  const distinguished = model.distinguish(items);
  return window.hermitSidebarModel?.markDuplicateRowNames
    ? window.hermitSidebarModel.markDuplicateRowNames(distinguished, model.agentLabel)
    : distinguished;
}

// B10: 채팅 UI 탭도 같은 항목(작업 중·승인 대기·완료·실패)으로 넣어 응답 필요·현황판·분할 지도가 함께 읽는다.
// 패인이 없으므로(pane: null) 키 보내기·중단 같은 터미널 동작은 붙지 않는다. 사이드바 줄은 chatSidebarRow가 그린다.
function chatItems() {
  const out = [];
  for (const ctl of window.hermitAgentChat?.activeChats?.values?.() ?? []) {
    const tab = ctl.tab;
    if (!tab?.workArea) continue;
    const status = ctl.status?.() ?? { state: 'idle' };
    window.hermitWork?.compare('chat:' + ctl.chatId, status, undefined, () => (window.hermitAgentChat?.activeChats?.has(ctl.chatId) ? ctl.status?.() ?? null : null), { kind: 'chat' });
    const info = ctl.getState?.() ?? {};
    const cwd = info.cwd || tab.cwd || '';
    const head = cwd ? gitHeadFor(cwd) : null;
    const projectFolder = cwd ? folderProject(cwd, head) : '';
    const ask = status.state === 'waiting' ? ctl.ask?.() ?? null : null;
    out.push({
      ask, detectedSummary: ask?.text ?? '', doing: status.state === 'working' ? ctl.doing?.() ?? null : null,
      id: 'chat:' + ctl.chatId, isChat: true, pane: null, tab, task: null, cwd,
      agent: info.provider || tab.provider || 'custom',
      project: projectFolder ? projectNameOf(projectFolder) : '', projectFolder,
      branch: info.branch || head?.branch || '', location: terminalLocation(tab), name: tab.name || '',
      state: status.state, waitKind: status.waitKind ?? null, text: window.hermitWorkState.workStateText(status), backgroundTasks: status.backgroundTasks,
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
  const item = readPaneItem(pane);
  // 옛 판정(이 함수)과 작업 저장소의 판정을 견준다. 어긋남이 이어지면 저장소가 앱 로그에 남긴다.
  if (item) window.hermitWork?.compare(pane.id, { state: item.state, waitKind: item.waitKind, since: item.since },
    { handoff: item.handoff, handoffFailed: item.handoffFailed || (pane.agentState === 'missing' && !!item.task?.handoffGroup), shellStartElapsedMs: item.shellStartElapsedMs },
    () => { const again = panes.has(pane.id) ? readPaneItem(pane) : null; return again && { state: again.state, waitKind: again.waitKind, since: again.since }; });
  const step = item?.task ? stepOfTask(item.task.id) : null;
  if (step) window.hermitWork?.compareStep(pane.id, step, () => (panes.has(pane.id) ? stepOfTask(item.task.id) : null));
  return item;
}
function stepOfTask(taskId) {
  const dag = window.hermitDag?.nodeForTask?.(taskId);
  if (dag?.node) return { key: dag.run.id + ':' + dag.node.id, status: dag.node.status };
  const flow = window.hermitOrchestrator?.runForTask?.(taskId);
  const step = flow?.run?.steps?.[flow.stepIndex];
  return step ? { key: flow.run.id + ':' + step.id, status: flow.run.status === 'interrupted' ? 'interrupted' : step.status } : null;
}
// 이 작업이 맡은 단계의 사실(대표 상태가 읽는다). 닫은 끊김과 끝난 실행의 실패는 더 알리지 않는다.
function stepFactsOf(taskId) {
  const attention = window.hermitRunAttention;
  const dag = window.hermitDag?.nodeForTask?.(taskId);
  if (dag?.node) {
    const blocked = dag.node.status === 'blocked' ? attention.blockedInfo(dag.node) : null;
    return { status: dag.run.status === 'aborted' ? 'aborted' : dag.node.status, approval: Boolean(blocked?.approval), reason: blocked?.label ?? (dag.node.status === 'failed' ? String(dag.node.error ?? '').split('\n', 1)[0].slice(0, 120) : '') };
  }
  const flow = window.hermitOrchestrator?.runForTask?.(taskId), step = flow?.run?.steps?.[flow.stepIndex];
  if (!step) return null;
  if (flow.run.status === 'interrupted' && flow.stepIndex === flow.run.currentIndex) return attention.canDismiss(flow.run) ? { status: 'interrupted', reason: attention.runSummary(flow.run).text } : null;
  return { status: step.status, approval: false, reason: step.status === 'failed' ? String(step.error ?? '').split('\n', 1)[0].slice(0, 120) : '' };
}
function readPaneItem(pane) {
  const model = window.hermitTerminalModel;
  const tab = pane?.tab;
  if (!model || !tab) return null;
  const task = tab.task ?? null;
  const state = task ? runtime(task) : null;
  const run = pane.runId ? liveRuns.get(pane.runId) : null;
  const cwd = pane.promptDirectory || pane.cwd || task?.cwd || '';
  const head = gitHeadFor(cwd);
  const projectFolder = task ? taskProjectFolder(task) : folderProject(cwd, head);
  const told = (task ? state.tuiState : pane.hookState) ?? null;
  // 알려 온 상태(훅·신호)와 화면 읽기를 합치는 규칙은 session-state.mjs의 turnOf 하나다(B13 포함).
  const tui = window.hermitSessionState.turnOf({ agent: paneAgent(pane), told, by: run?.evidence ?? null, signal: run?.signal ?? null,
    screen: { state: pane.detectedState, busy: pane.screenBusy } });
  const signalled = run?.evidence === 'osc';
  const waitKind = tui === 'waiting'
    ? ((signalled ? run.waitKind : null) ?? pane.detectedWaitKind ?? (paneAgent(pane) === 'claude' ? run?.waitKind : null) ?? 'waiting')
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
    // 승인 바·확인함·왼쪽 상자가 같은 요청을 같은 번호로 부른다(main/runs.cjs가 기다림마다 올린다).
    waitSeq: tui === 'waiting' ? run?.waitSeq ?? 0 : null,
    waitingSince,
    detectedSummary: pane.detectedSummary || run?.waitDetail || run?.detail || '',
    runStatus: run?.status,
    step: task ? stepFactsOf(task.id) : null,
    checking: Boolean(task && window.hermitReviewHeader?.isChecking?.(task.id)),
    outputAt: pane.lastOutputAt ?? 0,
    screenBusy: Boolean(pane.screenBusy),
    openTool: Boolean(run?.tools?.some(tool => !tool.done)),
    evidenceSource: told ? (signalled ? 'osc' : 'hook') : (pane.detectedState ? 'screen' : (run?.status === 'running' ? 'process' : 'none')),
    confidence: told ? (signalled ? 'observed' : 'authoritative') : (pane.detectedState ? 'inferred' : (run?.status === 'running' ? 'observed' : 'unknown')),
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
    agentStartElapsedMs: run?.startedAt ? Date.now() - run.startedAt : Infinity,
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
  // 훅 없이 일하는 것을 처음 본 때. 훅이 오거나 멈추면 지운다.
  const quietWork = (pane.screenBusy || (signalled && tui === 'working')) && (pane.hookAt ?? 0) < (run?.startedAt ?? 0);
  pane.quietWorkAt = quietWork ? pane.quietWorkAt || Date.now() : 0;
  const hookTrouble = pane.running ? window.hermitHookHealth?.hookHealth({ agent: raw.agent, refusedAt: pane.hookRefused?.at, refusedCount: pane.hookRefused?.count, hookAt: pane.hookAt, startedAt: run?.startedAt, workSeenAt: pane.quietWorkAt }) ?? null : null;
  return { ...raw, ...view, session, hookTrouble, signalAt: run?.lastEventAt ?? pane.commandRunning?.at ?? pane.lastResult?.at ?? 0 };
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
