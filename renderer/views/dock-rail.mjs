import { resultCountLabel } from '../core/result-model.mjs';
// U4-D: 오른쪽 패널 통합 공통 탭 줄(.review-tabs)과 접힘 시 36px 도크 레일(#right-dock-rail).
// 둘 다 같은 dockTabs 정의와 toolIcon(16px)에서 만든다. 패널이 열리면 탭 줄 하나로 합치고, 닫히면 레일을 보인다.
const extended = typeof window === 'undefined' || localStorage.getItem('hermit-disable-progress') !== 'true';
// 2026-12-21 결정(D2): '활동'은 따로 탭을 두지 않고 '실행' 안의 하위 화면이다(review-execution.mjs). 그래서 탭은 6개다.
// 활동 화면(mode 'activity')에서도 '실행' 탭이 눌린 것으로 보인다(dockTabFor).
export const dockTabs = [
  ...(extended ? [
    { id: 'execution', buttonId: 'review-execution', icon: 'pipeline', shortLabel: '실행', label: '실행과 활동', countId: 'review-execution-count', badgeKind: 'progress' }
  ] : []),
  { id: 'results', buttonId: 'review-results', icon: 'results', shortLabel: '결과', label: '결과', shortcut: '', prefixSeq: 'o', countId: 'review-results-count' },
  { id: 'changes', buttonId: 'review-changes', icon: 'changes', shortLabel: '변경', label: '변경사항', shortcut: 'Ctrl+Shift+G', countId: 'review-changes-count' },
  { id: 'files', buttonId: 'review-files', icon: 'files', shortLabel: '파일', label: '파일 탐색', shortcut: '' },
  { id: 'search', buttonId: 'review-search', icon: 'search', shortLabel: '검색', label: '내용 검색', shortcut: 'Ctrl+Shift+F' },
  { id: 'github', buttonId: 'review-github', icon: 'pr', shortLabel: 'PR', label: 'GitHub PR', shortcut: '', countId: 'review-github-count', badgeKind: 'pr' }
];

// 하위 화면이 속한 탭. 'activity'는 '실행' 탭에 속한다.
export function dockTabFor(mode) {
  return mode === 'activity' ? 'execution' : mode;
}

// 탭 배지에 보일 글자. 비었거나 0이면 숨긴다(빈 문자열).
export function badgeText(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const num = Number(text);
  if (!Number.isFinite(num)) return text;
  if (num <= 0) return '';
  return num > 99 ? '99+' : text;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const rail = document.getElementById('right-dock-rail');
  const panel = document.getElementById('results-panel');
  const tabsNav = panel?.querySelector('.review-tabs');

  for (const button of [...tabsNav.children]) {
    if (!dockTabs.some(item => item.buttonId === button.id)) button.remove();
  }
  const saved = localStorage.getItem('hermit-review-tab');
  const valid = dockTabs.some(item => item.id === saved) || (extended && saved === 'activity');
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

      const labelEl = document.createElement('span');
      labelEl.className = 'review-tab-label';
      labelEl.textContent = item.shortLabel;

      // 숫자는 아이콘 위에 포개지 않고 오른쪽에 나란히 둔다(S9).
      btn.replaceChildren(iconWrap, ...(countSpan ? [countSpan] : []), labelEl);
      tabButtons.push(btn);
    }
    window.hermitPrefix?.refreshHints?.(tabsNav);

    // 이름 모드(icons / active / all): 들어가는 만큼 보인다.
    // 새 화면: 폭이 그대로면 한 번 좁힌 방식을 다시 넓히지 않는다. 숫자가 생겼다 사라질 때마다 탭 자리가 움직이면 옆 탭을 누르게 된다.
    const modes = ['all', 'active', 'icons'];
    let settled = { width: 0, mode: 'all' };
    function updateTabLabelMode() {
      const w = Math.floor(tabsNav.clientWidth || panel?.getBoundingClientRect?.().width || 0);
      if (w <= 0) return;
      // D2(2026-12-21): 탭을 6개로 줄여 기본 폭에서도 이름이 다 들어갈 수 있다. 폭 문턱 대신 실제로 들어가는지 재서
      // 전체 → 선택 탭만 → 아이콘 순으로 줄인다. 아주 좁으면(260px 미만, CSS 컨테이너 규칙과 같은 값) 바로 아이콘만.
      if (w < (window.hermitUi?.isNext() ? 296 : 260)) {
        tabsNav.dataset.labelMode = 'icons';
        return;
      }
      const from = window.hermitUi?.isNext() && settled.width === w ? modes.indexOf(settled.mode) : 0;
      for (const mode of modes.slice(from)) {
        tabsNav.dataset.labelMode = mode;
        if (tabsNav.scrollWidth <= tabsNav.clientWidth + 1) break;
      }
      settled = { width: w, mode: tabsNav.dataset.labelMode };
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
        const activeTab = dockTabFor(panel.dataset.review || 'results');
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
    const setHidden = (node, value) => { if (node.hidden !== value) node.hidden = value; };
    function sync() {
      const collapsed = panel.dataset.collapsed === 'true';
      const activeTab = dockTabFor(panel.dataset.review || 'results');
      for (const item of dockTabs) {
        const btn = buttons.get(item.id);
        const badge = badges.get(item.id);
        if (!btn) continue;
        const active = !collapsed && activeTab === item.id;
        setAttr(btn, 'aria-pressed', String(active));
        setAttr(btn, 'data-active', String(active));
        if (item.countId && badge) {
          const count = document.getElementById(item.countId);
          const text = badgeText(count?.textContent);
          // 36px 레일에는 숫자 자리가 없다. 점만 보이고 수와 이름은 말풍선·읽어 주기에 둔다(U11).
          setHidden(badge, !text);
          const named = item.id === 'results' ? '결과' + (text ? ' · ' + resultCountLabel(Number(text)) : '') : item.label + (text ? ' ' + text : '');
          if (btn.getAttribute('aria-label') !== named) {
            btn.setAttribute('aria-label', named);
            btn.title = named + (item.shortcut ? ' (' + item.shortcut + ')' : '');
            if (item.prefixSeq) { btn.dataset.titleBase = named; window.hermitPrefix?.refreshHints?.(rail); }
            window.hermitDockLabelMode?.(); // 숫자 폭이 바뀌면 이름을 어디까지 보일지 다시 잰다
          }
          // 탭 줄의 배지도 같은 규칙: 0이면 숨긴다(D2). 원래 글자는 다른 코드가 읽으므로 두고 표시만 바꾼다.
          if (count) setAttr(count, 'data-show', String(Boolean(text)));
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
