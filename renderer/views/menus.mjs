// 메뉴 정의 한 곳(설계 H-6). 패널 ⋯, 탭 우클릭, 왼쪽 줄 우클릭이 같은 조각으로 만들어진다.
// 항목은 [이름, 동작 또는 하위 목록, 선택]. 선택은 참(끔) 또는 { disabled, key(단축키 동작 ID), danger }. null은 구분선.
const keep = entries => entries.filter(entry => entry !== undefined && entry !== false);
const copied = text => toast(text, { kind: 'info', timeout: 2000 });
const agentOf = pane => (pane ? window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher : null);

const flows = target => {
  const [handoff, queue, review, history] = window.hermitFlows?.items(target) ?? [];
  return { handoff, queue, review, history };
};

const folderMenu = cwd => cwd && ['폴더', [
  ['경로 복사', async () => { await api.copy(cwd); copied('경로를 복사했습니다.'); }],
  ['탐색기에서 열기', () => api.openInExplorer(cwd)]
]];

function copyMenu(pane, trigger) {
  const buffer = pane.terminal.buffer.active;
  const copy = (label, text) => [label, async () => { await api.copy(text); terminalMessage(pane, `${label} 복사 완료`); }, !text?.trim()];
  return ['화면 복사', keep([
    copy('선택 영역', pane.terminal.getSelection()),
    copy('현재 화면', readTerminalRows(buffer, buffer.viewportY, pane.terminal.rows)),
    copy('마지막 명령 출력', pane.records.at(-1)?.output),
    null,
    ['전체 선택', () => { pane.terminal.selectAll(); pane.terminal.focus(); }],
    hermitAgents.isAgent(agentOf(pane)) && ['요청 초안…', () => window.hermitAreaView?.openDraftMenu?.(trigger)]
  ])];
}

function openRightMenu(area, cwd) {
  const profiles = window.hermitProfiles?.list().filter(profile => profile.available !== false) ?? [];
  const entry = profile => [profile.name, () => newSplitTerminal(area.panel, 'right', cwd, profile.id)];
  return ['오른쪽에 열기', [...profiles.filter(profile => !profile.agent).map(entry), null, ...profiles.filter(profile => profile.agent).map(entry), null,
    ['웹 미리보기 탭', () => openPreviewPanel(area)]]];
}

// + 옆 화살표와 같은 일을 ⋯에서도 한다. 좁은 칸에서도 종류를 고를 길이 남는다(S2).
function newTabMenu(area, cwd, trigger) {
  const profiles = window.hermitProfiles?.list().filter(profile => profile.available !== false) ?? [];
  const entry = profile => [profile.name, () => openProfileTerminal(cwd || areaFolder(area), profile.id, area)];
  return ['이 칸에 새 탭', [...profiles.filter(profile => !profile.agent).map(entry), null, ...profiles.filter(profile => profile.agent).map(entry), null,
    ['다른 종류 고르기…', () => openNewTabMenu(area.panel)]]];
}

function layoutMenu(area, cwd) {
  const many = leaves().length > 1;
  const zoomed = document.body.classList.contains('panel-maximized') && area.panel.dataset.maximized;
  return ['분할과 배치', [
    openRightMenu(area, cwd),
    ['오른쪽으로 분할', () => splitArea(area, 'right'), { key: 'panel.splitRight' }],
    ['아래로 분할', () => splitArea(area, 'down'), { key: 'panel.splitDown' }],
    [zoomed ? '최대화 풀기' : '이 패널 최대화', () => toggleMaximizedPanel(area.panel), !many],
    null,
    ...Object.entries(layoutPresets).map(([id, preset]) => [preset.label, () => applyLayoutPreset(id), allWorkAreaTabs().length < 2]),
    null,
    ['이전 배치로 돌아가기', () => window.undoLayout(), !window.canUndoLayout?.()],
    ['현재 배치 저장', () => saveWorkspaceLayout()],
    ['저장된 배치 열기…', () => showWorkspaceLayouts()]
  ]];
}

// 칸이 좁으면 패널 머리의 모델·컨텍스트 표시가 숨으므로 메뉴에서도 연다.
const agentTools = pane => pane.running && hermitAgents.isAgent(agentOf(pane)) && ['모델과 세션', [
  ['모델·추론 바꾸기…', () => window.hermitPaneHead?.runAction(pane, 'model')],
  ['권한 바꾸기…', () => window.hermitPaneHead?.runAction(pane, 'permission')],
  ['세션 사용량 보기', () => window.hermitPaneHead?.runAction(pane, 'usage')]
]];
const orchestrationMenu = (area, cwd, review) => ['오케스트레이션', keep([
  review ?? false,
  ['파이프라인 시작…', () => window.openOrchestration?.({ compose: true, cwd, area })],
  ['실행 목록 열기', () => window.openOrchestration?.({ area })]
])];

