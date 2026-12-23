// 왼쪽 터미널 목록의 줄과 보기. 항목은 session-items.js가 읽는다. (3/11)
const terminalGlyphs = { waiting: '?', failed: '✗', done: '✓', working: '◐', running: '●', idle: '·' };
let terminalView = 'terminals';
let projectFilter = '';
let lastTerminalOrder = null;
let projectSectionOpen = localStorage.getItem('hermit-project-section') !== 'closed';

let singleProjectView = false;
function terminalRow(item) {
  const model = window.hermitTerminalModel;
  const glyphs = window.hermitGlyphs;
  if (window.hermitSidebarRow?.renderTerminalRow) {
    const panelIndex = item.tab?.workArea ? currentSplitSnapshot.panels.indexOf(item.tab.workArea.panel) : -1;
    const tabVisible = Boolean(item.tab?.workArea && item.tab.workArea.current === item.tab);
    return window.hermitSidebarRow.renderTerminalRow(item, {
      model,
      glyphs,
      terminalGlyphs,
      singleProjectView,
      isCurrent: Boolean(item.pane && currentPane() === item.pane),
      leavesCount: currentSplitSnapshot.panels.length,
      panelRects: currentSplitSnapshot.rects,
      panelIndex,
      tabVisible,
      gitHeadFor,
      onSelect: () => goToTerminal(item),
      onClose: () => {
        if (item.task) requestCloseTask(item.task);
        else if (item.tab) closeTab(item.tab);
      },
      onMore: (moreEl, labelEl) => {
        const rect = moreEl.getBoundingClientRect();
        showTerminalMenu(item, rect.right - 180, rect.bottom + 2, labelEl);
      },
      onContextMenu: (event, labelEl) => showTerminalMenu(item, event.clientX, event.clientY, labelEl),
      onOpenPort: (pane, entry) => window.hermitPortBanner?.openPreview?.(pane, entry),
      onPeek: anchor => window.hermitPeek?.open(item, anchor)
    });
  }
  const fallback = document.createElement('div');
  fallback.className = 'terminal-row';
  fallback.dataset.terminalRow = item.id;
  return fallback;
}

// 줄 메뉴: 이동·이름·이어받기·경로·닫기. 작업이 붙은 터미널은 작업 메뉴(고정·태그·채팅·PR 등)를 함께 보인다.
function showTerminalMenu(item, x, y, labelElement) {
  if (window.hermitUi?.isNext() && window.hermitMenus) { showContextMenu(window.hermitMenus.rowEntries(item, labelElement), x, y, item.name || '터미널'); return; }
  const { pane, tab, task } = item;
  const close = () => task ? requestCloseTask(task) : closeTab(tab);
  const own = [
    ['이 터미널로 이동', () => goToTerminal(item)],
    ['이름 바꾸기', () => editInline(labelElement, name => task ? renameTask(task, name) : renameTab(tab, name))],
    ...(pane && !task ? [null, ...flowMenuItems({ pane }), null] : []),
    // D3: 이 패인(에이전트 실행)의 세션 기준점 이후 변경을 검토 패널에서 본다.
    pane && window.hermitReviewScope?.showRun ? ['이 실행의 변경 보기', () => window.hermitReviewScope.showRun(pane, task)] : null,
    item.cwd ? ['폴더 경로 복사', async () => { await api.copy(item.cwd); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }] : null,
    null,
    ['터미널 닫기', close]
  ];
  const taskItems = task ? (window.hermitTaskMeta?.taskMenuItems(task) ?? []) : [];
  const runItem = own.find(entry => entry?.[0] === '이 실행의 변경 보기');
  showContextMenu(task ? [own[0], own[1], ...(runItem ? [runItem] : []), null, ...taskItems] : own, x, y, item.name || window.hermitTerminalModel?.agentLabel(item.agent) || '터미널');
}

