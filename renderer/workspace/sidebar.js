// 왼쪽 목록 그리기: 통합 '확인이 필요한 작업' 띠, 프로젝트 묶음, 좁은 막대, 꾸미기. (3/10)
function updateAttentionBanner(all) {
  const host = byId('terminal-view');
  if (!host) return;
  let box = byId('sidebar-attention-box');
  if (!box) {
    box = document.createElement('section');
    box.id = 'sidebar-attention-box';
    box.className = 'sidebar-attention-box';
    box.setAttribute('aria-label', '확인이 필요한 작업');
    byId('session-views')?.after(box);
  }
  const dagRuns = window.hermitDag?.runs?.() ?? [];
  const summary = window.hermitSidebarModel?.collectNeedsYouItems
    ? window.hermitSidebarModel.collectNeedsYouItems(all, dagRuns)
    : { total: 0, waitingCount: 0, blockedCount: 0, failedCount: 0, summaryText: '', items: [] };

  if (!summary.total) {
    attentionShowAll = false;
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  box.dataset.tone = (summary.waitingCount + summary.blockedCount) > 0 ? 'waiting' : 'failed';

  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'sidebar-attention-head';
  head.setAttribute('aria-expanded', String(attentionExpanded));
  head.title = '클릭해서 확인이 필요한 작업 펼치기 · 접기';
  const headIcon = document.createElement('span');
  headIcon.className = 'sidebar-attention-ico';
  headIcon.setAttribute('aria-hidden', 'true');
  window.setPanelIconSvg?.(headIcon, (summary.waitingCount + summary.blockedCount) > 0 ? 'shield-alert' : 'alert');
  const headText = document.createElement('span');
  headText.className = 'sidebar-attention-title';
  headText.textContent = summary.summaryText;
  const caret = document.createElement('span');
  caret.className = 'sidebar-attention-caret';
  caret.setAttribute('aria-hidden', 'true');
  window.setPanelIconSvg?.(caret, 'chevron');
  head.append(headIcon, headText, caret);
  head.onclick = () => {
    attentionExpanded = !attentionExpanded;
    if (!attentionExpanded) attentionShowAll = false;
    updateAttentionBanner(all);
  };

  const row = document.createElement('div');
  row.className = 'sidebar-attention-row';
  row.append(head);
  const children = [row];

  if (attentionExpanded) {
    const list = document.createElement('div');
    list.className = 'sidebar-attention-list';
    const limit = attentionShowAll ? summary.items.length : 3;
    for (const entry of summary.items.slice(0, limit)) {
      const card = document.createElement('div');
      card.className = 'sidebar-attention-card';
      card.dataset.kind = entry.kind;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sidebar-attention-item';
      const pNum = entry.item?.pane ? (window.hermitReviewPin?.paneIndexOf?.(entry.item.pane) || 0) : 0;
      const age = entry.at
        ? (window.hermitSidebarModel?.formatRowAge?.(entry.at, Date.now(), { waiting: entry.kind === 'waiting' }) || '')
        : '';
      const top = document.createElement('div');
      top.className = 'sidebar-attention-item-head';
      const badgeEl = document.createElement('span');
      badgeEl.className = 'sidebar-attention-badge';
      badgeEl.dataset.kind = entry.kind;
      badgeEl.textContent = entry.badge;
      const line1 = document.createElement('strong');
      line1.textContent = `${pNum ? '#' + pNum + ' ' : ''}${entry.title}`;
      top.append(badgeEl, line1);
      const line2 = document.createElement('span');
      line2.className = 'sidebar-attention-item-desc';
      line2.textContent = [entry.summary, age].filter(Boolean).join(' · ');
      btn.append(top, line2);
      btn.onclick = () => {
        if (entry.item) {
          goToTerminal(entry.item);
        } else if (entry.dagNode?.taskId) {
          const info = window.taskSessionInfo?.(entry.dagNode.taskId);
          if (info?.tab) activateWorkAreaTab(info.tab);
          else window.openOrchestration?.({ area: workAreaFor() });
        } else {
          window.openOrchestration?.({ area: workAreaFor() });
        }
      };
      card.append(btn);
      if (entry.item && entry.kind === 'waiting') {
        const item = entry.item;
        const decisions = window.hermitApprovals?.decisionButtons?.(item, { onSent: () => tasksSidebar() }) ?? [];
        if (decisions.length) {
          const actRow = document.createElement('div');
          actRow.className = 'sidebar-attention-actions';
          actRow.append(...decisions);
          card.append(actRow);
        }
      }
      list.append(card);
    }
    if (!attentionShowAll && summary.items.length > 3) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'sidebar-attention-more';
      more.textContent = `+${summary.items.length - 3}건 더 보기`;
      more.onclick = () => {
        attentionShowAll = true;
        updateAttentionBanner(all);
      };
      list.append(more);
    }
    children.push(list);
  }
  box.replaceChildren(...children);
}

