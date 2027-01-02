// 왼쪽 패널 아래에 늘 보이는 분할 지도의 칸(side-panel.mjs가 그린다). 칸을 누르면 그 패널로 간다.
// 칸 계산은 renderer/core/split-minimap.mjs(순수 함수)가 한다.
import { MAP_MIN_PANELS, minimapCells, minimapState } from '../core/split-minimap.mjs';

function snapshot() {
  return typeof currentSplitSnapshot !== 'undefined' ? currentSplitSnapshot : { panels: [], rects: [] };
}

function itemsById() {
  const list = typeof terminalItems === 'function' ? terminalItems() : [];
  return new Map(list.map(item => [item.id, item]));
}

function panelState(panel, items) {
  const current = panel?.workArea?.current;
  if (!current) return 'none';
  const item = [...items.values()].find(entry => entry.tab === current);
  if (!item) return 'none';
  const glyphs = window.hermitGlyphs;
  return minimapState(glyphs?.glyphState ? glyphs.glyphState(item) : item.state);
}

function panelName(panel) {
  const current = panel?.workArea?.current;
  return current ? (typeof tabLabel === 'function' ? tabLabel(current) : current.name) || '' : '빈 패널';
}

function goToPanel(panel, items) {
  const current = panel?.workArea?.current;
  const item = current && [...items.values()].find(entry => entry.tab === current);
  if (item && typeof goToTerminal === 'function') goToTerminal(item);
  else if (typeof focusWorkspacePanel === 'function') focusWorkspacePanel(panel);
}

// 지도가 그릴 칸. 칸이 적거나 너무 작으면 null.
function mapCells(width, height) {
  const { panels, rects } = snapshot();
  if (panels.length < MAP_MIN_PANELS) return null;
  const items = itemsById();
  const options = { width, height, focusIndex: panels.findIndex(panel => panel.dataset.focused === 'true'), states: panels.map(panel => panelState(panel, items)) };
  // 한쪽 칸이 최소 폭보다 작아질 때만 지도의 높이를 늘려 비율과 누를 자리를 지킨다.
  const layout = minimapCells(rects, options) ?? minimapCells(rects, { ...options, height: 104 });
  return layout && { ...layout, cells: layout.cells.map(cell => ({ ...cell, name: panelName(panels[cell.index]), go: () => goToPanel(panels[cell.index], items) })) };
}

/** 지도를 그릴 만큼 나눴는가. 아니면 부르는 쪽이 폭을 재지 않는다. */
const hasMap = () => snapshot().panels.length >= MAP_MIN_PANELS;

window.hermitSplitMinimap = { mapCells, hasMap };
