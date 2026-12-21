// Ricing v2 Phase 1: 대체 화면 Copy-Mode 스크롤 오버레이 + 상시 슬림 스크롤 레일.
// - 데이터 소스: main/service/output-buffer.cjs (IPC outputRead, 실행당 2MB) + 재시작 복원 기록(scrollbackLoad).
// - 렌더링: renderer/core/virtual-list.mjs 재사용 (가시 줄 수 + 버퍼 약 40줄만 DOM 유지).
// - 보안: innerHTML 금지, 모든 텍스트·ANSI 토큰을 textContent 기반 DOM 노드로 생성.
import { computeVirtualWindow } from '../core/virtual-list.mjs';
import { railMetrics, nextBottomWheelExit } from '../core/terminal-scroll.mjs';

export const DEFAULT_MAX_LINES = 20000;
export const OVERLAY_OVERSCAN = 20;

const SGR_RE = /\x1b\[([0-9;:]*)m/g;
const OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const DCS_RE = /\x1b[PX^_][\s\S]*?(?:\x1b\\|\x07)/g;
const CSI_BREAK_RE = /(?:\x1b\[(?:\d+(?:;\d+)?[Hf]|2J))+/g;
const CSI_NON_SGR_RE = /\x1b\[[0-?]*[ -/]*[@-ln-z~]/g;
const CHARSET_RE = /\x1b[()*+][0-9A-Za-z]/g;
const ESC_SINGLE_RE = /\x1b[@-Z\\-_]/g;
const CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;
const STRAY_ESC_RE = /\x1b(?:\[[^a-zA-Z~]*$|$)/g;

export function stripSgr(text) {
  return String(text ?? '').replace(SGR_RE, '').replace(STRAY_ESC_RE, '');
}

function collapseCarriageReturns(line) {
  if (!line.includes('\r')) return line;
  const parts = line.split('\r');
  let chosen = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (stripSgr(part).trim().length > 0) {
      chosen = part;
      break;
    }
  }
  return chosen || parts.at(-1) || '';
}

function sanitizeChunkPreservingSgr(raw) {
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .replace(OSC_RE, '')
    .replace(DCS_RE, '')
    .replace(CSI_BREAK_RE, '\n')
    .replace(CSI_NON_SGR_RE, '')
    .replace(CHARSET_RE, '')
    .replace(ESC_SINGLE_RE, '')
    .replace(CTRL_RE, '')
    .replace(STRAY_ESC_RE, '');
}

// 제어 시퀀스(커서 이동, CSI 2 J, OSC 등)는 제거하고 SGR 색/스타일만 남겨 줄 단위 로그로 정규화한다.
export function normalizeBufferLines(raw, { maxLines = DEFAULT_MAX_LINES } = {}) {
  const cleaned = sanitizeChunkPreservingSgr(raw);
  if (!cleaned) return [];
  const rawLines = cleaned.split('\n');
  const out = [];
  let blankRun = 0;
  for (const rawLine of rawLines) {
    const line = collapseCarriageReturns(rawLine);
    const plain = stripSgr(line);
    if (!plain.trim()) {
      blankRun += 1;
      if (blankRun <= 1 && out.length > 0) out.push('');
      continue;
    }
    blankRun = 0;
    out.push(line.replace(/\s+$/, ''));
  }
  while (out.length && !stripSgr(out.at(-1)).trim()) out.pop();
  const cap = Math.max(1, Number(maxLines) || DEFAULT_MAX_LINES);
  return out.length > cap ? out.slice(-cap) : out;
}

// 스트리밍 출력이 들어올 때 스크롤을 유지한 채 증분 줄 수(+N줄)를 추적하는 순수 상태.
export function createOverlayBufferState({ maxLines = DEFAULT_MAX_LINES } = {}) {
  const cap = Math.max(1, Number(maxLines) || DEFAULT_MAX_LINES);
  let lines = [];
  let pending = '';
  let newLines = 0;

  function trim() {
    if (lines.length > cap) lines = lines.slice(-cap);
  }

  function load(raw) {
    lines = normalizeBufferLines(raw, { maxLines: cap });
    pending = '';
    newLines = 0;
    return lines.length;
  }

  function append(chunk) {
    const cleaned = sanitizeChunkPreservingSgr(chunk);
    if (!cleaned) return 0;
    const combined = pending + cleaned;
    const parts = combined.split('\n');
    pending = parts.pop() ?? '';
    let added = 0;
    for (const part of parts) {
      const normalized = collapseCarriageReturns(part).replace(/\s+$/, '');
      const plain = stripSgr(normalized);
      if (!plain.trim() && lines.length > 0 && !stripSgr(lines.at(-1)).trim()) continue;
      lines.push(normalized);
      added += 1;
    }
    if (pending.length > 16384) pending = pending.slice(-16384);
    trim();
    newLines += added;
    return added;
  }

  function clearNewCount() {
    newLines = 0;
  }

  function displayLines() {
    const tail = collapseCarriageReturns(pending).replace(/\s+$/, '');
    return stripSgr(tail).trim() ? [...lines, tail] : lines;
  }

  return {
    load,
    append,
    clearNewCount,
    getLines: displayLines,
    getLineCount: () => {
      const tail = collapseCarriageReturns(pending);
      return lines.length + (stripSgr(tail).trim() ? 1 : 0);
    },
    getNewLines: () => newLines
  };
}

// 기본 16색 + 볼드/디밍/이탤릭/밑줄 ANSI SGR 파서. 256색/Truecolor는 안전하게 건너뛴다.
export function parseSgrSegments(line) {
  const input = String(line ?? '');
  if (!input) return [];
  const segments = [];
  const state = { bold: false, dim: false, italic: false, underline: false, fg: null, bg: null };
  let lastIndex = 0;

  function pushText(text) {
    if (!text) return;
    const prev = segments.at(-1);
    if (
      prev &&
      prev.bold === state.bold &&
      prev.dim === state.dim &&
      prev.italic === state.italic &&
      prev.underline === state.underline &&
      prev.fg === state.fg &&
      prev.bg === state.bg
    ) {
      prev.text += text;
      return;
    }
    segments.push({ text, ...state });
  }

  SGR_RE.lastIndex = 0;
  let match;
  while ((match = SGR_RE.exec(input)) !== null) {
    if (match.index > lastIndex) pushText(input.slice(lastIndex, match.index));
    lastIndex = match.index + match[0].length;
    const rawParams = match[1];
    if (!rawParams) {
      state.bold = state.dim = state.italic = state.underline = false;
      state.fg = state.bg = null;
      continue;
    }
    const codes = rawParams.split(';').map(part => {
      const n = Number.parseInt(part.split(':')[0], 10);
      return Number.isFinite(n) ? n : 0;
    });
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) {
        state.bold = state.dim = state.italic = state.underline = false;
        state.fg = state.bg = null;
      } else if (code === 1) state.bold = true;
      else if (code === 2) state.dim = true;
      else if (code === 3) state.italic = true;
      else if (code === 4) state.underline = true;
      else if (code === 22) { state.bold = false; state.dim = false; }
      else if (code === 23) state.italic = false;
      else if (code === 24) state.underline = false;
      else if (code === 39) state.fg = null;
      else if (code === 49) state.bg = null;
      else if (code >= 30 && code <= 37) state.fg = code - 30;
      else if (code >= 90 && code <= 97) state.fg = code - 90 + 8;
      else if (code >= 40 && code <= 47) state.bg = code - 40;
      else if (code >= 100 && code <= 107) state.bg = code - 100 + 8;
      else if (code === 38 || code === 48) {
        const mode = codes[i + 1];
        if (mode === 5) i += 2;
        else if (mode === 2) i += 4;
      }
    }
  }
  if (lastIndex < input.length) pushText(input.slice(lastIndex).replace(STRAY_ESC_RE, ''));
  return segments;
}

export function findSearchMatches(lines, query, { caseSensitive = false, maxMatches = 5000 } = {}) {
  const needleRaw = String(query ?? '');
  if (!needleRaw) return [];
  const needle = caseSensitive ? needleRaw : needleRaw.toLowerCase();
  const matches = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const plain = stripSgr(lines[lineIndex]);
    const haystack = caseSensitive ? plain : plain.toLowerCase();
    let pos = 0;
    while (pos <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, pos);
      if (idx < 0) break;
      matches.push({ lineIndex, start: idx, end: idx + needle.length });
      if (matches.length >= maxMatches) return matches;
      pos = idx + Math.max(1, needle.length);
    }
  }
  return matches;
}