function updateSessionViewCounts(all, activeChatsList, totalProjects) {
  const nav = byId('session-views');
  if (!nav) return;
  const agentCount = all.filter(it => it.agent !== 'shell').length + activeChatsList.length;
  const shellCount = all.filter(it => it.agent === 'shell').length;
  const counts = { projects: totalProjects, agents: agentCount, shells: shellCount };
  const labels = { projects: '프로젝트', agents: '에이전트', shells: '셸' };
  for (const btn of nav.children) {
    const view = btn.dataset.view;
    if (!view || !(view in labels)) continue;
    let cnt = btn.querySelector('.sidebar-tab-cnt');
    if (!cnt) {
      btn.textContent = labels[view];
      cnt = document.createElement('span');
      cnt.className = 'sidebar-tab-cnt';
      btn.append(cnt);
    }
    const nextText = String(counts[view] ?? 0);
    if (cnt.textContent !== nextText) cnt.textContent = nextText;
  }
}

// 프로젝트 수: 열린 터미널의 프로젝트와 등록한 프로젝트. 왼쪽 목록과 시작 화면이 같은 수를 보인다.
function countProjects(items = terminalItems()) {
  return new Set([
    ...items.map(item => projectKey(item.projectFolder || item.project || '')),
    ...[...projectFolders].filter(f => !removedProjects.has(projectKey(f))).map(f => projectKey(f))
  ].filter(Boolean)).size;
}

