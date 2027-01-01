// Command palette (Ctrl+Shift+P / F1): one searchable place for every workbench action,
// replacing the scattered quick-tools popover and sidebar shortcuts.
const palette = document.createElement('div');
palette.id = 'command-palette';
palette.popover = 'auto';
palette.setAttribute('role', 'dialog');
palette.setAttribute('aria-label', '명령 팔레트');
const paletteInput = document.createElement('input');
paletteInput.type = 'text';
paletteInput.spellcheck = false;
paletteInput.placeholder = '명령 또는 작업 이름 입력';
paletteInput.setAttribute('aria-label', '명령 검색');
paletteInput.setAttribute('role', 'combobox');
paletteInput.setAttribute('aria-controls', 'command-palette-list');
paletteInput.setAttribute('aria-expanded', 'true');
const paletteBody = document.createElement('div');
paletteBody.className = 'palette-body';
const paletteList = document.createElement('div');
paletteList.id = 'command-palette-list';
paletteList.setAttribute('role', 'listbox');
const palettePreview = document.createElement('aside');
palettePreview.id = 'palette-preview';
palettePreview.className = 'palette-preview';
palettePreview.setAttribute('aria-label', '미리보기');
paletteBody.append(paletteList, palettePreview);

// 빠른 실행(launch) 모드 하단 옵션 바: Tab으로 분할 위치, Shift+Tab으로 worktree 토글.
const launchPositions = [['tab', '현재 탭'], ['right', '오른쪽 분할'], ['down', '아래 분할']];
let launchPosIndex = 0;
let launchWorktree = false;
const paletteLaunchBar = document.createElement('div');
paletteLaunchBar.className = 'palette-launch-bar';
paletteLaunchBar.hidden = true;
function renderLaunchBar() {
  const pos = launchPositions[launchPosIndex];
  const posBtn = document.createElement('button');
  posBtn.type = 'button';
  posBtn.className = 'palette-launch-chip';
  posBtn.textContent = '위치: ' + pos[1] + ' (Tab)';
  posBtn.setAttribute('aria-pressed', String(launchPosIndex > 0));
  posBtn.onclick = () => { launchPosIndex = (launchPosIndex + 1) % launchPositions.length; renderLaunchBar(); renderPalettePreview(); paletteInput.focus(); };
  const wtBtn = document.createElement('button');
  wtBtn.type = 'button';
  wtBtn.className = 'palette-launch-chip';
  wtBtn.textContent = (launchWorktree ? '[✓] ' : '[ ] ') + '새 worktree (Shift+Tab)';
  wtBtn.setAttribute('aria-pressed', String(launchWorktree));
  wtBtn.onclick = () => { launchWorktree = !launchWorktree; renderLaunchBar(); renderPalettePreview(); paletteInput.focus(); };
  paletteLaunchBar.replaceChildren(posBtn, wtBtn);
}
renderLaunchBar();
palette.append(paletteInput, paletteBody, paletteLaunchBar);
document.body.append(palette);

const click = id => () => byId(id).click();
const reviewFolder = async () => projectDirectory(reviewCwd() ?? await api.home());

