// Phase 4: tmux/Herdr 스타일 Prefix(리더) 키 엔진(기본 Ctrl+B) + 실시간 Which-Key HUD + 기하 인접 패인 이동.
// 순수 로직(normalizePrefixConfig, findNeighborPane, passThroughByte)은 DOM 없이 node --test로 검증한다.
export const storageKey = 'hermit-prefix-v1';
export const migrationKey = 'hermit-prefix-default-off-v1';
export const validKeys = ['Ctrl+B', 'Alt+Space', 'Ctrl+Space', 'Ctrl+A', ''];

export const defaults = Object.freeze({
  enabled: false,
  key: 'Ctrl+B',
  timeoutMs: 1800
});

export function normalizePrefixConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const key = validKeys.includes(input.key) ? input.key : defaults.key;
  const timeout = Number(input.timeoutMs);
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : defaults.enabled,
    key,
    timeoutMs: Number.isFinite(timeout) ? Math.max(600, Math.min(5000, Math.round(timeout))) : defaults.timeoutMs
  };
}

// C10(T-D2): 기존 저장 설정이 이전 기본값(true, Ctrl+B)과 같으면 한 번만 끄고 안내를 띄운다.
export function migratePrefixConfig(raw, alreadyMigrated = false) {
  if (alreadyMigrated) {
    return { config: normalizePrefixConfig(raw), migrated: false, notify: false };
  }
  if (!raw || typeof raw !== 'object') {
    return { config: normalizePrefixConfig(null), migrated: true, notify: false };
  }
  const cur = normalizePrefixConfig(raw);
  const wasOldDefault = raw.enabled === true && (raw.key === undefined || raw.key === 'Ctrl+B');
  if (wasOldDefault) {
    return { config: { ...cur, enabled: false }, migrated: true, notify: true };
  }
  return { config: cur, migrated: true, notify: false };
}

export function passThroughByte(key) {
  if (key === 'Ctrl+B') return '\x02';
  if (key === 'Ctrl+A') return '\x01';
  if (key === 'Ctrl+Space') return '\x00';
  return null;
}

export function matchPrefixEvent(event, key) {
  if (!key || !event) return false;
  if (key === 'Ctrl+B') return event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.code === 'KeyB';
  if (key === 'Ctrl+A') return event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.code === 'KeyA';
  if (key === 'Ctrl+Space') return event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.code === 'Space';
  if (key === 'Alt+Space') return !event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey && event.code === 'Space';
  return false;
}

