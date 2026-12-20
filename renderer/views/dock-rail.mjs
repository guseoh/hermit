// U4-D: 오른쪽 패널 통합 공통 탭 줄(.review-tabs)과 접힘 시 36px 도크 레일(#right-dock-rail).
// 둘 다 같은 dockTabs 정의와 toolIcon(16px)에서 만든다. 패널이 열리면 탭 줄 하나로 합치고, 닫히면 레일을 보인다.
const extended = typeof window === 'undefined' || localStorage.getItem('hermit-disable-progress') !== 'true';
export const dockTabs = [
  ...(extended ? [
    { id: 'execution', buttonId: 'review-execution', icon: 'pipeline', shortLabel: '실행', label: '실행', countId: 'review-execution-count', badgeKind: 'progress' },
    { id: 'activity', buttonId: 'review-activity', icon: 'session', shortLabel: '활동', label: '활동' }
  ] : []),
  { id: 'results', buttonId: 'review-results', icon: 'results', shortLabel: '결과', label: '명령 결과', shortcut: '', prefixSeq: 'o', countId: 'review-results-count' },
  { id: 'changes', buttonId: 'review-changes', icon: 'changes', shortLabel: '변경', label: '변경사항', shortcut: 'Ctrl+Shift+G', countId: 'review-changes-count' },
  { id: 'files', buttonId: 'review-files', icon: 'files', shortLabel: '파일', label: '파일 탐색', shortcut: '' },
  { id: 'search', buttonId: 'review-search', icon: 'search', shortLabel: '검색', label: '내용 검색', shortcut: 'Ctrl+Shift+F' },
  { id: 'github', buttonId: 'review-github', icon: 'pr', shortLabel: 'PR', label: 'GitHub PR', shortcut: '', countId: 'review-github-count', badgeKind: 'pr' }
];

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const rail = document.getElementById('right-dock-rail');
  const panel = document.getElementById('results-panel');
  const tabsNav = panel?.querySelector('.review-tabs');

  for (const button of [...tabsNav.children]) {
    if (!dockTabs.some(item => item.buttonId === button.id)) button.remove();
  }
  const saved = localStorage.getItem('hermit-review-tab');
  const valid = dockTabs.some(item => item.id === saved);
  if (!valid) localStorage.removeItem('hermit-review-tab');
  const history = [];
  let target;
  const back = document.getElementById('progress-back');
  back.onclick = () => window.hermitDock.back();
  function clearHistory() { history.length = 0; back.hidden = true; }
  function follow() {
    const pane = window.hermitReviewPin?.getPane() ?? currentPane();
    const closed = window.hermitReviewPin?.hasClosedPin();
    panel.classList.toggle('closed-target', Boolean(closed));
    if (closed) { clearHistory(); return; }
    const tab = workAreaFor()?.current;
    const chat = !window.hermitReviewPin?.isPinned() && tab?.isAgentChat ? tab : null;
    if (target !== (chat || pane)) clearHistory();
    target = chat || pane;
    if (!history.length && !localStorage.getItem('hermit-review-tab') && panel.dataset.review !== 'planner') {
      const mode = extended && (chat || (pane && (isAgentLauncher(pane.launcher) || pane.agentName))) ? 'execution' : 'results';
      if (mode !== panel.dataset.review) setReview(mode, false);
    }
  }
  window.hermitDock = {
    follow() { clearHistory(); localStorage.removeItem('hermit-review-tab'); panel.dataset.review = ''; follow(); },
    visit(mode) {
      back.hidden = false;
      history.push({ mode: panel.dataset.review, top: document.getElementById('progress-view').scrollTop });
      setReview(mode, false);
    },
    back() {
      const entry = history.pop();
      back.hidden = !history.length;
      if (!entry) return;
      setReview(entry.mode, false);
      requestAnimationFrame(() => { document.getElementById('progress-view').scrollTop = entry.top; });
    }
  };
  if (extended) import('./review-execution.mjs').catch(report);
  if (valid) setReview(saved, false);
  document.addEventListener('hermit-selection', follow);
  follow();

  function makeIcon(iconKey, size = 16) {
    if (window.hermitGlyphs?.toolIcon) return window.hermitGlyphs.toolIcon(iconKey, { size });
    const wrap = document.createElement('span');
    wrap.className = 'dock-rail-icon';
    wrap.dataset.icon = iconKey;
    if (typeof window.setPanelIcon === 'function') window.setPanelIcon(wrap, iconKey);
    return wrap;
  }

  // ── 1) 통합 공통 탭 줄(.review-tabs): 32px 높이, 실측 기반 이름 축약(icons / active / all) + 키보드 탐색 ──
  if (tabsNav) {
    tabsNav.setAttribute('role', 'tablist');
    const tabButtons = [];
    for (const item of dockTabs) {
      const btn = document.getElementById(item.buttonId);
      if (!btn) continue;
      let countSpan = item.countId ? document.getElementById(item.countId) : null;
      if (item.countId && !countSpan) {
        countSpan = document.createElement('span');
        countSpan.className = 'review-tab-count';
        countSpan.id = item.countId;
      }
      if (countSpan && item.badgeKind) countSpan.dataset.kind = item.badgeKind;

      btn.onclick = () => { clearHistory(); setReview(item.id); updateTabLabelMode(); };
      btn.classList.add('review-tab-btn');
      btn.dataset.dockTab = item.id;
      btn.title = item.label + (item.shortcut ? ' (' + item.shortcut + ')' : '');
      if (item.prefixSeq) Object.assign(btn.dataset, { titleBase: item.label, prefixSeq: item.prefixSeq, shortcut: item.shortcut });
      btn.setAttribute('aria-label', item.label);

      const iconWrap = document.createElement('span');
      iconWrap.className = 'review-tab-icon';
      iconWrap.append(makeIcon(item.icon, 16));
      if (countSpan) iconWrap.append(countSpan);

      const labelEl = document.createElement('span');
      labelEl.className = 'review-tab-label';
      labelEl.textContent = item.shortLabel;

      btn.replaceChildren(iconWrap, labelEl);
      tabButtons.push(btn);
    }
    window.hermitPrefix?.refreshHints?.(tabsNav);

    // D03.1: 280~319px 아이콘, 320~399px 선택 명칭만, 400px+ 실제 여유 시 전체 명칭 (넘치면 단계 축약)
    function updateTabLabelMode() {
      const w = Math.floor(tabsNav.clientWidth || panel?.getBoundingClientRect?.().width || 0);
      if (w <= 0) return;
      if (w < 320) {
        tabsNav.dataset.labelMode = 'icons';
        return;
      }
      if (w < 400) {
        tabsNav.dataset.labelMode = 'active';
        if (tabsNav.scrollWidth > tabsNav.clientWidth + 1) tabsNav.dataset.labelMode = 'icons';
        return;
      }
      tabsNav.dataset.labelMode = 'all';
      if (tabsNav.scrollWidth > tabsNav.clientWidth + 1) {
        tabsNav.dataset.labelMode = 'active';
        if (tabsNav.scrollWidth > tabsNav.clientWidth + 1) tabsNav.dataset.labelMode = 'icons';
      }
    }

    tabsNav.addEventListener('keydown', event => {
      const idx = tabButtons.indexOf(document.activeElement);
      if (idx < 0) return;
      let nextIdx = -1;
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = tabButtons.length - 1;
      if (nextIdx >= 0) {
        event.preventDefault();
        tabButtons[nextIdx]?.focus();
      }
    });

    if (typeof ResizeObserver === 'function') {
      let labelRaf = 0;
      const navRo = new ResizeObserver(() => {
        if (labelRaf) return;
        labelRaf = requestAnimationFrame(() => { labelRaf = 0; updateTabLabelMode(); });
      });
      navRo.observe(tabsNav);
    }
    const tabAttrObserver = new MutationObserver(() => updateTabLabelMode());
    tabAttrObserver.observe(panel, { attributes: true, attributeFilter: ['data-review', 'data-collapsed'] });
    requestAnimationFrame(updateTabLabelMode);
    window.hermitDockLabelMode = updateTabLabelMode;
  }

  // ── 2) 접힘 시 36px 레일(#right-dock-rail): 같은 dockTabs에서 생성 ──
  if (rail && panel) {
    const buttons = new Map();
    const badges = new Map();

    const group = document.createElement('div');
    group.className = 'dock-rail-group';

    for (const item of dockTabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dock-rail-btn';
      btn.dataset.dockTab = item.id;
      btn.title = item.label + (item.shortcut ? ' (' + item.shortcut + ')' : '');
      if (item.prefixSeq) Object.assign(btn.dataset, { titleBase: item.label, prefixSeq: item.prefixSeq, shortcut: item.shortcut });
      btn.setAttribute('aria-label', item.label);
      btn.setAttribute('aria-pressed', 'false');

      const iconWrap = document.createElement('span');
      iconWrap.className = 'dock-rail-icon';
      iconWrap.append(makeIcon(item.icon, 16));

      const badge = document.createElement('span');
      badge.className = 'dock-rail-badge';
      if (item.badgeKind) badge.dataset.kind = item.badgeKind;
      badge.hidden = true;

      btn.append(iconWrap, badge);
      btn.onclick = () => {
        const collapsed = panel.dataset.collapsed === 'true';
        const activeTab = panel.dataset.review || 'results';
        if (!collapsed && activeTab === item.id) {
          if (typeof toggleSidebar === 'function') toggleSidebar('results-panel', true);
        } else {
          if (typeof openReview === 'function') openReview(item.id);
        }
        sync();
      };
      group.append(btn);
      buttons.set(item.id, btn);
      badges.set(item.id, badge);
    }

    const spacer = document.createElement('span');
    spacer.className = 'dock-rail-spacer';

    // 마지막 명령 출력을 서랍 열지 않고도 1클릭으로 복사하는 빠른 복사 버튼.
    const quickCopy = document.createElement('button');
    quickCopy.type = 'button';
    quickCopy.id = 'dock-quick-copy';
    quickCopy.className = 'dock-rail-btn dock-rail-quick-copy';
    quickCopy.title = '마지막 터미널 명령 출력 1클릭 복사';
    quickCopy.setAttribute('aria-label', '마지막 명령 출력 복사');
    const copyIcon = document.createElement('span');
    copyIcon.className = 'dock-rail-icon';
    copyIcon.dataset.icon = 'copy';
    if (typeof window.setPanelIcon === 'function') window.setPanelIcon(copyIcon, 'copy');
    quickCopy.append(copyIcon);
    quickCopy.hidden = true;
    quickCopy.onclick = async () => {
      const last = typeof currentPane === 'function' ? currentPane()?.records?.at(-1) : null;
      if (!last || typeof resultCopyText !== 'function') return;
      const hasOutput = Boolean(String(last.output ?? '').trim());
      try {
        await api.copy(resultCopyText(last, hasOutput ? 'output' : 'command'));
        quickCopy.dataset.copied = 'true';
        setTimeout(() => { delete quickCopy.dataset.copied; }, 1100);
        toast(hasOutput ? '마지막 명령 출력을 복사했습니다.' : '마지막 명령을 복사했습니다.', { kind: 'info', timeout: 2000 });
      } catch (error) { report(error); }
    };

    rail.replaceChildren(group, spacer, quickCopy);
    window.hermitPrefix?.refreshHints?.(rail);

    // 같은 값을 다시 쓰지 않는다: 출력 중 배지 수가 바뀔 때마다 불린다.
    const setAttr = (node, name, value) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
    const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    const setHidden = (node, value) => { if (node.hidden !== value) node.hidden = value; };
    function sync() {
      const collapsed = panel.dataset.collapsed === 'true';
      const activeTab = panel.dataset.review || 'results';
      for (const item of dockTabs) {
        const btn = buttons.get(item.id);
        const badge = badges.get(item.id);
        if (!btn) continue;
        const active = !collapsed && activeTab === item.id;
        setAttr(btn, 'aria-pressed', String(active));
        setAttr(btn, 'data-active', String(active));
        if (item.countId && badge) {
          const raw = document.getElementById(item.countId)?.textContent?.trim() ?? '';
          const num = Number(raw);
          if (raw && (!Number.isFinite(num) || num > 0)) {
            setText(badge, Number.isFinite(num) && num > 99 ? '99+' : raw);
            setHidden(badge, false);
          } else {
            setText(badge, '');
            setHidden(badge, true);
          }
        }
      }
      const last = typeof currentPane === 'function' ? currentPane()?.records?.at(-1) : null;
      setHidden(quickCopy, !last);
      if (last) {
        const title = '마지막 명령 출력 1클릭 복사\n' + (last.command || last.label);
        if (quickCopy.title !== title) quickCopy.title = title;
      }
    }

    const observer = new MutationObserver(sync);
    observer.observe(panel, { attributes: true, attributeFilter: ['data-review', 'data-collapsed'] });
    for (const countId of ['review-execution-count', 'review-results-count', 'review-changes-count', 'review-github-count']) {
      const target = document.getElementById(countId);
      if (target) observer.observe(target, { childList: true, characterData: true, subtree: true });
    }

    window.hermitDockRail = { sync };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(sync, 80), { once: true });
    else setTimeout(sync, 80);
  }
}