function paletteCommands() {
  const bindings = window.hermitKeybindings?.list() ?? [];
  const commands = [
    ['새로 만들기', '새 터미널 탭', 'Ctrl+T', 'powershell terminal shell 터미널 탭 셸', () => newShellTab()],
    ['새로 만들기', '터미널 열기 (도구·위치 선택)…', '', 'terminal launch codex claude agy 터미널 열기', () => openLaunchDialog()],
    ['새로 만들기', '스크래치 메모 작성', '', 'scratch markdown note', () => newNote('scratch')],
    ['새로 만들기', '스크래치에서 Markdown 열기', '', 'scratch markdown open', () => showMarkdownNotes('scratch')],
    ['새로 만들기', '새 스크래치 셸 탭', 'Ctrl+Shift+`', 'powershell terminal floating scratch 터미널 플로팅 스크래치', () => newDockTerminal()],
    ['새로 만들기', '새 Markdown 노트', '', 'markdown note 노트 메모', () => newNote()],
    ['새로 만들기', '웹 미리보기 열기', '', 'web preview localhost 웹 미리보기', () => openPreviewPanel()],
    // v2 D4: 같은 목표를 두 에이전트가 각자 worktree에서 → 비교 화면에서 파일 단위로 골라 합치기.
    ['새로 만들기', '경쟁 실행 (Claude vs Codex)…', '', 'compete compare parallel worktree 경쟁 비교 병렬 선별 병합', () => window.openOrchestration?.({ compose: true, presetId: 'parallel-compare-verify' })],
    ['채팅', '채팅으로 보내기 (지금 터미널·노트·diff)', 'Ctrl+Shift+M', 'chat chatgpt gemini send 채팅 보내기 복사', () => window.hermitChat?.sendCurrent()],
    ['채팅', '채팅 답을 터미널에 붙이기', '', 'chat chatgpt gemini paste import 채팅 답 붙이기 코드', () => window.hermitChat?.importToTerminal()],
    ['채팅', '채팅 답을 노트에 붙이기', '', 'chat chatgpt gemini note import 채팅 답 노트', () => window.hermitChat?.importToNote()],
    ['채팅', '작업의 채팅 열기', '', 'chat chatgpt gemini open 채팅 열기 대화', () => window.hermitChat?.openTaskChat()],
    ['채팅', '지난 대화 보기 (Claude Code·Codex 기록)', '', 'transcript history session resume past conversation 지난 대화 기록 이전 세션 재개 이어서', () => window.hermitRecords.open({ kind: 'talk' })],
    ['채팅', '최근 채팅 열기', '', 'chat recent history 최근 채팅 열기 대화 목록', () => window.hermitRecords.open({ kind: 'talk' })],
    ['채팅', '리드 시작 (계획 → 스레드)', '', 'lead plan dag thread 리드 계획 스레드 나눠서', () => window.hermitAgentChat?.openLead?.()],
    ['채팅', '클립보드의 채팅 주소를 작업에 연결', '', 'chat link url 채팅 주소 연결', () => window.hermitChat?.linkFromClipboard()],
    ['열기', 'Markdown 노트 열기…', '', 'markdown note open 노트', () => showMarkdownNotes()],
    ['열기', '프로젝트 폴더 추가…', '', 'project folder add 폴더 프로젝트', () => addProjectFolder()],
    ['열기', '파일 빠른 열기', 'Ctrl+P', 'file open 소스 파일 검색', quickOpenFile],
    ['패널', '오른쪽으로 분할', 'Ctrl+Shift+D', 'split right vertical 분할 오른쪽', () => splitArea(workAreaFor(), 'right')],
    ['패널', '아래로 분할', 'Ctrl+Shift+E', 'split down horizontal 분할 아래', () => splitArea(workAreaFor(), 'down')],
    ['패널', '열린 탭 검색…', 'Ctrl+Shift+A', 'open tabs search switch 열린 탭 검색 이동', () => openPalette('tabs')],
    ['패널', '현재 탭 닫기', 'Ctrl+W', 'close tab 닫기 탭', () => closeCurrentWorkTab()],
    ['패널', '다른 탭 닫기', '', 'close others tab 다른 탭 닫기', () => { const area = workAreaFor(); return closeWorkAreaItems(orderedAreaTabs(area).filter(item => item !== area.current)); }],
    ['패널', '이 패널의 탭 모두 닫기', '', 'close all tabs 모두 닫기', () => closeWorkAreaItems(orderedAreaTabs(workAreaFor()))],
    ['패널', '닫은 탭 다시 열기', 'Ctrl+Shift+T', 'reopen closed tab undo 닫은 탭 다시 열기', () => window.reopenLastClosedTab?.()],
    ['패널', '집중 모드: 이 패널 최대화/복원', '', 'maximize panel zoom focus 최대화 집중', () => toggleMaximizedPanel(workAreaFor().panel)],
    ...Object.entries(layoutPresets).map(([id, preset]) => ['패널', '배치: ' + preset.label, '', 'layout preset 배치 프리셋 ' + id + ' ' + preset.label, () => applyLayoutPreset(id)]),
    ['패널', '배치 되돌리기', '', 'layout undo restore 배치 되돌리기 이전', () => window.undoLayout?.()],
    ['터미널', '다음 실패·입력 대기 터미널로', 'Ctrl+Shift+J', 'next failed waiting attention 다음 실패 대기 주의', () => window.focusNextAttention?.(1)],
    ['터미널', '이전 실패·입력 대기 터미널로', 'Ctrl+Alt+Shift+J', 'previous failed waiting attention 이전 실패 대기', () => window.focusNextAttention?.(-1)],
    ['보기', '왼쪽 패널 표시/숨기기', 'Alt+1', 'sidebar left panel toggle 사이드바 왼쪽', () => toggleSidebar('workspaces-panel')],
    ['보기', '오른쪽 패널 표시/숨기기', 'Alt+2', 'review right panel toggle 검토 오른쪽', () => toggleSidebar('results-panel')],
    ['보기', '기록 열기: 지난 요청·대화·변경·알림', '', 'records history log 기록 지난 일 찾기 이력 닫은 작업', () => window.hermitRecords.open()],
    ['작업', '할 일 적기…', '', 'todo backlog task later 할일 나중에 메모', () => window.hermitTodos.edit()],
    ...window.hermitTodos.templates().map(template => ['작업', '템플릿으로 시작: ' + template.name, '', 'template 템플릿 작업 시작 ' + template.name, () => window.hermitTodos.startTemplate(template)]),
    ['보기', '최근 알림', '', 'toast notifications 알림 이력', () => window.hermitRecords.open({ kind: 'notice' })],
    ['보기', '스크래치 셸 탭으로 가기·돌아오기', 'Ctrl+`', 'terminal floating scratch toggle 터미널 플로팅 스크래치', () => toggleTerminalPanel().catch(report)],
    ['보기', '스크래치 터미널을 탭으로 옮기기', '', 'terminal maximize tab dock 탭 도킹', click('expand-terminal')],
    ['에이전트', '다음 입력 대기 작업으로', 'Ctrl+Shift+Y', 'waiting input 입력 대기', focusWaitingTask],
    ['에이전트', '스니펫 팔레트…', 'Ctrl+Shift+S', 'snippet template prompt 스니펫 템플릿 요청 파일', () => window.hermitSnippets?.open()],
    ['에이전트', '파일 경로 넣기 (@파일)…', '', 'file mention path @ 파일 경로', () => window.hermitSnippets?.open('@')],
    ['설정', '스니펫 관리…', '', 'snippet manage 스니펫 관리', () => window.hermitSnippets?.manage()],
    // O6: 대상 터미널을 먼저 고른다(기본값은 현재 터미널).
    ['에이전트', '다른 에이전트로 이어받기…', '', 'handoff continue 이어받기 넘기기', () => window.hermitFlows?.pick(0)],
    ['에이전트', '턴 기록 · 이 턴 되돌리기…', '', 'checkpoint turn revert undo 턴 기록 되돌리기', () => window.hermitFlows?.pick(3)],
    ['에이전트', '끝나면 보내기 (후속 요청 대기열)…', '', 'queue followup 대기열 끝나면 보내기', () => window.hermitFlows?.pick(1)],
    ['에이전트', '다른 에이전트에게 검토 맡기기…', '', 'review cross agent 검토 리뷰', () => window.hermitFlows?.pick(2)],
    ['에이전트', '다단계 오케스트레이션 파이프라인…', '', 'pipeline orchestrate multi agent workflow 파이프라인 오케스트레이션', () => window.openOrchestration?.({ compose: true })],
    ['에이전트', '오케스트레이션 열기', '', 'orchestration pipeline runs 오케스트레이션 파이프라인 실행 목록', () => window.openOrchestration?.()],
    ['에이전트', '작업으로 이동…', 'Ctrl+K', 'task switch 작업 이동', () => openPalette('tasks')],
    ['에이전트', '현재 작업 세션 다시 열기', '', 'restart reopen agent session 다시 열기 재시작', () => actionTask() && reopenTaskSession(actionTask())],
    ...(window.hermitAgentActions?.ACTION_DEFS ?? []).map(def => [
      '에이전트',
      def.paletteTitle,
      '',
      `agent ${def.id} ${def.label} 에이전트 공통 동작`,
      () => window.hermitAgentActions.runAction(currentPane(), def.id)
    ]),
    ['검토', '요청별 변경·검증 이력', '', 'history diff 검증 이력', () => window.hermitRecords.open({ kind: 'change', taskId: actionTask()?.id ?? null })],
    ['검토', 'PR 피드백 수정 전후 확인', '', 'PR CI 리뷰 결과', () => showFeedbackHistory(actionTask())],
    ['검토', '파일 탐색', '', 'files explorer tree 파일 탐색 트리', () => openReview('files')],
    ['검토', '내용 검색', 'Ctrl+Shift+F', 'search grep find 검색 찾기', () => openReview('search')],
    ['검토', '변경사항 보기', 'Ctrl+Shift+G', 'git changes diff 변경', () => openReview('changes')],
    ['검토', 'Git: 브랜치 전환·만들기', 'Ctrl+Shift+B', 'git branch checkout switch 브랜치', () => window.hermitGitStatusbar?.openBranchMenu()],
    ['검토', 'Git: 동기화 (원격 확인·가져오기·푸시)', '', 'git fetch pull push sync 동기화 원격 확인 가져오기 푸시', () => window.hermitGitStatusbar?.openSyncMenu()],
    ['검토', 'Git: 개요', '', 'git overview identity account activity heatmap 개요 계정 신원 잔디 활동', () => window.openGitOverview?.()],
    ['검토', 'Git: 워크트리', '', 'git worktree table cleanup prune merged 워크트리 정리 병합', () => window.openGitOverview?.({ section: 'worktrees' })],
    ['검토', 'Git: 커밋 그래프', '', 'git log graph history commit cherry-pick revert branch 커밋 기록 그래프', () => window.openGitOverview?.({ section: 'graph' })],
    ['검토', '터미널 명령 결과 보기', '', 'results command output 결과 복사', () => openReview('results')],
    ['검토', '작업 메모 열기', '', 'planner memo 플래너 작업 메모 노트', () => showPlanner()],
    ['검토', 'GitHub Pull Request 보기', '', 'github pr pull request', () => { openReview('github'); window.hermitIssues?.setView('pr'); }],
    // v2 D5(Tier 2): 보조 기능은 기본 크롬 대신 팔레트에서 찾는다.
    ['검토', 'GitHub 이슈 목록', '', 'github issue 이슈 목록 issues', () => { openReview('github'); window.hermitIssues?.setView('issue'); }],
    ['검토', 'Git 활동 히트맵', '', 'git activity heatmap 히트맵 잔디 활동 기여', () => window.openGitOverview?.()],
    ['새로 만들기', '감지한 포트를 웹 미리보기로 열기 (지금 터미널)', '', 'port localhost preview dev server 포트 미리보기 서버', () => {
      const pane = currentPane(); const ports = window.hermitPortBanner?.listForPane(pane) ?? [];
      if (!ports.length) return toast('지금 터미널에서 감지한 포트가 없습니다.', { kind: 'info', timeout: 2200 });
      window.hermitPortBanner.openPreview(pane, ports.at(-1));
    }],
    ['에이전트', '여러 작업에 한꺼번에 보내기…', '', 'broadcast send all 여러 작업 한꺼번에 보내기 동시', () => window.hermitSidePanel.broadcast.pickAll()],
    ['검토', '관제 열기', '', 'control room timeline flow agents 관제 흐름 시간 누가 기다리나', () => window.hermitControl.open({ view: 'flow' })],
    ['검토', '관제 보기', '', 'agents sessions status control 에이전트 세션 현황 관제', () => window.hermitControl.open({ view: 'flow' })],
    ['도구', 'Git worktree…', '', 'git worktree branch 브랜치', async () => showWorktrees(reviewCwd() ?? await api.home())],
    ['도구', '실행 프로필…', '', 'run profile script 실행', async () => showRunProfiles(await reviewFolder())],
    ['도구', 'worktree 환경 설정…', '', 'worktree include junction node_modules postCreate 환경 정션 복사', async () => showWorktreeSetup(actionTask()?.worktree?.root ?? reviewCwd() ?? await api.home())],
    ['도구', '병합된 worktree 일괄 정리…', '', 'worktree cleanup prune merged 일괄 정리', () => window.cleanupMergedWorktrees?.()],
    ['도구', '현재 터미널 배치 저장', '', 'layout save 배치 저장', saveWorkspaceLayout],
    ['도구', '저장된 터미널 배치 열기…', '', 'layout restore 배치', showWorkspaceLayouts],
    ['도구', '프리셋 내보내기…', '', 'preset export share 프리셋 공유 내보내기 파이프라인 배치 프로필', () => window.hermitPresetShare?.exportBundle()],
    ['도구', '프리셋 가져오기…', '', 'preset import share 프리셋 공유 가져오기', () => window.hermitPresetShare?.importBundle()],
    ...['스크롤 안 됨','링크가 안 열림','모델 선택·추론 수준','알림 안 옴'].map((label,i)=>['진단',label+' · 진단','','문제 진단 '+label,()=>window.hermitIssueDiagnostic(i)]),
    ['설정', '설정…', 'Ctrl+,', 'settings preferences 설정', () => openAppSettings()],
    ['설정', '테마: 어둡게', '', 'theme dark 테마 어둡게', () => window.hermitTheme?.set('dark')],
    ['설정', '테마: 밝게', '', 'theme light 테마 밝게', () => window.hermitTheme?.set('light')],
    ['설정', '테마: 시스템 따르기', '', 'theme system 테마 시스템', () => window.hermitTheme?.set('system')],
    ...(window.hermitLookPresets?.lookPresets ?? []).map(preset => [
      '테마 / 룩 프리셋',
      `룩 프리셋: ${preset.name}`,
      preset.id,
      `theme look preset ricing 룩 프리셋 테마 ${preset.id} ${preset.name} ${preset.hint}`,
      () => applyLookPresetCommand(preset.id),
      preset.id
    ]),
    ['설정', '절전 방지 설정…', '', 'sleep power 절전', () => byId('sleep-menu').showPopover()],
    ['설정', '리소스 관리자', '', 'memory resource 메모리 리소스', () => byId('resource-menu').showPopover()]
  ].map(([group, label, keys, words, run, previewPreset]) => {
    const combination = keys && window.hermitKeymap?.canonical(keys);
    const matches = combination ? bindings.filter(binding => binding.defaultKeys === combination) : [];
    const action = matches.length === 1 ? matches[0] : matches.find(binding => binding.label === label);
    return { group, label, keys: action?.keys ?? keys, words, run,
      ...(action ? { commandId: action.id } : {}), ...(previewPreset ? { previewPreset } : {}) };
  });
  for (const task of tasks) {
    commands.push({
      group: '작업으로 이동', taskId: task.id, label: task.name, keys: agentName(task),
      words: task.cwd + ' ' + agentName(task), detail: task.cwd, keysLabel: '에이전트', previewPane: runtime(task).pane ?? null,
      run: () => chooseTask(task)
    });
  }
  return commands;
}

