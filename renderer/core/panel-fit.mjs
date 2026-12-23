// 창이 좁아질 때 어느 옆 패널을 접을지 정한다(화면 분할·작은 창). 기준은 창 너비가 아니라 터미널에 남는 너비다.
// 오른쪽, 왼쪽 순서로 물러난다. 사용자가 좁은 창에서 직접 펼친 패널(forced)은 마지막까지 남기고 다른 쪽을 먼저 접는다.
// 이 파일은 DOM 없이 node --test로 검사한다. 실제 접기는 renderer.js(fitSidebars)가 한다.
export const MIN_TERMINAL_COLUMNS = 80;
const DEFAULT_CELL_WIDTH = 8.4;
// 터미널 안쪽 여백과 스크롤 막대 자리.
const TERMINAL_CHROME = 28;

export function minTerminalWidth(cellWidth) {
  const cell = Number.isFinite(cellWidth) && cellWidth > 0 ? cellWidth : DEFAULT_CELL_WIDTH;
  return Math.ceil(MIN_TERMINAL_COLUMNS * cell + TERMINAL_CHROME);
}

// wantLeft·wantRight: 사용자가 펼쳐 두기로 한 패널. rail: 오른쪽을 접었을 때 남는 도구 줄 너비.
export function fitPanels({ width = 0, minTerminal = minTerminalWidth(), left = 0, right = 0, rail = 0, wantLeft = true, wantRight = false, forced = null } = {}) {
  const shown = { left: Boolean(wantLeft), right: Boolean(wantRight) };
  const room = () => width - (shown.left ? left : 0) - (shown.right ? right : rail);
  for (const side of ['right', 'left']) {
    if (room() >= minTerminal) break;
    if (side !== forced) shown[side] = false;
  }
  return shown;
}

if (typeof window !== 'undefined') window.hermitPanelFit = { fitPanels, minTerminalWidth };