export function formatScrollBadge({ mode = 'LIVE', percent = 100 } = {}) {
  if (mode !== 'COPY_OVERLAY') return 'LIVE';
  const clamped = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  return `SCROLL (${clamped}%)`;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const controllers = new Map();

  function setLucideIcon(el, name) {
    if (typeof window.setPanelIconSvg === 'function') window.setPanelIconSvg(el, name);
  }

  function makeIconButton(icon, label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-button scroll-overlay-icon-btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    setLucideIcon(btn, icon);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function emitScrollMode(pane, mode, percent) {
    document.dispatchEvent(new CustomEvent('hermit-scroll-mode-change', {
      detail: { paneId: pane.id, mode, percent }
    }));
  }

  function fallbackBufferText(pane) {
    const terminal = pane?.terminal;
    if (!terminal?.buffer) return '';
    const collected = [];
    const readBuf = buf => {
      if (!buf) return;
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        if (line) collected.push(line.translateToString(true));
      }
    };
    readBuf(terminal.buffer.normal);
    if (terminal.buffer.active?.type === 'alternate') readBuf(terminal.buffer.alternate);
    return collected.join('\n');
  }

  function appendHighlightedSegment(parent, text, segClasses, lineMatches, baseOffset, activeMatch) {
    if (!text) return;
    const endOffset = baseOffset + text.length;
    const overlapping = lineMatches.filter(m => m.end > baseOffset && m.start < endOffset);
    if (!overlapping.length) {
      const span = document.createElement('span');
      if (segClasses.length) span.className = segClasses.join(' ');
      span.textContent = text;
      parent.append(span);
      return;
    }
    let cursor = baseOffset;
    for (const m of overlapping) {
      const hitStart = Math.max(baseOffset, m.start);
      const hitEnd = Math.min(endOffset, m.end);
      if (hitStart > cursor) {
        const span = document.createElement('span');
        if (segClasses.length) span.className = segClasses.join(' ');
        span.textContent = text.slice(cursor - baseOffset, hitStart - baseOffset);
        parent.append(span);
      }
      if (hitEnd > hitStart) {
        const mark = document.createElement('mark');
        const classes = ['scroll-overlay-match', ...segClasses];
        if (activeMatch && m.lineIndex === activeMatch.lineIndex && m.start === activeMatch.start) {
          classes.push('is-active');
        }
        mark.className = classes.join(' ');
        mark.textContent = text.slice(hitStart - baseOffset, hitEnd - baseOffset);
        parent.append(mark);
      }
      cursor = hitEnd;
    }
    if (cursor < endOffset) {
      const span = document.createElement('span');
      if (segClasses.length) span.className = segClasses.join(' ');
      span.textContent = text.slice(cursor - baseOffset);
      parent.append(span);
    }
  }

  function buildLineElement(lineText, lineIndex, lineMatches, activeMatch) {
    const row = document.createElement('div');
    row.className = 'scroll-overlay-line';
    row.dataset.lineIndex = String(lineIndex);
    const segments = parseSgrSegments(lineText);
    if (!segments.length) {
      row.textContent = ' ';
      return row;
    }
    let offset = 0;
    for (const seg of segments) {
      const classes = [];
      if (seg.bold) classes.push('ansi-bold');
      if (seg.dim) classes.push('ansi-dim');
      if (seg.italic) classes.push('ansi-italic');
      if (seg.underline) classes.push('ansi-underline');
      if (seg.fg !== null) classes.push(`ansi-fg-${seg.fg}`);
      if (seg.bg !== null) classes.push(`ansi-bg-${seg.bg}`);
      appendHighlightedSegment(row, seg.text, classes, lineMatches, offset, activeMatch);
      offset += seg.text.length;
    }
    return row;
  }

  function attach(pane) {
    if (!pane?.host || !pane?.section) return null;
    if (controllers.has(pane.id)) return controllers.get(pane.id);

    const bufferState = createOverlayBufferState();
    let mode = 'LIVE';
    let percent = 100;
    let gapInfo = null;
    let lastMatches = [];
    let matchesByLine = new Map();
    let activeMatchIdx = -1;
    let bottomWheelCount = 0;
    let renderRaf = 0;
    let dragging = false;
    let loading = false;
    let lastOffset = 0;
    let outputBytesApprox = 0;

    pane.scrollMode = 'LIVE';
    pane.section.dataset.scrollMode = 'LIVE';

    // 상시 슬림 스크롤 레일 (.pane-screen 우측 끝: 6px → 호버 10px)
    const rail = document.createElement('div');
    rail.className = 'pane-scroll-rail';
    rail.setAttribute('role', 'scrollbar');
    rail.setAttribute('aria-orientation', 'vertical');
    rail.setAttribute('aria-label', '터미널 스크롤 레일');
    rail.dataset.mode = 'live';
    const thumb = document.createElement('div');
    thumb.className = 'pane-scroll-rail-thumb';
    rail.append(thumb);

    // 우상단 모드 칩 (LIVE / SCROLL (78%))
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'pane-scroll-chip';
    chip.dataset.mode = 'live';
    chip.textContent = 'LIVE';
    chip.title = '클릭하여 Copy-Mode 스크롤 오버레이 열기';
    chip.setAttribute('aria-label', '스크롤 모드 전환');
    chip.hidden = true;

    // Copy-Mode 오버레이 컨테이너
    const overlay = document.createElement('div');
    overlay.className = 'scroll-overlay';
    overlay.setAttribute('role', 'region');
    overlay.setAttribute('aria-label', '스크롤 오버레이 (Copy-Mode)');
    overlay.hidden = true;

    const head = document.createElement('div');
    head.className = 'scroll-overlay-head';

    const headLeft = document.createElement('div');
    headLeft.className = 'scroll-overlay-meta';
    const modeTag = document.createElement('span');
    modeTag.className = 'scroll-overlay-mode';
    modeTag.textContent = 'COPY';
    const posLabel = document.createElement('span');
    posLabel.className = 'scroll-overlay-pos';
    posLabel.textContent = 'SCROLL (100%)';
    const countLabel = document.createElement('span');
    countLabel.className = 'scroll-overlay-count';
    countLabel.textContent = '0줄';
    const gapLabel = document.createElement('span');
    gapLabel.className = 'scroll-overlay-gap';
    gapLabel.hidden = true;
    gapLabel.textContent = '앞부분 생략됨';
    headLeft.append(modeTag, posLabel, countLabel, gapLabel);

    const headRight = document.createElement('div');
    headRight.className = 'scroll-overlay-actions';
    const searchToggleBtn = makeIconButton('search', '검색 (Ctrl+F)', () => openSearch());
    const copyAllBtn = makeIconButton('copy', '출력 복사', () => copyOverlayText());
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'ghost scroll-overlay-exit';
    exitBtn.textContent = 'LIVE로 복귀 (Esc)';
    exitBtn.addEventListener('click', () => close());
    headRight.append(searchToggleBtn, copyAllBtn, exitBtn);
    head.append(headLeft, headRight);

    const searchBar = document.createElement('div');
    searchBar.className = 'scroll-overlay-search';
    searchBar.setAttribute('role', 'search');
    searchBar.hidden = true;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '출력에서 찾기';
    searchInput.setAttribute('aria-label', '스크롤 오버레이에서 찾기');
    searchInput.spellcheck = false;
    const searchCount = document.createElement('span');
    searchCount.className = 'scroll-overlay-search-count';
    searchCount.setAttribute('role', 'status');
    const prevBtn = makeIconButton('chevron-up', '이전 일치 (Shift+Enter)', () => stepMatch(-1));
    const nextBtn = makeIconButton('chevron-down', '다음 일치 (Enter)', () => stepMatch(1));
    const closeSearchBtn = makeIconButton('close', '검색 닫기 (Esc)', () => closeSearch());
    searchBar.append(searchInput, searchCount, prevBtn, nextBtn, closeSearchBtn);

    const viewport = document.createElement('div');
    viewport.className = 'scroll-overlay-viewport';
    viewport.tabIndex = -1;
    const topSpacer = document.createElement('div');
    topSpacer.className = 'scroll-overlay-spacer';
    const rowsHost = document.createElement('div');
    rowsHost.className = 'scroll-overlay-rows';
    const bottomSpacer = document.createElement('div');
    bottomSpacer.className = 'scroll-overlay-spacer';
    viewport.append(topSpacer, rowsHost, bottomSpacer);

    const newOutputBtn = document.createElement('button');
    newOutputBtn.type = 'button';
    newOutputBtn.className = 'scroll-overlay-new-output';
    newOutputBtn.hidden = true;
    newOutputBtn.addEventListener('click', () => close());

    overlay.append(head, searchBar, viewport, newOutputBtn);
    pane.host.append(rail, chip, overlay);

    function rowHeight() {
      const cfg = window.hermitTerminalConfig?.get?.();
      const size = pane.fontSizeOverride ?? cfg?.fontSize ?? 14;
      const lh = cfg?.lineHeight ?? 1.1;
      return Math.max(16, Math.round(size * lh * 1.15));
    }

    function syncChipAndRail() {
      const railMode = window.hermitTerminalConfig?.get?.()?.scrollRail ?? 'always';
      const isAlt = pane.terminal?.buffer?.active?.type === 'alternate';
      const isCopy = mode === 'COPY_OVERLAY';

      rail.dataset.mode = isCopy ? 'copy' : 'live';
      chip.dataset.mode = isCopy ? 'copy' : 'live';

      const showChip = isCopy || isAlt;
      if (chip.hidden === showChip) chip.hidden = !showChip;

      const label = formatScrollBadge({ mode, percent });
      if (chip.textContent !== label) chip.textContent = label;
      chip.title = isCopy ? 'LIVE 터미널로 돌아가기 (Esc)' : '클릭하여 Copy-Mode 스크롤 오버레이 열기';
      posLabel.textContent = label;

      const trackHeight = rail.clientHeight || pane.host.clientHeight || 0;
      if (isCopy) {
        const metrics = railMetrics({
          scrollTop: viewport.scrollTop,
          scrollHeight: viewport.scrollHeight,
          viewportHeight: viewport.clientHeight,
          trackHeight
        });
        percent = metrics.percent;
        const nextLabel = formatScrollBadge({ mode, percent });
        if (chip.textContent !== nextLabel) chip.textContent = nextLabel;
        posLabel.textContent = nextLabel;
        thumb.style.height = `${Math.max(18, metrics.thumbHeight)}px`;
        thumb.style.transform = `translateY(${metrics.thumbTop}px)`;
        rail.setAttribute('aria-valuenow', String(percent));
        rail.hidden = railMode === 'hidden';
      } else if (isAlt) {
        const thumbH = trackHeight > 0
          ? Math.max(20, Math.min(trackHeight, Math.round(trackHeight * (outputBytesApprox > 4096 ? 0.28 : 0.6))))
          : 28;
        const thumbTop = Math.max(0, trackHeight - thumbH);
        thumb.style.height = `${thumbH}px`;
        thumb.style.transform = `translateY(${thumbTop}px)`;
        rail.setAttribute('aria-valuenow', '100');
        rail.hidden = railMode === 'hidden';
      } else {
        rail.hidden = true;
      }
    }

    function updateNewOutputBanner() {
      const n = bufferState.getNewLines();
      if (mode !== 'COPY_OVERLAY' || n <= 0) {
        newOutputBtn.hidden = true;
        return;
      }
      newOutputBtn.textContent = `새 출력 +${n}줄 · LIVE로 복귀 (Esc)`;
      newOutputBtn.hidden = false;
    }

    function renderWindow() {
      renderRaf = 0;
      if (mode !== 'COPY_OVERLAY') return;
      const lines = bufferState.getLines();
      countLabel.textContent = `${lines.length.toLocaleString()}줄`;
      gapLabel.hidden = !gapInfo;
      const rh = rowHeight();
      const vpHeight = viewport.clientHeight || pane.host.clientHeight || 400;
      const win = computeVirtualWindow({
        items: lines,
        scrollTop: viewport.scrollTop,
        viewportHeight: vpHeight,
        getKey: (_item, i) => i,
        getHeight: () => rh,
        overscan: OVERLAY_OVERSCAN,
        threshold: 80
      });
      topSpacer.style.height = `${win.topSpacer}px`;
      bottomSpacer.style.height = `${win.bottomSpacer}px`;
      const activeMatch = activeMatchIdx >= 0 ? lastMatches[activeMatchIdx] : null;
      const fragment = document.createDocumentFragment();
      for (const idx of win.visibleIndices) {
        const lineMatches = matchesByLine.get(idx) ?? [];
        const el = buildLineElement(lines[idx], idx, lineMatches, activeMatch);
        el.style.height = `${rh}px`;
        el.style.lineHeight = `${rh}px`;
        fragment.append(el);
      }
      rowsHost.replaceChildren(fragment);
      updateNewOutputBanner();
      syncChipAndRail();
      emitScrollMode(pane, mode, percent);
    }

    function scheduleRender() {
      if (!renderRaf) renderRaf = requestAnimationFrame(renderWindow);
    }

    function runSearch({ jump = true } = {}) {
      const query = searchInput.value;
      const lines = bufferState.getLines();
      lastMatches = findSearchMatches(lines, query);
      matchesByLine = new Map();
      for (const m of lastMatches) {
        let bucket = matchesByLine.get(m.lineIndex);
        if (!bucket) { bucket = []; matchesByLine.set(m.lineIndex, bucket); }
        bucket.push(m);
      }
      if (!query) {
        searchCount.textContent = '';
        activeMatchIdx = -1;
      } else if (!lastMatches.length) {
        searchCount.textContent = '없음';
        activeMatchIdx = -1;
      } else {
        activeMatchIdx = activeMatchIdx >= 0 ? Math.min(activeMatchIdx, lastMatches.length - 1) : lastMatches.length - 1;
        searchCount.textContent = `${activeMatchIdx + 1}/${lastMatches.length}`;
        if (jump) scrollToMatch(activeMatchIdx);
      }
      scheduleRender();
    }

    function scrollToMatch(idx) {
      const m = lastMatches[idx];
      if (!m) return;
      const rh = rowHeight();
      const target = Math.max(0, m.lineIndex * rh - Math.floor((viewport.clientHeight || 300) / 2));
      viewport.scrollTop = target;
    }

    function stepMatch(delta) {
      if (!lastMatches.length) return;
      activeMatchIdx = (activeMatchIdx + delta + lastMatches.length) % lastMatches.length;
      searchCount.textContent = `${activeMatchIdx + 1}/${lastMatches.length}`;
      scrollToMatch(activeMatchIdx);
      scheduleRender();
    }

    function openSearch() {
      searchBar.hidden = false;
      const sel = String(window.getSelection?.()?.toString() ?? '').trim();
      if (sel && !sel.includes('\n')) searchInput.value = sel;
      searchInput.focus();
      searchInput.select();
      if (searchInput.value) runSearch({ jump: true });
    }

    function closeSearch() {
      searchBar.hidden = true;
      searchInput.value = '';
      lastMatches = [];
      matchesByLine = new Map();
      activeMatchIdx = -1;
      searchCount.textContent = '';
      viewport.focus();
      scheduleRender();
    }

    function selectedOverlayText() {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed) return '';
      if (!overlay.contains(sel.anchorNode) && !overlay.contains(sel.focusNode)) return '';
      return sel.toString();
    }

    async function copyOverlayText() {
      const selected = selectedOverlayText();
      const text = selected || bufferState.getLines().map(stripSgr).join('\n');
      if (!text) return;
      await window.workbench?.copy?.(text).catch(() => {});
      window.toast?.(selected ? '선택 영역을 복사했습니다.' : '출력을 복사했습니다.', { kind: 'info', timeout: 1600 });
    }

    function attachToChat(fallbackLine = '') {
      const body = (selectedOverlayText() || fallbackLine || bufferState.getLines().slice(-80).map(stripSgr).join('\n')).trim();
      if (!body) return;
      const cwd = pane.promptDirectory || pane.cwd || pane.tab?.task?.cwd;
      if (window.hermitChat?.send) {
        window.hermitChat.send({ title: '터미널 출력', cwd, body });
      } else {
        window.workbench?.copy?.(body).catch(() => {});
      }
    }

    async function loadBuffer(targetRatio = 1) {
      if (loading) return;
      loading = true;
      try {
        let raw = '';
        gapInfo = null;
        if (typeof window.workbench?.outputRead === 'function') {
          const res = await window.workbench.outputRead(pane.id, 0, 2 * 1024 * 1024).catch(() => null);
          if (res && typeof res.text === 'string') {
            raw = res.text;
            gapInfo = res.gap ?? null;
            lastOffset = res.to ?? 0;
            outputBytesApprox = Math.max(outputBytesApprox, res.end ?? raw.length);
          }
        }
        const historyId = pane.restoredHistory?.historyId || (typeof window.historyIdFor === 'function' ? window.historyIdFor(pane.tab) : null);
        if (!gapInfo && historyId && raw.length < 256 * 1024 && typeof window.workbench?.scrollbackLoad === 'function') {
          const saved = await window.workbench.scrollbackLoad(historyId).catch(() => null);
          if (saved?.text) raw = saved.text + (raw ? '\n' + raw : '');
        }
        if (!raw) raw = fallbackBufferText(pane);
        if (mode !== 'COPY_OVERLAY') return;
        bufferState.load(raw);
        renderWindow();
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollTop = Math.round(maxScroll * Math.max(0, Math.min(1, targetRatio)));
        renderWindow();
      } finally {
        loading = false;
      }
    }

    function open({ reason = 'wheel', ratio = 1 } = {}) {
      if (mode === 'COPY_OVERLAY') {
        if (reason === 'rail') {
          const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
          viewport.scrollTop = Math.round(maxScroll * Math.max(0, Math.min(1, ratio)));
          scheduleRender();
        }
        return;
      }
      mode = 'COPY_OVERLAY';
      bottomWheelCount = 0;
      pane.scrollMode = 'COPY_OVERLAY';
      pane.section.dataset.scrollMode = 'COPY_OVERLAY';
      overlay.hidden = false;
      viewport.focus();
      emitScrollMode(pane, mode, percent);
      syncChipAndRail();
      loadBuffer(ratio);
    }

    function close() {
      if (mode !== 'COPY_OVERLAY') return;
      mode = 'LIVE';
      bottomWheelCount = 0;
      percent = 100;
      pane.scrollMode = 'LIVE';
      pane.section.dataset.scrollMode = 'LIVE';
      if (!searchBar.hidden) closeSearch();
      overlay.hidden = true;
      newOutputBtn.hidden = true;
      bufferState.clearNewCount();
      syncChipAndRail();
      emitScrollMode(pane, mode, 100);
      pane.terminal?.focus?.();
    }

    function toggle() {
      if (mode === 'COPY_OVERLAY') close();
      else open({ reason: 'toggle' });
    }

    function notifyOutput(chunk) {
      if (!chunk) return;
      outputBytesApprox += chunk.length;
      if (mode !== 'COPY_OVERLAY') return;
      const savedTop = viewport.scrollTop;
      const added = bufferState.append(chunk);
      lastOffset += chunk.length;
      if (added > 0) {
        // 스크롤 위치는 엄격히 고정하고 하단 '+N줄' 플로팅 배너만 갱신한다.
        if (searchBar && !searchBar.hidden && searchInput.value) runSearch({ jump: false });
        else scheduleRender();
        viewport.scrollTop = savedTop;
      } else {
        updateNewOutputBanner();
      }
    }

    // 이벤트 연결
    chip.addEventListener('click', event => {
      event.stopPropagation();
      toggle();
    });

    viewport.addEventListener('scroll', () => {
      if (mode !== 'COPY_OVERLAY') return;
      if (viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 2) bottomWheelCount = 0;
      scheduleRender();
    }, { passive: true });

    viewport.addEventListener('wheel', event => {
      if (mode !== 'COPY_OVERLAY') return;
      const atBottom = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2;
      const res = nextBottomWheelExit(bottomWheelCount, { atBottom, deltaY: event.deltaY, threshold: 2 });
      bottomWheelCount = res.count;
      if (res.exit) {
        event.preventDefault();
        close();
      }
    }, { passive: false });

    overlay.addEventListener('keydown', event => {
      if (mode !== 'COPY_OVERLAY') return;
      if (event.isComposing || event.keyCode === 229) return;
      const inSearch = event.target === searchInput;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!searchBar.hidden) closeSearch();
        else close();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        openSearch();
        return;
      }
      if (inSearch) {
        if (event.key === 'Enter') {
          event.preventDefault();
          stepMatch(event.shiftKey ? -1 : 1);
        }
        return;
      }
      if (event.key === 'q') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault();
        viewport.scrollTop += rowHeight() * 2;
      } else if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault();
        viewport.scrollTop -= rowHeight() * 2;
      } else if (event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        viewport.scrollTop += Math.max(rowHeight(), viewport.clientHeight - rowHeight());
      } else if (event.key === 'PageUp') {
        event.preventDefault();
        viewport.scrollTop -= Math.max(rowHeight(), viewport.clientHeight - rowHeight());
      } else if (event.key === 'Home' || event.key === 'g') {
        event.preventDefault();
        viewport.scrollTop = 0;
      } else if (event.key === 'End' || event.key === 'G') {
        event.preventDefault();
        viewport.scrollTop = viewport.scrollHeight;
      }
    });

    searchInput.addEventListener('input', () => runSearch({ jump: true }));

    viewport.addEventListener('contextmenu', event => {
      if (mode !== 'COPY_OVERLAY') return;
      event.preventDefault();
      event.stopPropagation();
      const clickedLine = event.target?.closest?.('.scroll-overlay-line')?.textContent ?? '';
      const hasSel = Boolean(selectedOverlayText());
      window.showContextMenu?.([
        ['복사', () => copyOverlayText(), !hasSel],
        ['대화에 첨부', () => attachToChat(clickedLine)],
        null,
        ['LIVE로 복귀 (Esc)', () => close()]
      ], event.clientX, event.clientY, 'Copy-Mode');
    });

    // 스크롤 레일 클릭·드래그 → 대체 화면에서는 Copy-Mode 진입 및 위치 스크러빙.
    function ratioFromPointer(clientY) {
      const rect = rail.getBoundingClientRect();
      if (rect.height <= 0) return 1;
      return Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    }

    rail.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      rail.dataset.dragging = 'true';
      rail.setPointerCapture?.(event.pointerId);
      const ratio = ratioFromPointer(event.clientY);
      if (mode !== 'COPY_OVERLAY') open({ reason: 'rail', ratio });
      else {
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollTop = Math.round(maxScroll * ratio);
        scheduleRender();
      }
    });
    rail.addEventListener('pointermove', event => {
      if (!dragging) return;
      const ratio = ratioFromPointer(event.clientY);
      const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      viewport.scrollTop = Math.round(maxScroll * ratio);
      scheduleRender();
    });
    const endDrag = event => {
      if (!dragging) return;
      dragging = false;
      delete rail.dataset.dragging;
      try { rail.releasePointerCapture?.(event.pointerId); } catch {}
    };
    rail.addEventListener('pointerup', endDrag);
    rail.addEventListener('pointercancel', endDrag);

    pane.syncScrollRail = syncChipAndRail;
    syncChipAndRail();

    function destroy() {
      if (renderRaf) cancelAnimationFrame(renderRaf);
      rail.remove();
      chip.remove();
      overlay.remove();
      controllers.delete(pane.id);
    }

    const ctl = { open, close, toggle, notifyOutput, sync: syncChipAndRail, isOpen: () => mode === 'COPY_OVERLAY', getState: () => ({ mode, percent, lastOffset }), destroy };
    controllers.set(pane.id, ctl);
    return ctl;
  }

  window.hermitScrollOverlay = {
    attach,
    detach: pane => { if (pane) controllers.get(pane.id)?.destroy(); },
    open: (pane, options) => {
      if (!pane) return;
      const ctl = controllers.get(pane.id) ?? attach(pane);
      ctl?.open(options);
    },
    close: pane => { if (pane) controllers.get(pane.id)?.close(); },
    toggle: pane => {
      if (!pane) return;
      const ctl = controllers.get(pane.id) ?? attach(pane);
      ctl?.toggle();
    },
    notifyOutput: (pane, chunk) => { if (pane) controllers.get(pane.id)?.notifyOutput(chunk); },
    isOpen: pane => Boolean(pane && controllers.get(pane.id)?.isOpen()),
    getState: pane => pane ? (controllers.get(pane.id)?.getState() ?? { mode: 'LIVE', percent: 100 }) : { mode: 'LIVE', percent: 100 },
    stripSgr,
    normalizeBufferLines,
    parseSgrSegments,
    findSearchMatches,
    formatScrollBadge,
    createOverlayBufferState
  };
}