// 글자를 치기 전의 갈 곳: 기다리는 일(왼쪽 목록과 같은 순서) → 최근 작업 → 프로젝트. 실행 기록에는 남기지 않는다.
function paletteJumps() {
  const side = window.hermitSidePanel;
  if (!side) return [];
  const items = terminalItems(), needs = side.needEntries(items);
  const jump = (group, label, detail, run, item) => ({ group, label, detail, keys: '', words: '', jump: true, previewPane: item?.pane ?? null, run });
  // 열리지 않은 작업도 이어서 할 수 있으니 함께 견준다.
  const opened = new Set(items.map(item => item.task?.id).filter(Boolean));
  const all = [...items.map(item => ({ id: item.id, item, at: Math.max(item.tab?.lastViewedAt || 0, side.itemAt(item) || item.task?.activeAt || 0) })),
    ...tasks.filter(task => !closedTasks.has(task.id) && !opened.has(task.id)).map(task => ({ id: task.id, task, at: task.activeAt }))];
  return [
    ...needs.map(entry => jump('기다리는 일', entry.item ? side.title(entry.item) : entry.title, [entry.badge, entry.item ? entry.item.project : entry.summary].filter(Boolean).join(' · '), () => side.openNeed(entry), entry.item)),
    ...window.hermitPaletteGroups.recentJumps(all, needs, viewedItemId()).map(({ item, task }) => (item
      ? jump('최근 작업', side.title(item), [item.project, item.branch].filter(Boolean).join(' · '), () => goToTerminal(item), item)
      : jump('최근 작업', task.name, task.cwd, () => chooseTask(task)))),
    ...paletteProjects('프로젝트').slice(0, 8)
  ];
}
// 프로젝트로 가면 거기서 마지막에 쓰던 것을 연다. 열린 것이 없으면 무엇을 열지 고르는 창만 띄운다.
function paletteProjects(group) {
  const side = window.hermitSidePanel;
  return (side?.projects(terminalItems()) ?? []).filter(project => project.items.length || project.folder).map(project => {
    const last = [...project.items].sort((a, b) => side.itemAt(b) - side.itemAt(a))[0];
    return { group, label: project.label, keys: '', jump: true, words: 'project 프로젝트 ' + (project.folder ?? ''), detail: [last ? project.items.length + '개 열림' : '열린 것 없음', project.folder].filter(Boolean).join(' · '),
      run: () => (last ? goToTerminal(last) : openLaunchDialog(workAreaFor(), project.folder)) };
  });
}

