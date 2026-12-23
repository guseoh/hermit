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

// 새 화면(H-12). 왼쪽은 펼침(open) → 48px 좁은 줄(rail) → 상단 단추만(hidden) 순서로 줄고, 오른쪽은 접힌다.
// 좁아서 접힌 패널을 사용자가 열면 자리를 빼앗지 않고 위에 겹쳐 편다(renderer.js가 overlay로 처리한다).
export const RAIL_WIDTH = 48;
export const HIDE_RAIL_BELOW = 760;
export function fitNextPanels({ width = 0, minTerminal = minTerminalWidth(), left = 320, right = 360, dock = 36, wantLeft = true, wantRight = false, compact = false, forced = null } = {}) {
  const shown = { left: !wantLeft ? 'hidden' : compact ? 'rail' : 'open', right: Boolean(wantRight) };
  const room = () => width - (shown.left === 'open' ? left : shown.left === 'rail' ? RAIL_WIDTH : 0) - (shown.right ? right : dock);
  const shrink = { right: () => { shown.right = false; }, left: () => { if (shown.left === 'open') shown.left = 'rail'; } };
  for (const side of forced === 'right' ? ['left', 'right'] : ['right', 'left']) if (room() < minTerminal) shrink[side]();
  if (width < HIDE_RAIL_BELOW) shown.left = 'hidden';
  return shown;
}

if (typeof window !== 'undefined') window.hermitPanelFit = { fitPanels, fitNextPanels, minTerminalWidth, RAIL_WIDTH, HIDE_RAIL_BELOW };