const findMenu = (area, pane) => ['찾기', keep([
  ['작업 폴더 검색', () => { focusWorkspacePanel(area.panel); openReview('search'); }, { key: 'review.search' }],
  ['열린 탭 검색', () => { focusWorkspacePanel(area.panel); openPalette('tabs'); }, { key: 'tab.search' }],
  pane && ['최근 화면 미리보기', () => showRecentContext(pane)]
])];

// 닫는 항목은 늘 맨 아래.
function closeTabsMenu(item, area) {
  const ordered = orderedAreaTabs(area);
  const at = ordered.indexOf(item);
  return ['여러 탭 닫기', [
    ['다른 탭', () => closeWorkAreaItems(ordered.filter(other => other !== item)), ordered.length < 2],
    ['왼쪽 탭', () => closeWorkAreaItems(ordered.slice(0, at)), at <= 0],
    ['오른쪽 탭', () => closeWorkAreaItems(ordered.slice(at + 1)), at === ordered.length - 1],
    ['이 패널의 탭 모두', () => closeWorkAreaItems(ordered), !ordered.length],
    ['모든 패널의 탭 모두', () => closeWorkAreaItems(leaves().flatMap(leaf => orderedAreaTabs(workArea(leaf)))), leaves().length < 2]
  ]];
}

function chatView(tab) {
  const branch = tab.branchEntries?.() ?? [];
  if (!tab.setTui) return branch.length ? [...branch, null] : [];
  const choices = [['GUI', false], ['TUI', true]].map(([label, on]) =>
    [label, () => tab.setTui(on), { checked: tab.hermitTui === on }]);
  return [...branch, ['채팅 표시', [...choices, null, ['TUI 꾸미기…', () => {
    openAppSettings();
    window.hermitSettingsHub.selectPage('cli-tui');
    document.dispatchEvent(new CustomEvent('hermit-tui-edit', { detail: tab.provider }));
  }]]],
    [tab.host.querySelector('.chat-tab-header')?.hidden ? '대화 정보 헤더 보기' : '대화 정보 헤더 숨기기', () => window.hermitAreaView?.toggleChatHeader?.(tab)], null];
}

export function panelEntries(area, trigger) {
  const tab = area.current;
  const pane = tab?.panes ? tab.activePane : null;
  const cwd = tabFolder(tab ?? {});
  const flow = pane ? flows({ task: tab.task ?? null, pane }) : {};
  const control = pane ? externalControlEntries(pane).filter(Boolean) : [];
  return keep([
    ...(tab?.isAgentChat ? chatView(tab) : []),
    ...(pane ? [flow.handoff, flow.queue, flow.history, ['결과 보기', () => { selectTab(tab, false); selectPane(pane); openReview('results'); }],
      agentTools(pane), null, copyMenu(pane, trigger)] : []),
    newTabMenu(area, cwd, trigger),
    layoutMenu(area, cwd),
    orchestrationMenu(area, cwd, flow.review),
    findMenu(area, pane),
    control.length ? ['외부 제어', control] : false,
    null,
    pane ? ['출력 지우기', () => { pane.terminal.clearSelection(); pane.terminal.write('\x1b[2J\x1b[3J\x1b[H'); pane.terminal.focus(); }] : false,
    tab ? closeTabsMenu(tab, area) : false
  ]);
}

function renameEntry(item, area) {
  return ['이름 변경', () => {
    const row = [...area.strip.children].find(node => node.workspaceTab === item);
    renameWorkTab(item, row?.querySelector('.work-tab-label') ?? area.strip.querySelector('.work-tab[data-active] .work-tab-label'));
  }];
}

// 파이프라인의 단계 터미널은 탭 하나에 모여 있다. 여기서 골라 바꾼다(왼쪽 목록에서도 갈 수 있다).
function stepsMenu(item, area) {
  const members = window.hermitRunTabs?.members(orderedAreaTabs(area), item) ?? [];
  if (members.length < 2) return false;
  return ['이 실행의 단계', members.map(tab => [(tab === item ? '✓ ' : '') + (tab.task?.name ?? tab.name), () => activateWorkAreaTab(tab)])];
}