let paletteItems = [];
let paletteIndex = 0;
let presetPreview = null;
function getPresetPreview() {
  if (presetPreview) return presetPreview;
  if (!window.hermitLookPresets?.createPresetPreviewController || !window.hermitRicing || !window.hermitTerminalConfig) return null;
  presetPreview = window.hermitLookPresets.createPresetPreviewController({
    getSnapshot: () => ({
      ricing: { ...window.hermitRicing.get() },
      terminal: JSON.parse(JSON.stringify(window.hermitTerminalConfig.get()))
    }),
    applyPreview: next => {
      window.hermitRicing.preview?.(next.ricing);
      window.hermitTerminalConfig.preview?.(next.terminal);
    },
    commitState: next => {
      window.hermitRicing.update(next.ricing);
      window.hermitTerminalConfig.replace(next.terminal);
    }
  });
  return presetPreview;
}
function applyLookPresetCommand(presetId) {
  const ctl = getPresetPreview();
  if (ctl?.isActive() && ctl.activePresetId() === presetId) {
    ctl.commit();
    return;
  }
  const before = {
    ricing: { ...window.hermitRicing.get() },
    terminal: JSON.parse(JSON.stringify(window.hermitTerminalConfig.get()))
  };
  const next = window.hermitLookPresets?.applyLookPreset?.(presetId, before);
  if (!next) return;
  window.hermitRicing.update(next.ricing);
  window.hermitTerminalConfig.replace(next.terminal);
}
function syncPalettePresetPreview() {
  const ctl = getPresetPreview();
  if (!ctl) return;
  const cmd = paletteItems[paletteIndex];
  if (cmd?.previewPreset) ctl.preview(cmd.previewPreset);
  else if (ctl.isActive()) ctl.cancel();
}
function cancelPalettePresetPreview() {
  const ctl = getPresetPreview();
  if (ctl?.isActive()) ctl.cancel();
}
// 최근에 실행한 명령(작업 이동 제외) 8개를 기억해, 검색어가 없을 때 '최근' 묶음으로 맨 위에 보인다.
const paletteRecentKey = 'hermit-palette-recent-v1';
function paletteRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(paletteRecentKey) ?? '[]');
    return Array.isArray(list) ? list.filter(item => typeof item === 'string').slice(0, 8) : [];
  } catch { return []; }
}
function commandIdentity(command) {
  const id = command.id || command.commandId || ((command.origin ?? command.group) + '\u0000' + command.label);
  const target = command.targetId ?? command.taskId ?? command.cwd ?? command.detail ?? '';
  return target ? JSON.stringify([id, target]) : id;
}
function rememberPaletteCommand(command) {
  if (command.jump || command.taskId || !command.label || command.group === '열린 탭') return;
  const key = commandIdentity(command);
  localStorage.setItem(paletteRecentKey, JSON.stringify([key, ...paletteRecent().filter(item => item !== key)].slice(0, 8)));
}

