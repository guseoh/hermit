// 작업 영역: 하나의 분할 트리(#panel-tree). 트리의 잎(.workspace-panel)마다 같은 높이의 탭바가 있고,
// 터미널·diff·소스·노트·미리보기·작업 세션은 모두 그 탭바의 탭이다. 분할은 이 트리 하나로만 한다
// (예전의 "창 제목줄 탭 + 분할 패널 탭"과 "터미널 탭 안 분할"을 하나로 합쳤다).
const panelTree = byId('panel-tree');
const panelParking = byId('panel-parking');
const primaryPanel = byId('primary-workspace-panel');
const panelMenu = byId('panel-menu');
// 작업(task.id) → 그 작업의 터미널 세션 탭
const sessionTabs = new Map();
const terminalDock = document.createElement('section');
terminalDock.className = 'workspace-panel terminal-workspace-panel';
terminalDock.append(byId('terminal-drawer'));
panelParking.append(terminalDock);

let focusedPanel = primaryPanel;
let lastFocusedPanel = primaryPanel;
let onWorkspacePanelFocus;
let onWorkspaceLayoutChanged;
const panelDirections = { right: '오른쪽', down: '아래', left: '왼쪽', up: '위' };

// Icons come from icons.js (Lucide) or hermitIconPack (Nerd Font / ASCII).
// 이름마다 한 번 만든 SVG를 복제한다(왼쪽 목록을 그릴 때마다 요소·속성을 새로 만들던 비용, 13행에서 약 1.7ms).
const panelIconTemplates = new Map();
function setPanelIconSvg(element, name) {
  const nodes = iconNodes[name];
  if (!element || !nodes) return;
  let template = panelIconTemplates.get(name);
  if (!template || template.nodes !== nodes) {
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    icon.classList.add('workbench-icon');
    icon.dataset.iconName = name;
    for (const [tag, attributes] of nodes) {
      const child = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, value);
      icon.append(child);
    }
    template = { nodes, icon };
    panelIconTemplates.set(name, template);
  }
  element.replaceChildren(template.icon.cloneNode(true));
}
window.setPanelIconSvg = setPanelIconSvg;
function setPanelIcon(element, name) {
  if (!element || !name) return;
  if (window.hermitIconPack) window.hermitIconPack.applyPackToElement(element, name, setPanelIconSvg);
  else setPanelIconSvg(element, name);
}
window.setPanelIcon = setPanelIcon;
for (const [id, name] of Object.entries({
  'window-project-toggle': 'panel-left-open', 'show-changes': 'panel-right-open', 'open-terminal': 'plus',
  'open-app-settings': 'settings',
  'split-terminal-right': 'split', 'split-terminal-down': 'down', rename: 'rename',
  close: 'close', 'expand-terminal': 'expand', 'minimize-terminal': 'minus',
  'refresh-git': 'refresh', 'refresh-github': 'refresh', 'expand-diff': 'expand', save: 'download'
})) setPanelIcon(byId(id), name);
// 마크업에서 data-icon="이름"으로 표시한 자리에도 같은 SVG 아이콘을 넣는다(글자 기호 대신).
for (const element of document.querySelectorAll('[data-icon]')) setPanelIcon(element, element.dataset.icon);

function leaves() {
  return [...panelTree.querySelectorAll('.workspace-panel')];
}

function focusWorkspacePanel(panel) {
  const changed = focusedPanel !== panel;
  focusedPanel = panel;
  if (panelTree.contains(panel)) lastFocusedPanel = panel;
  // 키로 다른 칸을 고르면 겹쳐 연 관제가 비켜난다(잠긴 칸에는 초점이 가지 않는다).
  if (changed && panelTree.contains(panel)) window.hermitControl?.close({ focus: false });
  for (const leaf of leaves()) leaf.dataset.focused = String(leaf === panel);
  if (changed && panel.workArea?.current && !panel.terminalTab) {
    active = null;
    syncSelectedTerminal();
  }
  if (changed) onWorkspacePanelFocus?.();
  if (changed && panelTree.contains(panel)) onWorkspaceLayoutChanged?.();
}

// 잎을 트리에서 뗀다. 형제가 부모 분할 자리를 차지한다. 마지막 잎이면 떼지 않고 빈 화면을 보여 준다.
function detachWorkspacePanel(panel) {
  const parent = panel.parentElement;
  if (!parent?.classList.contains('workspace-split')) {
    if (panelTree.contains(panel) && leaves().length <= 1) return false;
    panel.remove();
  } else {
    const sibling = [...parent.children].find(child => child !== panel && child.matches('.workspace-panel,.workspace-split'));
    panel.remove();
    parent.replaceWith(sibling);
  }
  if (panel.dataset.maximized || (document.body.classList.contains('panel-maximized') && !leaves().some(leaf => leaf.dataset.maximized))) {
    delete panel.dataset.maximized;
    document.body.classList.remove('panel-maximized');
  }
  if (lastFocusedPanel === panel) lastFocusedPanel = leaves()[0] ?? null;
  if (focusedPanel === panel) {
    const visible = leaves().find(leaf => leaf.getClientRects().length);
    focusWorkspacePanel(visible ?? leaves()[0]);
  }
  balanceWorkspaceSplits();
  if (window.hermitTerminalConfig?.get?.().autoCompactSplit) window.hermitTerminalConfig.applyAll();
  window.hermitZoomControl?.sync?.();
  scheduleFit();
  return true;
}

function setWorkspaceRatio(split, ratio) {
  split.style.setProperty('--panel-ratio', ratio + '%');
  split.children[1]?.setAttribute('aria-valuenow', String(Math.round(ratio)));
}

function syncCornerPanelFlags() {
  const all = leaves();
  for (const leaf of all) {
    delete leaf.dataset.cornerTopLeft;
    delete leaf.dataset.cornerTopRight;
  }
  const maximized = all.find(leaf => leaf.dataset.maximized === 'true');
  if (maximized) {
    maximized.dataset.cornerTopLeft = 'true';
    maximized.dataset.cornerTopRight = 'true';
  } else {
    const walk = pickRight => {
      let node = panelTree.firstElementChild;
      while (node && node.classList.contains('workspace-split')) {
        const horizontal = node.dataset.axis === 'horizontal';
        const children = [...node.children].filter(el => el.matches('.workspace-panel, .workspace-split'));
        node = (pickRight && horizontal) ? children.at(-1) : children[0];
      }
      return node?.classList?.contains('workspace-panel') ? node : null;
    };
    const tl = walk(false);
    const tr = walk(true);
    if (tl) tl.dataset.cornerTopLeft = 'true';
    if (tr) tr.dataset.cornerTopRight = 'true';
  }
  window.hermitPaneHead?.markTop();
  // Sync exact width of collapsed left/right chrome clusters so pane-tabbar margin matches without overlap
  const leftCluster = document.querySelector('#window-bar .window-project');
  if (leftCluster && document.body.classList.contains('collapsed-workspaces-panel')) {
    const w = Math.ceil(leftCluster.getBoundingClientRect().width);
    if (w > 0) document.documentElement.style.setProperty('--collapsed-left-w', w + 'px');
  }
  const rightCluster = document.querySelector('#window-bar .window-tools');
  if (rightCluster && (document.body.classList.contains('collapsed-results-panel') || document.body.dataset.overlay === 'right')) {
    const w = Math.ceil(rightCluster.getBoundingClientRect().width);
    if (w > 0) document.documentElement.style.setProperty('--collapsed-right-w', w + 'px');
  }
  window.panelColumnsChanged?.();
}
window.syncCornerPanelFlags = syncCornerPanelFlags;

function balanceWorkspaceSplits() {
  function count(panel, axis) {
    if (panel?.dataset.axis !== axis) return 1;
    return count(panel.firstElementChild, axis) + count(panel.lastElementChild, axis);
  }
  for (const split of panelTree.querySelectorAll('.workspace-split:not([data-resized])')) {
    const first = count(split.firstElementChild, split.dataset.axis);
    const last = count(split.lastElementChild, split.dataset.axis);
    setWorkspaceRatio(split, 100 * first / (first + last));
  }
  syncCornerPanelFlags();
}

// 구분선: 보이는 선은 1px, 잡는 영역은 6px. 끌거나 방향키(±5%)로 비율을 바꾸고, 두 번 누르면 균등하게 되돌린다.
function createWorkspaceSplit(horizontal) {
  const split = document.createElement('div');
  split.className = 'workspace-split';
  split.dataset.axis = horizontal ? 'horizontal' : 'vertical';
  const divider = document.createElement('div');
  divider.className = 'workspace-divider';
  divider.tabIndex = 0;
  divider.title = '끌어서 크기 조절 · 두 번 클릭하면 균등 분할';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', '패널 크기 조절');
  divider.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal');
  divider.setAttribute('aria-valuemin', '15');
  divider.setAttribute('aria-valuemax', '85');
  function resize(value) {
    split.dataset.resized = 'true';
    setWorkspaceRatio(split, Math.min(85, Math.max(15, value)));
    onWorkspaceLayoutChanged?.();
    scheduleFit();
  }
  divider.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    divider.dataset.resizing = '';
  };
  // 끄는 동안 PTY 크기는 보내지 않는다(renderer.js fitPane). 놓으면 한 번 맞춰 보낸다.
  divider.onpointerup = divider.onpointercancel = () => { delete divider.dataset.resizing; scheduleFit(); };
  divider.onpointermove = event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const rect = split.getBoundingClientRect();
    resize(100 * (horizontal ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height));
  };
  divider.ondblclick = () => {
    delete split.dataset.resized;
    balanceWorkspaceSplits();
    onWorkspaceLayoutChanged?.();
    scheduleFit();
  };
  divider.oncontextmenu = event => {
    event.preventDefault();
    showContextMenu([
      ['50 : 50 균등 분할', () => { delete split.dataset.resized; balanceWorkspaceSplits(); onWorkspaceLayoutChanged?.(); scheduleFit(); }],
      ['65 : 35 주 작업 강조', () => resize(65)],
      ['70 : 30 넓게 보기', () => resize(70)],
      ['35 : 65 보조 넓게', () => resize(35)]
    ], event.clientX, event.clientY, '분할 비율');
  };
  divider.onkeydown = event => {
    const step = horizontal ? { ArrowLeft: -5, ArrowRight: 5 } : { ArrowUp: -5, ArrowDown: 5 };
    if (!step[event.key]) return;
    event.preventDefault();
    resize(Number(divider.getAttribute('aria-valuenow')) + step[event.key]);
  };
  return { split, divider };
}

