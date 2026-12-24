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

// 새 화면(재설계 6.1). 옆 패널을 줄이는 기준은 창 너비가 아니라 터미널 한 칸에 남는 셀 수다.
//  - 1열: 80셀을 지킨다. 오른쪽 겹침 → 왼쪽 48px → 오른쪽 레일 숨김 → 왼쪽도 겹침 순서로 비운다.
//  - 2열 이상: 고르게 나눈 폭이 60셀 미만이면 오른쪽을, 그래도 50셀 미만이면 왼쪽을 줄인다.
//    되돌릴 때는 64·54셀이 되어야 한다(경계에서 접혔다 펴졌다 하지 않게).
// 좁아서 접힌 패널을 사용자가 열면 자리를 빼앗지 않고 위에 겹쳐 편다(renderer.js가 overlay로 처리한다).
export const RAIL_WIDTH = 48;
export const HIDE_RAIL_BELOW = 760; // 이보다 좁으면 한 칸만 크게 보인다
export const SPLIT_GOALS = Object.freeze({ hideRight: 60, showRight: 64, hideLeft: 50, showLeft: 54 });
const DIVIDER = 6;
export function columnCells(room, columns = 1, cell = DEFAULT_CELL_WIDTH) {
  const count = Math.max(1, columns), size = Number.isFinite(cell) && cell > 0 ? cell : DEFAULT_CELL_WIDTH;
  return Math.max(0, Math.floor(((room - DIVIDER * (count - 1)) / count - TERMINAL_CHROME) / size));
}
// previous: 같은 열 수에서 직전에 정한 배치. 접혀 있던 쪽은 더 넓어야 편다.
export function fitNextPanels({ width = 0, cell = DEFAULT_CELL_WIDTH, columns = 1, left = 320, right = 360, dock = 36, wantLeft = true, wantRight = false, compact = false, forced = null, previous = null } = {}) {
  const shown = { left: !wantLeft ? 'hidden' : compact ? 'rail' : 'open', right: Boolean(wantRight), dock: true };
  const cells = () => columnCells(width - (shown.left === 'open' ? left : shown.left === 'rail' ? RAIL_WIDTH : 0) - (shown.right ? right : shown.dock ? dock : 0), columns, cell);
  const narrowLeft = () => { if (shown.left === 'open') shown.left = 'rail'; };
  if (columns <= 1) {
    const steps = [() => { shown.right = false; }, narrowLeft];
    if (forced === 'right') steps.reverse();
    for (const step of [...steps, () => { shown.dock = false; }, () => { shown.left = 'hidden'; }]) if (cells() < MIN_TERMINAL_COLUMNS) step();
    return shown;
  }
  const goals = { right: previous?.right === false && forced !== 'right' ? SPLIT_GOALS.showRight : SPLIT_GOALS.hideRight, left: previous?.left === 'rail' && forced !== 'left' ? SPLIT_GOALS.showLeft : SPLIT_GOALS.hideLeft };
  if (forced === 'right' && shown.right && cells() < goals.right) {
    const wide = shown.left;
    narrowLeft();
    if (cells() >= goals.right) return shown;
    shown.left = wide; // 왼쪽을 줄여도 모자라면 왼쪽은 그대로 두고 오른쪽을 겹친다
  }
  if (shown.right && cells() < goals.right) shown.right = false;
  if (cells() < goals.left) narrowLeft();
  return shown;
}

// 나란한 칸 수. 위아래로 나눈 것은 넓은 쪽 하나로 센다. 노드는 { axis, children } 또는 잎(null).
export function columnsOf(node) {
  if (!node?.children?.length) return 1;
  const counts = node.children.map(columnsOf);
  return node.axis === 'horizontal' ? counts.reduce((sum, count) => sum + count, 0) : Math.max(...counts);
}

// 새 화면의 너비는 따로 저장한다. 이전 화면에서 좁게 줄여 둔 값(왼쪽 300 미만, 오른쪽 320 미만)은 물려받지 않는다.
export const nextWidthLimits = Object.freeze({ left: { base: 320, min: 240, max: 480, inherit: 300 }, right: { base: 360, min: 320, max: 560, inherit: 320 } });
export function clampPanelWidth(side, width, viewport = Infinity) {
  const { min, max } = nextWidthLimits[side];
  return Math.round(Math.min(Math.max(width, min), Math.max(min, Math.min(max, viewport * 0.45))));
}
export function savedPanelWidth(side, own, old) {
  if (Number(own) > 0) return clampPanelWidth(side, Number(own));
  return Number(old) >= nextWidthLimits[side].inherit ? clampPanelWidth(side, Number(old)) : null;
}

if (typeof window !== 'undefined') window.hermitPanelFit = { fitPanels, fitNextPanels, minTerminalWidth, columnsOf, clampPanelWidth, savedPanelWidth, nextWidthLimits, RAIL_WIDTH, HIDE_RAIL_BELOW };