function renderProjects(items) {
  const host = byId('project-rows');
  const model = window.hermitTerminalModel;
  const spaceApi = window.hermitSpaceMeta;
  const summary = new Map(model.projectSummary(items).map(entry => [projectKey(entry.folder || entry.project), entry]));
  // 등록한 프로젝트는 터미널이 없어도 보인다(폴더에서 터미널 열기·메뉴).
  for (const folder of projectFolders) {
    const key = projectKey(folder);
    if (removedProjects.has(key)) continue;
    if (!summary.has(key)) summary.set(key, { project: projectNameOf(folder), folder, total: 0, counts: {} });
  }
  host.replaceChildren();
  // 같은 이름의 저장소가 여럿이면 상위 폴더로 구분해 보인다. 상단 고정(pinned)된 Space를 먼저 배치한다.
  const shown = [...summary].filter(([, entry]) => entry.folder)
    .sort(([ka], [kb]) => Number(Boolean(spaceApi?.get?.(kb)?.pinned)) - Number(Boolean(spaceApi?.get?.(ka)?.pinned)));
  const labels = model.projectLabels(shown.map(([, entry]) => entry));
  for (const [index, [key, entry]] of shown.entries()) {
    const custom = spaceApi?.get?.(key);
    const head = gitHeadFor(entry.folder);
    const topState = model.stateOrder.find(state => entry.counts[state]) ?? 'idle';
    const row = document.createElement('div');
    row.className = 'project-row';
    row.dataset.projectKey = key;
    row.dataset.state = topState;
    row.dataset.active = String(projectFilter === key);
    if (custom?.pinned) row.dataset.pinned = 'true';
    const main = button('', () => {
      projectFilter = projectFilter === key ? '' : key;
      tasksSidebar();
    });
    main.className = 'project-row-main';
    main.title = entry.folder + (head?.branch ? '\n브랜치: ' + head.branch : '') +
      (projectFilter === key ? '\n다시 누르면 거르기를 풉니다.' : '\n누르면 이 프로젝트의 터미널만 보입니다.');
    main.setAttribute('aria-pressed', String(projectFilter === key));

    const topLine = document.createElement('span');
    topLine.className = 'project-row-top';
    const dot = document.createElement('span');
    dot.className = 'space-status-dot';
    dot.dataset.state = topState;
    if (custom?.color) dot.style.setProperty('--space-dot-color', custom.color);
    const name = document.createElement('span');
    name.className = 'project-row-name';
    name.textContent = labels[index];
    const counts = document.createElement('span');
    counts.className = 'project-row-counts';
    counts.textContent = model.stateOrder.filter(state => entry.counts[state])
      .map(state => terminalGlyphs[state] + ' ' + entry.counts[state]).join(' · ');
    topLine.append(dot, name, counts);

    const subLine = document.createElement('span');
    subLine.className = 'project-row-branch';
    subLine.textContent = head?.branch || (entry.total ? '세션 ' + entry.total : '');
    main.append(topLine, subLine);

    const spawn = button('', () => newShellTab(entry.folder, workAreaFor()));
    spawn.className = 'icon-button project-row-spawn';
    spawn.title = spawn.ariaLabel = entry.project + '에서 새 터미널 열기';
    setPanelIcon(spawn, 'plus');

    const more = button('', () => {
      const rect = more.getBoundingClientRect();
      showProjectMenu(key, entry.folder, entry.project, rect.right - 200, rect.bottom + 2);
    });
    more.className = 'icon-button project-row-more';
    more.title = more.ariaLabel = entry.project + ' 메뉴';
    setPanelIcon(more, 'more');
    row.oncontextmenu = event => { event.preventDefault(); showProjectMenu(key, entry.folder, entry.project, event.clientX, event.clientY); };
    row.append(main, spawn, more);
    host.append(row);
  }
  byId('project-section').hidden = !host.children.length;
  byId('project-section').dataset.open = String(projectSectionOpen);
  byId('project-section-toggle').setAttribute('aria-expanded', String(projectSectionOpen));
  host.hidden = !projectSectionOpen;
  renderSpaceRunBar(shown);
}

// Phase C: 활성 프로젝트에 저장된 실행 프로필이 있으면 Spaces 아래 1클릭 실행 칩(▶ test 등) 표시.
function renderSpaceRunBar(shown) {
  const bar = byId('space-run-bar');
  if (!bar || typeof loadToolSettings !== 'function' || typeof runProfilesKey === 'undefined') return;
  const activeCwd = currentPane()?.promptDirectory || currentPane()?.cwd || shown[0]?.[1]?.folder || '';
  const key = activeCwd && typeof terminalFolderKey === 'function' ? terminalFolderKey(activeCwd) : '';
  const profiles = (key ? loadToolSettings(runProfilesKey)[key] : null) ?? [];
  if (!profiles.length || (!projectSectionOpen && !window.hermitUi?.isNext())) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }
  bar.hidden = false;
  bar.replaceChildren(...profiles.slice(0, 6).map(prof => {
    const chip = button('▶ ' + prof.name, async () => {
      const target = currentPane();
      if (target?.running && !window.hermitTerminalConfig?.isAgentTerminal?.(target)) {
        await api.input(target.id, prof.command + '\r').catch(report);
        target.terminal?.focus?.();
      } else {
        const pane = await newShellTab(activeCwd, workAreaFor());
        if (pane?.running) setTimeout(() => api.input(pane.id, prof.command + '\r').catch(() => {}), 500);
      }
    });
    chip.className = 'space-run-chip';
    chip.title = prof.command + '\n클릭해 즉시 실행';
    return chip;
  }));
}

