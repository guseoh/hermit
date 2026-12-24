// Phase 5 + Ricing v2: 워크스페이스 레이아웃 모드(mux · board · mission · review · deck).
export const storageKey = 'hermit-layout-mode-v1';
export const modes = ['mux', 'board', 'mission', 'review', 'deck'];

export const modeLabels = Object.freeze({ mux: '터미널', board: '세션 현황판', mission: '미션', review: '검토', deck: '덱' });

export function normalizeLayoutMode(value) {
  return modes.includes(value) ? value : 'mux';
}

export function nextDeckIndex(currentIndex = 0, delta = 1, total = 0) {
  if (!Number.isInteger(total) || total <= 0) return -1;
  const idx = Number.isInteger(currentIndex) && currentIndex >= 0 ? currentIndex : 0;
  return (idx + delta + total) % total;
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
      mk('mission-stat mission-wait', '? 승인·입력 대기 ' + counts.waiting),
      mk('mission-stat mission-work', '◐ 작업 중 ' + counts.working),
      mk('mission-stat mission-fail', '✗ 실패 ' + counts.failed),
      mk('mission-stat', activeRun ? '파이프라인 · ' + (activeRun.goal?.split(/\r?\n/, 1)[0]?.slice(0, 40) || activeRun.presetName) : '파이프라인 대기')
    );
  }

  function syncButtons() {
    document.documentElement.dataset.layoutMode = current;
    renderMissionBar();
  }

  function setMode(next, { apply = true } = {}) {
    current = normalizeLayoutMode(next);
    localStorage.setItem(storageKey, current);
    syncButtons();
    if (!apply) return current;

    if (current === 'mux') {
      document.body.classList.remove('diff-wide');
      window.hermitControl?.close();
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
      if (typeof allWorkAreaTabs === 'function' && allWorkAreaTabs().length >= 2 && leaves().length < 2) {
        applyLayoutPreset?.('grid');
      }
      renderMissionBar();
    } else if (current === 'review') {
      document.body.classList.add('diff-wide');
      if (typeof openReview === 'function') openReview('changes');
    } else if (current === 'deck') {
      document.body.classList.remove('diff-wide');
      window.hermitControl?.close();
      const area = workAreaFor?.();
      if (area?.current?.agentsBoard) {
        const termTab = orderedAreaTabs(area).find(t => t.panes);
        if (termTab) activateWorkAreaTab(termTab);
      }
    }
    scheduleFit?.();
    return current;
  }

  function stepDeck(delta) {
    if (current !== 'deck' || typeof leaves !== 'function') return;
    const all = leaves();
    if (all.length < 2) return;
    const curPanel = workAreaFor?.()?.panel;
    const curIdx = all.indexOf(curPanel);
    const nextIdx = nextDeckIndex(curIdx, delta, all.length);
    const target = all[nextIdx];
    if (!target) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || document.documentElement.dataset.motion === 'off';
    target.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
    focusWorkspacePanel?.(target);
    target.workArea?.current?.activePane?.terminal?.focus?.();
  }

  window.addEventListener('keydown', event => {
    if (current !== 'deck' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepDeck(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepDeck(1);
    }
  });

  function cycle() {
    const next = modes[(modes.indexOf(current) + 1) % modes.length];
    const mode = setMode(next);
    // B6: 전환 막대(#layout-mode-bar)는 만들어진 적이 없어 단축키로 바꿔도 지금 모드를 알 수 없었다. 바뀐 모드를 알린다.
    window.toast?.('레이아웃: ' + modeLabels[mode] + ` (${modes.indexOf(mode) + 1}/${modes.length})`, { kind: 'info', timeout: 1800 });
    return mode;
  }

  setInterval(() => { if (!document.hidden && current === 'mission') renderMissionBar(); }, 2000);
  syncButtons();

  window.hermitLayoutModes = { storageKey, modes, modeLabels, get: () => current, set: setMode, cycle, stepDeck, renderMissionBar };
}