function tasksSidebar() {
  scheduleTrayState();
  refreshTabGlyphs();
  window.scheduleAgentsBoard?.();
  const history = terminalView === 'history';
  byId('terminal-view').hidden = history;
  byId('history-panel').hidden = !history;
  byId('show-history').setAttribute('aria-pressed', String(history));
  const next = window.hermitUi?.isNext() && window.hermitSidePanel;
  if (history) { renderHistory(); if (!next) return; }
  const model = window.hermitTerminalModel;
  if (!model) return;
  const rowsHost = byId('terminal-rows');
  const query = byId('project-search').value.trim().toLowerCase();
  window.__hermitFixedOrder ??= model.createFixedOrder();
  const all = window.__hermitFixedOrder(terminalItems());
  window.hermitInbox?.syncFromItems?.(all, { complete: true });
  for (const item of all) {
    const strip = item.pane && window.hermitAgentStrip?.getController(item.pane.id)?.el;
    if (strip && strip.dataset.sessionState !== item.state) {
      strip.dataset.sessionState = item.state;
      window.hermitAgentStrip.syncPane(item.pane,{onlyIfVisible:true});
    }
  }
  // 새 화면(설계 H-2)은 같은 항목으로 views/side-panel.mjs가 그린다. 다른 자리로 보내는 일은 아래와 같다.
  if (next) {
    captureSplitSnapshot();
    renderSpaceRunBar([]);
    next.render(all);
    byId('terminal-count').dataset.projectCount = String(countProjects(all));
    byId('terminal-count').dataset.terminalCount = String(all.filter(item => !item.isChat).length);
    publishTerminalStates(all, model);
    return;
  }
  // L00·L03: 전역 일반 셸 숨김 설정으로 제외된 수를 검색 범위 안에서 계산한다(이번 보기에서만 임시 표시 가능).
  const rawPrefs = model.listPrefs.get();
  const effectivePrefs = (sessionView === 'shells' && showHiddenIdleShells)
    ? { ...rawPrefs, showShells: true, hideIdleShells: false }
    : rawPrefs;
  const scopedAll = all.filter(item => !item.isChat && (!projectFilter || projectKey(item.projectFolder || '') === projectFilter));
  const queryMatches = item => !query || [model.agentLabel(item.agent), item.text, item.name, item.project, item.branch, item.location, item.cwd]
    .join(' ').toLowerCase().includes(query);
  const shellsInQuery = scopedAll.filter(item => item.agent === 'shell' && queryMatches(item));
  const shownShellsInQuery = model.filterTerminals(shellsInQuery, effectivePrefs);
  const hiddenIdleShellCount = Math.max(0, shellsInQuery.length - shownShellsInQuery.length);

  let items = model.filterTerminals(scopedAll, effectivePrefs);
  if (sessionView !== 'projects') items = items.filter(item => (item.agent === 'shell') === (sessionView === 'shells'));
  if (query) items = items.filter(queryMatches);
  // 상태 칩 4개(작업 중·입력 대기·실패·완료): 개수는 검색·프로젝트 거르기까지 한 뒤의 목록 기준.
  renderStateFilter(model.stateFilterCounts(items), items);
  items = model.filterByState(items, terminalStateFilter);
  const spaceApi = window.hermitSpaceMeta;
  const viewMode = spaceApi?.getMode?.().view ?? 'spaces';
  // 기본 보기는 만든 순서 그대로 둔다(F-22). 상태순은 사용자가 '긴급 상태 우선순위 보기'를 골랐을 때만,
  // 그때도 상태가 700ms 이상 유지되어야 행 순서를 바꾼다(B8, 유휴는 맨 아래 유지).
  let ordered = items;
  const focusedRow = document.activeElement?.closest?.('#terminal-rows [data-terminal-row]');
  if (viewMode === 'priority') {
    window.__hermitSortStabilizer ??= model.createSortStabilizer();
    const res = window.__hermitSortStabilizer.stabilize(items);
    ordered = res.ordered;
    clearTimeout(window.__hermitSortDwellTimer);
    window.__hermitSortDwellTimer = 0;
    if (res.nextDueMs !== null) {
      window.__hermitSortDwellTimer = setTimeout(() => {
        window.__hermitSortDwellTimer = 0;
        scheduleTerminalList();
      }, Math.max(16, Math.ceil(res.nextDueMs)));
    }
    // 목록에 포커스가 있으면 순서를 지킨다(눈앞에서 줄이 뛰지 않게). 포커스가 나가면 다시 정렬한다.
    if (focusedRow && lastTerminalOrder) ordered = model.keepOrder(ordered, lastTerminalOrder);
    lastTerminalOrder = ordered.map(item => item.id);
  }
  const terminalViewEl = byId('terminal-view');
  if (terminalViewEl) terminalViewEl.dataset.view = viewMode;
  const distinctProjects = new Set(ordered.map(item => projectKey(item.projectFolder || item.project || ''))).size;
  const activePane = currentPane();
  const filtering = Boolean(sessionView !== 'projects' || projectFilter || terminalStateFilter !== 'all' || query);
  singleProjectView = Boolean(projectFilter || viewMode === 'spaces' || distinctProjects <= 1);
  captureSplitSnapshot();
  const allActiveChats = [...(window.hermitAgentChat?.activeChats.values() || [])];
  const chatMatchesFilter = ctl => {
    if (terminalStateFilter === 'all') return true;
    // B10: 채팅 컨트롤러가 계산한 상태로 거른다(예전에는 없는 값 ctl.streaming을 읽어 늘 '알 수 없음'이었다).
    const st = ctl.status?.().state ?? 'idle';
    return model.filterByState([{ state: st }], terminalStateFilter).length > 0;
  };
  const chats = sessionView === 'shells' ? [] :
    allActiveChats.filter(ctl => {
      const tab = ctl.tab;
      if (!tab) return false;
      if (projectFilter && projectKey(tab.cwd || '') !== projectFilter) return false;
      if (query && ![tab.name, tab.provider, tab.cwd].join(' ').toLowerCase().includes(query)) return false;
      return chatMatchesFilter(ctl);
    }).map(c => c.tab);
  const nodes = (viewMode === 'spaces' && spaceApi && sessionView === 'projects')
    ? buildSpaceTreeNodes(ordered, { filtering, chats })
    : [...groupPipelineRows(ordered), ...chats.map(chatSidebarRow)];
  // L03.3·L03.4: 셸 탭에서 선택된 셸의 최근 결과·지연 카드와 숨겨진 유휴 셸 안내를 표시한다.
  if (sessionView === 'shells') {
    const selectedShell = activePane ? ordered.find(it => it.id === activePane.id) : null;
    if (selectedShell) {
      const sr = model.shellReadiness ? model.shellReadiness(selectedShell) : null;
      const card = document.createElement('div');
      card.className = 'shell-selected-card';
      card.dataset.key = 'shell-selected-' + selectedShell.id;
      if (sr?.starting && sr.delayed) {
        const title = document.createElement('strong');
        title.textContent = '첫 프롬프트 대기 중';
        const p = document.createElement('span');
        p.textContent = `${window.hermitTime.durationText(sr.elapsedMs)} 경과 · 프로필 로딩 중일 수 있습니다. 현재 셸은 유지합니다.`;
        card.append(title, p);
        if (!sr.noProfile) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = '프로필 없이 새 셸 열기';
          btn.onclick = () => window.newShellTabNoProfile?.(selectedShell.cwd, selectedShell.tab?.workArea, selectedShell.pane?.launcher);
          card.append(btn);
        }
        nodes.push(card);
      } else if (selectedShell.lastResult && sr?.lastFailed) {
        const title = document.createElement('strong');
        title.textContent = (sr.inputReady ? '입력 가능 · ' : '') + `직전 종료 ${sr.lastExitCode ?? 1}`;
        const code = document.createElement('div');
        code.className = 'shell-selected-code';
        code.textContent = (selectedShell.lastResult.command || '최근 명령 실패').slice(0, 120);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = '결과에서 보기 →';
        btn.onclick = () => {
          // L03.4: 오른쪽이 다른 대상(#2)에 고정돼 있으면 고정을 유지한 채 중앙에서 #3 결과를 미리 본다.
          const pinned = window.hermitReviewPin?.getPane?.();
          if (pinned && pinned.id !== selectedShell.id && window.hermitTextViewer?.open) {
            window.hermitTextViewer.open({
              title: `결과 미리보기 · ${selectedShell.name || 'PowerShell'}`,
              source: `직전 종료 ${sr.lastExitCode ?? 1} · 고정 검토 대상 유지`,
              text: String(selectedShell.lastResult.output || selectedShell.lastResult.command || '(출력 없음)'),
              area: workAreaFor()
            });
          } else {
            openReview('results');
          }
        };
        card.append(title, code, btn);
        nodes.push(card);
      }
    }
    if (hiddenIdleShellCount > 0) {
      const notice = document.createElement('div');
      notice.className = 'shell-hidden-notice';
      notice.dataset.key = 'hidden-idle-shells';
      const msg = document.createElement('span');
      msg.textContent = `설정으로 유휴 셸 ${hiddenIdleShellCount}개 숨김`;
      const showBtn = document.createElement('button');
      showBtn.type = 'button';
      showBtn.textContent = '이번 보기에서 표시';
      showBtn.onclick = () => { showHiddenIdleShells = true; tasksSidebar(); };
      notice.append(msg, showBtn);
      nodes.push(notice);
    }
  }
  if (!ordered.length && !chats.length && (!nodes.length || filtering)) {
    const empty = document.createElement('p');
    empty.className = 'empty sidebar-empty';
    const filterLabel = window.hermitSidebarModel?.stateChipDefs?.find(d => d.id === terminalStateFilter)?.label
      ?? model.stateFilters.find(filter => filter.id === terminalStateFilter)?.label ?? terminalStateFilter;
    empty.textContent = terminalStateFilter !== 'all' ? '‘' + filterLabel + '’에 맞는 항목이 없습니다.'
      : query || projectFilter ? '일치하는 항목이 없습니다.'
      : sessionView === 'shells' ? '열린 셸이 없습니다. + 로 셸을 엽니다.'
      : sessionView === 'agents' ? '실행 중인 에이전트가 없습니다. + 로 Claude·Codex 세션을 엽니다.'
      : '열린 터미널이 없습니다. + 로 터미널을 엽니다.';
    nodes.push(empty);
  }
  // 활성 터미널이 현재 필터 밖에 있으면 포커스를 빼앗지 않고 필터 해제 동작을 제공한다(Phase 6A).
  // B7: 보기 전환(에이전트·셸)만으로 빠진 것은 '필터 밖' 안내를 띄우지 않는다(빈 상태 문구와 함께 모순되게 나왔다).
  const userFiltering = Boolean(projectFilter || terminalStateFilter !== 'all' || query);
  if (userFiltering && activePane && !ordered.some(it => it.id === activePane.id)) {
    const notice = document.createElement('div');
    notice.className = 'sidebar-filter-notice';
    notice.dataset.key = 'active-filtered-out';
    const msg = document.createElement('span');
    msg.textContent = '활성 터미널이 필터 밖에 있습니다';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ghost';
    clearBtn.textContent = '필터 해제';
    clearBtn.onclick = () => {
      if (sessionView !== 'projects') byId('session-views').firstElementChild.click();
      projectFilter = '';
      setTerminalStateFilter('all');
      const searchEl = byId('project-search');
      if (searchEl && searchEl.value) searchEl.value = '';
      tasksSidebar();
    };
    notice.append(msg, clearBtn);
    nodes.unshift(notice);
  }
  if (window.hermitInbox?.isOpen?.()) {
    window.hermitInbox.renderInboxInto(rowsHost, {
      onClose: () => tasksSidebar(),
      onJump: ev => {
        const match = all.find(it => it.id === ev.sessionId);
        if (match) goToTerminal(match);
      }
    });
    return;
  }
  syncSidebarRows(rowsHost, nodes);
  if (focusedRow && !rowsHost.contains(focusedRow)) rowsHost.querySelector('[data-terminal-row="' + CSS.escape(focusedRow.dataset.terminalRow) + '"] .terminal-row-main')?.focus({ preventScroll: true });
  const totalProjects = countProjects(all);
  // 채팅 항목(B10)은 응답 필요·프로젝트 집계에는 들어가지만, 터미널 개수·외부 상태 목록·좁은 막대에서는 뺀다(채팅은 따로 센다).
  const termAll = all.filter(item => !item.isChat);
  updateSessionViewCounts(termAll, allActiveChats, totalProjects);
  updateAttentionBanner(all);
  const countEl = byId('terminal-count');
  countEl.dataset.projectCount = String(totalProjects);
  countEl.dataset.terminalCount = String(termAll.length);
  // B7·멀티 에이전트 플릿 우선: 상단 세그먼트 탭의 '프로젝트 N'을 중복 반복하지 않고 활성 세션 요약을 보인다.
  const activeAgentCount = termAll.filter(item => item.agent !== 'shell').length + allActiveChats.length;
  const activeTotalCount = termAll.length + allActiveChats.length;
  const viewCount = sessionView === 'agents' ? activeAgentCount
    : sessionView === 'shells' ? termAll.filter(item => item.agent === 'shell').length : 0;
  countEl.textContent = sessionView === 'agents' ? '실행 중인 에이전트 ' + viewCount
    : sessionView === 'shells' ? '열린 셸 ' + viewCount
    : viewMode === 'spaces'
      ? (activeTotalCount > 0 ? `활성 플릿 ${activeTotalCount}` : `워크스페이스 ${totalProjects}`)
      : '터미널 ' + termAll.length;
  countEl.title = '터미널 ' + termAll.length + '개 · 채팅 ' + (window.hermitAgentChat?.activeChats.size || 0) + '개';
  const filter = byId('terminal-state-filter');
  const heading = countEl.parentElement;
  if (filter.dataset.single === 'true' && !filter.hidden) {
    if (filter.parentElement !== heading) countEl.after(filter);
  } else if (filter.parentElement === heading) rowsHost.before(filter);
  renderProjects(all);
  renderCompactRail(termAll);
  publishTerminalStates(all, model);
}