export function tabEntries(item) {
  const area = item.workArea;
  const pane = item.activePane;
  const folder = tabFolder(item);
  const agent = agentOf(pane);
  const only = orderedAreaTabs(area).length < 2;
  const flow = item.task || (agent && hermitAgents.isAgent(agent)) ? flows({ task: item.task ?? null, pane }) : null;
  return keep([
    ...(item.isAgentChat ? chatView(item) : []),
    window.hermitAreaView?.chatEntry(item) ?? undefined,
    stepsMenu(item, area),
    renameEntry(item, area),
    item.customName && ['자동 제목 복원', () => { item.customName = ''; renderWorkArea(area); window.scheduleTerminalList?.(); onWorkspaceLayoutChanged?.(); }],
    item.task && pane?.exited && ['에이전트 다시 열기', () => reopenTaskSession(item.task)],
    null,
    ...(flow ? [flow.handoff, flow.queue, flow.review, flow.history, null] : []),
    folder && ['같은 폴더에서 새 터미널', () => newShellTab(folder, area)],
    ['옮기기', keep([
      ['오른쪽으로 분할해 옮기기', () => moveWorkAreaTab(item, area.panel, 'right'), only],
      ['아래로 분할해 옮기기', () => moveWorkAreaTab(item, area.panel, 'down'), only],
      item.panes && ['스크래치로 내리기', () => sendTabToScratch(item)]
    ])],
    folderMenu(folder),
    null,
    ['닫기', () => closeStripTab(item), { key: 'tab.closeInTerminal' }],
    closeTabsMenu(item, area)
  ]);
}

// 왼쪽 줄: 세션에 하는 일이 먼저, 작업 정리와 채팅 연결은 하위 목록으로.
export function rowEntries(item, labelElement) {
  const { pane, tab, task } = item;
  const flow = flows({ task: task ?? null, pane });
  const pr = task ? runtime(task) : {};
  return keep([
    ['이 터미널로 이동', () => goToTerminal(item)],
    ['이름 바꾸기', () => editInline(labelElement, name => (task ? renameTask(task, name) : renameTab(tab, name))), { hint: 'F2' }],
    pane && window.hermitPeek && ['미리보기', () => window.hermitPeek.open(item, labelElement?.closest('.sn-row')?.querySelector('.sn-row-main')), { hint: 'Space' }],
    pane && window.hermitReviewScope?.showRun && ['이 실행의 변경 보기', () => window.hermitReviewScope.showRun(pane, task)],
    // 이 터미널이 띄운 로컬 서버. 줄에는 포트 표시가 없어 메뉴에서 연다.
    ...(pane ? window.hermitPortBanner?.listForPane(pane) ?? [] : []).map(entry => ['포트 ' + entry.port + ' 미리보기', () => window.hermitPortBanner.openPreview(pane, entry)]),
    task && ['에이전트 다시 열기', () => reopenTaskSession(task)],
    !item.isChat && item.agent !== 'shell' && [window.hermitSidePanel.broadcast.picked().includes(item.id) ? '여러 작업에 보내기에서 빼기' : '여러 작업에 보내기에 넣기', () => window.hermitSidePanel.broadcast.toggle(item.id), { hint: 'Ctrl+누르기' }],
    null,
    ...(task || hermitAgents.isAgent(agentOf(pane)) ? [flow.handoff, flow.queue, flow.review, flow.history, null] : []),
    task?.compareGroup && ['결과 비교…', () => openCompare(task)],
    pr.pullRequest && ['PR #' + pr.pullRequest.number + ' 열기', () => window.hermitReviewHeader.goPullRequest(task)],
    pr.prFeedback && ['PR 피드백을 터미널에 붙여넣기', () => sendPullRequestFeedback(task)],
    task && ['웹 채팅', [...(window.hermitChat?.chatMenuEntries(task) ?? []), ['클립보드의 채팅 주소 연결', () => window.hermitChat?.linkFromClipboard(task)]]],
    window.hermitWorkGroups?.menu(item) ?? undefined,
    window.hermitSessionSleep?.menu(item),
    task && ['정리', window.hermitTaskMeta?.organizeItems(task) ?? []],
    folderMenu(item.cwd),
    null,
    [task ? '작업 닫기…' : '터미널 닫기', () => (task ? requestCloseTask(task) : closeTab(tab))]
  ]);
}

if (typeof window !== 'undefined') window.hermitMenus = { panelEntries, tabEntries, rowEntries };
