// U2-2·B4: 왼쪽 패널 2줄 프로젝트 머리(이름·브랜치·상태 집계·+add/-del / worktree·변경·동기화) 및 30초 제한 스케줄러.
import { createProjectSummaryScheduler, formatProjectSyncText, summarizeSpaceStates, middleTruncate } from '../core/sidebar-model.mjs';
import { stateIconSvg } from '../core/glyphs.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const expandedFolders = new Map(); // normalizedKey -> original folder path
  const norm = folder => String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  const scheduler = createProjectSummaryScheduler({
    fetchSummary: folder => window.workbench?.gitProjectSummary?.(folder) ?? Promise.resolve(null),
    minIntervalMs: 30000,
    maxConcurrent: 2,
    onUpdate: () => {
      window.scheduleTerminalList?.();
    }
  });

  function requestIfExpanded(folder, expanded) {
    if (!folder) return;
    const key = norm(folder);
    if (expanded) {
      expandedFolders.set(key, folder);
      scheduler.request(folder, { expanded: true });
    } else {
      expandedFolders.delete(key);
    }
  }

  // 창이 포커스를 얻을 때 펼쳐진 프로젝트만 갱신 요청(30초 제한은 스케줄러가 지킨다).
  window.addEventListener('focus', () => {
    for (const folder of expandedFolders.values()) {
      scheduler.request(folder, { expanded: true });
    }
  });

  // 에이전트 훅이 done이나 failed일 때 해당 프로젝트 cwd가 펼쳐져 있으면 갱신 요청.
  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state } = event.detail ?? {};
    if (state !== 'done' && state !== 'failed') return;
    const cwd = pane?.promptDirectory || pane?.cwd || '';
    if (!cwd) return;
    const cwdKey = norm(cwd);
    for (const [key, folder] of expandedFolders) {
      if (cwdKey === key || cwdKey.startsWith(key + '\\')) {
        scheduler.request(folder, { expanded: true });
      }
    }
  });

  function renderSpaceHead({ group, metaKey, custom, headInfo, topState, folded, onToggle, onSpawn, onWorktree, onMore, onContextMenu }) {
    if (group.folder) requestIfExpanded(group.folder, !folded);
    const summary = group.folder ? scheduler.get(group.folder) : null;

    const agg = summarizeSpaceStates(group.items);

    const head = document.createElement('div');
    head.className = 'space-group-head space-group-head-2l';
    head.dataset.spaceHead = metaKey;
    head.dataset.folded = String(folded);
    head.dataset.state = topState;
    if (agg.total + (group.chats?.length || 0) === 0) head.dataset.emptyProject = 'true';
    if (agg.hasAttention) head.dataset.attention = 'true';
    if (custom?.pinned) head.dataset.pinned = 'true';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'space-group-btn';
    btn.setAttribute('aria-expanded', String(!folded));
    const branchName = headInfo?.branch || summary?.branch || '';
    const aggSummary = agg.hasActive
      ? agg.entries.map(e => `${e.label} ${e.count}`).join(', ')
      : (agg.total > 0 ? `유휴 ${agg.total}` : '');
    const displayProject = group.displayLabel || group.project;
    btn.setAttribute('aria-label', [displayProject, group.folder && group.folder !== displayProject ? group.folder : '', branchName, aggSummary].filter(Boolean).join(', '));
    btn.title = (group.folder || displayProject) + (branchName ? '\n브랜치: ' + branchName : '') +
      (aggSummary ? '\n' + aggSummary : '') +
      '\n클릭해 하위 터미널 접기/펼치기 · 우클릭해 Space 메뉴';
    btn.onclick = onToggle;

    // 1줄: ▾ 이름 [브랜치 칩] …… [상태 집계] [+add −del]
    const row1 = document.createElement('span');
    row1.className = 'space-head-line1';
    const chev = document.createElement('span');
    chev.className = 'space-group-chevron';
    chev.setAttribute('aria-hidden', 'true');
    window.setPanelIconSvg?.(chev, 'chevron');

    const nm = document.createElement('span');
    nm.className = 'space-group-name';
    nm.textContent = displayProject;
    if (custom?.color) nm.style.color = custom.color;
    row1.append(chev, nm);

    if (branchName) {
      const br = document.createElement('span');
      br.className = 'space-group-branch';
      br.textContent = middleTruncate(branchName, 22);
      br.title = branchName;
      row1.append(br);
    }

    const statesEl = document.createElement('span');
    statesEl.className = 'space-head-states';
    if (agg.hasActive) {
      for (const entry of agg.entries) {
        const badge = document.createElement('span');
        badge.className = 'space-agg-item';
        badge.dataset.aggState = entry.id;
        badge.title = `${entry.label} ${entry.count}`;
        badge.append(stateIconSvg(entry.icon, { size: 11 }));
        const sym = document.createElement('span');
        sym.className = 'space-agg-sr';
        sym.textContent = entry.symbol;
        const cnt = document.createElement('span');
        cnt.className = 'space-agg-count';
        cnt.textContent = String(entry.count);
        badge.append(sym, cnt);
        statesEl.append(badge);
      }
    } else if (agg.total > 0) {
      const idleEl = document.createElement('span');
      idleEl.className = 'space-agg-idle';
      idleEl.textContent = `유휴 ${agg.total}`;
      statesEl.append(idleEl);
    }
    row1.append(statesEl);

    if (summary && (summary.add > 0 || summary.del > 0)) {
      const diffEl = document.createElement('span');
      diffEl.className = 'space-head-diff';
      if (summary.add > 0) {
        const addSpan = document.createElement('span');
        addSpan.className = 'space-diff-add';
        addSpan.textContent = '+' + summary.add;
        diffEl.append(addSpan);
      }
      if (summary.del > 0) {
        const delSpan = document.createElement('span');
        delSpan.className = 'space-diff-del';
        delSpan.textContent = '−' + summary.del;
        diffEl.append(delSpan);
      }
      row1.append(diffEl);
    }

    // 2줄(11.5px 흐림): [worktree-shell] N · 변경 N · ↑a ↓b | 동기화됨 | 원격 없음.
    // 읽기 전에는 높이만 잡아 두고(읽고 나서 줄이 밀리지 않게), git 저장소가 아니면 2줄을 아예 두지 않는다
    // (예전에는 뜻 없는 '—'가 늘 남았다 · 꾸미기 2차 분석).
    const row2 = document.createElement('span');
    row2.className = 'space-head-line2';
    if (summary === undefined && group.folder) {
      row2.textContent = '\u00a0';
      row2.dataset.pending = 'true';
    } else if (summary) {
      const wtIcon = document.createElement('span');
      wtIcon.className = 'space-wt-icon';
      wtIcon.setAttribute('aria-hidden', 'true');
      window.setPanelIconSvg?.(wtIcon, 'worktree-shell');
      const wtText = document.createElement('span');
      wtText.textContent = `${summary.worktrees} · 변경 ${summary.dirty} · ${formatProjectSyncText(summary)}`;
      row2.append(wtIcon, wtText);
    }

    const branch = row1.querySelector('.space-group-branch');
    const diff = row1.querySelector('.space-head-diff');
    if (branch) {
      const icon = document.createElement('span');
      icon.className = 'space-branch-icon';
      window.setPanelIconSvg?.(icon, 'branch');
      if (row2.textContent.trim() && !row2.dataset.pending) btn.title += '\n' + row2.textContent;
      delete row2.dataset.pending;
      row2.replaceChildren(icon,branch);
    }
    if (diff) row2.append(diff);
    const count = document.createElement('span');
    count.className = 'space-session-count';
    count.textContent = String(agg.total + (group.chats?.length || 0));
    count.title = '세션 ' + count.textContent + '개';
    row1.append(count);
    btn.append(row1);
    if (row2.childElementCount || row2.textContent.trim() || row2.dataset.pending) btn.append(row2);
    head.append(btn);

    if (group.folder) {
      const spawn = document.createElement('button');
      spawn.type = 'button';
      spawn.className = 'icon-button space-group-spawn';
      spawn.title = spawn.ariaLabel = group.project + '에서 새 터미널 열기';
      window.setPanelIconSvg?.(spawn, 'plus');
      spawn.onclick = onSpawn;

      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'icon-button space-group-more';
      more.title = more.ariaLabel = group.project + ' 메뉴';
      window.setPanelIcon?.(more, 'more');
      more.onclick = () => onMore(more);

      // v2 C4: 새 worktree에서 바로 시작(격리 브랜치). 마우스를 올리면 + 왼쪽에 보인다.
      const wt = document.createElement('button');
      wt.type = 'button';
      wt.className = 'icon-button space-group-worktree';
      wt.title = wt.ariaLabel = group.project + '에서 새 worktree로 시작';
      window.setPanelIconSvg?.(wt, 'branch');
      wt.onclick = () => onWorktree?.();
      wt.hidden = typeof onWorktree !== 'function';

      head.append(wt, spawn, more);
    }

    head.oncontextmenu = onContextMenu;
    return head;
  }

  window.hermitSidebarProjectHead = { renderSpaceHead, scheduler, requestIfExpanded };
}
