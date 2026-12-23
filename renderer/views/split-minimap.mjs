// 분할 미니맵 카드(꾸미기 2차 분석, C4 나머지, 사용자 결정: 마우스를 올리면 뜨는 카드).
// 화면이 2개 이상의 패널로 나뉘어 있을 때, 사이드바 터미널 줄에 마우스를 올리거나 키보드로 포커스하면
// 그 줄 옆에 패널 배치를 작은 그림으로 띄운다. 그 터미널이 있는 칸은 강조색 테두리, 칸마다 지금 탭의 상태 색,
// 작업 중인 칸은 가장자리가 움직인다(꾸미기 '상태 움직임'과 OS 움직임 줄이기를 따른다). 칸을 누르면 그 패널로 간다.
// 평소 사이드바는 그대로다. 칸 계산은 renderer/core/split-minimap.mjs(순수 함수).
import { MAP_MIN_PANELS, minimapCells, minimapState } from '../core/split-minimap.mjs';

const showDelayMs = 320;
const hideDelayMs = 180;
let card = null;
let showTimer = 0;
let hideTimer = 0;
let currentRowId = null;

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

function ensureCard() {
  if (card) return card;
  card = document.createElement('div');
  card.className = 'split-minimap';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '패널 배치');
  card.hidden = true;
  card.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  card.addEventListener('mouseleave', scheduleHide);
  card.addEventListener('keydown', event => { if (event.key === 'Escape') hide(true); });
  document.body.append(card);
  return card;
}

function goToPanel(panel, items) {
  const current = panel?.workArea?.current;
  const item = current && [...items.values()].find(entry => entry.tab === current);
  if (item && typeof goToTerminal === 'function') goToTerminal(item);
  else if (typeof focusWorkspacePanel === 'function') focusWorkspacePanel(panel);
  hide();
}

// 늘 보이는 지도(새 화면의 왼쪽 패널)가 그릴 칸. 칸이 적거나 너무 작으면 null.
function mapCells(width, height) {
  const { panels, rects } = snapshot();
  if (panels.length < MAP_MIN_PANELS) return null;
  const items = itemsById();
  const layout = minimapCells(rects, { width, height, focusIndex: panels.findIndex(panel => panel.dataset.focused === 'true'), states: panels.map(panel => panelState(panel, items)) });
  return layout && { ...layout, cells: layout.cells.map(cell => ({ ...cell, name: panelName(panels[cell.index]), go: () => goToPanel(panels[cell.index], items) })) };
}

function render(row) {
  const { panels, rects } = snapshot();
  if (panels.length < 2) return false;
  const items = itemsById();
  const item = items.get(row.dataset.terminalRow);
  const targetIndex = item?.tab?.workArea ? panels.indexOf(item.tab.workArea.panel) : -1;
  const focusIndex = panels.findIndex(panel => panel.dataset.focused === 'true');
  const layout = minimapCells(rects, { targetIndex, focusIndex, states: panels.map(panel => panelState(panel, items)) });
  if (!layout) return false;
  const box = ensureCard();
  const head = document.createElement('div');
  head.className = 'split-minimap-head';
  head.textContent = targetIndex >= 0 ? `패널 ${targetIndex + 1} / ${panels.length}` : `패널 ${panels.length}개`;
  const map = document.createElement('div');
  map.className = 'split-minimap-map';
  map.style.width = layout.width + 'px';
  map.style.height = layout.height + 'px';
  for (const cell of layout.cells) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'split-minimap-cell';
    button.dataset.state = cell.state;
    if (cell.target) button.dataset.target = 'true';
    if (cell.focused) button.dataset.focused = 'true';
    Object.assign(button.style, { left: cell.x + 'px', top: cell.y + 'px', width: cell.width + 'px', height: cell.height + 'px' });
    const name = panelName(panels[cell.index]);
    button.title = `패널 ${cell.index + 1}${name ? ' · ' + name : ''}${cell.focused ? ' · 입력 중' : ''}`;
    button.setAttribute('aria-label', button.title);
    if (cell.width >= 40 && cell.height >= 22) button.textContent = String(cell.index + 1);
    button.onclick = () => goToPanel(panels[cell.index], items);
    map.append(button);
  }
  box.replaceChildren(head, map);
  const rowRect = row.getBoundingClientRect();
  const sidebar = row.closest('#terminal-rows')?.getBoundingClientRect() ?? rowRect;
  box.hidden = false;
  const cardRect = box.getBoundingClientRect();
  const top = Math.max(8, Math.min(window.innerHeight - cardRect.height - 8, rowRect.top + rowRect.height / 2 - cardRect.height / 2));
  box.style.left = Math.round(sidebar.right + 8) + 'px';
  box.style.top = Math.round(top) + 'px';
  currentRowId = row.dataset.terminalRow;
  return true;
}

function scheduleShow(row) {
  clearTimeout(hideTimer);
  clearTimeout(showTimer);
  if (card && !card.hidden && currentRowId === row.dataset.terminalRow) return;
  showTimer = setTimeout(() => { if (!render(row)) hide(); }, showDelayMs);
}

function scheduleHide() {
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => hide(), hideDelayMs);
}

function hide(returnFocus = false) {
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
  if (!card || card.hidden) return;
  card.hidden = true;
  if (returnFocus && currentRowId) document.querySelector(`[data-terminal-row="${CSS.escape(currentRowId)}"] .terminal-row-main`)?.focus();
  currentRowId = null;
}

function install() {
  const rows = document.getElementById('terminal-rows');
  if (!rows) return;
  rows.addEventListener('mouseover', event => {
    const row = event.target.closest?.('.terminal-row');
    if (row && rows.contains(row)) scheduleShow(row);
  });
  rows.addEventListener('mouseleave', scheduleHide);
  rows.addEventListener('focusin', event => {
    const row = event.target.closest?.('.terminal-row');
    if (row) scheduleShow(row);
  });
  rows.addEventListener('focusout', event => { if (!card?.contains(event.relatedTarget)) scheduleHide(); });
  rows.addEventListener('scroll', () => hide(), { passive: true });
  window.addEventListener('blur', () => hide());
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
else install();

window.hermitSplitMinimap = { mapCells, show: row => render(row), hide: () => hide(), isOpen: () => Boolean(card && !card.hidden) };