function placeWorkspacePanel(panel, anchor, direction) {
  if (panel === anchor || !panelTree.contains(anchor)) return;
  if (panelTree.contains(panel)) detachWorkspacePanel(panel);
  const { split, divider } = createWorkspaceSplit(direction === 'left' || direction === 'right');
  anchor.replaceWith(split);
  if (direction === 'left' || direction === 'up') split.append(panel, divider, anchor);
  else split.append(anchor, divider, panel);
  balanceWorkspaceSplits();
  focusWorkspacePanel(panel);
  if (window.hermitTerminalConfig?.get?.().autoCompactSplit) window.hermitTerminalConfig.applyAll();
  window.hermitZoomControl?.sync?.();
  scheduleFit();
  onWorkspaceLayoutChanged?.();
}

function dropEdge(panel, event) {
  const rect = panel.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  return Object.entries({ left: x, right: 1 - x, up: y, down: 1 - y }).sort((a, b) => a[1] - b[1])[0][0];
}

// The terminal dock lives in Orca's "floating terminal": a global panel over the window, independent
// of the split tree. Task terminals are tabs in the tree.
const floatingTerminal = byId('floating-terminal');
floatingTerminal.append(terminalDock);
terminalDock.addEventListener('focusin', () => focusWorkspacePanel(terminalDock));
terminalDock.addEventListener('pointerdown', () => focusWorkspacePanel(terminalDock));

function showTerminalDock(show) {
  floatingTerminal.hidden = !show;
  byId('nav-floating-terminal')?.setAttribute('aria-expanded', String(show));
  if (show) scheduleFit();
}

function iconButton(icon, label, action) {
  const element = button('', action);
  element.className = 'icon-button';
  element.title = element.ariaLabel = label;
  setPanelIcon(element, icon);
  return element;
}

// 잎마다 같은 탭바: [탭들 …][+ ▾] ··· [이 탭의 상태][⋯]
function workArea(panel) {
  if (panel.workArea) return panel.workArea;
  panel.classList.add('workspace-panel');
  const area = { panel, tabs: new Set(), current: null, tabOrder: [] };
  const bar = document.createElement('header');
  bar.className = 'pane-tabbar';
  const indexBadge = document.createElement('span');
  indexBadge.className = 'pane-index-badge';
  indexBadge.setAttribute('aria-hidden', 'true');
  area.indexBadge = indexBadge;
  area.strip = document.createElement('nav');
  area.strip.className = 'pane-tabs';
  area.strip.setAttribute('role', 'tablist');
  area.strip.setAttribute('aria-label', '이 영역의 탭');
  area.strip.addEventListener('scroll', () => syncTabOverflow(area.strip), { passive: true });
  tabOverflowObserver()?.observe(area.strip);
  const addGroup = document.createElement('div');
  addGroup.className = 'pane-add-group';
  const add = iconButton('plus', '새 터미널 (Ctrl+T)', () => newShellTab(undefined, area));
  add.classList.add('pane-add');
  const more = iconButton('chevron-down', '탭 종류 선택 (에이전트·셸·노트·미리보기)', () => openNewTabMenu(more, panel));
  more.classList.add('pane-add-more');
  more.setAttribute('aria-haspopup', 'menu');
  add.oncontextmenu = event => { event.preventDefault(); openNewTabMenu(add, panel); };
  // C7: 툴팁에 이 +(와 이 패널의 Ctrl+T)가 실제로 열 프로필과 폴더를 보인다. 열 때마다 바뀌므로 올릴 때 다시 읽는다.
  const refreshAddHint = () => {
    const hint = window.newTerminalHint?.(area);
    if (!hint) return;
    add.title = hint.text + ' (Ctrl+T)' + (hint.folder ? '\n' + hint.folder : '');
    add.ariaLabel = hint.text;
  };
  add.addEventListener('pointerenter', refreshAddHint);
  add.addEventListener('focus', refreshAddHint);
  addGroup.append(add, more);
  // 탭이 넘치면 보이지 않는 탭 수를 세어 목록으로 연다(F-18). 새 화면에서만 보인다.
  const hidden = document.createElement('button');
  hidden.type = 'button';
  hidden.className = 'pane-tab-hidden';
  hidden.hidden = true;
  hidden.setAttribute('aria-haspopup', 'menu');
  hidden.onclick = () => {
    const rect = hidden.getBoundingClientRect();
    showContextMenu(hiddenWorkTabs(area.strip).map(tab => [tabLabel(tab) + ' · ' + window.hermitStateNames.stateName(tabDisplayState(tab, tabState(tab))), () => activateWorkAreaTab(tab)]), rect.left, rect.bottom + 2, '가려진 탭');
  };
  area.hidden = hidden;
  const spacer = document.createElement('span');
  spacer.className = 'pane-tabbar-spacer';
  area.actions = document.createElement('div');
  area.actions.className = 'pane-tab-actions';
  // 탭 줄 오른쪽은 ⋯ 하나(설계 §3.3): 터미널 동작·분할·탭 검색·배치 프리셋·최대화·배치 저장을 이 메뉴와 단축키로 연다.
  const tools = document.createElement('div');
  tools.className = 'pane-bar-actions';
  const zoomBadge = document.createElement('button');
  zoomBadge.type = 'button';
  zoomBadge.className = 'pane-zoom-badge';
  zoomBadge.textContent = '복원';
  zoomBadge.setAttribute('aria-label', '집중 모드 종료 · 패널 복원');
  zoomBadge.title = '패인 최대화 중 · 클릭하거나 Ctrl+B z로 복원';
  zoomBadge.style.cursor = 'pointer';
  zoomBadge.onclick = () => {
    toggleMaximizedPanel(panel);
    menu.focus({preventScroll:true});
  };
  const menu = iconButton('more', '메뉴 (분할·배치·터미널 동작)', () => showWorkspacePanelMenu(panel, menu));
  menu.setAttribute('aria-haspopup', 'menu');
  tools.append(zoomBadge, menu);
  area.environment = document.createElement('span');
  area.environment.className = 'pane-environment';
  bar.append(indexBadge, area.environment, area.strip, hidden, addGroup, spacer, area.actions, tools);
  area.empty = document.createElement('div');
  area.empty.className = 'pane-empty';
  panel.prepend(bar);
  panel.append(area.empty);
  area.strip.workArea = area;
  area.strip.addEventListener('wheel', event => {
    const { strip } = area;
    if (event.ctrlKey || event.deltaX || !event.deltaY || strip.scrollWidth <= strip.clientWidth) return;
    event.preventDefault();
    strip.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1);
  }, { passive: false });
  area.strip.addEventListener('keydown', event => tabListKeys(area, event));
  bar.addEventListener('dblclick', event => {
    if (event.target === bar || event.target === spacer) {
      if (leaves().length > 1) toggleMaximizedPanel(panel);
      else newShellTab(undefined, area).catch(report);
    }
  });
  panel.addEventListener('focusin', () => focusWorkspacePanel(panel));
  panel.addEventListener('pointerdown', () => focusWorkspacePanel(panel));
  panel.workArea = area;
  renderWorkArea(area);
  return area;
}

function workAreaFor(panel = focusedPanel) {
  if (panelTree.contains(panel) && panel.workArea) return panel.workArea;
  if (panelTree.contains(lastFocusedPanel) && lastFocusedPanel.workArea) return lastFocusedPanel.workArea;
  return workArea(leaves()[0]);
}

// 탭바의 분할 버튼: 지금 탭의 현재 폴더(프롬프트 경로 우선, 작업 세션이면 그 worktree)의 새 셸을 옆에 연다.
function splitArea(area, direction) {
  const pane = area.current?.activePane;
  const cwd = pane?.promptDirectory || pane?.cwd || area.current?.cwd || area.current?.task?.cwd;
  return newSplitTerminal(area.panel, direction, cwd);
}

const pendingReveals = new WeakSet();
function revealActiveWorkTab(strip) {
  if (pendingReveals.has(strip)) return;
  pendingReveals.add(strip);
  requestAnimationFrame(() => {
    pendingReveals.delete(strip);
    if (!strip.isConnected) return;
    if (strip.scrollWidth > strip.clientWidth) strip.querySelector('.work-tab[data-active=true]')?.scrollIntoView({block:'nearest', inline:'nearest'});
    syncTabOverflow(strip);
  });
}

// B15: 탭이 넘치면 첫 탭 이름이 아무 표시 없이 잘렸다. 가려진 쪽 끝을 흐리게 해 더 있다는 것을 보인다(CSS: shell.css).
function syncTabOverflow(strip) {
  const max = strip.scrollWidth - strip.clientWidth;
  if (max <= 1 && strip.scrollLeft > 0) strip.scrollLeft = 0;
  const start = max > 1 && strip.scrollLeft > 1;
  const end = max > 1 && strip.scrollLeft < max - 1;
  if ((strip.dataset.overflowStart === 'true') !== start) strip.dataset.overflowStart = String(start);
  if ((strip.dataset.overflowEnd === 'true') !== end) strip.dataset.overflowEnd = String(end);
  const count = strip.workArea?.hidden;
  if (!count) return;
  const more = max > 1 ? hiddenWorkTabs(strip).length : 0;
  if (count.hidden !== !more) count.hidden = !more;
  const text = '+' + more;
  if (more && count.textContent !== text) { count.textContent = text; count.title = `가려진 탭 ${more}개`; count.setAttribute('aria-label', count.title); }
}
// 이름을 읽을 수 없을 만큼(절반 넘게) 가려진 탭.
function hiddenWorkTabs(strip) {
  const left = strip.scrollLeft, right = left + strip.clientWidth, base = strip.offsetLeft;
  return [...strip.children].filter(row => row.workspaceTab).filter(row => {
    const from = row.offsetParent === strip.offsetParent ? row.offsetLeft - base : row.offsetLeft;
    return Math.min(right, from + row.offsetWidth) - Math.max(left, from) < row.offsetWidth / 2;
  }).map(row => row.workspaceTab);
}
function tabOverflowObserver() {
  if (typeof ResizeObserver !== 'function') return null;
  return (window.__hermitTabOverflowObserver ??= new ResizeObserver(entries => { for (const entry of entries) revealActiveWorkTab(entry.target); }));
}