// 분할된 패인들의 화면 사각형(rects)에서 현재 패인 기준 가장 가까운 방향 인접 패인 인덱스를 찾는다.
export function findNeighborPane(rects, currentIndex, direction) {
  const cur = rects[currentIndex];
  if (!cur || rects.length < 2) return -1;
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < rects.length; i++) {
    if (i === currentIndex) continue;
    const r = rects[i];
    const rx = r.left + r.width / 2;
    const ry = r.top + r.height / 2;
    const dx = rx - cx;
    const dy = ry - cy;
    if (direction === 'left' && dx >= -4) continue;
    if (direction === 'right' && dx <= 4) continue;
    if (direction === 'up' && dy >= -4) continue;
    if (direction === 'down' && dy <= 4) continue;
    const primary = (direction === 'left' || direction === 'right') ? Math.abs(dx) : Math.abs(dy);
    const secondary = (direction === 'left' || direction === 'right') ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2.5;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

// 접두 키 단축키 안내를 지금 설정에 맞춘다. 접두 키가 꺼져 있으면(기본값) 'Ctrl+B o' 같은 안내를 빼고,
// 다른 키로 바꿨으면 그 키로 보여 준다. shortcut은 접두 키와 상관없는 단축키(예: Ctrl+Shift+P)다.
export function prefixHintTitle(base, seq, config, shortcut = '') {
  const prefix = config?.enabled && config?.key && seq ? config.key + ' ' + seq : '';
  const keys = [shortcut, prefix].filter(Boolean).join(' / ');
  return keys ? base + ' (' + keys + ')' : base;
}

export const prefixHelpRows = [
  ['h / j / k / l', '인접 패인으로 이동'],
  ['| 또는 %', '오른쪽으로 패인 분할'],
  ['- 또는 "', '아래로 패인 분할'],
  ['z', '현재 패인 Zoom(최대화)'],
  ['x', '현재 패인 닫기'],
  ['r', '패인 크기 조절 모드'],
  ['c', '빠른 실행 피커 (에이전트·셸)'],
  ['G / C / D', 'Worktree 생성 · 분기 · 삭제 (훅 실행)'],
  ['g', 'Go To 통합 퍼지 검색'],
  ['g o', 'Git 개요 탭'],
  ['w', '작업/Space 전환'],
  ['1 ~ 9', '번호 탭으로 이동'],
  ['n / p', '다음 / 이전 탭'],
  ['a', '다음 주의·실패 터미널'],
  ['b', '사이드바 (펼침·레일·숨김)'],
  ['B', '멀티 패인 동시 입력(Broadcast) 토글'],
  ['m', '레이아웃 모드 전환'],
  ['d / o', 'Diff / 명령 결과 Peek'],
  ['`', '스크래치 터미널 토글'],
  ['?', '이 단축키 안내 열기·닫기']
];

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let rawSaved = null;
  try { rawSaved = JSON.parse(localStorage.getItem(storageKey) ?? 'null'); } catch { rawSaved = null; }
  const alreadyMigrated = localStorage.getItem(migrationKey) === '1';
  const migration = migratePrefixConfig(rawSaved, alreadyMigrated);
  let config = migration.config;
  if (migration.migrated) {
    try { localStorage.setItem(migrationKey, '1'); } catch {}
    if (migration.notify) {
      try { localStorage.setItem(storageKey, JSON.stringify(config)); } catch {}
      const showNotice = () => window.toast?.('prefix 키를 기본에서 껐습니다 · 설정에서 켤 수 있음', { kind: 'info', timeout: 6000 });
      if (typeof window.toast === 'function') showNotice();
      else window.addEventListener('DOMContentLoaded', () => setTimeout(showNotice, 500), { once: true });
    }
  }

  let mode = 'normal'; // 'normal' | 'prefix' | 'resize'
  let timer = 0;
  let helpPinned = false;

  const hud = document.createElement('aside');
  hud.id = 'which-key-hud';
  hud.className = 'which-key-hud';
  hud.hidden = true;
  hud.setAttribute('aria-label', 'Prefix 단축키 안내');
  document.body.append(hud);

  function renderHud(title) {
    const head = document.createElement('div');
    head.className = 'which-key-head';
    head.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'which-key-grid';
    for (const [key, desc] of prefixHelpRows) {
      const row = document.createElement('div');
      row.className = 'which-key-row';
      const k = document.createElement('kbd');
      k.textContent = key;
      const d = document.createElement('span');
      d.textContent = desc;
      row.append(k, d);
      grid.append(row);
    }
    hud.replaceChildren(head, grid);
  }

  // data-prefix-seq가 있는 요소의 title을 지금 접두 키 설정으로 다시 쓴다(data-title-base + data-shortcut).
  function refreshHints(root = document) {
    for (const el of root.querySelectorAll('[data-prefix-seq]')) {
      if (el.id === 'window-palette-trigger' && window.hermitKeybindings) {
        const keys = window.hermitKeybindings.keysFor('palette.open');
        el.dataset.shortcut = keys;
        const hint = el.querySelector('kbd');
        if (hint) { hint.textContent = keys; hint.hidden = !keys; }
      }
      el.title = prefixHintTitle(el.dataset.titleBase ?? '', el.dataset.prefixSeq, config, el.dataset.shortcut ?? '');
    }
  }

  document.addEventListener('hermit-keybindings-change', () => refreshHints());
  function syncBadge() {
    refreshHints();
    const badge = document.getElementById('status-mode-badge');
    if (!badge) return;
    badge.dataset.mode = mode;
    const activeKey = config.enabled && config.key ? config.key : '';
    const shortKey = activeKey ? activeKey.replace('Ctrl+', '^').replace('Alt+', 'A-') : 'OFF';
    // 평소(normal)에는 바닥 상태바 노이즈를 줄이기 위해 숨기고, prefix/goto/resize 진입 시에만 드러낸다.
    badge.hidden = mode === 'normal';
    badge.textContent = mode === 'prefix' ? 'PREFIX ' + shortKey
      : mode === 'goto' ? 'GO (o: Git)'
        : mode === 'resize' ? 'RESIZE (h/j/k/l · Esc)'
          : shortKey;
  }

  function setMode(next, showHud = false) {
    clearTimeout(timer);
    timer = 0;
    mode = next;
    syncBadge();
    if (next === 'prefix') {
      renderHud('PREFIX ' + config.key + ' · 다음 키를 누르세요 (2연타: 터미널 전달 · Esc: 취소)');
      hud.hidden = false;
      timer = setTimeout(() => { if (!helpPinned) setMode('normal'); }, config.timeoutMs);
    } else if (next === 'goto') {
      // 고도화 §6.2: g 다음 o는 Git 개요. 다른 키나 시간이 지나면 예전처럼 Go To 퍼지 검색.
      renderHud('GO · o: Git 개요 · 다른 키: Go To 퍼지 검색 · Esc: 취소');
      hud.hidden = false;
      timer = setTimeout(() => { if (mode === 'goto') { setMode('normal'); openPalette('tabs'); } }, config.timeoutMs);
    } else if (next === 'resize') {
      renderHud('RESIZE MODE · h/j/k/l 또는 화살표로 크기 조절 · Enter/Esc 종료');
      hud.hidden = false;
    } else {
      if (!showHud) { helpPinned = false; hud.hidden = true; }
    }
  }

  function moveFocus(direction) {
    if (typeof leaves !== 'function') return;
    const all = leaves();
    const curIdx = all.indexOf(workAreaFor?.()?.panel);
    const rects = all.map(el => el.getBoundingClientRect());
    const nextIdx = findNeighborPane(rects, curIdx, direction);
    if (nextIdx < 0) return;
    const target = all[nextIdx];
    focusWorkspacePanel(target);
    target.workArea?.current?.activePane?.terminal?.focus?.();
  }

  function resizeFocused(direction) {
    const panel = workAreaFor?.()?.panel;
    if (!panel) return;
    const wantAxis = (direction === 'left' || direction === 'right') ? 'horizontal' : 'vertical';
    let node = panel;
    let split = null;
    while (node && node.parentElement) {
      if (node.parentElement.classList?.contains('workspace-split') && node.parentElement.dataset.axis === wantAxis) {
        split = node.parentElement;
        break;
      }
      node = node.parentElement;
    }
    if (!split) return;
    const cur = Number.parseFloat(split.style.getPropertyValue('--panel-ratio')) || 50;
    const delta = (direction === 'right' || direction === 'down') ? 5 : -5;
    split.dataset.resized = 'true';
    setWorkspaceRatio(split, Math.min(85, Math.max(15, cur + delta)));
    scheduleFit();
  }

  function runPrefixAction(event) {
    const k = event.key;
    if (k === 'Escape') { setMode('normal'); return true; }
    if (k === '?') {
      helpPinned = !helpPinned;
      if (helpPinned) { renderHud('HERMIT KEYBINDINGS · 리더 키: ' + (config.key || '꺼짐') + ' (Esc로 닫기)'); hud.hidden = false; mode = 'normal'; syncBadge(); }
      else setMode('normal');
      return true;
    }
    setMode('normal');
    if (k === 'h' || k === 'ArrowLeft') { moveFocus('left'); return true; }
    if (k === 'j' || k === 'ArrowDown') { moveFocus('down'); return true; }
    if (k === 'k' || k === 'ArrowUp') { moveFocus('up'); return true; }
    if (k === 'l' || k === 'ArrowRight') { moveFocus('right'); return true; }
    if (k === '|' || k === '%' || k === '\\') { splitArea(workAreaFor(), 'right'); return true; }
    if (k === '-' || k === '"') { splitArea(workAreaFor(), 'down'); return true; }
    if (k === 'z' || k === 'Z') { toggleMaximizedPanel(workAreaFor().panel); return true; }
    if (k === 'x' || k === 'X') { closeCurrentWorkTab(); return true; }
    if (k === 'r' || k === 'R') { setMode('resize'); return true; }
    if (k === 'c') { (window.openQuickLauncher ?? (() => openPalette('launch')))(); return true; }
    if (k === 'C') { window.hermitWorktreePicker?.openCreate?.('current'); return true; }
    if (k === 'g') { setMode('goto'); return true; }
    if (k === 'G') { window.hermitWorktreePicker?.openCreate?.('default'); return true; }
    if (k === 'w' || k === 'W') { openPalette('tasks'); return true; }
    if (k === 'n' || k === 'N') { cycleWorkTab(1); return true; }
    if (k === 'p' || k === 'P') { cycleWorkTab(-1); return true; }
    if (k === 'a' || k === 'A') { window.focusNextAttention?.(1); return true; }
    if (k === 'b') { window.cycleSidebarRail?.(); return true; }
    if (k === 'B') { window.hermitBroadcast?.toggle?.(); return true; }
    if (k === 'm' || k === 'M') { window.hermitLayoutModes?.cycle?.(); return true; }
    if (k === 'd') { openReview('changes'); return true; }
    if (k === 'D') { window.hermitWorktreePicker?.openDelete?.(); return true; }
    if (k === 'o' || k === 'O') { openReview('results'); return true; }
    if (k === '`') { toggleTerminalPanel().catch(report); return true; }
    if (/^[1-9]$/.test(k)) { jumpToWorkTab(Number(k)); return true; }
    return false;
  }

  window.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
    if (window.keybindingRecording) return;

    if (helpPinned && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      helpPinned = false;
      hud.hidden = true;
      return;
    }

    if (mode === 'resize') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'Enter') { setMode('normal'); return; }
      const map = { h: 'left', ArrowLeft: 'left', l: 'right', ArrowRight: 'right', k: 'up', ArrowUp: 'up', j: 'down', ArrowDown: 'down' };
      if (map[event.key]) resizeFocused(map[event.key]);
      return;
    }

    if (mode === 'goto') {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      setMode('normal');
      if (event.key === 'Escape') return;
      if (event.key === 'o' || event.key === 'O') window.openGitOverview?.();
      else openPalette('tabs');
      return;
    }

    if (mode === 'prefix') {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      // 리더 키 2연타 → 활성 터미널에 원래 제어 문자(\x02 등) 그대로 전달.
      if (matchPrefixEvent(event, config.key)) {
        const byte = passThroughByte(config.key);
        const pane = typeof currentPane === 'function' ? currentPane() : null;
        setMode('normal');
        if (byte && pane?.running) api.input(pane.id, byte).catch(() => {});
        return;
      }
      runPrefixAction(event);
      return;
    }

    if (!config.enabled || !config.key) return;
    if (matchPrefixEvent(event, config.key)) {
      event.preventDefault();
      event.stopPropagation();
      setMode('prefix');
    }
  }, true);

  syncBadge();
  window.hermitPrefix = {
    storageKey,
    validKeys,
    defaults,
    get: () => ({ ...config }),
    refreshHints,
    update(patch) {
      config = normalizePrefixConfig({ ...config, ...patch });
      localStorage.setItem(storageKey, JSON.stringify(config));
      syncBadge();
      return { ...config };
    },
    focusDirection: moveFocus,
    toggleHelp() {
      helpPinned = !helpPinned;
      if (helpPinned) {
        renderHud('HERMIT KEYBINDINGS · 리더 키: ' + (config.enabled && config.key ? config.key : '꺼짐') + ' (Esc로 닫기)');
        hud.hidden = false;
      } else {
        hud.hidden = true;
      }
    }
  };
}
