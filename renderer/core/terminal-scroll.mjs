// T11: 터미널 스크롤 정책(순수 계산). terminal-config.mjs가 xterm 휠 사건마다 묻고, renderer.js가 이전 기록 경계를 쓴다.
//
// 휠 정책: 일반 버퍼와 대체 화면(TUI) 버퍼를 나눈다.
//   일반 버퍼  — 기본은 Hermit 스크롤백. 앱이 마우스 추적을 켰으면 앱으로 보내되, Shift+휠은 언제나 스크롤백.
//   대체 화면  — 스크롤백이 없다. 마우스 추적이면 앱으로(Shift+휠도), 아니면 설정(altScrollArrows)에 따라 화살표 키 또는 막음.
//   Ctrl+휠    — 글자 크기(어느 버퍼든).
// 돌려주는 값: 'zoom' | 'scrollback' | 'app' | 'arrows' | 'block'
export function wheelAction({ ctrl = false, shift = false, buffer = 'normal', mouseTracking = 'none', altScrollArrows = false } = {}) {
  if (ctrl) return 'zoom';
  const tracking = mouseTracking && mouseTracking !== 'none';
  if (buffer !== 'alternate') return tracking && !shift ? 'app' : 'scrollback';
  if (tracking) return 'app';
  return altScrollArrows ? 'arrows' : 'block';
}

// 대체 화면에서 Shift+PageUp/PageDown: xterm은 스크롤백을 넘기려다 아무 일도 하지 않는다(스크롤백이 없다).
// 앱이 아는 PageUp/PageDown으로 바꿔 보낸다. 그 밖에는 null(원래 동작).
export function altPageSequence({ buffer = 'normal', key = '', shift = false, ctrl = false, alt = false, meta = false } = {}) {
  if (buffer !== 'alternate' || !shift || ctrl || alt || meta) return null;
  return key === 'PageUp' ? '\x1b[5~' : key === 'PageDown' ? '\x1b[6~' : null;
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

if (typeof window !== 'undefined') window.hermitTerminalScroll = { wheelAction, wheelLines, altPageSequence, historyStartRow };