// 탭 줄에 보이는 탭. 새 화면에서는 파이프라인 하나가 탭 하나를 쓴다(설계 F-27). 닫을 때는 그 실행의 단계 탭을 함께 닫는다.
function stripTabs(area) {
  const ordered = orderedAreaTabs(area);
  return window.hermitRunTabs?.visible(ordered, area.current) ?? ordered;
}
function closeStripTab(item) {
  const members = item.workArea ? window.hermitRunTabs?.members(orderedAreaTabs(item.workArea), item) ?? [item] : [item];
  return members.length > 1 ? closeWorkAreaItems(members) : closeWorkAreaItem(item);
}

function orderedAreaTabs(area) {
  const order = new Map((area.tabOrder ?? []).map((tab, index) => [tab, index]));
  return [...area.tabs].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
}

// 탭 이름·아이콘·상태: 작업 세션은 에이전트 마크와 작업 이름, 터미널은 실행 중인 에이전트가 있으면 그 마크를 우선한다(A6).
function tabLabel(tab) {
  if (tab.customName) return tab.customName;
  if (tab.task?.name) return !tab.task.named && window.hermitUi?.isNext() && tab.activePane && isAgentLauncher(tab.task.provider) && typeof paneItem === 'function'
    ? window.hermitSidePanel?.title(paneItem(tab.activePane)) || tab.task.name : tab.task.name;
  if (!tab.activePane || tab.profileId) return tab.name;
  const launcher = tabEffectiveLauncher(tab);
  if (!launcher || launcher === 'custom') return tab.name;
  // 새 화면: 직접 정한 이름이 없는 에이전트 탭은 왼쪽 목록과 같은 이름(요청 첫 줄)으로 부른다(U03).
  if (window.hermitUi?.isNext() && isAgentLauncher(launcher) && typeof paneItem === 'function') {
    const item = paneItem(tab.activePane);
    if (item && liveRuns.get(tab.activePane.runId)?.prompt?.text) return window.hermitSidePanel?.title(item) ?? tab.name;
  }
  const provider = paneTitle(launcher);
  const peers = [...panes.values()].filter(p => p.tab?.activePane === p && !p.tab.customName &&
    !p.tab.task?.name && tabEffectiveLauncher(p.tab) === launcher);
  const index = peers.indexOf(tab.activePane);
  return peers.length > 1 && index >= 0 ? provider + ' ' + (index + 1) : provider;
}
function tabEffectiveLauncher(tab) {
  if (tab.isAgentChat) return tab.provider;
  const running = tab.activePane ? window.hermitTerminalConfig?.runningAgent?.(tab.activePane) : null;
  // B3: 복원 자리 표시 탭(기록 복원)은 패인이 없으므로 저장해 둔 공급자로 에이전트 마크를 고른다.
  return running || (tab.task?.provider ?? tab.activePane?.launcher ?? tab.historyMeta?.provider);
}
function tabEnvironmentInfo(item) {
  if (!item?.activePane) return null;
  const profileId = item.profileId;
  const profile = profileId && window.hermitProfiles?.list().find(p => p.id === profileId);
  const launcher = profile?.launcher ?? item.activePane.launcher;
  const label = profile && !profile.builtIn ? profile.name
    : ({ shell: 'PS', pwsh: 'PWSH', gitbash: 'BASH', cmd: 'CMD', wsl: 'WSL' })[launcher] || '';
  if (!label) return null;
  return { label, detail: profile?.name || label };
}
function tabTooltip(item) {
  const running = !item.isAgentChat && item.activePane ? window.hermitTerminalConfig?.runningAgent?.(item.activePane) : null;
  const where = item.task?.worktree?.branch ?? item.activePane?.promptDirectory ?? item.activePane?.cwd ?? item.cwd;
  const sessionKey = item.isAgentChat ? item.chatId : item.activePane?.id;
  const session = sessionKey ? window.hermitSessions?.get?.(sessionKey) : null;
  const effectiveAgent = item.isAgentChat ? item.provider : (running || item.task?.provider || (hermitAgents.isAgent(item.activePane?.launcher) ? item.activePane.launcher : null));
  const modelRaw = session?.model ?? item.task?.model ?? item.activePane?.nextModel ?? null;
  const resolvedAlias = effectiveAgent && modelRaw ? (window.hermitSessions?.resolveAlias?.(effectiveAgent, modelRaw) ?? null) : null;
  const modelLabel = effectiveAgent && modelRaw
    ? (window.hermitAgents?.displayModel?.(effectiveAgent, modelRaw, { resolved: resolvedAlias }) || modelRaw)
    : '';
  const env = tabEnvironmentInfo(item);
  const kind = item.isAgentChat
    ? [hermitAgents.name(item.provider) || item.provider, modelLabel, '채팅'].filter(Boolean).join(' · ')
    : effectiveAgent
      ? [hermitAgents.name(effectiveAgent) || effectiveAgent, modelLabel, '터미널'].filter(Boolean).join(' · ')
      : item.activePane ? paneTitle(item.activePane.launcher) : '';
  const meta = [kind, env ? '시작 환경 · ' + env.detail : '', where].filter(Boolean).join(' · ');
  return tabLabel(item) + (meta ? '\n' + meta : '') + '\n가운데 클릭으로 닫기 · 두 번 클릭으로 이름 변경 · 끌어서 이동·분할';
}
function tabIcon(tab) {
  const launcher = tabEffectiveLauncher(tab);
  const glyphs = window.hermitGlyphs;
  const useCustomPack = tab.panes && launcher && window.hermitIconPack && window.hermitIconPack.getPack() !== 'sharp-svg';
  let icon;
  if ((tab.isAgentChat || hermitAgents.isAgent(launcher) || (tab.panes && !useCustomPack)) && glyphs?.agentTile) {
    icon = glyphs.agentTile(launcher || 'shell', { size: 18, tile: true, chat: false });
  } else {
    icon = document.createElement('span');
    icon.className = 'work-tab-icon';
    if (useCustomPack) {
      const info = window.hermitIconPack.launcherIcon(launcher, window.hermitIconPack.getPack());
      const glyph = document.createElement('span');
      glyph.className = window.hermitIconPack.getPack() === 'ascii' ? 'tui-glyph tui-glyph-ascii' : 'tui-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.dataset.glyph = info.glyph;
      if (info.color) glyph.style.color = info.color;
      icon.replaceChildren(glyph);
    } else {
      setPanelIcon(icon, tab.panes ? 'terminal' : tab.icon ?? 'terminal');
    }
  }
  // 프로필에 탭 색을 정했으면 아이콘 아래에 색 막대를 둔다.
  const accent = tab.profileId && window.hermitProfiles?.list().find(profile => profile.id === tab.profileId)?.accent;
  if (accent) { icon.classList.add('has-accent'); icon.style.setProperty('--tab-accent', accent); }
  return icon;
}
// 탭 기호는 왼쪽 목록과 같은 터미널 모델 상태 + B1 공용 상태 아이콘이다(설계 §3.3·B7). 아직 열지 않은 작업 탭은 작업 상태로.
function tabState(tab) {
  const item = tab.activePane && typeof paneItem === 'function' ? paneItem(tab.activePane) : null;
  if (item) return item.state;
  // B10: 채팅 탭은 채팅 컨트롤러의 상태(작업 중·승인 대기·완료·실패)를 탭 기호로 보인다.
  if (tab.isAgentChat) return window.hermitAgentChat?.activeChats?.get?.(tab.chatId)?.status?.().state ?? 'idle';
  if (tab.task) return taskState(runtime(tab.task));
  const pane = tab.activePane;
  if (!pane) return 'idle';
  if (pane.hookState === 'working') return 'working';
  if (pane.hookState === 'waiting') return 'waiting';
  if (pane.hookState === 'failed') return 'failed';
  if (pane.exited && pane.exitCode) return 'failed';
  return 'idle';
}

function tabDisplayState(tab, state = tabState(tab)) {
  const item = tab.activePane && typeof paneItem === 'function' ? paneItem(tab.activePane) : null;
  if (item && window.hermitGlyphs?.glyphState) return window.hermitGlyphs.glyphState(item);
  if (tab.isAgentChat && state === 'waiting') return 'approval';
  if (state === 'waiting') {
    const liveRun = tab.activePane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(tab.activePane.runId) : null;
    const sub = tab.activePane?.detectedWaitKind ?? liveRun?.waitKind ?? (tab.task ? runtime(tab.task)?.waitingKind : null);
    return (sub === 'question' || sub === 'approval' || sub === 'permission') ? (sub === 'permission' ? 'approval' : sub) : 'confirm';
  }
  if (state === 'idle' && tab.activePane?.exited) return 'exited';
  return state;
}

// 목록이 다시 그려질 때 탭 기호와 툴팁(모델 버전 포함)을 맞춘다(탭 줄 전체를 다시 그리지 않는다).
function refreshTabGlyphs() {
  for (const leaf of leaves()) window.hermitWorkspaceContext?.sync(leaf.workArea);
  window.hermitPaneHead?.schedule();
  for (const element of panelTree.querySelectorAll('.work-tab')) {
    const glyph = element.querySelector('.state-glyph');
    const state = element.workspaceTab && tabState(element.workspaceTab);
    const displayState = element.workspaceTab && state ? tabDisplayState(element.workspaceTab, state) : state;
    if (glyph && state && (glyph.dataset.state !== state || glyph.dataset.displayState !== displayState)) {
      glyph.replaceWith(stateGlyph(state, displayState));
    }
    const select = element.querySelector('.work-tab-select');
    if (select && element.workspaceTab) {
      const name = select.querySelector('.work-tab-label'), nextName = tabLabel(element.workspaceTab);
      if (name && !element.querySelector('.inline-title') && name.textContent !== nextName) name.textContent = nextName;
      const nextTitle = tabTooltip(element.workspaceTab);
      if (select.title !== nextTitle) select.title = nextTitle;
      const env = tabEnvironmentInfo(element.workspaceTab);
      // 출력 때마다 불리므로 값이 바뀔 때만 쓴다(같은 값을 다시 써도 DOM 변경이 생긴다).
      const description = env ? '시작 환경 · ' + env.detail : null;
      if (select.getAttribute('aria-description') !== description) {
        if (description) select.setAttribute('aria-description', description);
        else select.removeAttribute('aria-description');
      }
    }
  }
  // 사람이 응답해야 하는 상태(승인·질문 대기, 실패)인 패인만 위에 움직이지 않는 상태색 선을 긋는다(STYLEGUIDE '패인 상태').
  // 보이는 탭 기준이다. 가려진 탭은 탭 기호로 알린다.
  for (const leaf of leaves()) {
    const tab = leaf.querySelector(':scope > .pane-tabbar .work-tab[data-active=true]')?.workspaceTab;
    const state = tab ? tabState(tab) : null;
    const attention = state === 'waiting' || state === 'failed' ? state : '';
    if ((leaf.dataset.attention ?? '') !== attention) {
      if (attention) leaf.dataset.attention = attention;
      else delete leaf.dataset.attention;
    }
  }
  window.hermitStatusKeyhints?.schedule();
}