// 목록을 그린 뒤 같은 상태를 읽는 다른 자리들. 이전 화면과 새 화면이 함께 쓴다.
function publishTerminalStates(all, model) {
  // §3.4: 대기 상태가 하나라도 있으면 진행 링 대비를 낮춰 대기 우선순위를 지킨다.
  document.documentElement.dataset.hasWaiting = String(all.some(item => item.state === 'waiting'));
  const termAll = all.filter(item => !item.isChat);
  pushStatusSnapshot(model.sortTerminals(model.filterTerminals(termAll, model.listPrefs.get())));
  // 오른쪽 머리줄·글로벌 승인 바·컴포저 큐도 같은 상태를 본다.
  window.hermitReviewHeader?.schedule();
  window.hermitApprovalDock?.sync?.();
  window.hermitComposerDock?.onStateChange?.();
  window.hermitPaneHead?.schedule?.();
}

function chatSidebarRow(tab) {
  const row = document.createElement('div');
  row.className = 'terminal-row terminal-row-2l';
  row.dataset.key = tab.id;
  row.dataset.current = String(workAreaFor()?.current === tab);
  const main = button('', () => activateWorkAreaTab(tab));
  main.className = 'terminal-row-main';
  const line = document.createElement('span');
  line.className = 'terminal-row-line';
  const title = document.createElement('span');
  title.className = 'terminal-agent';
  title.textContent = tab.name.split(' · ')[0];
  main.title = tab.name;
  const icon = window.hermitGlyphs?.agentTile(tab.provider,{size:18,tile:true,chat:true});
  if (icon) line.append(icon);
  line.append(title);
  // B10: 터미널 줄처럼 상태 기호와 상태 글자를 보인다('네이티브 채팅'만 보이던 것).
  const item = chatItemFor(tab);
  const state = item?.state ?? 'idle';
  row.dataset.state = state;
  if (item?.unseen) row.dataset.unseen = 'true';
  if (state !== 'idle' && typeof stateGlyph === 'function') line.append(stateGlyph(state, state === 'waiting' ? 'approval' : state));
  const sub = document.createElement('span');
  sub.className = 'terminal-row-sub';
  sub.textContent = [hermitAgents.name(tab.provider), '채팅', state !== 'idle' ? window.hermitWorkState.workStateName(item) : ''].filter(Boolean).join(' · ');
  main.append(line,sub);
  row.append(main);
  return row;
}

