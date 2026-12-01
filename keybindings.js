// One table for every app-level shortcut. The listener runs in the capture phase on window, so it
// sees keys before xterm's textarea does, and each binding states when a focused terminal keeps the
// key instead (the same idea as t3 code's `when: "!terminalFocus"` and Orca's terminal/app context).
//
// when:
//   'always'            - fires even while typing in a terminal
//   '!agentTerminal'    - a terminal running the Claude/Codex CLI keeps the key (they use it)
//   '!terminalFocus'    - any focused terminal keeps the key (shell editing keys such as Ctrl+L, Ctrl+K)
//   'shellTerminal'     - only while a plain PowerShell terminal (no CLI agent) has focus
const keybindings = [
  { keys: 'Ctrl+T', when: '!agentTerminal', run: () => newTabFromShortcut() },
  { keys: 'Ctrl+N', when: '!agentTerminal', run: () => newTask() },
  { keys: 'Ctrl+Shift+P', when: 'always', run: () => openPalette() },
  { keys: 'F1', when: 'always', run: () => openPalette() },
  { keys: 'Ctrl+K', when: '!terminalFocus', run: () => openPalette('tasks') },
  { keys: 'Ctrl+Shift+Y', when: 'always', run: () => focusWaitingTask() },
  // 셸은 Ctrl+W를 단어 지우기로 쓰므로, 터미널 안에서는 Ctrl+Shift+W로 탭을 닫는다(Windows Terminal과 같다).
  { keys: 'Ctrl+W', when: '!terminalFocus', run: () => closeCurrentWorkTab() },
  { keys: 'Ctrl+Shift+W', when: 'always', run: () => closeCurrentWorkTab() },
  { keys: 'Ctrl+Shift+D', when: 'always', run: () => splitArea(workAreaFor(), 'right') },
  { keys: 'Ctrl+Shift+E', when: 'always', run: () => splitArea(workAreaFor(), 'down') },
  { keys: 'Ctrl+,', when: 'always', run: () => openAppSettings() },
  { keys: 'Ctrl+P', when: '!terminalFocus', run: () => quickOpenFile() },
  { keys: 'Ctrl+Tab', when: 'always', run: () => cycleWorkTab(1) },
  { keys: 'Ctrl+Shift+Tab', when: 'always', run: () => cycleWorkTab(-1) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(number => ({ keys: 'Ctrl+' + number, when: 'always', run: () => jumpToWorkTab(number) })),
  { keys: 'Ctrl+`', when: 'always', run: () => toggleTerminalPanel() },
  { keys: 'Ctrl+Shift+`', when: 'always', run: () => newDockTerminal() },
  { keys: 'Ctrl+B', when: '!terminalFocus', run: () => toggleSidebar('workspaces-panel') },
  { keys: 'Ctrl+L', when: '!terminalFocus', run: () => toggleSidebar('results-panel') },
  { keys: 'Ctrl+Shift+F', when: '!terminalFocus', run: () => openReview('search') },
  { keys: 'Ctrl+ArrowUp', when: 'shellTerminal', run: () => scrollToCommand(-1) },
  { keys: 'Ctrl+ArrowDown', when: 'shellTerminal', run: () => scrollToCommand(1) }
];

const keyCodes = { '`': 'Backquote', ',': 'Comma', F1: 'F1' };
function parseKeys(keys) {
  const parts = keys.split('+');
  const key = parts.pop();
  return {
    ctrl: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt'),
    code: keyCodes[key] ?? (/^\d$/.test(key) ? 'Digit' + key : key.length === 1 ? 'Key' + key.toUpperCase() : key)
  };
}
for (const binding of keybindings) binding.match = parseKeys(binding.keys);

// Ctrl+W: 포커스된 패널의 지금 탭을 닫는다(작업 세션이면 작업 닫기 흐름).
function closeCurrentWorkTab() {
  const tab = focusedPanel === terminalDock ? dockPane()?.tab : workAreaFor().current;
  if (!tab) return;
  if (tab.workArea) return closeWorkAreaItem(tab);
  return closeTab(tab);
}

window.addEventListener('keydown', event => {
  // Never steal keys mid-composition (Korean IME), and leave modal dialogs alone.
  if (event.isComposing || event.keyCode === 229 || event.metaKey || document.querySelector('dialog[open]')) return;
  const binding = keybindings.find(({ match }) => match.code === event.code && match.ctrl === event.ctrlKey &&
    match.shift === event.shiftKey && match.alt === event.altKey);
  if (!binding) return;
  const pane = panes.get(document.activeElement?.closest?.('.terminal-pane')?.dataset.paneId);
  if (pane && binding.when === '!terminalFocus') return;
  // PowerShell 7도 5.1과 같은 셸 통합이 있어 셸로 본다. WSL·에이전트 TUI는 키를 그대로 터미널에 넘긴다.
  const agentTerminal = pane && ((pane.launcher !== 'shell' && pane.launcher !== 'pwsh') || pane.agentState === 'started');
  if (agentTerminal && binding.when === '!agentTerminal') return;
  if (binding.when === 'shellTerminal' && (!pane || agentTerminal)) return;
  event.preventDefault();
  event.stopPropagation();
  Promise.resolve().then(binding.run).catch(report);
}, true);