// 열린 탭 검색(계획 03.1): 작업 영역의 모든 탭(터미널·노트·파일·미리보기·보드)과 스크래치 셸을 한 목록에서 찾는다.
// 제목·유형·프로젝트·브랜치·경로로 찾고, 둘째 줄에 위치(패널·스크래치)와 경로를 보인다.
function openTabKind(tab) {
  if (tab.task) return '작업';
  if (tab.panes) return tab.activePane && hermitAgents.isAgent(tab.activePane.launcher) ? '에이전트 CLI' : '터미널';
  if (tab.control) return '관제';
  return { note: '노트', files: '파일', web: '미리보기' }[tab.icon] ?? '탭';
}
function openTabCommands() {
  const items = [];
  leaves().forEach((panel, index) => {
    const area = panel.workArea;
    if (!area) return;
    for (const tab of orderedAreaTabs(area)) items.push({ tab, place: leaves().length > 1 ? '패널 ' + (index + 1) : '작업 영역' });
  });
  for (const tab of dockTabs()) items.push({ tab, place: '스크래치' });
  return items.map(({ tab, place }) => {
    const pane = tab.activePane;
    const folder = pane?.promptDirectory || pane?.cwd || tab.task?.cwd || tab.cwd || tab.sourceFile?.path || tab.path || '';
    const kind = openTabKind(tab);
    const project = tab.task?.worktree?.root ?? tab.task?.handoffRoot ?? '';
    const label = tab.task?.name ?? tab.name ?? kind;
    return {
      group: '열린 탭', label, keys: '', detail: [kind, place, folder].filter(Boolean).join(' · '),
      words: [kind, place, folder, project, tab.task?.worktree?.branch ?? tab.task?.branch ?? ''].join(' '),
      previewPane: pane ?? null,
      run: () => {
        if (tab.workArea) activateWorkAreaTab(tab);
        else { setDrawer(true); selectTab(tab, true); }
      }
    };
  });
}

