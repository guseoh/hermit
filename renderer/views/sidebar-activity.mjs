// U2-5: 왼쪽 패널 하단 '최근 활동' 섹션(메모리 링 20개 중 최대 5줄, 접기 상태 저장).
import { activityOpenKey, createActivityFeed } from '../core/sidebar-model.mjs';
import { stateIconSvg } from '../core/glyphs.mjs';
import { waitName } from '../core/state-names.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const feed = createActivityFeed({ limit: 20, dedupeMs: 5000 });
  const terminalView = document.getElementById('terminal-view');

  if (terminalView) {
    const section = document.createElement('section');
    section.id = 'sidebar-activity';
    section.className = 'sidebar-activity';
    section.setAttribute('aria-label', '최근 활동');
    section.hidden = true;

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'sidebar-activity-toggle';
    let isOpen = true;
    try { isOpen = localStorage.getItem(activityOpenKey) !== '0'; } catch {}

    const chev = document.createElement('span');
    chev.className = 'sidebar-activity-chev';
    chev.setAttribute('aria-hidden', 'true');
    window.setPanelIconSvg?.(chev, 'chevron');

    const title = document.createElement('span');
    title.textContent = '최근 활동';
    const countBadge = document.createElement('span');
    countBadge.className = 'sidebar-activity-count';
    header.append(chev, title, countBadge);

    const listEl = document.createElement('div');
    listEl.className = 'sidebar-activity-list';
    listEl.setAttribute('role', 'list');

    section.append(header, listEl);
    terminalView.append(section);

    function syncOpen() {
      header.setAttribute('aria-expanded', String(isOpen));
      listEl.hidden = !isOpen;
    }

    header.onclick = () => {
      isOpen = !isOpen;
      try { localStorage.setItem(activityOpenKey, isOpen ? '1' : '0'); } catch {}
      syncOpen();
    };

    function projectForPane(pane) {
      if (!pane) return '';
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      if (item?.project) return item.project;
      const cwd = pane.promptDirectory || pane.cwd || '';
      return cwd.split(/[\\/]/).filter(Boolean).at(-1) || '';
    }

    function render() {
      const items = feed.list(5);
      if (!items.length) {
        section.hidden = true;
        listEl.replaceChildren();
        return;
      }
      section.hidden = false;
      countBadge.textContent = String(feed.size());
      syncOpen();
      const shortAge = window.hermitTerminalModel?.shortAge ?? (() => '');

      listEl.replaceChildren(...items.map(entry => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-activity-row';
        btn.setAttribute('role', 'listitem');
        btn.dataset.state = entry.state;
        btn.title = `${entry.project ? entry.project + ' · ' : ''}${entry.text}`;

        const icon = stateIconSvg(entry.state, { size: 13 });
        const text = document.createElement('span');
        text.className = 'sidebar-activity-text';
        text.textContent = [entry.project, entry.text].filter(Boolean).join(' · ');

        const age = document.createElement('span');
        age.className = 'sidebar-activity-age';
        age.textContent = shortAge(entry.at) || '방금';

        btn.append(icon, text, age);
        btn.onclick = () => {
          if (typeof terminalItems !== 'function' || typeof goToTerminal !== 'function') return;
          const target = terminalItems().find(it => it.id === entry.paneId);
          if (target) goToTerminal(target);
        };
        return btn;
      }));
    }

    document.addEventListener('hermit-agent-hook', event => {
      const { pane, state, task, run, confirmed } = event.detail ?? {};
      if (!pane || confirmed || !['done', 'failed', 'waiting'].includes(state)) return;
      const text = state === 'waiting'
        ? (run?.waitDetail || waitName(run?.waitKind))
        : state === 'failed' ? '작업 실패' : '작업 완료';
      feed.push({
        paneId: pane.id,
        state,
        project: projectForPane(pane) || task?.name || '',
        text,
        at: Date.now()
      });
      render();
    });

    document.addEventListener('hermit-shell-command-failed', event => {
      const { pane, command, exitCode, at } = event.detail ?? {};
      if (!pane) return;
      const label = command ? `${command.slice(0, 36)} (종료 ${exitCode ?? '실패'})` : `명령 실패 (${exitCode ?? 1})`;
      feed.push({
        paneId: pane.id,
        state: 'failed',
        project: projectForPane(pane),
        text: label,
        at: at || Date.now()
      });
      render();
    });

    syncOpen();
    window.hermitSidebarActivity = { feed, render };
  }
}