// 기록: 닫은 작업(고정·아카이브·태그 필터는 task-manager.mjs가 #history-panel에 붙인다).
function renderHistory() {
  const list = byId('history-list');
  const query = byId('project-search').value.trim().toLowerCase();
  list.replaceChildren();
  const closed = tasks.filter(task => closedTasks.has(task.id))
    .filter(task => (task.name + ' ' + agentName(task) + ' ' + taskProjectFolder(task) + ' ' + (task.worktree?.branch ?? '')).toLowerCase().includes(query))
    .sort((a, b) => (b.closedAt ?? b.activeAt ?? b.createdAt ?? 0) - (a.closedAt ?? a.activeAt ?? a.createdAt ?? 0));
  for (const task of closed) {
    const row = document.createElement('div');
    row.className = 'terminal-row history-row';
    row.dataset.taskRow = task.id;
    row.dataset.dormant = 'true';
    // 다시 열면 터미널 목록으로 돌아간다(연 터미널이 거기 보인다).
    const main = button('', () => { terminalView = 'terminals'; chooseTask(task); });
    main.className = 'terminal-row-main';
    main.title = task.name + ' 다시 열기 · ' + task.cwd;
    const agent = document.createElement('span');
    agent.className = 'terminal-agent';
    agent.textContent = task.name;
    const age = document.createElement('span');
    age.className = 'terminal-age';
    age.textContent = timeAgo(task.closedAt ?? task.activeAt ?? task.createdAt);
    age.title = '닫은 시각';
    const line = document.createElement('span');
    line.className = 'terminal-row-line';
    const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(task.provider, { size: 18 }) : agentMark(task.provider);
    line.append(tile, agent, age);
    const meta = document.createElement('span');
    meta.className = 'terminal-row-meta';
    meta.textContent = [projectNameOf(taskProjectFolder(task)), task.worktree?.branch, agentShortName(task.provider)].filter(Boolean).join(' · ');
    main.append(line, meta);
    const more = button('', () => {
      const rect = more.getBoundingClientRect();
      showContextMenu(window.hermitTaskMeta?.taskMenuItems(task) ?? [['다시 열기', () => chooseTask(task)]], rect.right - 180, rect.bottom + 2, task.name);
    });
    more.className = 'icon-button terminal-row-more';
    more.title = more.ariaLabel = task.name + ' 더 보기';
    setPanelIcon(more, 'more');
    row.append(main, more);
    list.append(row);
  }
  if (!closed.length) {
    const empty = document.createElement('p');
    empty.className = 'empty sidebar-empty';
    empty.textContent = query ? '“' + query + '”와 맞는 닫은 작업이 없습니다.' : '닫은 작업이 없습니다. 작업이 붙은 터미널을 닫으면 여기에 남고, 다시 열면 같은 대화로 이어 갑니다.';
    list.append(empty);
  }
  window.decorateTaskList?.();
}