function paneBufferTail(pane, count = 12) {
  const buffer = pane?.terminal?.buffer?.active;
  if (!buffer) return '';
  const lines = [];
  for (let row = buffer.length - 1; row >= 0 && lines.length < count + 30; row--) {
    const text = buffer.getLine(row)?.translateToString(true) ?? '';
    if (!lines.length && !text.trim()) continue;
    lines.unshift(text.slice(0, 120));
    if (lines.length >= count) break;
  }
  return lines.join('\n');
}

function launchCommands() {
  const profiles = window.hermitProfiles?.list?.() ?? [];
  const cwdOf = async () => actionTask()?.cwd ?? currentPane()?.promptDirectory ?? currentPane()?.cwd ?? await api.home();
  const runProfile = async profile => {
    const folder = profile.cwd || await cwdOf();
    const pos = launchPositions[launchPosIndex][0];
    if (launchWorktree && typeof openWorktreeTerminal === 'function') {
      return openWorktreeTerminal({ folder, launcher: profile.launcher, area: workAreaFor(), position: pos });
    }
    if (pos === 'right' || pos === 'down') {
      return newSplitTerminal(workAreaFor().panel, pos, folder, profile.launcher, window.hermitProfiles?.launchExecutable?.(profile));
    }
    return openProfileTerminal(folder, profile.id, workAreaFor());
  };
  return profiles.filter(p => p.available !== false).map(profile => ({
    group: profile.agent ? '에이전트 실행' : '셸 실행',
    label: profile.name,
    keys: profile.agent ? 'agent' : 'shell',
    detail: profile.detail || profile.cwd || '',
    words: [profile.id, profile.name, profile.shortName, profile.launcher].filter(Boolean).join(' '),
    previewKind: 'launch',
    profile,
    run: () => runProfile(profile)
  }));
}

