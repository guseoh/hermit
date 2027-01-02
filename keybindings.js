// 앱 단축키 한 곳(단일 소스). 실행도, 설정의 단축키 표도, 사용자 재지정도 이 목록 하나를 쓴다.
// 리스너는 window의 capture 단계에서 돌아 xterm보다 먼저 키를 보고, 각 단축키는 터미널에 포커스가 있을 때
// 그 키를 터미널에 넘길지(when)를 정한다(t3 code의 `when: "!terminalFocus"`, Orca의 터미널/앱 문맥과 같은 생각).
//
// when:
//   'always'            - 터미널에 입력 중이어도 동작
//   '!agentTerminal'    - Claude·Codex·Antigravity CLI가 도는 터미널은 키를 그대로 받는다(그 CLI가 쓴다)
//   '!terminalFocus'    - 포커스된 터미널이 키를 받는다(Ctrl+L·Ctrl+W 같은 셸 편집 키)
//   'shellTerminal'     - 에이전트가 없는 셸 터미널에 포커스가 있을 때만
// 재지정은 renderer/core/keymap.mjs가 hermit-keybindings-v1에서 읽어 덮어쓴다(빈 값이면 끔).
const keybindingActions = [
  { id: 'tab.newTerminal', group: '탭·패널', label: '새 터미널 탭', keys: 'Ctrl+T', when: '!agentTerminal', run: () => newShellTab() },
  { id: 'palette.open', group: '일반', label: '명령 팔레트', keys: 'Ctrl+Shift+P', when: 'always', run: () => openPalette() },
  { id: 'palette.openF1', group: '일반', label: '명령 팔레트 (F1)', keys: 'F1', when: 'always', run: () => openPalette() },
  { id: 'task.switch', group: '작업', label: '작업으로 이동', keys: 'Ctrl+K', when: '!terminalFocus', run: () => openPalette('tasks') },
  { id: 'task.nextWaiting', group: '작업', label: '입력 대기 중인 작업으로', keys: 'Ctrl+Shift+Y', when: 'always', run: () => focusWaitingTask() },
  { id: 'terminal.nextAttention', group: '터미널', label: '다음 실패·입력 대기 터미널로', keys: 'Ctrl+Shift+J', when: 'always', run: () => window.focusNextAttention?.(1) },
  { id: 'terminal.previousAttention', group: '터미널', label: '이전 실패·입력 대기 터미널로', keys: 'Ctrl+Alt+Shift+J', when: 'always', run: () => window.focusNextAttention?.(-1) },
  // 셸은 Ctrl+W를 단어 지우기로 쓰므로, 터미널 안에서는 Ctrl+Shift+W로 탭을 닫는다(Windows Terminal과 같다).
  { id: 'tab.close', group: '탭·패널', label: '현재 탭 닫기', keys: 'Ctrl+W', when: '!terminalFocus', run: () => closeCurrentWorkTab() },
  { id: 'tab.closeInTerminal', group: '탭·패널', label: '현재 탭 닫기 (터미널 안)', keys: 'Ctrl+Shift+W', when: 'always', run: () => closeCurrentWorkTab() },
  { id: 'tab.closeOthers', group: '탭·패널', label: '다른 탭 닫기', keys: '', when: 'always', run: () => { const area = workAreaFor(); return closeWorkAreaItems(orderedAreaTabs(area).filter(item => item !== area.current)); } },
  { id: 'tab.closeAll', group: '탭·패널', label: '이 패널의 탭 모두 닫기', keys: '', when: 'always', run: () => closeWorkAreaItems(orderedAreaTabs(workAreaFor())) },
  { id: 'chat.send', group: '채팅', label: '채팅으로 보내기 (지금 터미널·노트·diff)', keys: 'Ctrl+Shift+M', when: 'always', run: () => window.hermitChat?.sendCurrent() },
  { id: 'tab.search', group: '탭·패널', label: '열린 탭 검색', keys: 'Ctrl+Shift+A', when: 'always', run: () => openPalette('tabs') },
  { id: 'tab.reopen', group: '탭·패널', label: '닫은 탭 다시 열기', keys: 'Ctrl+Shift+T', when: 'always', run: () => window.reopenLastClosedTab?.() },
  { id: 'panel.splitRight', group: '탭·패널', label: '오른쪽으로 분할', keys: 'Ctrl+Shift+D', when: 'always', run: () => splitArea(workAreaFor(), 'right') },
  { id: 'panel.splitDown', group: '탭·패널', label: '아래로 분할', keys: 'Ctrl+Shift+E', when: 'always', run: () => splitArea(workAreaFor(), 'down') },
  // 칸 이동(D6): 리더 키를 켜지 않아도 된다. 셸·에이전트 CLI가 쓰지 않는 조합이라 터미널 안에서도 받는다.
  ...[['left', '왼쪽', 'Left'], ['right', '오른쪽', 'Right'], ['up', '위', 'Up'], ['down', '아래', 'Down']].map(([direction, name, arrow]) => ({ id: 'panel.focus' + arrow,
    group: '탭·패널', label: name + ' 패널로 이동', keys: 'Ctrl+Alt+Arrow' + arrow, when: 'always', run: () => window.hermitPrefix?.focusDirection(direction) })),
  { id: 'settings.open', group: '일반', label: '설정', keys: 'Ctrl+,', when: 'always', run: () => openAppSettings() },
  { id: 'file.quickOpen', group: '검토', label: '파일 빠른 열기', keys: 'Ctrl+P', when: '!terminalFocus', run: () => quickOpenFile() },
  // 터미널 글자 크기(터미널 안에서는 terminal-config.mjs가 같은 키를 받는다)
  { id: 'terminal.zoomIn', group: '터미널', label: '글자 크게', keys: 'Ctrl+=', when: '!terminalFocus', run: () => window.hermitTerminalConfig?.zoomIn() },
  { id: 'terminal.zoomOut', group: '터미널', label: '글자 작게', keys: 'Ctrl+-', when: '!terminalFocus', run: () => window.hermitTerminalConfig?.zoomOut() },
  { id: 'terminal.zoomReset', group: '터미널', label: '글자 크기 기본', keys: 'Ctrl+0', when: '!terminalFocus', run: () => window.hermitTerminalConfig?.zoomReset() },
  { id: 'tab.next', group: '탭·패널', label: '최근 탭으로 (MRU)', keys: 'Ctrl+Tab', when: 'always', run: () => cycleWorkTab(1) },
  { id: 'tab.previous', group: '탭·패널', label: '최근 탭으로 (거꾸로)', keys: 'Ctrl+Shift+Tab', when: 'always', run: () => cycleWorkTab(-1) },
  { id: 'tab.stepPrevious', group: '탭·패널', label: '왼쪽 탭으로', keys: 'Ctrl+PageUp', when: 'always', run: () => window.stepWorkTab?.(-1) },
  { id: 'tab.stepNext', group: '탭·패널', label: '오른쪽 탭으로', keys: 'Ctrl+PageDown', when: 'always', run: () => window.stepWorkTab?.(1) },
  { id: 'tab.moveLeft', group: '탭·패널', label: '현재 탭 왼쪽으로 이동', keys: 'Ctrl+Shift+PageUp', when: 'always', run: () => window.reorderWorkTab?.(-1) },
  { id: 'tab.moveRight', group: '탭·패널', label: '현재 탭 오른쪽으로 이동', keys: 'Ctrl+Shift+PageDown', when: 'always', run: () => window.reorderWorkTab?.(1) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(number => ({ id: 'tab.jump' + number, group: '탭·패널', label: number === 9 ? '마지막 탭' : number + '번째 탭',
    keys: 'Ctrl+' + number, when: 'always', run: () => jumpToWorkTab(number) })),
  { id: 'scratch.toggle', group: '터미널', label: '스크래치 셸 탭으로 가기·돌아오기', keys: 'Ctrl+`', when: 'always', run: () => toggleTerminalPanel().catch(report) },
  { id: 'scratch.newShell', group: '터미널', label: '새 스크래치 셸 탭', keys: 'Ctrl+Shift+`', when: 'always', run: () => newDockTerminal() },
  { id: 'sidebar.projects', group: '일반', label: '왼쪽 패널 접기·펼치기', keys: 'Alt+1', when: 'always', run: () => toggleSidebar('workspaces-panel') },
  { id: 'sidebar.review', group: '일반', label: '오른쪽 패널 접기·펼치기', keys: 'Alt+2', when: 'always', run: () => toggleSidebar('results-panel') },
  { id: 'layout.cycleMode', group: '보기', label: '레이아웃 모드 전환 (Mux/Board/Mission/Review)', keys: 'Ctrl+Shift+L', when: 'always', run: () => window.hermitLayoutModes?.cycle() },
  { id: 'review.search', group: '검토', label: '작업 폴더 내용 검색', keys: 'Ctrl+Shift+F', when: '!terminalFocus', run: () => openReview('search') },
  { id: 'git.branches', group: '검토', label: 'Git 브랜치 메뉴', keys: 'Ctrl+Shift+B', when: 'always', run: () => window.hermitGitStatusbar?.openBranchMenu() },
  { id: 'git.changes', group: '검토', label: 'Git 변경사항 탭', keys: 'Ctrl+Shift+G', when: '!terminalFocus', run: () => openReview('changes') },
  { id: 'snippet.palette', group: '작업', label: '스니펫 팔레트 (@로 파일 경로)', keys: 'Ctrl+Shift+S', when: 'always', run: () => window.hermitSnippets?.open() },
  { id: 'composer.toggle', group: '작업', label: '스마트 컴포저 열기·닫기', keys: 'Ctrl+Shift+Space', when: 'always', run: () => window.hermitComposerDock?.toggle?.() },
  { id: 'terminal.previousCommand', group: '터미널', label: '이전 명령으로 스크롤', keys: 'Ctrl+ArrowUp', when: 'shellTerminal', run: () => scrollToCommand(-1) },
  { id: 'terminal.nextCommand', group: '터미널', label: '다음 명령으로 스크롤', keys: 'Ctrl+ArrowDown', when: 'shellTerminal', run: () => scrollToCommand(1) },
  { id: 'terminal.previousFailed', group: '터미널', label: '이전 실패한 명령으로', keys: 'Ctrl+Shift+ArrowUp', when: 'shellTerminal', run: () => scrollToFailedCommand(-1) },
  { id: 'terminal.nextFailed', group: '터미널', label: '다음 실패한 명령으로', keys: 'Ctrl+Shift+ArrowDown', when: 'shellTerminal', run: () => scrollToFailedCommand(1) }
];

// 터미널이나 한 화면 안에서 키를 받는 동작(설정의 단축키 표에 함께 보이지만 재지정하지 않는다).
const terminalKeyNotes = [
  ['Esc', '터미널에서 선택한 텍스트 해제'],
  ['Ctrl+F / Ctrl+Shift+F', '터미널에서 찾기 (에이전트 CLI 안에서는 Ctrl+Shift+F)'],
  ['Ctrl+C', '선택한 글이 있으면 복사, 없으면 중단 신호'],
  ['Ctrl+V / Ctrl+Shift+V', '붙여넣기'],
  ['Ctrl+= / Ctrl+- / Ctrl+0', '터미널 글자 크기'],
  ['Ctrl+휠', '터미널 글자 크기'],
  // O8: 오케스트레이션 실행 카드에 포커스가 있을 때
  ['J / K (↓ / ↑)', '오케스트레이션: 다음·이전 실행 카드'],
  ['Enter', '오케스트레이션: 카드의 주 동작(승인·재개·다시 실행 등)'],
  ['.', '오케스트레이션: 카드의 ⋯ 메뉴'],
  ['Alt+↑ / Alt+↓', '파이프라인 구성: 단계 순서 바꾸기'],
  // F3·F5: 이미지·PDF 탭에 포커스가 있을 때
  ['Ctrl+휠 / Ctrl+= / Ctrl+−', '이미지·PDF: 확대·축소 (Ctrl+0은 100%)'],
  ['더블클릭', '이미지: 맞춤 ↔ 100%'],
  ['Ctrl+F', '대화에서 찾기 (Enter · Shift+Enter로 옮기기)'],
  ['Ctrl+F · PgUp/PgDn', 'PDF: 문서에서 찾기 · 앞뒤 쪽'],
  // G4: diff 탭에 포커스가 있을 때
  ['F7 / Alt+↓ · Shift+F7 / Alt+↑', 'diff 탭: 다음·이전 변경 묶음'],
  ['Alt+Shift+↓ / Alt+Shift+↑', 'diff 탭: 변경 목록의 다음·이전 파일'],
  // D1: 실행 알림·카드로 이동한 뒤(돌아갈 자리가 있을 때만 가로챈다)
  ['Alt+←', '실행 알림·카드로 이동하기 전 자리로 돌아가기']
];

let keybindings = [];
function loadKeybindings() {
  const overrides = window.hermitKeymap?.loadOverrides(localStorage) ?? {};
  keybindings = window.hermitKeymap ? window.hermitKeymap.resolveBindings(keybindingActions, overrides)
    : keybindingActions.map(action => ({ ...action, match: null }));
  return keybindings;
}
loadKeybindings();

function saveKeybinding(id, keys) {
  const overrides = window.hermitKeymap.loadOverrides(localStorage);
  const action = keybindingActions.find(entry => entry.id === id);
  if (!action) return;
  const value = keys === null ? null : window.hermitKeymap.canonical(keys);
  if (value === null || value === window.hermitKeymap.canonical(action.keys)) delete overrides[id];
  else overrides[id] = value;
  localStorage.setItem(window.hermitKeymap.storageKey, JSON.stringify(overrides));
  loadKeybindings();
  document.dispatchEvent(new CustomEvent('hermit-keybindings-change'));
}

window.hermitKeybindings = {
  list: () => keybindings,
  notes: terminalKeyNotes,
  set: saveKeybinding,
  reset: id => id ? saveKeybinding(id, null) : (localStorage.removeItem(window.hermitKeymap.storageKey), loadKeybindings(), document.dispatchEvent(new CustomEvent('hermit-keybindings-change'))),
  conflicts: () => window.hermitKeymap.conflicts(keybindings),
  keysFor: id => keybindings.find(binding => binding.id === id)?.keys ?? ''
};

// Ctrl+W: 포커스된 패널의 지금 탭을 닫는다(작업 세션이면 작업 닫기 흐름).
function closeCurrentWorkTab() {
  const tab = focusedPanel === terminalDock ? dockPane()?.tab : workAreaFor().current;
  if (!tab) return;
  if (tab.workArea) return closeWorkAreaItem(tab);
  return closeTab(tab);
}

// 키를 터미널 앱에 넘길 터미널인지는 renderer/core/terminal-config.mjs의 isAgentTerminal 하나로 정한다
// (터미널 안 Ctrl+F 처리도 같은 정의를 쓴다). 모듈이 아직 없으면 앱 단축키를 그대로 쓴다.
function isAgentTerminal(pane) {
  return window.hermitTerminalConfig?.isAgentTerminal(pane) ?? false;
}

window.addEventListener('keydown', event => {
  // Never steal keys mid-composition (Korean IME), and leave modal dialogs alone.
  if (event.isComposing || event.keyCode === 229 || event.metaKey || document.querySelector('dialog[open]')) return;
  if (window.keybindingRecording || event.isComposing || event.keyCode === 229 || event.key === 'Process') return;
  const binding = keybindings.find(({ match }) => match && match.code === event.code && match.ctrl === event.ctrlKey &&
    match.shift === event.shiftKey && match.alt === event.altKey);
  if (!binding) return;
  const pane = panes.get(document.activeElement?.closest?.('.terminal-pane')?.dataset.paneId);
  if (pane && binding.when === '!terminalFocus') return;
  // F3·F5: 이미지·PDF 보기에 포커스가 있으면 Ctrl+=/−/0은 그 보기의 확대·축소다(터미널 글자 크기가 아니라).
  if (binding.id.startsWith('terminal.zoom') && document.activeElement?.closest?.('[data-zoom-keys="own"]')) return;
  // PowerShell 7도 5.1과 같은 셸 통합이 있어 셸로 본다. WSL·에이전트 TUI는 키를 그대로 터미널에 넘긴다.
  const agentTerminal = isAgentTerminal(pane);
  if (agentTerminal && binding.when === '!agentTerminal') return;
  if (binding.when === 'shellTerminal' && (!pane || agentTerminal)) return;
  event.preventDefault();
  event.stopPropagation();
  Promise.resolve().then(binding.run).catch(report);
}, true);