const pinnedSpace = group => window.hermitSpaceMeta.get(group.folder ? projectKey(group.folder) : group.key)?.pinned;

// 프로젝트 머리의 동작. 머리 요소는 여러 번의 그리기에 걸쳐 살아 있으므로, 여기서는 글자 값만 붙든다.
// 그리기 함수 안에서 만들면 그때의 줄 배열과 터미널 목록까지 붙들어, 닫은 터미널이 메모리에 남는다.
function spaceHeadActions({ metaKey, folder, project, isEmpty }) {
  return {
    onToggle: () => {
      if (isEmpty) {
        openEmptyProjectKey = openEmptyProjectKey === metaKey ? null : metaKey;
        tasksSidebar();
        return;
      }
      if (foldedProjects.has(metaKey)) foldedProjects.delete(metaKey);
      else foldedProjects.add(metaKey);
      saveFoldedProjects();
      tasksSidebar();
    },
    onSpawn: () => newShellTab(folder, workAreaFor()),
    onWorktree: () => openLaunchDialog(workAreaFor(), folder, { worktree: true }),
    onMore: moreEl => {
      const rect = moreEl.getBoundingClientRect();
      showProjectMenu(metaKey, folder, project, rect.right - 200, rect.bottom + 2);
    },
    onContextMenu: event => {
      event.preventDefault();
      if (folder) showProjectMenu(metaKey, folder, project, event.clientX, event.clientY);
    }
  };
}