// 상태 거르기(UI-L03). 앱을 다시 켜도 고른 것을 지킨다.
const terminalStateFilterKey = 'hermit-terminal-state-filter-v1';
// 모델 모듈은 이 스크립트 뒤에 읽히므로 값 확인은 그릴 때 한다.
let terminalStateFilter = localStorage.getItem(terminalStateFilterKey) || 'all';
function setTerminalStateFilter(id) {
  terminalStateFilter = window.hermitTerminalModel?.normalizeStateFilter(id) ?? 'all';
  localStorage.setItem(terminalStateFilterKey, terminalStateFilter);
  tasksSidebar();
}
function renderStateFilter(counts, items = []) {
  const host = byId('terminal-state-filter');
  const model = window.hermitTerminalModel;
  if (!host || !model) return;
  terminalStateFilter = model.normalizeStateFilter(terminalStateFilter);
  if (window.hermitSidebarChips?.render) {
    window.hermitSidebarChips.render({
      host,
      items,
      activeFilter: terminalStateFilter,
      onSelect: id => setTerminalStateFilter(id)
    });
    return;
  }
  if (!host.children.length) {
    for (const filter of model.stateFilters) {
      const chip = button('', () => setTerminalStateFilter(terminalStateFilter === filter.id && filter.id !== 'all' ? 'all' : filter.id));
      chip.className = 'state-chip';
      chip.dataset.filter = filter.id;
      const name = document.createElement('span');
      name.textContent = filter.label;
      const count = document.createElement('span');
      count.className = 'state-chip-count';
      chip.append(name, count);
      host.append(chip);
    }
    const next = button('', () => focusNextAttention(1));
    next.className = 'icon-button state-next';
    setPanelIcon(next, 'arrow-down');
    host.append(next);
  }
  for (const chip of host.querySelectorAll('.state-chip')) {
    const id = chip.dataset.filter;
    const label = model.stateFilters.find(filter => filter.id === id)?.label ?? id;
    chip.setAttribute('aria-pressed', String(id === terminalStateFilter));
    chip.querySelector('.state-chip-count').textContent = counts[id] ? String(counts[id]) : '';
    chip.dataset.empty = String(!counts[id]);
    chip.title = label + ' 터미널 ' + (counts[id] ?? 0) + '개' + (id === 'attention' ? ' (입력 대기·실패·확인하지 않은 완료)' : '');
    chip.setAttribute('aria-label', chip.title);
  }
  const next = host.querySelector('.state-next');
  const keys = window.hermitKeybindings?.keysFor?.('terminal.nextAttention');
  next.title = next.ariaLabel = '다음 실패·입력 대기 터미널로' + (keys ? ' (' + keys + ')' : '');
  next.disabled = !counts.attention;
}

// 목록 부분 갱신(UI-L01): 줄(터미널·파이프라인 묶음)마다 새로 만든 것과 화면에 있는 것이 같으면 화면의 것을 그대로 둔다.
// 바뀐 줄만 갈아 끼우고 순서가 다른 줄만 옮기므로, 포커스·스크롤·호버가 갱신 때마다 흔들리지 않는다.
const sidebarStats = window.hermitSidebarStats = { renders: 0, built: 0, reused: 0 };
let virtualLastNodes = null;
function sidebarRowKey(node) {
  return node.dataset?.vspacer ? 'vspacer:' + node.dataset.vspacer
    : node.dataset?.terminalRow ? 'row:' + node.dataset.terminalRow
      : node.dataset?.spaceHead ? 'space:' + node.dataset.spaceHead
        : node.dataset?.pipelineGroup ? 'group:' + node.dataset.pipelineGroup
          : node.dataset?.key ? 'key:' + node.dataset.key
            : 'node:' + node.className;
}
function applySidebarWindow(host, nodes) {
  const vlist = window.hermitVirtualList;
  let renderNodes = nodes;
  if (vlist && nodes.length > vlist.VIRTUAL_THRESHOLD) {
    virtualLastNodes = nodes;
    if (!host.dataset.vscrollBound) {
      host.dataset.vscrollBound = 'true';
      host.addEventListener('scroll', () => {
        if (virtualLastNodes && virtualLastNodes.length > vlist.VIRTUAL_THRESHOLD) {
          applySidebarWindow(host, virtualLastNodes);
        }
      }, { passive: true });
    }
    const focused = document.activeElement?.closest?.('#terminal-rows > *');
    const pinnedKey = focused ? sidebarRowKey(focused) : null;
    const win = vlist.computeVirtualWindow({
      items: nodes,
      scrollTop: host.scrollTop || 0,
      viewportHeight: host.clientHeight || 600,
      getKey: n => sidebarRowKey(n),
      getHeight: n => n.classList?.contains('space-group-head') ? 64 : (host.dataset.oneLine === 'true' ? 34 : 58),
      pinnedKey
    });
    if (win.virtualized) {
      renderNodes = [];
      if (win.topSpacer > 0) {
        const top = document.createElement('div');
        top.dataset.vspacer = 'top';
        top.style.height = win.topSpacer + 'px';
        top.setAttribute('aria-hidden', 'true');
        renderNodes.push(top);
      }
      for (const idx of win.visibleIndices) renderNodes.push(nodes[idx]);
      if (win.bottomSpacer > 0) {
        const bot = document.createElement('div');
        bot.dataset.vspacer = 'bottom';
        bot.style.height = win.bottomSpacer + 'px';
        bot.setAttribute('aria-hidden', 'true');
        renderNodes.push(bot);
      }
      sidebarStats.virtualized = true;
      sidebarStats.renderedRows = win.visibleIndices.length;
      sidebarStats.totalRows = nodes.length;
    }
  } else {
    virtualLastNodes = null;
    sidebarStats.virtualized = false;
    sidebarStats.renderedRows = nodes.length;
    sidebarStats.totalRows = nodes.length;
  }
  const previous = new Map([...host.children].map(child => [sidebarRowKey(child), child]));
  const next = renderNodes.map(node => {
    const old = previous.get(sidebarRowKey(node));
    if (old && old.isEqualNode(node)) { sidebarStats.reused++; return old; }
    sidebarStats.built++;
    return node;
  });
  next.forEach((node, index) => { if (host.children[index] !== node) host.insertBefore(node, host.children[index] ?? null); });
  while (host.children.length > next.length) host.lastElementChild.remove();
}
function syncSidebarRows(host, nodes) {
  sidebarStats.renders++;
  applySidebarWindow(host, nodes);
}

