// Phase 2: 30px 단일 상단 바의 통합 세션/탭 스트립(#window-tabs)과 하단 상태줄 최근 명령 칩(#status-cmd-chip)을 관리한다.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const tabsHost = document.getElementById('window-tabs');
  const cmdChip = document.getElementById('status-cmd-chip');
  const modeBadge = document.getElementById('status-mode-badge');

  function refreshTopTabs() {
    if (!tabsHost || typeof allWorkAreaTabs !== 'function') return;
    const all = allWorkAreaTabs();
    const current = workAreaFor?.()?.current ?? null;
    const nodes = all.map((tab, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'window-tab-chip';
      btn.dataset.active = String(tab === current);
      const state = typeof tabState === 'function' ? tabState(tab) : 'idle';
      btn.dataset.state = state;
      const idx = document.createElement('span');
      idx.className = 'window-tab-idx';
      idx.textContent = String(index + 1) + ':';
      const name = document.createElement('span');
      name.className = 'window-tab-name';
      name.textContent = typeof tabLabel === 'function' ? tabLabel(tab) : (tab.name || '터미널');
      btn.append(idx, name);
      btn.title = (index + 1) + '번 탭 · ' + name.textContent + (tab.activePane?.cwd ? '\n' + tab.activePane.cwd : '');
      btn.onclick = () => {
        if (tab.workArea) activateWorkAreaTab(tab);
      };
      return btn;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'window-tab-chip';
    add.textContent = '+';
    add.title = '새 터미널 / 에이전트 빠른 실행 (Ctrl+B c)';
    add.setAttribute('aria-label', '새 터미널 빠른 실행');
    add.onclick = () => {
      if (typeof window.openQuickLauncher === 'function') window.openQuickLauncher();
      else if (typeof newShellTab === 'function') newShellTab();
    };
    nodes.push(add);
    tabsHost.replaceChildren(...nodes);
  }

  function refreshCmdChip() {
    if (!cmdChip || typeof currentPane !== 'function') return;
    const pane = currentPane();
    const last = pane?.records?.at(-1);
    if (!last) {
      cmdChip.hidden = true;
      return;
    }
    cmdChip.hidden = false;
    cmdChip.dataset.ok = String(last.ok !== false);
    const mark = last.ok === false ? '✗' : '✓';
    const dur = Number.isFinite(last.duration) ? (last.duration < 1000 ? last.duration + 'ms' : (last.duration / 1000).toFixed(1) + 's') : '';
    cmdChip.textContent = [mark, last.label.slice(0, 24), dur].filter(Boolean).join(' ');
  }

  if (cmdChip) {
    cmdChip.onclick = () => {
      if (typeof openReview === 'function') openReview('results');
    };
  }
  if (modeBadge) {
    modeBadge.onclick = () => {
      window.hermitPrefix?.toggleHelp?.();
    };
  }

  let scheduled = 0;
  function scheduleTopBar() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      refreshTopTabs();
      refreshCmdChip();
    });
  }

  window.hermitTopBar = { refresh: refreshTopTabs, refreshCmdChip, schedule: scheduleTopBar };
  document.addEventListener('DOMContentLoaded', () => setTimeout(scheduleTopBar, 120));
}
