// Phase 5: Herdr식 4종 워크스페이스 레이아웃 모드(1:mux · 2:board · 3:mission · 4:review).
export const storageKey = 'hermit-layout-mode-v1';
export const modes = ['mux', 'board', 'mission', 'review'];

export function normalizeLayoutMode(value) {
  return modes.includes(value) ? value : 'mux';
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let current = normalizeLayoutMode(localStorage.getItem(storageKey));

  const missionBar = document.createElement('div');
  missionBar.id = 'mission-bar';
  missionBar.className = 'mission-bar';
  missionBar.hidden = true;
  document.querySelector('main')?.prepend(missionBar);

  function renderMissionBar() {
    if (current !== 'mission') { missionBar.hidden = true; return; }
    missionBar.hidden = false;
    const items = typeof terminalItems === 'function' ? terminalItems() : [];
    const counts = { waiting: 0, failed: 0, working: 0, done: 0, idle: 0 };
    for (const it of items) counts[it.state === 'running' ? 'working' : (it.state in counts ? it.state : 'idle')]++;
    const runs = window.hermitOrchestrator?.getRuns?.() ?? [];
    const activeRun = runs.find(r => !['completed', 'failed', 'aborted'].includes(r.status));
    missionBar.replaceChildren();
    const mk = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
    missionBar.append(
      mk('mission-tag', 'MISSION'),
      mk('mission-stat', '세션 ' + items.length),
      mk('mission-stat mission-wait', '? 대기 ' + counts.waiting),
      mk('mission-stat mission-work', '◐ 작업 ' + counts.working),
      mk('mission-stat mission-fail', '✗ 실패 ' + counts.failed),
      mk('mission-stat', activeRun ? '파이프라인 · ' + (activeRun.goal?.split(/\r?\n/, 1)[0]?.slice(0, 40) || activeRun.presetName) : '파이프라인 대기')
    );
  }

  function syncButtons() {
    document.documentElement.dataset.layoutMode = current;
    for (const btn of document.querySelectorAll('#layout-mode-bar [data-layout-mode]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.layoutMode === current));
    }
    renderMissionBar();
  }

  function setMode(next, { apply = true } = {}) {
    current = normalizeLayoutMode(next);
    localStorage.setItem(storageKey, current);
    syncButtons();
    if (!apply) return current;

    if (current === 'mux') {
      document.body.classList.remove('diff-wide');
      if (byId('results-panel')?.dataset.collapsed === 'false') toggleSidebar('results-panel', true);
      const area = workAreaFor?.();
      if (area?.current?.agentsBoard) {
        const termTab = orderedAreaTabs(area).find(t => t.panes);
        if (termTab) activateWorkAreaTab(termTab);
      }
    } else if (current === 'board') {
      document.body.classList.remove('diff-wide');
      if (typeof openAgentsBoard === 'function') openAgentsBoard();
    } else if (current === 'mission') {
      document.body.classList.remove('diff-wide');
      if (byId('results-panel')?.dataset.collapsed === 'false') toggleSidebar('results-panel', true);
      if (typeof allWorkAreaTabs === 'function' && allWorkAreaTabs().length >= 2 && leaves().length < 2) {
        applyLayoutPreset?.('grid');
      }
      renderMissionBar();
    } else if (current === 'review') {
      document.body.classList.add('diff-wide');
      if (typeof openReview === 'function') openReview('changes');
    }
    scheduleFit?.();
    return current;
  }

  function cycle() {
    const next = modes[(modes.indexOf(current) + 1) % modes.length];
    return setMode(next);
  }

  for (const btn of document.querySelectorAll('#layout-mode-bar [data-layout-mode]')) {
    btn.addEventListener('click', () => setMode(btn.dataset.layoutMode));
  }

  setInterval(() => { if (!document.hidden && current === 'mission') renderMissionBar(); }, 2000);
  syncButtons();

  window.hermitLayoutModes = { storageKey, modes, get: () => current, set: setMode, cycle, renderMissionBar };
}