function renderWorkArea(area) {
  window.hermitWorkspaceContext?.sync(area);
  const next = window.hermitUi?.isNext();
  const ordered = orderedAreaTabs(area);
  area.tabOrder = ordered;
  const env = tabEnvironmentInfo(area.current);
  area.strip.parentElement.dataset.terminal = String(!!area.current?.activePane);
  area.environment.textContent = env?.label || '';
  area.environment.title = env ? '시작 환경 · ' + env.detail : '';
  area.strip.replaceChildren(...stripTabs(area).map(item => tabElement(item, area)));
  const allLeaves = leaves();
  area.panel.dataset.empty = String(!area.tabs.size);
  area.panel.dataset.singleTab = String(allLeaves.length > 1 && ordered.length <= 1);
  const curState = area.current ? tabState(area.current) : '';
  const attention = curState === 'waiting' || curState === 'approval' ? 'waiting' : (curState === 'failed' || curState === 'error' ? 'failed' : '');
  if (attention) area.panel.dataset.attention = attention; else delete area.panel.dataset.attention;
  allLeaves.forEach((leaf, idx) => {
    if (leaf.workArea?.indexBadge) leaf.workArea.indexBadge.textContent = allLeaves.length > 1 ? String(idx + 1).padStart(2, '0') : '';
  });
  area.empty.hidden = !!area.tabs.size;
  if (!area.tabs.size) window.renderWelcome?.(area);
  syncTabHints(allLeaves);
  revealActiveWorkTab(area.strip);
  if (next) window.hermitPaneHead?.markTop();
  window.hermitPaneHead?.sync(area);
  window.hermitTopBar?.schedule?.();
}

// 패널을 나누면 이름이 같은 탭이 여러 개 보인다(같은 폴더의 셸, 이름이 같은 폴더). 겹치는 탭에만 구별할 말을 붙인다.
function syncTabHints(panels = leaves()) {
  const rows = panels.flatMap((panel, index) => [...(panel.workArea?.strip.children ?? [])].filter(row => row.workspaceTab).map(row => ({ row, tab: row.workspaceTab, panel: '패널 ' + (index + 1) })));
  const hints = window.hermitTextUtils?.tabHints(rows.map(({ tab, panel }) => {
    const folder = tabFolder(tab), launcher = tabEffectiveLauncher(tab);
    return { label: tabLabel(tab), folder, branch: tab.task?.worktree?.branch ?? '', agent: launcher ? paneTitle(launcher) : '', panel };
  })) ?? [];
  rows.forEach(({ row }, index) => {
    let hint = row.querySelector('.work-tab-hint');
    if (!hints[index]) { hint?.remove(); return; }
    if (!hint) {
      hint = document.createElement('small');
      hint.className = 'work-tab-hint';
      row.querySelector('.work-tab-label').after(hint);
    }
    if (hint.textContent !== hints[index]) hint.textContent = hints[index];
  });
}

function tabElement(item, area) {
  const tab = document.createElement('div');
  tab.className = 'work-tab';
  tab.workspaceTab = item;
  if (item.id) tab.dataset.tabId = String(item.id);
  if (item.activePane?.id) tab.dataset.paneId = String(item.activePane.id);
  const current = item === area.current;
  tab.dataset.active = String(current);
  const select = button('', () => activateWorkAreaTab(item));
  select.className = 'work-tab-select';
  select.setAttribute('role', 'tab');
  select.setAttribute('aria-selected', String(current));
  select.tabIndex = current ? 0 : -1;
  const label = document.createElement('span');
  label.className = 'work-tab-label';
  label.textContent = tabLabel(item);
  select.title = tabTooltip(item);
  const env = tabEnvironmentInfo(item);
  if (env) select.setAttribute('aria-description', '시작 환경 · ' + env.detail);
  const st = tabState(item);
  if (window.hermitUi?.isNext()) {
    // 어느 프로젝트의 탭인지: 왼쪽 카드와 같은 타일.
    const tile = projectTabTile(item);
    if (tile) select.append(tile);
  }
  select.append(tabIcon(item));
  // 터미널 탭은 기본 모드이므로 중복 [>_] 아이콘을 생략하고, 채팅 탭일 때만 모드 표시를 붙인다.
  if (item.isAgentChat) {
    const mode = document.createElement('span');
    mode.className = 'work-tab-mode';
    mode.title = '채팅';
    setPanelIcon(mode, 'message-square');
    select.append(mode);
  }
  select.append(label, stateGlyph(st, tabDisplayState(item, st)));
  if (item.task) {
    tab.dataset.taskId = item.task.id;
    if (typeof runtimes !== 'undefined' && runtimes.has(item.task.id) && runtime(item.task).unreadDone) tab.dataset.unread = 'true';
  }
  select.ondblclick = event => { event.stopPropagation(); renameWorkTab(item, label); };
  select.addEventListener('auxclick', event => { if (event.button === 1) { event.preventDefault(); closeStripTab(item); } });
  select.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); });
  select.oncontextmenu = event => { event.preventDefault(); showTabMenu(item, event.clientX, event.clientY); };
  select.onkeydown = event => {
    if (event.key === 'F2') { event.preventDefault(); renameWorkTab(item, label); }
    if (event.key === 'Delete') { event.preventDefault(); closeStripTab(item); }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = select.getBoundingClientRect();
      showTabMenu(item, rect.left, rect.bottom);
    }
  };
  const close = button('', async () => {
    const keyboard = close.matches(':focus-visible');
    const strip = tab.parentElement;
    await closeStripTab(item);
    if (keyboard && !tab.isConnected && !document.querySelector('dialog[open]')) {
      (strip?.querySelector('[aria-selected=true]') ?? byId('nav-new-terminal')).focus();
    }
  });
  close.className = 'work-tab-close';
  close.title = close.ariaLabel = tabLabel(item) + ' 닫기';
  setPanelIcon(close, 'close');
  tab.append(select, close);
  registerWorkAreaDrag(tab, item);
  return tab;
}

// 탭 목록의 방향키 이동(WAI-ARIA tablist): 방향키로 탭 제목을 훑고, Enter·Space로 활성화해 본문에 들어간다.
function tabListKeys(area, event) {
  const tabs = [...area.strip.querySelectorAll('[role=tab]')];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  const target = tabs[(next + tabs.length) % tabs.length];
  target.focus();
}

// 닫은 탭 다시 열기(일괄 닫기 토스트 · Ctrl+Shift+T 공용 스택).
const closedTabStack = [];
const maxClosedTabGroups = 20;

function snapshotClosedTab(item) {
  const area = item.workArea;
  if (item.task) return { type: 'session', id: item.task.id, area };
  if (item.panes) {
    const pane = item.activePane;
    if (!pane || pane.launcher === 'claude-login') return null;
    return {
      type: 'shell',
      cwd: pane.promptDirectory || pane.cwd,
      launcher: pane.launcher,
      profileId: item.profileId,
      customName: item.customName,
      scratch: !area,
      area
    };
  }
  const saved = typeof describeWorkTab === 'function' ? describeWorkTab(item) : null;
  return saved ? { ...saved, area } : null;
}

function recordClosedTabs(snapshots) {
  const list = snapshots.filter(Boolean);
  if (!list.length) return;
  closedTabStack.push(list);
  if (closedTabStack.length > maxClosedTabGroups) closedTabStack.shift();
}

async function reopenClosedTabs(snapshots) {
  const list = Array.isArray(snapshots) ? snapshots : closedTabStack.pop();
  if (!list?.length) { status('다시 열 닫은 탭이 없습니다.'); return; }
  const index = closedTabStack.indexOf(list);
  if (index >= 0) closedTabStack.splice(index, 1);
  let reopened = 0;
  for (const entry of list) {
    try {
      const targetArea = entry.area && panelTree.contains(entry.area.panel) ? entry.area : workAreaFor();
      if (entry.type === 'session') {
        const task = tasks.find(candidate => candidate.id === entry.id);
        if (task) { await openTaskSession(task, { area: targetArea }); reopened++; }
      } else if (entry.type === 'shell') {
        const dest = entry.scratch ? null : targetArea;
        if (entry.scratch) setDrawer(true);
        const pane = entry.profileId && window.hermitProfiles
          ? await openProfileTerminal(entry.cwd, entry.profileId, dest, true)
          : await openWorkspace(entry.cwd, entry.launcher || 'shell', undefined, undefined, dest, true);
        if (pane?.tab && entry.customName) renameTab(pane.tab, entry.customName);
        if (pane) reopened++;
      } else if (typeof restoreContentTab === 'function') {
        const tab = await restoreContentTab(entry, targetArea);
        if (tab) { activateWorkAreaTab(tab); reopened++; }
      }
    } catch (error) { report(error); }
  }
  if (reopened) renderSidebar();
}
window.reopenLastClosedTab = () => reopenClosedTabs();

// 모든 종류의 탭을 같은 규칙으로 닫는다: 작업 세션은 작업 닫기(worktree 확인), 터미널은 셸 종료, 나머지는 문서 탭.
// N2: 닫은 탭은 Ctrl+Shift+T 스택에 기록한다.
async function closeWorkAreaItem(item) {
  const snap = snapshotClosedTab(item);
  let closed = true;
  if (item.task) { await requestCloseTask(item.task); closed = !sessionTabs.has(item.task.id); }
  else if (item.panes) closed = await closeTab(item);
  else closed = await closeDocumentTab(item);
  if (closed && snap) recordClosedTabs([snap]);
  return closed;
}

