// v2 C4: 프로젝트의 유휴 셸 한꺼번에 닫기. 프로젝트 메뉴에서 묻고 닫는다.
// 유휴 = 탭의 모든 패인이 셸(에이전트가 돌지 않음)이고, 명령이 돌지 않으며, 지금 화면에 보이지 않고,
// 확인하지 않은 결과가 없는 탭. 에이전트·작업 세션·보이는 탭·미확인 결과는 건드리지 않는다.

// renderer.js isShellLauncher와 같은 목록.
const SHELLS = new Set(['shell', 'pwsh', 'wsl', 'gitbash', 'cmd', 'custom']);

export function normFolder(folder) {
  return String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export function isUnder(path, folder) {
  const p = normFolder(path), f = normFolder(folder);
  return Boolean(f) && (p === f || p.startsWith(f + '\\'));
}

/** 닫아도 되는 유휴 셸 탭만 고른다. visible(tab)은 지금 화면에 보이는지. */
export function idleShellTabs(tabs, folder, { visible = () => false } = {}) {
  const out = [];
  for (const tab of tabs) {
    if (!tab?.panes?.length || tab.task || visible(tab)) continue;
    const idle = tab.panes.every(pane => {
      if (!pane.exited && !SHELLS.has(pane.launcher)) return false;
      if (pane.agentState === 'started' || pane.commandRunning) return false;
      if (pane.lastResult && pane.lastResult.seen === false) return false;
      return isUnder(pane.promptDirectory || pane.cwd, folder);
    });
    if (idle) out.push(tab);
  }
  return out;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const visible = tab => Boolean(tab.workArea && tab.workArea.current === tab && !tab.host?.hidden);
  const candidates = folder => (typeof tabs !== 'undefined' ? idleShellTabs([...tabs.values()], folder, { visible }) : []);

  async function closeIdle(folder, name) {
    const list = candidates(folder);
    if (!list.length) {
      (typeof toast === 'function' ? toast : window.toast)?.('닫을 유휴 셸이 없습니다.', { kind: 'info', timeout: 2000 });
      return 0;
    }
    const ask = typeof confirmAction === 'function' ? confirmAction : window.confirmAction;
    const ok = await ask?.({
      title: `유휴 셸 ${list.length}개 닫기`,
      target: (name || folder) + '\n' + folder,
      result: list.map(tab => tab.name).slice(0, 8).join('\n') + (list.length > 8 ? `\n… 외 ${list.length - 8}개` : ''),
      note: '명령이 돌지 않고, 화면에 보이지 않으며, 확인하지 않은 결과가 없는 셸만 닫습니다. 에이전트는 건드리지 않습니다.',
      confirmLabel: '닫기', danger: true
    });
    if (!ok) return 0;
    let closed = 0;
    for (const tab of list) if (await closeTab(tab, { confirm: false })) closed++;
    (typeof toast === 'function' ? toast : window.toast)?.(`유휴 셸 ${closed}개를 닫았습니다.`, { kind: 'info', timeout: 2400 });
    return closed;
  }

  window.hermitSidebarCleanup = { candidates, closeIdle };
}