function buildSpaceTreeNodes(ordered, { filtering = false, chats = [] } = {}) {
  const spaceApi = window.hermitSpaceMeta;
  const model = window.hermitTerminalModel;
  const groups = spaceApi.groupBySpace(ordered);
  for (const tab of chats) {
    const folder = tab.cwd || '';
    const key = projectKey(folder);
    let group = groups.find(g => projectKey(g.folder || '') === key);
    if (!group) {
      group = { key:'folder:' + key, project:projectNameOf(folder) || '채팅', folder, items:[], counts:{} };
      groups.push(group);
    }
    (group.chats ??= []).push(tab);
  }
  // 필터가 없을 때는 등록해 둔 빈 프로젝트 폴더도 Spaces 트리에 함께 보여 [+]로 바로 터미널을 열 수 있게 한다.
  if (!filtering) {
    const seenKeys = new Set(groups.map(g => g.folder ? projectKey(g.folder) : g.key));
    for (const folder of projectFolders) {
      const k = projectKey(folder);
      if (removedProjects.has(k) || seenKeys.has(k)) continue;
      seenKeys.add(k);
      groups.push({ key: 'folder:' + k, project: projectNameOf(folder), folder, items: [], counts: {} });
    }
  }
  // 고정(★) → 이름 순. 상태가 바뀌어도 프로젝트 줄은 움직이지 않는다(F-22). 급한 것은 머리줄의 개수와 위쪽 상자가 알린다.
  spaceApi.sortSpaces(groups, pinnedSpace);
  const displayLabels = model.projectLabels ? model.projectLabels(groups) : groups.map(g => g.project);
  const activeEntries = [];
  const dormantEntries = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const group = { ...groups[gi], displayLabel: displayLabels[gi] || groups[gi].project };
    const isEmpty = group.items.length === 0 && !(group.chats?.length);
    if (isEmpty) dormantEntries.push(group);
    else activeEntries.push(group);
  }
  const out = [];
  const renderGroupNode = (group, { isEmpty = false } = {}) => {
    const metaKey = group.folder ? projectKey(group.folder) : group.key;
    const custom = spaceApi.get(metaKey);
    const headInfo = group.folder ? gitHeadFor(group.folder) : null;
    const topState = model.stateOrder.find(st => group.counts[st]) ?? 'idle';
    // 0-세션 프로젝트는 닫혀 있을 때 '>' 화살표(folded=true), 눌러 빠른 시작을 열었을 때만 'v'(folded=false)로 표시한다.
    const folded = isEmpty ? openEmptyProjectKey !== metaKey : (!filtering && foldedProjects.has(metaKey));

    const head = window.hermitSidebarProjectHead
      ? window.hermitSidebarProjectHead.renderSpaceHead({
        group, metaKey, custom, headInfo, topState, folded,
        ...spaceHeadActions({ metaKey, folder: group.folder, project: group.project, isEmpty })
      })
      : (() => {
        const el = document.createElement('div');
        el.className = 'space-group-head';
        el.dataset.spaceHead = metaKey;
        el.dataset.folded = String(folded);
        return el;
      })();
    out.push(head);
    if (isEmpty && openEmptyProjectKey === metaKey && group.folder) {
      const box = document.createElement('div');
      box.className = 'space-empty-actions';
      box.dataset.key = 'empty-actions-' + metaKey;
      const cap = document.createElement('span');
      cap.textContent = '이 워크스페이스에서 바로 시작';
      const rowBtns = document.createElement('div');
      rowBtns.className = 'space-empty-actions-row';
      const makeLaunchBtn = (label, provider, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'space-quick-launch-btn';
        if (provider && window.hermitGlyphs?.agentTile) {
          b.append(window.hermitGlyphs.agentTile(provider, { size: 14, tile: false }));
        }
        const span = document.createElement('span');
        span.textContent = label;
        b.append(span);
        b.onclick = onClick;
        return b;
      };
      rowBtns.append(
        makeLaunchBtn('Claude', 'claude', () => openWorkspace(group.folder, 'claude', undefined, localStorage.getItem('agent-exe-claude') || undefined, workAreaFor())),
        makeLaunchBtn('Codex', 'codex', () => openWorkspace(group.folder, 'codex', undefined, localStorage.getItem('agent-exe-codex') || undefined, workAreaFor())),
        makeLaunchBtn('Antigravity', 'agy', () => openWorkspace(group.folder, 'agy', undefined, localStorage.getItem('agent-exe-agy') || undefined, workAreaFor())),
        makeLaunchBtn('셸', 'shell', () => newShellTab(group.folder, workAreaFor())),
        makeLaunchBtn('Worktree', null, () => openLaunchDialog(workAreaFor(), group.folder, { worktree: true }))
      );
      box.append(cap, rowBtns);
      out.push(box);
    } else if (!isEmpty && !folded) {
      for (const chat of group.chats || []) out.push(chatSidebarRow(chat));
      for (const node of groupPipelineRows(group.items)) {
        if (node.classList?.contains('terminal-row')) node.dataset.inSpace = 'true';
        out.push(node);
      }
    }
  };
  // 1) 활성 에이전트·세션이 있는 프로젝트를 최상단에 먼저 배치(플릿 우선).
  for (const group of activeEntries) renderGroupNode(group, { isEmpty: false });
  // 2) 0-세션 프로젝트는 하단 접이식 '워크스페이스' 구역으로 정리(활성 세션이 있을 때 기본 접힘).
  if (dormantEntries.length) {
    const hasActive = activeEntries.length > 0;
    const dormantOpen = !hasActive || Boolean(dormantProjectsOpen);
    if (hasActive) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'sidebar-dormant-toggle';
      toggle.dataset.key = 'dormant-projects-toggle';
      toggle.setAttribute('aria-expanded', String(dormantOpen));
      const chev = document.createElement('span');
      chev.className = 'sidebar-dormant-chev';
      chev.setAttribute('aria-hidden', 'true');
      window.setPanelIconSvg?.(chev, 'chevron');
      const label = document.createElement('span');
      label.textContent = '대기 중인 워크스페이스';
      const cnt = document.createElement('span');
      cnt.className = 'sidebar-dormant-count';
      cnt.textContent = String(dormantEntries.length);
      toggle.append(chev, label, cnt);
      toggle.onclick = () => {
        dormantProjectsOpen = !dormantProjectsOpen;
        try { localStorage.setItem('hermit-dormant-projects-open', dormantProjectsOpen ? '1' : '0'); } catch {}
        tasksSidebar();
      };
      out.push(toggle);
    }
    if (dormantOpen) {
      for (const group of dormantEntries) renderGroupNode(group, { isEmpty: true });
    }
  }
  return out;
}