// 여러 탭을 한 번에 닫는다: 요약 확인 1번 → worktree 정리 없이 순서대로 닫기 → "다시 열기" 토스트.
async function closeWorkAreaItems(items) {
  const list = [...new Set(items ?? [])].filter(item => item && (item.workArea || (item.panes && tabs.has(item.id))));
  if (!list.length) return;
  const working = list.filter(item => item.panes?.some(pane => !pane.exited && pane.hookState === 'working'));
  const taskItems = list.filter(item => item.task);
  const unsaved = list.filter(item => item.dirty);
  let targets = list;
  if (working.length || taskItems.length || unsaved.length) {
    const details = [];
    if (working.length) {
      const names = working.map(item => {
        const pane = item.panes.find(p => !p.exited && p.hookState === 'working');
        return launcherName(pane?.launcher ?? 'claude', true) + ' — ' + tabLabel(item);
      }).join(', ');
      details.push(['작업 중', `에이전트 ${working.length}개의 응답이 중단됩니다: ${names}`]);
    }
    if (taskItems.length) {
      details.push(['작업 세션', `${taskItems.length}개는 '닫은 작업'으로 남습니다(worktree는 그대로).`]);
    }
    if (unsaved.length) {
      details.push(['미저장 문서', `${unsaved.length}개의 저장하지 않은 변경이 있습니다.`]);
    }
    const decision = await confirmAction({
      title: `탭 ${list.length}개를 닫을까요?`,
      details,
      confirmLabel: '모두 닫기',
      secondaryLabel: working.length > 0 && working.length < list.length ? '작업 중인 탭은 남기기' : undefined,
      danger: working.length > 0
    });
    if (!decision) return;
    if (decision === 'secondary') {
      const keep = new Set(working);
      targets = list.filter(item => !keep.has(item));
    }
  }
  const closed = [];
  for (const item of targets) {
    const snap = snapshotClosedTab(item);
    let ok = false;
    if (item.task) ok = await closeWorkTab(item.task, { confirm: false });
    else if (item.panes) ok = await closeTab(item, { confirm: false });
    else ok = await closeDocumentTab(item);
    if (ok && snap) closed.push(snap);
  }
  if (!closed.length) return;
  recordClosedTabs(closed);
  toast(`탭 ${closed.length}개를 닫았습니다`, {
    timeout: 10000,
    action: {
      label: '다시 열기',
      title: '셸 화면 내용은 복원되지 않습니다',
      run: () => reopenClosedTabs(closed)
    }
  });
}

function renameWorkTab(item, label) {
  editInline(label, name => {
    if (item.task) renameTask(item.task, name);
    else if (item.panes) renameTab(item, name);
    else {
      item.name = name;
      if (item.workArea) renderWorkArea(item.workArea);
      onWorkspaceLayoutChanged?.();
    }
  });
}

function tabFolder(item) {
  return item.task?.cwd ?? item.activePane?.promptDirectory ?? item.activePane?.cwd ?? item.sourceFile?.root ?? item.diffEntry?.cwd ?? item.cwd;
}

function projectTabTile(item) {
  const cwd = tabFolder(item);
  if (!cwd || !window.hermitSidePanel) return null;
  const folder = item.task ? taskProjectFolder(item.task) : folderProject(cwd, gitHeadFor(cwd));
  const tile = window.hermitSidePanel.tile(projectKey(folder || cwd), '', 's');
  tile.title = projectNameOf(folder || cwd);
  return tile;
}

// 모든 탭 공통 우클릭 메뉴.
function showTabMenu(item, x, y) {
  const area = item.workArea;
  if (!area) return;
  if (window.hermitUi?.isNext() && window.hermitMenus) { showContextMenu(window.hermitMenus.tabEntries(item), x, y, tabLabel(item)); return; }
  const ordered = orderedAreaTabs(area);
  const folder = tabFolder(item);
  const pane = item.activePane;
  const runningAgent = pane ? (window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher) : null;
  const canHandoff = Boolean(item.task || (runningAgent && hermitAgents.isAgent(runningAgent)));
  const canSwitchChat = (runningAgent === 'claude' || runningAgent === 'codex') && typeof window.openAgentChatTab === 'function';
  const entries = [
    ...(canSwitchChat ? [['채팅 UI로 전환 (같은 세션)', () => window.openAgentChatTab({
      provider: runningAgent,
      cwd: folder,
      sessionId: item.task?.sessionId ?? item.task?.threadId ?? null,
      area
    })], null] : []),
    ['이름 변경', () => {
      const label = area.strip.querySelector('.work-tab[data-active] .work-tab-label');
      const row = [...area.strip.children].find(node => node.workspaceTab === item);
      renameWorkTab(item, row?.querySelector('.work-tab-label') ?? label);
    }],
    item.customName ? ['자동 제목 복원', () => {
      item.customName = '';
      renderWorkArea(area);
      window.scheduleTerminalList?.();
      onWorkspaceLayoutChanged?.();
    }] : null,
    item.task && pane?.exited ? ['에이전트 다시 열기', () => reopenTaskSession(item.task)] : null,
    // O6: 흐름 4개(이어받기·대기열·교차 검토·턴 기록)는 그 터미널의 메뉴에 둔다.
    ...(canHandoff ? [null, ...(window.hermitFlows?.items({ task: item.task ?? null, pane }) ?? []), null] : []),
    folder ? ['같은 폴더에서 새 터미널', () => newShellTab(folder, area)] : null,
    null,
    ['오른쪽으로 분할해 옮기기', () => moveWorkAreaTab(item, area.panel, 'right'), ordered.length < 2],
    ['아래로 분할해 옮기기', () => moveWorkAreaTab(item, area.panel, 'down'), ordered.length < 2],
    item.panes ? ['스크래치로 내리기', () => sendTabToScratch(item)] : null,
    null,
    ['닫기', () => closeWorkAreaItem(item)],
    ['다른 탭 닫기', () => closeWorkAreaItems(ordered.filter(other => other !== item)), ordered.length < 2],
    ['왼쪽 탭 닫기', () => closeWorkAreaItems(ordered.slice(0, ordered.indexOf(item))), ordered.indexOf(item) <= 0],
    ['오른쪽 탭 닫기', () => closeWorkAreaItems(ordered.slice(ordered.indexOf(item) + 1)), ordered.at(-1) === item],
    ['모두 닫기', () => closeWorkAreaItems(ordered), !ordered.length],
    null,
    folder ? ['폴더 경로 복사', async () => { await api.copy(folder); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }] : null,
    folder ? ['탐색기에서 열기', () => api.openInExplorer(folder)] : null
  ];
  showContextMenu(entries, x, y, tabLabel(item));
}

// 작업 영역의 터미널 탭을 스크래치로 내린다(설계 §3.4). 같은 PTY·스크롤백을 그대로 옮긴다(스크래치 머리줄의 '작업 영역으로'의 반대).
function sendTabToScratch(tab) {
  if (!tab?.panes || !tab.workArea) return false;
  removeWorkAreaTab(tab);
  tab.host.hidden = true;
  byId('terminals').append(tab.host);
  setDrawer(true);
  selectTab(tab, true);
  renderSidebar();
  window.scheduleTerminalList?.();
  return true;
}

// 공용 팝오버 메뉴: [이름, 동작, 비활성] 목록, null은 구분선(앞뒤가 비면 그리지 않는다). 화면 안에 맞춰 띄운다.
const contextMenu = document.createElement('div');
contextMenu.className = 'status-menu context-menu';
contextMenu.popover = 'auto';
contextMenu.setAttribute('role', 'menu');
document.body.append(contextMenu);

// T08: 화면에 띄우는 메뉴의 사용 가능 영역 = 창에서 아래 상태 표시줄을 뺀 곳. 메뉴는 이 안에 두고, 넘치면 안에서 스크롤한다.
function popoverBounds(margin = 4) {
  const status = document.getElementById('agent-usage');
  const statusTop = status && status.getClientRects().length ? status.getBoundingClientRect().top : innerHeight;
  return { left: margin, top: margin, right: innerWidth - margin, bottom: Math.min(innerHeight, statusTop) - margin };
}
// 점(x,y) 또는 앵커 사각형 기준으로 놓는다. 아래 공간이 모자라면 위로, 둘 다 모자라면 넓은 쪽에 최대 높이를 준다.
function placePopover(popover, { x, y, anchor = null, gap = 4 } = {}) {
  const area = popoverBounds();
  popover.style.maxHeight = '';
  const rect = popover.getBoundingClientRect();
  const top = anchor ? anchor.bottom + gap : y;
  const above = anchor ? anchor.top - gap : y;
  const below = area.bottom - top, up = above - area.top;
  let height = rect.height, place;
  if (height <= below) place = top;
  else if (height <= up) place = above - height;
  else {
    height = Math.max(80, Math.max(below, up));
    popover.style.maxHeight = height + 'px';
    popover.style.overflowY = 'auto';
    place = below >= up ? top : above - height;
  }
  popover.style.left = Math.max(area.left, Math.min(x ?? anchor?.left ?? 0, area.right - rect.width)) + 'px';
  popover.style.top = Math.max(area.top, Math.min(place, area.bottom - height)) + 'px';
}
window.hermitPopoverPlacement = { bounds: popoverBounds, place: placePopover };

// 메뉴 줄 만들기. 두 번째 칸이 배열이면 하위 메뉴다: 마우스를 올리거나 →·Enter로 열고 ←로 돌아온다.
// 하위 메뉴는 부모 팝오버 안에 두어, 부모를 닫으면 함께 닫히고 Esc는 맨 위 것부터 닫는다.
let submenuTimer = 0;
function openSubmenu(trigger, focus = false) {
  clearTimeout(submenuTimer);
  const menu = trigger.submenu;
  if (!menu.matches(':popover-open')) {
    menu.style.left = menu.style.top = '0px';
    menu.showPopover();
    const area = popoverBounds(), row = trigger.getBoundingClientRect(), box = menu.getBoundingClientRect();
    const left = row.right + box.width + 2 <= area.right ? row.right + 2 : Math.max(area.left, row.left - box.width - 2);
    menu.style.left = left + 'px';
    menu.style.top = Math.max(area.top, Math.min(row.top - 5, area.bottom - box.height)) + 'px';
    trigger.setAttribute('aria-expanded', 'true');
  }
  if (focus) menu.querySelector('button:not(:disabled)')?.focus();
}
function contextSubmenu(text, entries, disabled) {
  const trigger = button(text, () => openSubmenu(trigger, true));
  const menu = document.createElement('div');
  menu.className = 'status-menu context-menu context-submenu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', text);
  menu.append(...contextMenuNodes(entries));
  menu.addEventListener('toggle', event => { if (event.newState === 'closed') trigger.setAttribute('aria-expanded', 'false'); });
  trigger.submenu = menu;
  trigger.className = 'has-submenu';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.disabled = disabled || !entries.some(Boolean);
  const caret = document.createElement('span');
  caret.className = 'menu-caret';
  caret.setAttribute('aria-hidden', 'true');
  setPanelIcon(caret, 'chevron');
  trigger.append(caret);
  return [trigger, menu];
}
contextMenu.addEventListener('pointerover', event => {
  const row = event.target.closest('button');
  if (!row || row.closest('[popover]') !== contextMenu) { if (row) clearTimeout(submenuTimer); return; }
  clearTimeout(submenuTimer);
  submenuTimer = setTimeout(() => {
    if (!contextMenu.matches(':popover-open')) return;
    if (row.submenu && !row.disabled) return openSubmenu(row);
    contextMenu.querySelector('.context-submenu:popover-open')?.hidePopover();
  }, 120);
});
contextMenu.addEventListener('keydown', event => {
  const row = event.target;
  if (event.key === 'ArrowRight' && row.submenu) { event.preventDefault(); openSubmenu(row, true); }
  if (event.key === 'ArrowLeft') {
    const menu = row.closest('.context-submenu');
    if (!menu) return;
    event.preventDefault();
    menu.hidePopover();
    menu.previousElementSibling.focus();
  }
});