// 목록 키보드 이동(UI-L05): 위·아래·Home·End로 줄 사이를 옮기고 Enter·Space로 연다(줄은 단추다).
byId('terminal-rows').addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey) return;
  const rows = [...byId('terminal-rows').querySelectorAll('.terminal-row-main')].filter(node => node.offsetParent);
  if (!rows.length) return;
  const at = rows.indexOf(document.activeElement);
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
    : Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
  event.preventDefault();
  rows[target].focus();
  rows[target].scrollIntoView({ block: 'nearest' });
});

// 다음 실패·입력 대기 터미널로(분할·탭 어디에 있든). 상태 거르기와 검색은 보지 않는다(가려진 터미널도 찾는다).
function focusNextAttention(direction = 1) {
  const model = window.hermitTerminalModel;
  if (!model) return null;
  const items = model.sortTerminals(model.filterTerminals(terminalItems(), model.listPrefs.get()));
  const current = currentPane();
  const target = model.nextAttention(items, current?.id ?? null, direction);
  if (!target) { toast('실패하거나 입력을 기다리는 터미널이 없습니다.', { kind: 'info', timeout: 2500 }); return null; }
  goToTerminal(target);
  return target.id;
}
window.focusNextAttention = focusNextAttention;

// 읽음 동기화: 터미널을 실제로 보면(패널 선택·탭 전환·창 포커스) 목록·탭 기호·현황판·상태바가 같은 순간에 '봄'으로 바뀐다.
// 예전에는 목록에서 고를 때만 작업·실행 기록의 '확인하지 않은 완료'를 지웠다.
window.hermitSeePane = pane => {
  if (!pane || document.hidden) return;
  if (pane.tab?.task) markTaskSeen(pane.tab.task);
  if (pane.runId && liveRuns.get(pane.runId)?.unseen) seeRun(pane.runId);
};

let sessionView = 'projects';
let showHiddenIdleShells = false;
let openEmptyProjectKey = null;
let attentionExpanded = false;
let attentionShowAll = false;
let dormantProjectsOpen = localStorage.getItem('hermit-dormant-projects-open') === '1';
const sessionViews = new Map();
function switchSessionView(nextView) {
  const search = byId('project-search');
  const host = byId('terminal-rows');
  sessionViews.set(sessionView, {
    query: search.value,
    top: host.scrollTop,
    projectFilter,
    stateFilter: terminalStateFilter,
    folds: new Set(foldedProjects),
    showHiddenIdleShells,
    openEmptyProjectKey
  });
  sessionView = nextView;
  const saved = sessionViews.get(sessionView);
  foldedProjects = saved?.folds ? new Set(saved.folds) : new Set();
  search.value = saved?.query ?? '';
  projectFilter = saved?.projectFilter ?? '';
  terminalStateFilter = saved?.stateFilter ?? 'all';
  showHiddenIdleShells = Boolean(saved?.showHiddenIdleShells);
  openEmptyProjectKey = saved?.openEmptyProjectKey ?? null;
  for (const btn of byId('session-views')?.children ?? []) {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === sessionView));
  }
  const scopeBtn = byId('sidebar-scope-toggle');
  if (scopeBtn) {
    const agentsOnly = sessionView === 'agents';
    scopeBtn.setAttribute('aria-pressed', String(agentsOnly));
    scopeBtn.title = agentsOnly ? '전체 프로젝트 보기로 돌아가기' : '에이전트 세션만 보기';
  }
  tasksSidebar();
  host.scrollTop = saved?.top ?? 0;
}
for (const control of byId('session-views')?.children ?? []) {
  control.onclick = () => switchSessionView(control.dataset.view);
}
const scopeToggleBtn = byId('sidebar-scope-toggle');
if (scopeToggleBtn) {
  scopeToggleBtn.onclick = () => switchSessionView(sessionView === 'agents' ? 'projects' : 'agents');
}

