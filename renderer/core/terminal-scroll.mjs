// T11 + Ricing v2 하이브리드 터미널 스크롤 정책(순수 계산). terminal-config.mjs가 xterm 휠 사건마다 묻고, renderer.js가 이전 기록 경계를 쓴다.
//
// 휠 정책: 일반 버퍼와 대체 화면(TUI) 버퍼를 나눈다.
//   일반 버퍼  — 기본은 Hermit 스크롤백. 앱이 마우스 추적을 켰으면 앱으로 보내되, Shift+휠은 언제나 스크롤백.
//   대체 화면  — altScrollMode가 'copy-overlay'면 Shift+휠 또는 (마우스 추적 꺼짐 + 위로 휠)에서 Copy-Mode 오버레이로 전환.
//                그 외에는 마우스 추적이면 앱으로, 아니면 설정(altScrollMode / altScrollArrows)에 따라 화살표 키 또는 막음.
//   Ctrl+휠    — 글자 크기(어느 버퍼든).
// 돌려주는 값: 'zoom' | 'scrollback' | 'copy-overlay' | 'app' | 'arrows' | 'block'
export const altScrollModes = Object.freeze(['copy-overlay', 'arrows', 'app']);
export const scrollRailModes = Object.freeze(['always', 'auto', 'hidden']);

export function wheelAction({
  ctrl = false,
  shift = false,
  buffer = 'normal',
  mouseTracking = 'none',
  altScrollArrows = false,
  altScrollMode,
  deltaY = 0
} = {}) {
  if (ctrl) return 'zoom';
  const tracking = mouseTracking && mouseTracking !== 'none';
  if (buffer !== 'alternate') return tracking && !shift ? 'app' : 'scrollback';
  if (altScrollMode === 'copy-overlay') {
    if (shift) return 'copy-overlay';
    if (!tracking && deltaY < 0) return 'copy-overlay';
    if (tracking) return 'app';
    return altScrollArrows ? 'arrows' : 'block';
  }
  if (altScrollMode === 'arrows') return tracking ? 'app' : 'arrows';
  if (altScrollMode === 'app') return tracking ? 'app' : 'block';
  if (tracking) return 'app';
  return altScrollArrows ? 'arrows' : 'block';
}

// Windows의 Chromium은 Shift+휠을 가로 스크롤(deltaX)로 바꾼다. 세로 줄 수로 되돌린다.
export function wheelLines(event, rowHeight = 17) {
  const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
  if (!delta) return 0;
  const pixels = event.deltaMode === 1 ? delta * rowHeight : event.deltaMode === 2 ? delta * rowHeight * 24 : delta;
  const lines = Math.round(pixels / Math.max(1, rowHeight));
  return lines || Math.sign(delta);
}

// 이전 세션 기록(흐린 블록 + 구분선)과 새 세션 출력의 경계. 저장할 때 경계 위는 빼서 기록이 겹겹이 쌓이지 않게 한다.
// marker: 구분선 줄의 xterm 표식({ line, isDisposed }). 새 출력은 그 다음 줄부터.
// 스크롤백 한도를 넘어 표식이 잘려 나가면 경계도 사라진 것(남은 줄은 전부 새 출력).
export function historyStartRow(marker, first) {
  if (!marker || marker.isDisposed || !(marker.line >= 0)) return first;
  return Math.max(first, marker.line + 1);
}

// 상시 슬림 스크롤 레일 썸 기하·위치(%) 계산(순수 함수).
export function railMetrics({ scrollTop = 0, scrollHeight = 0, viewportHeight = 0, trackHeight = 0, minThumb = 24 } = {}) {
  const safeTrack = Math.max(0, Number(trackHeight) || 0);
  const safeView = Math.max(0, Number(viewportHeight) || 0);
  const safeScrollH = Math.max(safeView, Number(scrollHeight) || 0);
  const maxScroll = Math.max(0, safeScrollH - safeView);
  if (maxScroll <= 0) {
    const thumbHeight = Math.min(safeTrack, Math.max(safeTrack > 0 ? Math.min(safeTrack, minThumb) : 0, safeTrack));
    return { scrollable: false, thumbHeight, thumbTop: 0, percent: 100 };
  }
  const clampedTop = Math.max(0, Math.min(maxScroll, Number(scrollTop) || 0));
  const ratio = clampedTop / maxScroll;
  const viewFraction = safeView > 0 ? safeView / safeScrollH : 0.2;
  const thumbHeight = Math.min(safeTrack, Math.max(Math.min(safeTrack, minThumb), Math.round(safeTrack * viewFraction)));
  const maxThumbTop = Math.max(0, safeTrack - thumbHeight);
  return {
    scrollable: true,
    thumbHeight,
    thumbTop: Math.round(ratio * maxThumbTop),
    percent: Math.round(ratio * 100)
  };
}

// COPY_OVERLAY 최하단 도달 후 아래 휠 2회 연속 시 LIVE 복귀 판정(순수 함수).
export function nextBottomWheelExit(count = 0, { atBottom = false, deltaY = 0, threshold = 2 } = {}) {
  if (!atBottom || !(deltaY > 0)) return { count: 0, exit: false };
  const next = Math.max(0, Number(count) || 0) + 1;
  return { count: next, exit: next >= threshold };
}

if (typeof window !== 'undefined') {
  window.hermitTerminalScroll = {
    altScrollModes,
    scrollRailModes,
    wheelAction,
    wheelLines,
    historyStartRow,
    railMetrics,
    nextBottomWheelExit
  };
}
