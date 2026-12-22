// 앱 밖 hermit 명령에 넘기는 목록, 파이프라인 묶음, 프로젝트 메뉴. (4/10)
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