function contextMenuNodes(entries) {
  const nodes = [];
  for (const entry of entries) {
    if (entry === null) {
      if (nodes.length && nodes.at(-1).tagName !== 'HR') nodes.push(document.createElement('hr'));
      continue;
    }
    if (!entry) continue;
    const [text, action, disabled] = entry;
    if (Array.isArray(action)) { nodes.push(...contextSubmenu(text, action, disabled)); continue; }
    const item = button(text, () => { contextMenu.hidePopover(); return action(); });
    const keys = disabled?.hint ?? (disabled?.key ? window.hermitKeybindings?.keysFor(disabled.key) : '');
    if (keys) { const hint = document.createElement('kbd'); hint.textContent = keys; item.append(hint); }
    item.setAttribute('role', 'menuitem');
    // 세 번째 칸은 참/거짓 또는 { disabled }(에이전트 동작 표 메뉴). 객체를 그대로 참으로 읽으면 모든 항목이 꺼진다.
    item.disabled = disabled && typeof disabled === 'object' ? !!disabled.disabled : !!disabled;
    nodes.push(item);
  }
  while (nodes.at(-1)?.tagName === 'HR') nodes.pop();
  return nodes;
}

function showContextMenu(entries, x, y, label = '메뉴') {
  if (contextMenu.matches(':popover-open')) contextMenu.hidePopover();
  contextMenu.setAttribute('aria-label', label);
  contextMenu.replaceChildren(...contextMenuNodes(entries));
  contextMenu.style.left = '0px';
  contextMenu.style.top = '0px';
  contextMenu.showPopover();
  placePopover(contextMenu, { x, y });
  contextMenu.querySelector('button:not(:disabled)')?.focus();
}
// 열린 메뉴 팝오버 안에서는 ↑↓·Home·End로 항목을 옮겨 다닌다(입력칸이 있는 팔레트는 제외).
document.addEventListener('keydown', event => {
  const menu = event.target.closest?.('[popover]');
  if (menu?.matches('[role=menu], #panel-menu, .status-menu') && !event.target.matches('input, textarea, select')) menuKeys(menu, event);
});

// role=menu 팝오버의 방향키 이동.
function menuKeys(menu, event) {
  const items = [...menu.querySelectorAll('button:not(:disabled):not([hidden])')].filter(item => item.closest('[popover]') === menu);
  const index = items.indexOf(document.activeElement);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || !items.length) return;
  event.preventDefault();
  items[(next + items.length) % items.length].focus();
}

// 패널 메뉴(⋯): 위에 지금 터미널의 동작, 그 아래 분할·탭 검색·배치 프리셋·최대화·닫기·배치 저장.
function showWorkspacePanelMenu(panel, trigger) {
  const area = workArea(panel);
  if (window.hermitUi?.isNext() && window.hermitMenus) {
    const box = trigger.getBoundingClientRect();
    showContextMenu(window.hermitMenus.panelEntries(area, trigger), box.right - 220, box.bottom + 3, '패널 메뉴');
    return;
  }
  const pane = area.current?.panes ? area.current.activePane : null;
  const cwd = area.current?.activePane?.cwd ?? area.current?.cwd ?? area.current?.task?.cwd;
  const provider = area.current ? tabEffectiveLauncher(area.current) : '';
  const profiles = window.hermitProfiles?.list() ?? [];
  const entries = pane ? [...terminalMenuEntries(pane), null] : [];
  if (area.current?.isAgentChat) {
    const headerHidden = area.current.host?.querySelector('.chat-tab-header')?.hidden;
    entries.push([headerHidden ? '대화 정보 헤더 보기' : '대화 정보 헤더 숨기기', () => window.hermitAreaView?.toggleChatHeader?.(area.current)], null);
  } else if (pane && hermitAgents.isAgent(provider)) {
    entries.push(['요청 초안 복사…', () => window.hermitAreaView?.openDraftMenu?.(trigger)], null);
  }
  entries.push(
    ['작업 폴더 검색', () => { focusWorkspacePanel(panel); openReview('search'); }],
    ['오른쪽으로 분할 (Ctrl+Shift+D)', () => splitArea(area, 'right')],
    ['아래로 분할 (Ctrl+Shift+E)', () => splitArea(area, 'down')],
    ['열린 탭 검색 (Ctrl+Shift+A)', () => { focusWorkspacePanel(panel); openPalette('tabs'); }]);
  if (profiles.length > 1) {
    entries.push(null);
    for (const profile of profiles.slice(0, 8)) entries.push([profile.name + ' · 오른쪽에 열기', () => newSplitTerminal(panel, 'right', cwd, profile.id)]);
  }
  const tabCount = allWorkAreaTabs().length;
  entries.push(null,
    ...Object.entries(layoutPresets).map(([id, preset]) => ['배치: ' + preset.label, () => applyLayoutPreset(id), tabCount < 2]),
    [document.body.classList.contains('panel-maximized') && panel.dataset.maximized ? '패널 최대화 해제' : '이 패널 최대화', () => toggleMaximizedPanel(panel), leaves().length < 2],
    null,
    ['다단계 파이프라인 시작…', () => window.openOrchestration?.({ compose: true, cwd, area })],
    ['오케스트레이션 열기', () => window.openOrchestration?.({ area })],
    ['새 웹 미리보기 탭', () => openPreviewPanel(area)],
    null,
    ['이 패널의 탭 모두 닫기', () => closeWorkAreaItems(orderedAreaTabs(area)), !area.tabs.size],
    leaves().length > 1 ? ['모든 패널의 탭 모두 닫기', () => closeWorkAreaItems(leaves().flatMap(leaf => orderedAreaTabs(workArea(leaf))))] : null,
    null,
    ['현재 배치 저장', () => saveWorkspaceLayout()],
    ['저장된 배치 열기…', () => showWorkspaceLayouts()]);
  const rect = trigger.getBoundingClientRect();
  showContextMenu(entries, rect.right - 240, rect.bottom + 3, '패널 메뉴');
}

// 배치 프리셋(설계 §3.3): 열린 탭을 패널 순서대로 고르게 나눠 그 모양으로 다시 놓는다.
// 탭의 DOM(host)만 옮기므로 터미널·PTY는 그대로다(새로 열지 않는다). 탭이 칸보다 적으면 칸을 줄인다.
const layoutPresets = {
  columns: { label: '2열', slots: 2 },
  'focus-side': { label: '주 작업 + 보조 (65:35)', slots: 2, ratio: 65 },
  rows: { label: '2행', slots: 2 },
  three: { label: '3열', slots: 3 },
  grid: { label: '2×2', slots: 4 },
  grid6: { label: '3×2', slots: 6 },
  'main-side': { label: '왼쪽 큰 1 + 오른쪽 2', slots: 3 },
  'main-side3': { label: '왼쪽 큰 1 + 오른쪽 3', slots: 4 }
};
function allWorkAreaTabs() { return leaves().flatMap(leaf => leaf.workArea ? orderedAreaTabs(leaf.workArea) : []); }
// 칸이 프리셋보다 적으면(탭이 모자람) 같은 모양을 줄여서 쓴다. 비율은 balanceWorkspaceSplits가 고르게 맞춘다.
// grid·grid6: 위 줄을 먼저 채우고 아래 줄은 그 열 아래에 둔다(2×2에 탭 3개면 왼쪽 열만 위아래).
function presetTree(id, slots) {
  const join = (horizontal, a, b) => { const { split, divider } = createWorkspaceSplit(horizontal); split.append(a, divider, b); return split; };
  const line = (horizontal, items) => items.length === 1 ? items[0] : join(horizontal, items[0], line(horizontal, items.slice(1)));
  if (slots.length === 1) return slots[0];
  if (id === 'rows') return line(false, slots);
  if (slots.length === 2 || id === 'columns' || id === 'focus-side' || id === 'three') return line(true, slots);
  if (id === 'grid' || id === 'grid6') {
    const width = Math.ceil(slots.length / 2);
    const top = slots.slice(0, width);
    const bottom = slots.slice(width);
    return line(true, top.map((cell, index) => bottom[index] ? join(false, cell, bottom[index]) : cell));
  }
  return join(true, slots[0], line(false, slots.slice(1)));
}
// 탭 하나를 다른 패널로 옮긴다(DOM만, PTY는 그대로).
function moveTabToArea(tab, target) {
  if (tab.workArea === target) return;
  const from = tab.workArea;
  from.tabs.delete(tab);
  from.tabOrder = from.tabOrder.filter(item => item !== tab);
  if (from.recent) from.recent = from.recent.filter(item => item !== tab);
  if (from.current === tab) { from.current = null; from.actions.replaceChildren(); from.panel.terminalTab = null; }
  attachWorkAreaTab(tab, target, false);
}

