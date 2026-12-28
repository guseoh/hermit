// 왼쪽 목록을 다시 그리는 순서와 프로젝트 꾸미기. 그리기는 renderer/views/side-panel.mjs가 한다. (3/10)
// 프로젝트 수: 열린 터미널의 프로젝트와 등록한 프로젝트. 왼쪽 목록과 시작 화면이 같은 수를 보인다.
function countProjects(items = terminalItems()) {
  return new Set([
    ...items.map(item => projectKey(item.projectFolder || item.project || '')),
    ...[...projectFolders].filter(f => !removedProjects.has(projectKey(f))).map(f => projectKey(f))
  ].filter(Boolean)).size;
}

function tasksSidebar() {
  scheduleTrayState();
  window.hermitControl?.schedule();
  const model = window.hermitTerminalModel;
  if (!model || !window.hermitSidePanel) return refreshTabGlyphs();
  window.__hermitFixedOrder ??= model.createFixedOrder();
  const all = window.__hermitFixedOrder(terminalItems());
  window.hermitInbox?.syncFromItems?.(all, { complete: true });
  captureSplitSnapshot();
  renderSpaceRunBar();
  window.hermitSidePanel.render(all);
  // 목록에서 이번에 정한 중복 번호를 같은 갱신에서 탭에도 쓴다.
  refreshTabGlyphs();
  publishTerminalStates(all, model);
}

// 목록을 그린 뒤 같은 상태를 읽는 다른 자리들.
function publishTerminalStates(all, model) {
  // §3.4: 대기 상태가 하나라도 있으면 진행 링 대비를 낮춰 대기 우선순위를 지킨다.
  document.documentElement.dataset.hasWaiting = String(all.some(item => item.state === 'waiting'));
  const termAll = all.filter(item => !item.isChat);
  pushStatusSnapshot(model.sortTerminals(model.filterTerminals(termAll, model.listPrefs.get())));
  // 오른쪽 머리줄·컴포저 큐·패널 머리도 같은 상태를 본다.
  window.hermitReviewHeader?.schedule();
  window.hermitComposerDock?.onStateChange?.();
  window.hermitPaneHead?.schedule?.();
}

function openSpaceCustomizer(key, name) {
  const spaceApi = window.hermitSpaceMeta;
  if (!spaceApi) return;
  const pack = window.hermitIconPack?.getPack?.() ?? 'sharp-svg';
  const content = toolDialog('Space 꾸미기 · ' + name);
  const iconGrid = document.createElement('div');
  iconGrid.className = 'space-picker-grid';
  const renderIcons = () => {
    const current = spaceApi.get(key)?.icon || 'folder';
    iconGrid.replaceChildren(...spaceApi.spaceIcons.map(entry => {
      const btn = button('', () => { spaceApi.set(key, { icon: entry.id }); renderIcons(); tasksSidebar(); });
      if (pack === 'sharp-svg') setPanelIconSvg(btn, entry.svg || 'folder');
      else btn.textContent = pack === 'ascii' ? entry.ascii : entry.glyph;
      btn.className = 'space-picker-cell';
      btn.title = entry.label;
      btn.setAttribute('aria-pressed', String(current === entry.id));
      return btn;
    }));
  };
  const colorRow = document.createElement('div');
  colorRow.className = 'space-color-row';
  const renderColors = () => {
    const current = spaceApi.get(key)?.color || '';
    colorRow.replaceChildren(...spaceApi.spaceColors.map(hex => {
      const btn = button(hex ? '' : '×', () => { spaceApi.set(key, { color: hex }); renderColors(); tasksSidebar(); });
      btn.className = 'space-color-dot';
      btn.title = hex || '기본 색';
      if (hex) btn.style.background = hex;
      btn.setAttribute('aria-pressed', String(current === hex));
      return btn;
    }));
  };
  renderIcons();
  renderColors();
  const h1 = document.createElement('p');
  h1.className = 'tool-muted';
  h1.textContent = '아이콘';
  const h2 = document.createElement('p');
  h2.className = 'tool-muted';
  h2.textContent = '배지 색상';
  content.append(h1, iconGrid, h2, colorRow);
}

// 왼쪽 패널을 펼침 → 좁은 띠 → 접힘으로 돌린다(접두 키 b).
function cycleSidebarRail() {
  const panel = byId('workspaces-panel');
  const collapsed = panel.dataset.collapsed === 'true';
  const compact = document.body.classList.contains('compact-workspaces-panel');
  if (!collapsed && !compact) {
    document.body.classList.add('compact-workspaces-panel');
    window.hermitSpaceMeta?.setMode({ rail: 'compact' });
    fitSidebars();
  } else if (compact) {
    document.body.classList.remove('compact-workspaces-panel');
    toggleSidebar('workspaces-panel', true);
    window.hermitSpaceMeta?.setMode({ rail: 'hidden' });
  } else {
    document.body.classList.remove('compact-workspaces-panel');
    toggleSidebar('workspaces-panel', false);
    window.hermitSpaceMeta?.setMode({ rail: 'expanded' });
  }
}
window.cycleSidebarRail = cycleSidebarRail;
window.scheduleTerminalList = () => scheduleSidebarRuns();
// 앱 밖 `hermit status`(main/status-pipe.cjs)가 읽을 목록: 왼쪽 목록과 같은 항목·순서(목록 설정의 거르기까지, 검색·프로젝트 거르기는 빼고).