function renderPalettePreview() {
  const cmd = paletteItems[paletteIndex];
  // 미리보기는 볼 것이 있는 줄(터미널·작업·실행)에만 편다.
  paletteBody.dataset.preview = String(Boolean(cmd && (cmd.previewPane || cmd.previewKind || cmd.taskId)));
  if (!cmd) {
    palettePreview.replaceChildren();
    return;
  }
  const title = document.createElement('div');
  title.className = 'palette-preview-title';
  title.textContent = cmd.label;
  const meta = document.createElement('div');
  meta.className = 'palette-preview-meta';
  meta.textContent = cmd.detail || cmd.group || '';
  const tail = document.createElement('pre');
  tail.className = 'palette-preview-tail';
  if (cmd.previewPane) {
    tail.textContent = paneBufferTail(cmd.previewPane, 12) || '(출력 없음)';
  } else if (cmd.previewKind === 'launch') {
    const pos = launchPositions[launchPosIndex][1];
    const folder = cmd.profile?.cwd || actionTask()?.cwd || currentPane()?.promptDirectory || currentPane()?.cwd || '~';
    tail.textContent = [
      '도구   : ' + cmd.label,
      '위치   : ' + pos,
      '폴더   : ' + folder,
      'worktree: ' + (launchWorktree ? '새 브랜치 + worktree 생성' : '현재 폴더에서 바로 실행'),
      '',
      'Enter: 즉시 실행 · Tab: 분할 위치 · Shift+Tab: worktree'
    ].join('\n');
  } else {
    tail.textContent = [cmd.group, cmd.keys ? (cmd.keysLabel ?? '단축키') + ': ' + cmd.keys : '', cmd.detail || ''].filter(Boolean).join('\n');
  }
  palettePreview.replaceChildren(title, meta, tail);
}

function renderPalette() {
  const terms = paletteInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const source = paletteMode === 'tabs' ? openTabCommands()
    : paletteMode === 'launch' ? launchCommands()
      : [...paletteCommands(), ...(paletteMode === 'all' && terms.length ? paletteProjects('열기') : [])];
  paletteItems = source.filter(command => paletteMode !== 'tasks' || command.group === '작업으로 이동').filter(command => {
    const haystack = (command.group + ' ' + command.label + ' ' + command.words).toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  // 열린 탭 검색은 제목이 맞는 탭을 경로·종류만 맞는 탭보다 앞에 둔다.
  if (paletteMode === 'tabs' && terms.length) {
    const titled = command => terms.every(term => command.label.toLowerCase().includes(term));
    paletteItems = [...paletteItems.filter(titled), ...paletteItems.filter(command => !titled(command))];
  }
  if (paletteMode === 'tasks' && !paletteInput.value.trim() && priorTaskId && !closedTasks.has(priorTaskId)) {
    const previousIndex = paletteItems.findIndex(command => command.taskId === priorTaskId);
    if (previousIndex > 0) paletteItems.unshift(...paletteItems.splice(previousIndex, 1));
  }
  if (paletteMode === 'all' && !terms.length) {
    // 글자를 치기 전에는 갈 곳을 먼저 보인다. 나머지 작업은 이름을 치거나 Ctrl+K로 찾는다.
    paletteItems = paletteItems.filter(command => !command.taskId);
    const byKey = new Map(paletteItems.map(command => [commandIdentity(command), command]));
    const oldKeys = new Map(paletteItems.map(command => [command.group + '\u0000' + command.label, command]));
    const recent = [...new Set(paletteRecent().map(key => byKey.get(key) ?? oldKeys.get(key)).filter(Boolean))]
      .map(command => ({ ...command, group: '최근', recentOf: command }));
    const promoted = new Set(recent.map(command => commandIdentity(command.recentOf)));
    paletteItems = [...paletteJumps(), ...recent, ...paletteItems.filter(command => !promoted.has(commandIdentity(command)))];
  }
  if (paletteMode === 'all') paletteItems = window.hermitPaletteGroups.groupPalette(paletteItems);
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  paletteList.replaceChildren();
  if (paletteMode === 'all' && !terms.length && !window.hermitPrefix?.get?.()?.enabled) {
    const hint = document.createElement('div');
    hint.className = 'palette-group';
    hint.textContent = '리더 키 꺼짐 · 설정에서 ‘리더’ 검색 후 키를 선택하세요.';
    paletteList.append(hint);
  }
  let group;
  paletteItems.forEach((command, index) => {
    if (command.group !== group) {
      group = command.group;
      const heading = document.createElement('div');
      heading.className = 'palette-group';
      heading.textContent = group === '최근' ? '최근 명령' : group;
      paletteList.append(heading);
    }
    const item = document.createElement('div');
    item.className = 'palette-item';
    item.id = 'palette-item-' + index;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === paletteIndex));
    const label = document.createElement('span');
    label.textContent = command.label;
    item.append(label);
    if (command.detail) {
      const detail = document.createElement('small');
      detail.textContent = command.detail;
      item.append(detail);
    }
    if (command.keys) {
      const keys = document.createElement('kbd');
      keys.textContent = command.keys;
      item.append(keys);
    }
    item.onpointerdown = event => event.preventDefault();
    item.onclick = () => runPaletteCommand(index);
    paletteList.append(item);
  });
  if (!paletteItems.length) {
    const empty = document.createElement('p');
    empty.className = 'palette-empty';
    empty.textContent = paletteMode === 'tabs' ? '일치하는 탭이 없습니다.' : '일치하는 명령이 없습니다.';
    paletteList.append(empty);
  }
  paletteInput.setAttribute('aria-activedescendant', paletteItems.length ? 'palette-item-' + paletteIndex : '');
  byId('palette-item-' + paletteIndex)?.scrollIntoView({ block: 'nearest' });
  renderPalettePreview();
  if (palette.matches(':popover-open')) syncPalettePresetPreview();
}

