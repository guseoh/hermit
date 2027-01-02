// 작업 세션(터미널)과 에이전트 상태, 알림, PR 피드백 감시, 작업 이름. (5/10)
// ── 작업 세션(터미널) ──────────────────────────────────────────────────────
function sessionLauncher(task) {
  return hermitAgents.isAgent(task.provider) ? task.provider : 'shell';
}

// 에이전트 대화를 이어 갈 ID. Claude는 작업마다 세션 ID를 정해 두고(채팅 시절 작업은 그때의 세션 ID),
// Codex와 Antigravity는 hook이 알려 준 대화 ID(task.threadId)로 이어 연다. ID를 모르면 최근 대화를 짐작하지 않고 새로 연다.
async function sessionSpec(task) {
  const launcher = sessionLauncher(task);
  if (launcher === 'claude') {
    if (!uuidPattern.test(task.sessionId ?? '')) {
      task.sessionId = await api.taskLegacySession(task.id).catch(() => null) ?? crypto.randomUUID();
      persist();
    }
    return { launcher, session: { id: task.sessionId } };
  }
  if (['codex', 'agy'].includes(launcher) && uuidPattern.test(task.threadId ?? '')) return { launcher, session: { id: task.threadId } };
  return { launcher, session: undefined };
}

// 작업 세션 탭을 연다(이미 있으면 그 탭으로). prompt가 있으면 에이전트가 준비되면 붙여 넣고, submit이면 보낸다.
// 템플릿으로 시작한 작업은 그 프로필의 실행 파일로 연다. 다른 작업의 기본값(agent-exe-*)은 건드리지 않는다.
function taskExecutable(task, launcher) {
  const own = task?.profileId ? window.hermitProfiles?.list().find(profile => profile.id === task.profileId && profile.launcher === launcher)?.executable : null;
  return own || localStorage.getItem('agent-exe-' + launcher) || undefined;
}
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
  const pane = await openWorkspace(task.cwd, launcher, session, taskExecutable(task, launcher), target, activate, tab => {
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
  // 전에 쓰던 agy 작업인데 대화 ID를 모른다(훅 미설치 등): 새 대화로 열렸다고 알리고 인계를 권한다.
  else if (launcher === 'agy' && !session && (existing || savedHistoryIds.has(task.id))) {
    toast('이 작업의 Antigravity 대화 ID를 몰라 새 대화로 열었습니다.', { eventKey: 'agy-no-session:' + task.id, target: { taskId: task.id },
      action: { label: '인계 만들기', run: () => window.openHandoff(task, { pane }) } });
  }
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

  // CLI가 폴더 신뢰·승인을 묻고 있거나 사용자가 치던 글이 있으면 끼어들지 않는다(Enter가 그 답이 된다). 그때는 띠의 '지금 보내기'로만 보낸다.
  const handsOff = () => agent && (pane.hookState === 'waiting' || pane.detectedState === 'waiting' || window.hermitModelSwitch?.isInputDirty?.(pane.id));

  const showPendingBanner = () => {
    if (banner || !pane.section || !panes.has(pane.id) || pane.exited) return;
    banner = document.createElement('div');
    banner.className = 'pending-prompt-banner';
    banner.setAttribute('role', 'status');
    const msg = document.createElement('span');
    msg.className = 'pending-prompt-text';
    msg.textContent = submit ? '에이전트가 준비되면 자동으로 보냅니다' : '에이전트 입력 대기 중 · 준비되면 붙여 넣기를 누르세요';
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
    const ready = window.hermitInitialPromptGuard.ready(pane, { agent, startedAt: started });
    // 자동 전송이면 띠가 뜬 뒤에라도 준비되는 대로 보낸다(F-26). 붙여 넣기만 할 때는 사용자가 누를 때까지 기다린다.
    if (ready && !handsOff() && (!banner || submit)) { sendNow(false); return; }
    if (Date.now() - started < handoffWait.bannerMs) { timer = setTimeout(check, 300); return; }
    showPendingBanner();
    timer = setTimeout(check, 500);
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
    if (['codex', 'agy'].includes(provider) && sessionId && uuidPattern.test(sessionId) && task.threadId !== sessionId) {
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
  task.named = true;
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
// 패널 ⋯, 탭 메뉴, 왼쪽 행 메뉴, 팔레트가 같은 목록을 쓴다. 대기열·교차 검토·턴 기록은 작업 세션이 있어야 한다.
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
    [flowLabels[3] + needTask, () => window.hermitRecords.open({ kind: 'change', taskId: task.id }), !task]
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
  // 같은 실행의 끝이 두 길(터미널 표지·프로세스 종료, main의 실행 기록)로 온다. 먼저 온 것만 처리한다.
  if (pane.runId && pane.exitAppliedRun === pane.runId) return;
  pane.exitAppliedRun = pane.runId ?? null;
  const failure = window.hermitTerminalModel.agentFailure(pane.closingOnPurpose ? { ...details, reason: 'closed' } : details);
  pane.failure = failure;
  pane.hookState = failure ? 'failed' : undefined;
  window.hermitWork?.signal(pane.id, { kind: 'agent-exit', provider: paneAgent(pane), failure });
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
const hookStates = ['working', 'waiting', 'done', 'failed'];
const SIGNAL_NOTICE_MS = 1500;
api.onHookRefused?.(({ paneId, count, at }) => {
  const pane = panes.get(paneId);
  if (!pane) return;
  pane.hookRefused = { count, at };
  window.scheduleTerminalList?.();
});
api.onRunUpdate((run, change) => {
  const pane = panes.get(run.paneId);
  if (!pane) { trackRun(run); return; }
  if (pane.runId === run.id && Number.isInteger(run.seq) && pane.executionSeq >= run.seq) return;
  if (pane.runId && pane.runId !== run.id && pane.runId !== run.previousId) {
    if (run.status === 'ended' || (pane.executionStartedAt && run.startedAt < pane.executionStartedAt)) return;
    window.hermitDeliveries?.detach(pane.id);
  }
  trackRun(run);
  window.hermitWork?.run(pane.id, run, change, { attemptId: pane.workflowAttemptId ?? null });
  pane.executionSeq = run.seq;
  pane.executionStartedAt = run.startedAt;
  if (/^(?:claude|codex|agy)-/.test(change?.event ?? '')) pane.hookAt = Date.now(); // 훅을 실제로 받은 때(hook-health.mjs)
  if (pane.modelReservation && (pane.modelReservation.runId!==run.id || run.status==='ended')) delete pane.modelReservation;
  pane.runId = run.id;
  if (window.hermitBroadcast?.isActive()) window.hermitBroadcast.validate();
  if (run.session) pane.lastSessionId = run.session;
  pane.revalidateInitialPrompt?.();
  const task = pane.tab.task;
  if (run.status === 'ended') {
    applyAgentExit(pane,{missing:run.endReason === 'missing',exitCode:run.exitCode,previous:change?.from,reason:run.endReason});
    if (!task && pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: 'ended', event: change?.event, task, run } }));
    // 'replaced'는 같은 터미널에서 새 실행이 이어받은 것이라 끝난 것이 아니다.
    if (run.endReason !== 'replaced') announceAgentGone(pane, run.endReason, run.exitCode);
    return;
  }
  if (change?.kind === 'run-start') {
    // '시작 중'은 시간이 지나 '유휴'가 된다. 그때 알릴 신호가 따로 없으므로 한 번 다시 그린다.
    setTimeout(() => { if (panes.has(pane.id)) { window.scheduleTerminalList?.(); if (pane.tab?.workArea) renderWorkArea(pane.tab.workArea); document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: 'running', event: 'ready', task, run } })); } }, window.hermitTerminalModel.agentStartMs + 50);
    pane.failure = null;
    pane.hookState = undefined;
    if (task) runtime(task).tuiState = undefined;
  }
  // confirmed: 신호가 먼저 알린 상태를 훅이나 입력이 뒤따라 알렸다. 상태는 같아도 자동으로 움직이는 곳은 이때 움직인다.
  const confirmed = Boolean(change?.confirmed && !change.changed), evidence = run.evidence ?? null;
  if (run.status === 'running' && (change?.changed || confirmed)) {
    if (change.kind === 'turn-idle') {
      pane.hookState = undefined;
      setPaneBadge(pane, launcherName(run.agent, true) + ' · ' + window.hermitStateNames.STATE_NAMES.idle);
      if (task) {
        runtime(task).tuiState = undefined;
        runtime(task).workingSince = undefined;
      }
    }
    if (task) updateTaskStatus(task);
    else if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    if (change.kind === 'turn-idle') {
      document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: 'running', event: change.event, task, run, evidence, confirmed } }));
    }
  }
  const hookState = hookStates.includes(run.status) ? run.status : null;
  // 실행만 시작됐거나(턴 신호 없음) 같은 상태가 다시 온 것이면 바꿀 것이 없다.
  if (!hookState || !(change?.changed || confirmed)) {
    if (change?.kind === 'signal') { window.scheduleTerminalList?.(); if (task) updateTaskStatus(task); }
    return;
  }
  pane.hookState = hookState;
  setPaneBadge(pane, launcherName(run.agent, true) + ' · ' + window.hermitWorkState.workStateName({ state: hookState, waitKind: run.waitKind }), hookState === 'waiting' ? 'attention' : hookState === 'failed' ? 'error' : 'info');
  const label = (task?.name ?? pane.tab?.name ?? '터미널') + ' · ' + launcherName(run.agent);
  if (task) {
    // Codex는 첫 턴이 끝날 때, agy는 모델을 부를 때마다 대화 ID를 알려 준다. 다음에 이 작업을 열면 그 대화를 이어 간다.
    if (run.session && ['codex', 'agy'].includes(run.agent) && pane.launcher === run.agent && task.threadId !== run.session) task.threadId = run.session;
    task.activeAt = Date.now();
    persist();
  }
  const noticeTarget = task ?? {name:label, paneId:pane.id};
  const eventKey = [run.id,run.turnId ?? run.seq,hookState,run.waitSeq].join('/');
  const announce = (heading,body) => notifyTask(noticeTarget,heading,body,eventKey,{pane, failure: hookState === 'failed' ? (pane.failure ?? { kind: 'turn' }) : null});
  const announceWait = () => announce(window.hermitStateNames.waitName(run.waitKind), run.waitDetail || '에이전트가 승인이나 입력을 기다립니다.');
  clearTimeout(pane.signalNotice);
  if (confirmed) {
    if (hookState === 'waiting') announceWait(); // 이미 알렸으면 같은 열쇠라 다시 뜨지 않는다
    if (task) updateTaskStatus(task);
    else if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
    document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: hookState, event: change.event, task, run, evidence, confirmed } }));
    return;
  }
  if (task) {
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
  pane.deferredDone = null;
  if (hookState === 'done' && evidence !== 'osc' && pane.screenBusy && isScreenBusyAgent(run.agent)) {
    // B13: 화면이 아직 돌고 있으면 완료 알림을 화면이 멈출 때로 미룬다(window.hermitScreenBusy).
    pane.deferredDone = () => announceDone(pane, hookState, task, announce);
  } else if (hookState === 'done' || hookState === 'failed') announceDone(pane, hookState, task, announce);
  // 신호가 훅보다 먼저 오면 무엇을 기다리는지(명령)가 아직 없다. 훅이 올 틈을 잠깐 준다.
  if (hookState === 'waiting' && evidence === 'osc') pane.signalNotice = setTimeout(() => { const live = liveRuns.get(run.id); if (live?.status === 'waiting' && live.waitSeq === run.waitSeq) announceWait(); }, SIGNAL_NOTICE_MS);
  else if (hookState === 'waiting') announceWait();
  document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane, state: hookState, event: change.event, task, run, evidence } }));
});
// B12·B13: 화면 바닥의 'esc to interrupt'(작업 중 표지)가 사라질 때 부른다(renderer/core/agent-detector.mjs).
const SCREEN_IDLE_MS = 5000;
const ESC_IDLE_WINDOW_MS = 10 * 60_000;
function scheduleScreenIdleCheck(pane) {
  clearTimeout(pane.screenIdleTimer);
  pane.screenIdleTimer = setTimeout(() => {
    pane.screenIdleTimer = null;
    const run = pane.runId ? liveRuns.get(pane.runId) : null;
    // 신호가 먼저 유휴라고 했으면(run.evidence 'osc') 화면으로 한 번 더 확인해 준다(대기열이 이어진다).
    if (!run || run.agent !== 'claude' || !(run.status === 'working' || (run.status === 'running' && run.evidence === 'osc')) || pane.screenBusy || pane.exited) return;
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
async function notifyTask(task,label,body,eventKey = crypto.randomUUID(),{failure = null, pane = null, group, listed = false} = {}) {
  if (!label || notifiedEvents.has(eventKey)) return;
  notifiedEvents.add(eventKey);
  if (notifiedEvents.size>500) notifiedEvents.delete(notifiedEvents.values().next().value);
  const realTask = task.id && tasks.includes(task) ? task : null;
  const targetPane = pane ?? panes.get(task.paneId) ?? (realTask ? runtime(realTask).pane : null);
  const target = { ...(realTask ? { taskId: realTask.id } : {}), ...(targetPane ? { paneId: targetPane.id } : {}) };
  const open = () => window.hermitNotices.openTarget(target);
  const kind = failure || label.includes('실패') ? 'error' : /대기|필요/.test(label) ? 'warn' : 'info';
  const actions = failure ? window.hermitNoticeRules?.buildActions(failure.kind ?? failure, failureHandlers(realTask, targetPane, open)) : null;
  if (kind !== 'info') await new Promise(resolve => setTimeout(resolve)); // 상태가 목록에 들어간 뒤에 본다
  await notifyEvent({
    listed: listed || kind !== 'info' && Boolean(targetPane && window.hermitSidePanel?.showsNeed(targetPane.id)),
    title: (task.name + ' · ' + label).slice(0,200), body, kind, target, eventKey, enabled: appPreferences.notifications,
    // 보이는 패널마다 머리에 상태가 있다. 화면에 있는 세션의 일은 토스트를 띄우지 않는다.
    looking: !!targetPane && (paneInView(targetPane) || Boolean(!document.hidden && document.hasFocus() && targetPane.host?.getClientRects?.().length)),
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
  catch {
    // 읽지 못했으면 지난 값으로 병합을 권하지 않는다.
    if (state.pullRequest) { state.pullRequest = { ...state.pullRequest, lookupFailed: true }; window.scheduleTerminalList?.(); }
    return;
  }
  if (!tasks.includes(task)) return;
  state.pullRequest = window.hermitPullModel.pullFromFeedback(feedback, state.pullRequest);
  state.pullChecked = true;
  settlePullRequest(task);
  window.scheduleTerminalList?.();
  if (!feedback) return;
  prFeedback.updateFollowups(task.feedbackHistory, feedback);
  const { items, next, quiet } = prFeedback.diffFeedback(feedback, task.prSeen);
  task.prSeen = next;
  persist();
  const pending = state.prFeedback?.feedback.number === feedback.number ? prFeedback.settleItems(state.prFeedback.items, feedback) : null;
  if (!prFeedback.count(items)) {
    if (!pending || state.prFeedbackSending) return;
    state.prFeedback = prFeedback.count(pending) ? { feedback, items: pending } : null;
    return updateTaskStatus(task);
  }
  state.prFeedback = { feedback, items: prFeedback.mergeItems(pending, items) };
  updateTaskStatus(task);
  if (quiet) return;
  notifyTask(task, 'PR #' + feedback.number + ' 피드백', prFeedback.summary(items), undefined, { listed: true }); // 앱 안에서는 단추가 있는 아래 알림 하나만 띄운다
  const onlyChecks = prFeedback.count(items) === items.failedChecks?.length;
  toast(task.name + ' · PR #' + feedback.number + ' · ' + prFeedback.summary(items), {
    kind: items.failedChecks?.length ? 'warn' : 'info',
    historyOnly: onlyChecks && !document.hidden && Boolean(window.hermitSidePanel?.showsNeed(window.hermitPullModel.failedPullKey(state.pullRequest))), // 왼쪽에 이미 보인다
    action: { label: '터미널에 붙여넣기', run: () => sendPullRequestFeedback(task) }
  });
}

// GitHub는 물어본 뒤에야 충돌 여부를 셈한다. 답이 올 때까지 몇 초 간격으로 세 번까지만 더 묻는다.
function settlePullRequest(task) {
  const state = runtime(task);
  const pr = state.pullRequest;
  const key = pr ? pr.number + ':' + pr.head : '';
  if (state.prSettle?.key !== key) state.prSettle = { key, tries: 0 };
  if (!pr || !window.hermitPullModel.mergeUnsettled(pr) || state.prSettle.tries >= 3 || state.prSettle.timer) return;
  state.prSettle.tries += 1;
  const settle = state.prSettle;
  settle.timer = setTimeout(() => {
    settle.timer = 0;
    if (tasks.includes(task) && !document.hidden) checkPullRequestFeedback(task).then(() => window.hermitReviewHeader?.sync?.()).catch(report);
  }, 4000);
}
// 병합 단추·'다시 확인'·PR 탭 열기: 그 작업의 PR을 지금 새로 읽어 돌려준다. 읽지 못하면 던진다.
async function refreshPullRequest(task) {
  await checkPullRequestFeedback(task);
  const pr = runtime(task).pullRequest;
  if (pr?.lookupFailed) throw new Error('PR 상태를 GitHub에서 확인하지 못했습니다. 네트워크와 gh 로그인을 확인하세요.');
  return pr;
}
window.refreshPullRequest = refreshPullRequest;

const pullTabOpen = () => { const panel = byId('results-panel'); return panel?.dataset.collapsed !== 'true' && panel?.dataset.review === 'github'; };

// G3: 저장소당 gh pr list 1회로 열린 PR·CI·리뷰 상태를 모으고, headRefOid나 CI가 바뀐 작업만 상세 피드백을 조회한다.
// 주기 조회는 PR 탭을 보고 있거나 검사가 도는 PR이 있을 때만 한다(F8). force: 푸시·PR 탭 열기처럼 사람이 한 일 뒤의 한 번.
async function watchPullRequests({ force = false } = {}) {
  const { needsPullWatch, ciOf, mergeUnsettled } = window.hermitPullModel;
  const tabOpen = pullTabOpen();
  const watched = tasks.filter(item => openTasks.has(item.id) && item.cwd && (force || tabOpen || ciOf(runtime(item).pullRequest) === 'pending'));
  if (document.hidden || prWatchRunning || !appPreferences.watchPullRequests) return;
  if (!force && !needsPullWatch({ tabOpen, pulls: watched.map(item => runtime(item).pullRequest) })) return;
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
    for (const task of watched) {
      if (document.hidden || !appPreferences.watchPullRequests) break;
      const state = runtime(task);
      const repoData = await getRepoPrs(task.cwd);
      state.github = Boolean(repoData?.repository) && !repoData.error;
      state.pullChecked = !repoData?.error;
      const branch = task.worktree?.branch || gitHeadFor(task.cwd)?.branch;
      if (!state.github) continue;
      const matched = branch ? (repoData?.pulls ?? []).find(pr => pr.headRefName === branch) : null;
      if (matched) {
        const prevSig = state.prSig;
        const nextSig = `${matched.number}:${matched.headRefOid}:${matched.ciState}:${matched.reviewDecision}`;
        // 새 커밋이 올라왔으면 앞 커밋의 충돌 여부를 이어 쓰지 않는다.
        const known = state.pullRequest?.number === matched.number ? state.pullRequest : {};
        state.pullRequest = {
          ...known, ...(known.head === matched.headRefOid ? {} : { mergeable: '', mergeState: '' }), state: 'OPEN',
          number: matched.number, head: matched.headRefOid, title: matched.title, repository: repoData.repository,
          ciState: matched.ciState, reviewDecision: matched.reviewDecision, isDraft: matched.isDraft, url: matched.url
        };
        state.prSig = nextSig;
        updateTaskStatus(task);
        window.scheduleTerminalList?.();
        if (force || prevSig !== nextSig || mergeUnsettled(state.pullRequest)) await checkPullRequestFeedback(task, lookupFeedback);
      } else if (!branch) {
        await checkPullRequestFeedback(task, lookupFeedback);
      } else if (state.pullRequest) {
        state.pullRequest = null;
        state.prSig = '';
        updateTaskStatus(task);
        window.scheduleTerminalList?.();
      }
    }
  } finally { prWatchRunning = false; }
}
setTimeout(watchPullRequests, 8000);
setInterval(watchPullRequests, prWatchInterval);

// 모은 PR 피드백(실패한 체크 로그 일부·리뷰·코멘트)을 그 작업의 에이전트 터미널에 붙여 넣는다.
// 의견이 해결돼도 PR의 커밋과 검사는 그대로라 감시가 모른다. 보내기 직전에 한 번 더 읽어 끝난 의견을 뺀다(fresh: 방금 읽었다).
async function sendPullRequestFeedback(task, { fresh = false, lookup = api.githubPrFeedback } = {}) {
  const state = runtime(task);
  let pending = state.prFeedback;
  if (!pending || state.prFeedbackSending) return;
  state.prFeedbackSending = true;
  try {
    const now = fresh || !pending.items.reviewComments.length ? null : await lookup(task.cwd).catch(() => null);
    if (now?.number === pending.feedback.number) {
      const items = prFeedback.settleItems(pending.items, now);
      state.pullRequest = window.hermitPullModel.pullFromFeedback(now, state.pullRequest);
      state.prFeedback = pending = { feedback: now, items };
      if (!prFeedback.count(items)) {
        state.prFeedback = null;
        updateTaskStatus(task);
        toast('보낼 의견이 그사이 모두 해결됐습니다.', { kind: 'info', timeout: 4000 });
        return;
      }
    }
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

// 실패한 검사와 수정 요청을 지금 다시 읽어 붙여 넣는다. 감시가 모아 둔 것이 있으면 그것을 보낸다.
async function fixPullRequest(task) {
  const state = runtime(task);
  let fresh = false;
  if (!state.prFeedback) {
    const feedback = await api.githubPrFeedback(task.cwd);
    state.pullRequest = window.hermitPullModel.pullFromFeedback(feedback, state.pullRequest);
    const asked = feedback?.reviewDecision === 'CHANGES_REQUESTED';
    const items = { failedChecks: feedback?.checks.filter(check => check.failed) ?? [], reviews: asked ? feedback.reviews : [], reviewComments: asked ? prFeedback.openComments(feedback) : [], comments: [] };
    if (!prFeedback.count(items)) { toast(feedback?.reviewCommentsUnknown ? '실패한 검사는 없지만 PR 의견을 읽지 못했습니다. 잠시 뒤 다시 확인하세요.' : '지금은 실패한 검사나 수정 요청이 없습니다.', { kind: feedback?.reviewCommentsUnknown ? 'warn' : 'info', timeout: 4000 }); window.scheduleTerminalList?.(); return; }
    state.prFeedback = { feedback, items };
    fresh = true;
  }
  await sendPullRequestFeedback(task, { fresh });
  window.scheduleTerminalList?.();
}
// 고친 뒤 턴이 끝나거나 푸시하면 90초를 기다리지 않고 한 번 더 본다.
let prRecheck = 0;
function recheckPullRequests(delay = 4000) {
  clearTimeout(prRecheck);
  prRecheck = setTimeout(() => watchPullRequests({ force: true }).catch(report), delay);
}
document.addEventListener('hermit-agent-hook', event => {
  const { state, task, confirmed } = event.detail ?? {};
  if (state === 'done' && !confirmed && task && ['fail', 'pending'].includes(window.hermitPullModel?.ciOf(runtime(task).pullRequest))) recheckPullRequests();
});

// ── 작업 이름 ───────────────────────────────────────────────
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
  const name = uniqueTaskName(projectNameOf(folder)); // 에이전트는 이름이 아니라 표식으로 보인다(F9);
  const created = await api.taskWorktreeCreate(folder, name, id);
  const worktree = { root: created.root, path: created.path, branch: created.branch, base: created.base, head: created.head };
  const entry = { id, name, provider, cwd: created.path, worktree };
  // .worktreeinclude 복사·정션 공유(renderer/views/worktree-setup.mjs)
  if (window.worktreeSetup) entry.setup = await window.worktreeSetup.prepare(created);
  const task = { id, workId: id, name, cwd: created.path, provider, createdAt: Date.now(), worktree,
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

// 프로젝트 폴더 추가: 왼쪽 패널·명령 팔레트·빈 화면이 이 함수를 부른다.
async function addProjectFolder() {
  try {
    const folder = await api.folder();
    if (!folder) return;
    const key = projectKey(folder);
    if (![...projectFolders].some(saved => projectKey(saved) === key)) projectFolders.add(folder);
    localStorage.setItem(projectFoldersKey, JSON.stringify([...projectFolders]));
    setProjectRemoved(key, false);
    tasksSidebar();
    renderSidebar();
  } catch (error) { report(error); }
}
async function copyTerminalDraft(text) {
  await api.copy(text);
  toast('초안을 복사했습니다. 터미널에 직접 붙여 넣을 수 있습니다.',{kind:'info',timeout:2400});
}
