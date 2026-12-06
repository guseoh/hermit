// Candidate A: Zed 스타일 36px 우측 상시 도크 레일(#right-dock-rail).
// 오른쪽 서랍(#results-panel)을 접어도 36px 레일이 항상 남아 1클릭으로 결과·변경·파일·검색·PR을 열고 닫으며,
// 맨 아래 원클릭 버튼으로 마지막 명령 출력을 서랍 없이도 즉시 복사할 수 있다.
export const dockTabs = [
  { id: 'results', icon: 'list', label: '명령 결과', shortcut: 'Ctrl+B o', countId: 'review-results-count' },
  { id: 'changes', icon: 'branch', label: '변경사항', shortcut: 'Ctrl+Shift+G', countId: 'review-changes-count' },
  { id: 'files', icon: 'folder', label: '파일 탐색', shortcut: '' },
  { id: 'search', icon: 'search', label: '내용 검색', shortcut: 'Ctrl+Shift+F' },
  { id: 'github', icon: 'pull-request', label: 'GitHub PR', shortcut: '' }
];

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const rail = document.getElementById('right-dock-rail');
  const panel = document.getElementById('results-panel');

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
      btn.setAttribute('aria-label', item.label);
      btn.setAttribute('aria-pressed', 'false');

      const iconWrap = document.createElement('span');
      iconWrap.className = 'dock-rail-icon';
      iconWrap.dataset.icon = item.icon;
      if (typeof window.setPanelIcon === 'function') window.setPanelIcon(iconWrap, item.icon);

      const badge = document.createElement('span');
      badge.className = 'dock-rail-badge';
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

    function sync() {
      const collapsed = panel.dataset.collapsed === 'true';
      const activeTab = panel.dataset.review || 'results';
      for (const item of dockTabs) {
        const btn = buttons.get(item.id);
        const badge = badges.get(item.id);
        if (!btn) continue;
        const active = !collapsed && activeTab === item.id;
        btn.setAttribute('aria-pressed', String(active));
        btn.dataset.active = String(active);
        if (item.countId && badge) {
          const raw = document.getElementById(item.countId)?.textContent?.trim() ?? '';
          const num = Number(raw);
          if (raw && (!Number.isFinite(num) || num > 0)) {
            badge.textContent = Number.isFinite(num) && num > 99 ? '99+' : raw;
            badge.hidden = false;
          } else {
            badge.textContent = '';
            badge.hidden = true;
          }
        }
      }
      const last = typeof currentPane === 'function' ? currentPane()?.records?.at(-1) : null;
      quickCopy.hidden = !last;
      if (last) {
        quickCopy.title = '마지막 명령 출력 1클릭 복사\n' + (last.command || last.label);
      }
    }

    const observer = new MutationObserver(sync);
    observer.observe(panel, { attributes: true, attributeFilter: ['data-review', 'data-collapsed'] });
    for (const countId of ['review-results-count', 'review-changes-count']) {
      const target = document.getElementById(countId);
      if (target) observer.observe(target, { childList: true, characterData: true, subtree: true });
    }
    document.addEventListener('hermit-ricing-change', () => {
      if (typeof window.setPanelIcon !== 'function') return;
      for (const el of rail.querySelectorAll('[data-icon]')) window.setPanelIcon(el, el.dataset.icon);
    });

    window.hermitDockRail = { sync };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(sync, 80), { once: true });
    else setTimeout(sync, 80);
  }
}