// 배치 되돌리기(재분석 V2 "배치 Undo"): 프리셋을 적용하기 전의 분할 모양·비율·패널별 탭 순서·앞 탭·포커스 패널을 기억한다.
// 탭 객체를 그대로 기억하므로 되돌려도 터미널을 새로 열지 않는다. 그 사이 닫은 탭은 빼고, 새로 연 탭은 포커스 패널에 둔다.
let lastLayoutSnapshot = null;
function captureLayout() {
  const walk = node => node?.classList?.contains('workspace-split')
    ? { axis: node.dataset.axis, ratio: node.style.getPropertyValue('--panel-ratio'), resized: node.dataset.resized,
      first: walk(node.firstElementChild), last: walk(node.lastElementChild) }
    : node?.workArea ? { panel: node, tabs: orderedAreaTabs(node.workArea), current: node.workArea.current } : null;
  const root = walk(panelTree.firstElementChild);
  return root ? { root, focused: workAreaFor().panel, at: Date.now() } : null;
}
function restoreLayoutSnapshot(snapshot = lastLayoutSnapshot) {
  if (!snapshot?.root) return false;
  const open = new Set(allWorkAreaTabs());
  const panels = [];
  const collect = node => { if (!node) return; if (node.panel) panels.push(node); else { collect(node.first); collect(node.last); } };
  collect(snapshot.root);
  const placed = new Set();
  for (const node of panels) {
    const area = node.panel.workArea;
    for (const tab of node.tabs) if (open.has(tab)) { moveTabToArea(tab, area); placed.add(tab); }
  }
  const home = (panels.find(node => node.panel === snapshot.focused) ?? panels[0]).panel.workArea;
  for (const tab of open) if (!placed.has(tab)) moveTabToArea(tab, home);
  for (const node of panels) {
    const area = node.panel.workArea;
    area.tabOrder = [...node.tabs.filter(tab => area.tabs.has(tab)), ...area.tabOrder.filter(tab => !node.tabs.includes(tab))];
  }
  const build = node => {
    if (!node) return null;
    if (node.panel) return node.panel.workArea.tabs.size ? node.panel : null;
    const first = build(node.first);
    const last = build(node.last);
    if (!first || !last) return first ?? last;
    const { split, divider } = createWorkspaceSplit(node.axis === 'horizontal');
    split.append(first, divider, last);
    if (node.resized) split.dataset.resized = node.resized;
    if (node.ratio) setWorkspaceRatio(split, parseFloat(node.ratio));
    return split;
  };
  const tree = build(snapshot.root);
  if (!tree) return false;
  for (const leaf of leaves()) delete leaf.dataset.maximized;
  document.body.classList.remove('panel-maximized');
  panelTree.replaceChildren(tree);
  for (const node of panels) {
    const area = node.panel.workArea;
    if (!panelTree.contains(node.panel)) continue;
    const want = area.tabs.has(node.current) ? node.current : orderedAreaTabs(area)[0];
    if (want && area.current !== want) showWorkAreaTab(want, area);
    else renderWorkArea(area);
  }
  const focusPanel = panelTree.contains(snapshot.focused) ? snapshot.focused : panelTree.querySelector('.workspace-panel');
  if (focusPanel?.workArea?.current) activateWorkAreaTab(focusPanel.workArea.current); else focusWorkspacePanel(focusPanel);
  if (snapshot === lastLayoutSnapshot) lastLayoutSnapshot = null;
  window.hermitTerminalRenderer?.syncVisibility?.();
  scheduleFit();
  onWorkspaceLayoutChanged?.();
  return true;
}
window.undoLayout = () => {
  if (!lastLayoutSnapshot) { toast('되돌릴 배치가 없습니다.', { kind: 'info', timeout: 2500 }); return false; }
  return restoreLayoutSnapshot(lastLayoutSnapshot);
};

function applyLayoutPreset(id) {
  const preset = layoutPresets[id];
  const tabs = allWorkAreaTabs();
  if (!preset || !tabs.length) return false;
  const snapshot = captureLayout();
  const count = Math.min(preset.slots, tabs.length);
  const focusedTab = workAreaFor().current;
  const fronts = new Set(leaves().map(leaf => leaf.workArea?.current).filter(Boolean));
  // 칸: 있는 잎을 앞에서부터 다시 쓰고 모자라면 새로 만든다.
  const slots = leaves().slice(0, count);
  while (slots.length < count) { const leaf = document.createElement('section'); workArea(leaf); slots.push(leaf); }
  tabs.forEach((tab, index) => moveTabToArea(tab, slots[Math.floor(index * count / tabs.length)].workArea));
  for (const leaf of leaves()) delete leaf.dataset.maximized;
  document.body.classList.remove('panel-maximized');
  panelTree.replaceChildren(presetTree(id, slots));
  for (const leaf of slots) {
    const area = leaf.workArea;
    const ordered = orderedAreaTabs(area);
    const want = ordered.find(tab => fronts.has(tab)) ?? ordered[0];
    if (area.current && !area.tabs.has(area.current)) area.current = null;
    if (want && area.current !== want) showWorkAreaTab(want, area);
    else renderWorkArea(area);
  }
  balanceWorkspaceSplits();
  if (preset.ratio && panelTree.firstElementChild?.classList?.contains('workspace-split')) {
    panelTree.firstElementChild.dataset.resized = 'true';
    setWorkspaceRatio(panelTree.firstElementChild, preset.ratio);
  }
  if (window.hermitTerminalConfig?.get?.().autoCompactSplit) window.hermitTerminalConfig.applyAll();
  window.hermitZoomControl?.sync?.();
  const focusLeaf = focusedTab?.workArea?.panel ?? slots[0];
  if (focusedTab?.workArea) activateWorkAreaTab(focusedTab); else focusWorkspacePanel(focusLeaf);
  window.hermitTerminalRenderer?.syncVisibility?.();
  scheduleFit();
  onWorkspaceLayoutChanged?.();
  lastLayoutSnapshot = snapshot;
  toast('배치를 ' + preset.label + '(으)로 바꿨습니다.', { kind: 'info', timeout: 8000,
    action: snapshot ? { label: '되돌리기', run: () => window.undoLayout() } : undefined });
  return true;
}

// 한 패널만 크게 보기: 다른 잎과 구분선을 숨긴다. 다시 누르거나 다른 패널을 고르면 되돌린다.
function toggleMaximizedPanel(panel) {
  const on = !panel.dataset.maximized;
  for (const leaf of leaves()) delete leaf.dataset.maximized;
  if (on) panel.dataset.maximized = 'true';
  document.body.classList.toggle('panel-maximized', on);
  syncCornerPanelFlags();
  window.hermitPaneHead?.schedule(); // 패널 머리의 '되돌리기'가 바로 나타나고 사라지게
  scheduleFit();
}