function runPaletteCommand(index) {
  const command = paletteItems[index];
  if (!command) return;
  if (command.previewPreset) getPresetPreview()?.commit();
  else cancelPalettePresetPreview();
  palette.hidePopover();
  rememberPaletteCommand(command.recentOf ?? command);
  Promise.resolve().then(command.run).catch(report);
}

// mode 'tasks' (Ctrl+K) lists only tasks to jump to, like Orca's worktree switcher.
// mode 'tabs': 열린 탭 검색. 취소(Esc)하면 열기 전 포커스로 돌아간다.
let paletteMode = 'all';
let paletteReturnFocus = null;
function openPalette(mode = 'all') {
  if (palette.matches(':popover-open') && paletteMode === mode) { palette.hidePopover(); return; }
  paletteMode = mode;
  paletteLaunchBar.hidden = mode !== 'launch';
  if (mode === 'launch') renderLaunchBar();
  if (!palette.matches(':popover-open')) paletteReturnFocus = document.activeElement;
  paletteInput.placeholder = { tasks: '이동할 작업 이름 입력', tabs: '열린 탭 검색 (제목·종류·프로젝트·브랜치·경로)', launch: '실행할 에이전트·셸 검색 (Tab: 분할 · Shift+Tab: worktree)' }[mode] ?? '명령 또는 작업 이름 입력';
  paletteInput.setAttribute('aria-label', mode === 'tabs' ? '열린 탭 검색' : '명령 검색');
  paletteInput.value = '';
  paletteIndex = 0;
  renderPalette();
  palette.showPopover();
  paletteInput.focus();
}

paletteInput.oninput = () => { paletteIndex = 0; renderPalette(); };
paletteInput.onkeydown = event => {
  if (event.isComposing) return;
  if (event.key === 'Tab' && paletteMode === 'launch') {
    event.preventDefault();
    if (event.shiftKey) launchWorktree = !launchWorktree;
    else launchPosIndex = (launchPosIndex + 1) % launchPositions.length;
    renderLaunchBar();
    renderPalettePreview();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!paletteItems.length) return;
    paletteIndex = (paletteIndex + (event.key === 'ArrowDown' ? 1 : -1) + paletteItems.length) % paletteItems.length;
    renderPalette();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    runPaletteCommand(paletteIndex);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelPalettePresetPreview();
    palette.hidePopover();
    if (paletteReturnFocus?.isConnected) paletteReturnFocus.focus();
  }
};
// 목록의 스크롤바나 빈 곳을 눌러도 입력창 포커스를 잃지 않게 한다(눌렀다고 팔레트가 닫히지 않게).
palette.addEventListener('mousedown', event => { if (event.target !== paletteInput) event.preventDefault(); });
paletteInput.onblur = () => requestAnimationFrame(() => {
  if (!palette.contains(document.activeElement)) {
    cancelPalettePresetPreview();
    palette.hidePopover();
  }
});
palette.addEventListener('toggle', event => {
  if (event.newState === 'closed') cancelPalettePresetPreview();
});

byId('window-palette-trigger').onclick = () => openPalette();
window.openQuickLauncher = () => openPalette('launch');
