// 분할 미니맵 카드(꾸미기 2차 분석, C4 나머지): 나뉜 화면(패널 2개 이상)의 배치를 작은 그림으로 그릴 칸을 계산한다.
// 화면 쪽은 renderer/views/split-minimap.mjs(사이드바 터미널 줄에 마우스를 올리거나 키보드로 포커스하면 옆에 뜬다).
// 순수 함수만 있다(DOM 없이 node --test로 검사).

/** 왼쪽 패널 아래에 늘 보이는 분할 지도는 세 칸부터다. 두 칸은 화면만 봐도 안다. */
export const MAP_MIN_PANELS = 3;

export const minimapStates = ['working', 'waiting', 'done', 'failed', 'idle', 'none'];

// rects: 패널별 { left, top, width, height }(화면 좌표). width·height: 그릴 영역(px). gap: 칸 사이 틈(px).
// targetIndex: 마우스를 올린 줄의 터미널이 있는 패널, focusIndex: 입력이 가는 패널, states: 패널별 상태(minimapStates).
// 칸이 너무 작으면(가로 14px·세로 10px 미만) null을 돌려 카드를 띄우지 않는다.
export function minimapCells(rects, { width = 168, height = 104, gap = 3, targetIndex = -1, focusIndex = -1, states = [] } = {}) {
  if (!Array.isArray(rects) || rects.length < 2) return null;
  const valid = rects.every(r => r && Number(r.width) > 0 && Number(r.height) > 0);
  if (!valid) return null;
  const left = Math.min(...rects.map(r => Number(r.left) || 0));
  const top = Math.min(...rects.map(r => Number(r.top) || 0));
  const w = Math.max(...rects.map(r => (Number(r.left) || 0) + Number(r.width))) - left;
  const h = Math.max(...rects.map(r => (Number(r.top) || 0) + Number(r.height))) - top;
  if (w <= 0 || h <= 0) return null;
  const scale = Math.min(width / w, height / h);
  const offsetX = (width - w * scale) / 2;
  const offsetY = (height - h * scale) / 2;
  const x = v => Math.round(offsetX + (v - left) * scale);
  const y = v => Math.round(offsetY + (v - top) * scale);
  const cells = rects.map((r, index) => {
    const l = Number(r.left) || 0, t = Number(r.top) || 0;
    const cx = x(l) + gap / 2, cy = y(t) + gap / 2;
    const cw = x(l + Number(r.width)) - x(l) - gap, ch = y(t + Number(r.height)) - y(t) - gap;
    const state = minimapStates.includes(states[index]) ? states[index] : 'none';
    return { index, x: cx, y: cy, width: cw, height: ch, target: index === targetIndex, focused: index === focusIndex, state };
  });
  if (cells.some(cell => cell.width < 14 || cell.height < 10)) return null;
  return { width, height, cells };
}

// 줄 상태(glyphState)를 미니맵 상태로. 모르는 값은 'idle'.
export function minimapState(displayState) {
  const map = { working: 'working', running: 'working', progress: 'working', waiting: 'waiting', question: 'waiting', approval: 'waiting', auth: 'waiting', confirm: 'waiting',
    done: 'done', completed: 'done', unread: 'done', failed: 'failed', error: 'failed', exited: 'idle', idle: 'idle' };
  return map[displayState] ?? 'idle';
}