function showWorkAreaTab(tab, area = tab?.workArea) {
  if (!area) return;
  // 이미 현재 탭이어도 숨김은 푼다(어떤 경로로든 현재 탭이 숨겨졌을 때 탭을 눌러 되살릴 수 있게).
  if (area.current === tab) { if (tab) tab.host.hidden = false; renderWorkArea(area); return; }
  // T07: 가려지는 탭 안에 입력 초점이 있으면 푼다(보이지 않는 터미널로 키가 가지 않게).
  if (area.current?.host.contains(document.activeElement)) document.activeElement.blur();
  if (area.current) area.current.host.hidden = true;
  area.actions.replaceChildren();
  area.current = tab;
  window.recordRecentTab?.(area, tab);
  const { panel } = area;
  panel.terminalTab = tab?.panes ? tab : null;
  panel.previewCwd = tab?.cwd ?? tab?.task?.cwd;
  if (tab) {
    tab.host.hidden = false;
    if (tab.panes) refreshPaneControls(tab);
    else area.actions.replaceChildren(...(tab.actions ?? []));
  }
  const buttons = [...area.strip.children];
  if (tab && buttons.length === stripTabs(area).length && buttons.some(el=>el.workspaceTab===tab) &&
      buttons.every(el=>area.tabs.has(el.workspaceTab))) {
    for (const el of buttons) {
      const selected = el.workspaceTab === tab;
      if (el.dataset.active === String(selected)) continue;
      el.dataset.active = String(selected);
      const button = el.querySelector('[role=tab]');
      button.setAttribute('aria-selected',String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    revealActiveWorkTab(area.strip);
  } else renderWorkArea(area);
  // 머리의 제목·상태·승인 대상이 탭과 같은 순간에 바뀐다(S17).
  window.hermitPaneHead?.sync(area);
  tab?.onShow?.();
  window.hermitWorkspaceContext?.sync(area);
  if (focusedPanel === panel && tab && !tab.panes) {
    active = null;
    syncSelectedTerminal();
    renderResults();
  }
  if (focusedPanel === panel) onWorkspacePanelFocus?.(true);
  window.hermitTerminalRenderer?.syncVisibility?.();
  scheduleFit();
  onWorkspaceLayoutChanged?.();
}

function attachWorkAreaTab(tab, area, activate = true) {
  tab.workArea = area;
  tab.workspacePanel = area.panel;
  area.tabs.add(tab);
  area.tabOrder = [...area.tabOrder.filter(item => item !== tab), tab];
  area.panel.append(tab.host);
  if (activate) showWorkAreaTab(tab, area);
  else { tab.host.hidden = true; renderWorkArea(area); }
  onWorkspaceLayoutChanged?.();
}

function removeWorkAreaTab(tab) {
  const area = tab.workArea;
  if (!area) return;
  area.tabs.delete(tab);
  area.tabOrder = area.tabOrder.filter(item => item !== tab);
  // 최근 탭 목록(Ctrl+Tab)에서도 뺀다. 남겨 두면 닫은 터미널(xterm·캔버스)이 GC되지 않는다.
  if (area.recent) area.recent = area.recent.filter(item => item !== tab);
  tab.workArea = tab.workspacePanel = null;
  tab.host.remove();
  if (!area.tabs.size && detachWorkspacePanel(area.panel)) {
    // 뗀 패널의 현재 탭도 비운다. 남겨 두면 closeTab이 닫은 탭을 '다음 탭'으로 다시 골라
    // (작업 영역이 없으니) 닫힌 아래 서랍으로 포커스가 가고 어느 패널에도 포커스 표시가 없었다.
    if (area.current === tab) area.current = null;
    onWorkspaceLayoutChanged?.();
    return;
  }
  if (area.current === tab) {
    area.current = null;
    area.actions.replaceChildren();
    area.panel.terminalTab = null;
    const next = (area.recent ?? []).find(item => area.tabs.has(item)) ?? area.tabOrder.at(-1);
    if (next) showWorkAreaTab(next, area);
    else renderWorkArea(area);
  } else renderWorkArea(area);
  onWorkspaceLayoutChanged?.();
}

function activateWorkAreaTab(tab, focus = true) {
  if (!tab?.workArea) return;
  if (focus) window.hermitControl?.close({ focus: false });
  if (tab.panes) selectTab(tab, focus);
  else {
    showWorkAreaTab(tab);
    active = null;
    syncSelectedTerminal();
    focusWorkspacePanel(tab.workArea.panel);
    if (focus) tab.focusEditor?.() ?? tab.host.querySelector('textarea,input')?.focus();
  }
}

function mountTerminalPanel(pane) {
  const leaf = document.createElement('section');
  attachWorkAreaTab(pane.tab, workArea(leaf));
  return leaf;
}

function moveWorkAreaTab(tab, target, direction, before) {
  if (direction && tab.workArea === target.workArea && target.workArea.tabs.size === 1) return;
  if (!direction && tab.workArea === target.workArea && before === undefined) return;
  if (!direction && tab.workArea === target.workArea && before === tab) return;
  const sameArea = !direction && tab.workArea === target.workArea;
  // 옮기는 탭이 그 잎의 마지막 탭이면 잎이 사라지므로, 같은 잎 옆으로 분할할 때는 대상이 남도록 먼저 붙인다.
  if (!sameArea && tab.workArea) removeWorkAreaTab(tab);
  if (direction) {
    const leaf = document.createElement('section');
    attachWorkAreaTab(tab, workArea(leaf));
    placeWorkspacePanel(leaf, panelTree.contains(target) ? target : leaves()[0], direction);
  } else if (!sameArea) attachWorkAreaTab(tab, workArea(target));
  if (before !== undefined && tab.workArea) {
    const order = tab.workArea.tabOrder.filter(item => item !== tab);
    const position = order.indexOf(before);
    order.splice(position === -1 ? order.length : position, 0, tab);
    tab.workArea.tabOrder = order;
    renderWorkArea(tab.workArea);
  }
  activateWorkAreaTab(tab);
  onWorkspaceLayoutChanged?.();
}

// 전용 드롭 프리뷰 오버레이 & 플로팅 고스트 칩(포커스 ::after 테두리와 충돌하지 않도록 별도 fixed 레이어 사용).
const paneDropOverlay = document.createElement('div');
paneDropOverlay.className = 'pane-drop-overlay';
paneDropOverlay.hidden = true;
const paneDropLabel = document.createElement('span');
paneDropLabel.className = 'pane-drop-label';
paneDropOverlay.append(paneDropLabel);
document.body.append(paneDropOverlay);

const tabDragGhost = document.createElement('div');
tabDragGhost.className = 'tab-drag-ghost';
tabDragGhost.hidden = true;
document.body.append(tabDragGhost);

function panelBodyRect(panel) {
  const rect = panel.getBoundingClientRect();
  const bar = panel.querySelector(':scope > .pane-tabbar');
  const barH = bar ? bar.getBoundingClientRect().height : 0;
  return { left: rect.left, top: rect.top + barH, width: rect.width, height: Math.max(0, rect.height - barH) };
}

function showDropOverlay(box) {
  if (!box) { paneDropOverlay.hidden = true; return; }
  paneDropOverlay.hidden = false;
  paneDropOverlay.dataset.kind = box.kind || 'split';
  paneDropOverlay.style.left = Math.round(box.left) + 'px';
  paneDropOverlay.style.top = Math.round(box.top) + 'px';
  paneDropOverlay.style.width = Math.round(box.width) + 'px';
  paneDropOverlay.style.height = Math.round(box.height) + 'px';
  paneDropLabel.textContent = box.label || '';
}

function resolveTabDrop(tab, next, { allowTabBar = true } = {}) {
  const node = document.elementFromPoint(next.clientX, next.clientY);
  if (allowTabBar) {
    const bar = node?.closest?.('.pane-tabbar');
    const barPanel = bar?.closest?.('#panel-tree .workspace-panel');
    if (bar && barPanel?.workArea) {
      const row = node.closest('.work-tab');
      if (row && row.workspaceTab) {
        const isLeft = next.clientX < row.getBoundingClientRect().left + row.offsetWidth / 2;
        const before = isLeft ? row.workspaceTab : row.nextElementSibling?.workspaceTab;
        return { kind: 'tabbar', target: barPanel, before: before ?? null, row, side: isLeft ? 'before' : 'after' };
      }
      return { kind: 'tabbar', target: barPanel, before: null, appendBar: bar };
    }
  }
  const target = node?.closest?.('#panel-tree .workspace-panel');
  if (!target?.workArea) return null;
  const samePanel = target === tab.workArea?.panel;
  const sourceTabCount = tab.workArea?.tabs?.size ?? 2;
  const bodyRect = panelBodyRect(target);
  const helper = window.hermitTabDrag;
  const zone = helper?.computePanelDropZone
    ? helper.computePanelDropZone(bodyRect, { x: next.clientX, y: next.clientY }, { samePanel, sourceTabCount })
    : (samePanel && sourceTabCount <= 1 ? { kind: 'blocked', reason: 'single-tab' } : { kind: 'split', direction: dropEdge(target, next) });
  if (!zone) return null;
  if (zone.kind === 'blocked') return { kind: 'blocked', reason: zone.reason, target };
  const overlay = helper?.overlayRectForDrop ? helper.overlayRectForDrop(bodyRect, zone) : null;
  if (zone.kind === 'merge') return { kind: 'merge', target, before: null, overlay };
  return { kind: 'split', target, direction: zone.direction, overlay };
}

// 탭(또는 왼쪽 Spaces 트리 터미널 행)을 끌어 같은 탭바 안에서 순서를 바꾸거나, 다른 패널에 병합하거나, 본문 4방향 가장자리에 놓아 분할한다.
function registerTabDragSource(element, getTab, { isSidebar = false } = {}) {
  let dragged = false;
  let dropRow = null;
  let dropBar = null;
  const clearVisuals = () => {
    paneDropOverlay.hidden = true;
    if (dropRow) { delete dropRow.dataset.dropSide; dropRow = null; }
    if (dropBar) { delete dropBar.dataset.dropAppend; dropBar = null; }
  };
  element.addEventListener('pointerdown', event => {
    dragged = false;
    if (event.button !== 0 || !event.isPrimary) return;
    if (event.target?.closest?.('.work-tab-close, .terminal-row-close, .terminal-row-more, .terminal-port-chip')) return;
    const tab = getTab();
    if (!tab?.workArea) return;
    const sourceRow = isSidebar ? element.closest('.terminal-row') : element.closest('.work-tab');
    let cancelled = false;
    const onEsc = keyEvent => {
      if (keyEvent.key !== 'Escape') return;
      cancelled = true;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      document.body.classList.remove('dragging-tab');
      tabDragGhost.hidden = true;
      if (sourceRow) delete sourceRow.dataset.dragging;
      clearVisuals();
    };
    window.addEventListener('keydown', onEsc, true);
    trackPointer(event, next => {
      if (cancelled) return;
      if (!dragged && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 7) return;
      if (!dragged) {
        dragged = true;
        document.body.classList.add('dragging-tab');
        if (sourceRow) sourceRow.dataset.dragging = 'true';
        tabDragGhost.hidden = false;
      }
      tabDragGhost.style.left = Math.min(window.innerWidth - 180, next.clientX + 14) + 'px';
      tabDragGhost.style.top = Math.min(window.innerHeight - 36, next.clientY + 12) + 'px';
      clearVisuals();
      const drop = resolveTabDrop(tab, next);
      if (drop?.kind === 'blocked') {
        tabDragGhost.textContent = tabLabel(tab) + ' · 탭 2개 이상일 때 분할';
        tabDragGhost.dataset.blocked = 'true';
        return;
      }
      delete tabDragGhost.dataset.blocked;
      tabDragGhost.textContent = tabLabel(tab) + (drop?.overlay?.label ? ' · ' + drop.overlay.label : '');
      if (drop?.overlay) {
        showDropOverlay(drop.overlay);
      } else if (drop?.row && drop.row !== sourceRow) {
        dropRow = drop.row;
        dropRow.dataset.dropSide = drop.side;
      } else if (drop?.appendBar && drop.target !== tab.workArea?.panel) {
        dropBar = drop.appendBar;
        dropBar.dataset.dropAppend = 'true';
      }
    }, next => {
      window.removeEventListener('keydown', onEsc, true);
      document.body.classList.remove('dragging-tab');
      tabDragGhost.hidden = true;
      delete tabDragGhost.dataset.blocked;
      if (sourceRow) delete sourceRow.dataset.dragging;
      clearVisuals();
      if (cancelled || !dragged || !next || !tab.workArea) return;
      const drop = resolveTabDrop(tab, next);
      if (!drop || drop.kind === 'blocked') return;
      if (drop.kind === 'split') moveWorkAreaTab(tab, drop.target, drop.direction, undefined);
      else if (drop.kind === 'merge') moveWorkAreaTab(tab, drop.target, undefined, null);
      else if (drop.kind === 'tabbar') moveWorkAreaTab(tab, drop.target, undefined, drop.before ?? null);
    });
  });
  element.addEventListener('click', event => {
    if (dragged && event.detail) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    dragged = false;
  }, true);
}

function registerWorkAreaDrag(element, tab) {
  registerTabDragSource(element, () => tab, { isSidebar: false });
}
window.registerSidebarTerminalDrag = (element, tab) => {
  if (!element || !tab) return;
  registerTabDragSource(element, () => tab, { isSidebar: true });
};

workArea(primaryPanel);

// anchor 옆에 새 터미널 잎을 연다. profileId를 주면 그 셸·에이전트 프로필로 연다.
async function newSplitTerminal(anchor, direction, folder, profileId) {
  const cwd = folder ?? anchor.terminalTab?.activePane?.cwd ?? workFolder() ?? await api.home();
  if (!panelTree.contains(anchor)) anchor = workAreaFor().panel;
  const pane = await openProfileTerminal(cwd, profileId, null, false);
  if (!pane || !panes.has(pane.id)) return;
  placeWorkspacePanel(mountTerminalPanel(pane), panelTree.contains(anchor) ? anchor : leaves()[0], direction);
  selectTab(pane.tab, true);
  return pane;
}

// 꾸미기 분석 C3: 맨 위 바의 분할 단추 둘은 뺐다. 분할은 패널 도구의 '분할'(그 패널 기준), 탭 줄 ⋯ 메뉴, Ctrl+Shift+D·E로 한다.
focusWorkspacePanel(primaryPanel);
syncCornerPanelFlags();
window.addEventListener('resize', () => { syncCornerPanelFlags(); scheduleFit(); });