function renderCompactRail(allItems) {
  const rail = byId('compact-rail');
  const spaceApi = window.hermitSpaceMeta;
  if (!rail || !spaceApi) return;
  const pack = window.hermitIconPack?.getPack?.() ?? 'sharp-svg';
  const groups = spaceApi.sortSpaces(spaceApi.groupBySpace(allItems), pinnedSpace);
  const current = currentPane();
  const nodes = groups.map(group => {
    const metaKey = group.folder ? projectKey(group.folder) : group.key;
    const custom = spaceApi.get(metaKey);
    // 누르면 그 프로젝트에서 가장 급한 터미널로 간다(단추의 자리는 상태로 바뀌지 않는다).
    const urgent = window.hermitTerminalModel.sortTerminals(group.items)[0];
    const btn = button('', () => {
      if (urgent) goToTerminal(urgent);
    });
    btn.className = 'compact-rail-btn';
    if (pack === 'sharp-svg') setPanelIconSvg(btn, spaceApi.resolveSpaceIcon(custom, 'sharp-svg'));
    else btn.textContent = spaceApi.resolveSpaceIcon(custom, pack);
    if (custom?.color) btn.style.color = custom.color;
    btn.dataset.active = String(group.items.some(it => it.pane && it.pane === current));
    btn.title = group.project + ' (' + group.items.length + ')';
    const topState = urgent?.state;
    if (topState && topState !== 'idle') {
      const dot = document.createElement('span');
      dot.className = 'compact-rail-dot';
      dot.dataset.state = topState;
      btn.append(dot);
    }
    return btn;
  });
  const addBtn = button('', () => {
    if (typeof window.openQuickLauncher === 'function') window.openQuickLauncher();
    else openLaunchDialog();
  });
  addBtn.className = 'compact-rail-btn';
  setPanelIcon(addBtn, 'plus');
  addBtn.title = '새 터미널 열기';
  nodes.push(addBtn);
  rail.replaceChildren(...nodes);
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

// 사이드바 트리 보기 ↔ 긴급 상태 우선순위 보기. 예전에는 숨긴 '트리' 단추에만 있어 닿을 수 없었다(꾸미기 2차 분석). 명령 팔레트에서 부른다.
function toggleSidebarView() {
  const spaceApi = window.hermitSpaceMeta;
  if (!spaceApi) return;
  const next = spaceApi.getMode().view === 'spaces' ? 'priority' : 'spaces';
  spaceApi.setMode({ view: next });
  tasksSidebar();
  toast(next === 'spaces' ? '사이드바: 프로젝트 트리 보기' : '사이드바: 긴급 상태 우선순위 보기', { kind: 'info', timeout: 1800 });
}

function cycleSidebarRail() {
  const panel = byId('workspaces-panel');
  const collapsed = panel.dataset.collapsed === 'true';
  const compact = document.body.classList.contains('compact-workspaces-panel');
  if (!collapsed && !compact) {
    document.body.classList.add('compact-workspaces-panel');
    window.hermitSpaceMeta?.setMode({ rail: 'compact' });
    scheduleFit();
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
