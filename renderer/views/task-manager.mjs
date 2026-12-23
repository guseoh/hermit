// Stage D1: 작업 고정(Pin)·아카이브·태그 필터, 병합된 worktree 일괄 정리, 작업 메뉴.
// 2단계부터 필터와 닫은 작업 목록은 왼쪽 패널의 `기록` 보기(#history-panel)에 있다. 터미널 줄 메뉴는 taskMenuItems를 쓴다.
import {
  loadTaskMeta, saveTaskMeta, getTaskMeta, togglePin, toggleArchive,
  setTaskTags, collectAllTags, matchesFilter
} from '../core/task-meta.mjs';

let meta = loadTaskMeta(localStorage);
let activeView = 'active'; // active | pinned | archived
let activeTag = '';

function persistMeta() {
  saveTaskMeta(localStorage, meta);
  syncTagOptions();
  decorateTaskList();
}

// ── 사이드바 필터 바 ──────────────────────────────────────────
const filterBar = document.createElement('div');
filterBar.id = 'task-filter-bar';
filterBar.className = 'task-filter-bar';
const viewButtons = {};
for (const [id, label] of [['active', '전체'], ['pinned', '고정'], ['archived', '아카이브']]) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'task-filter-chip';
  btn.dataset.filterView = id;
  btn.setAttribute('aria-pressed', String(id === activeView));
  btn.textContent = label;
  btn.onclick = () => {
    activeView = id;
    for (const [k, el] of Object.entries(viewButtons)) el.setAttribute('aria-pressed', String(k === id));
    decorateTaskList();
  };
  viewButtons[id] = btn;
  filterBar.append(btn);
}
const tagSelect = document.createElement('select');
tagSelect.id = 'task-tag-filter';
tagSelect.className = 'task-tag-filter';
tagSelect.setAttribute('aria-label', '태그 필터');
tagSelect.hidden = true;
tagSelect.onchange = () => { activeTag = tagSelect.value; decorateTaskList(); };
filterBar.append(tagSelect);

const taskList = byId('history-list');
byId('history-filter-host')?.append(filterBar);

function syncTagOptions() {
  const tags = collectAllTags(meta);
  tagSelect.hidden = !tags.length;
  const current = activeTag;
  tagSelect.replaceChildren(new Option('모든 태그', ''), ...tags.map(t => new Option('#' + t, t)));
  if (tags.includes(current)) tagSelect.value = current;
  else activeTag = '';
}

const autoArchiveDaysKey = 'hermit-auto-archive-days-v1';
function getAutoArchiveDays() {
  const raw = localStorage.getItem(autoArchiveDaysKey);
  if (raw === null) return 7;
  const n = Number(raw);
  return [0, 3, 7, 14, 30].includes(n) ? n : 7;
}
function setAutoArchiveDays(days) {
  const value = [0, 3, 7, 14, 30].includes(Number(days)) ? Number(days) : 7;
  localStorage.setItem(autoArchiveDaysKey, String(value));
  autoArchiveOldClosedTasks();
}

function autoArchiveOldClosedTasks(now = Date.now()) {
  const days = getAutoArchiveDays();
  if (!days || typeof tasks === 'undefined' || typeof closedTasks === 'undefined') return 0;
  const cutoff = days * 24 * 60 * 60 * 1000;
  let changed = 0;
  for (const task of tasks) {
    if (!closedTasks.has(task.id)) continue;
    const entry = getTaskMeta(meta, task.id);
    if (entry.pinned || entry.archived) continue;
    const closedAt = task.closedAt ?? task.activeAt ?? task.createdAt ?? 0;
    if (closedAt > 0 && now - closedAt >= cutoff) {
      meta = toggleArchive(meta, task.id);
      changed++;
    }
  }
  if (changed) persistMeta();
  return changed;
}

// P1: MutationObserver를 없애고 tasksSidebar() 끝에서 window.decorateTaskList()로 1회 호출한다.
function decorateTaskList() {
  if (!taskList) return;
  const rows = [...taskList.querySelectorAll('[data-task-row]')];
  for (const row of rows) {
    const id = row.dataset.taskRow;
    const entry = getTaskMeta(meta, id);
    row.dataset.pinned = String(entry.pinned);
    row.dataset.archived = String(entry.archived);
    row.hidden = !matchesFilter(entry, { view: activeView, tag: activeTag });
    let badgeHost = row.querySelector('.task-meta-badges');
    if (entry.pinned || entry.tags.length) {
      if (!badgeHost) {
        badgeHost = document.createElement('span');
        badgeHost.className = 'task-meta-badges';
        row.append(badgeHost);
      }
      badgeHost.replaceChildren();
      if (entry.pinned) {
        const pin = document.createElement('span');
        pin.className = 'task-pin-mark';
        setPanelIcon(pin, 'pin');
        pin.title = '고정된 작업';
        badgeHost.append(pin);
      }
      for (const tag of entry.tags.slice(0, 3)) {
        const chip = document.createElement('span');
        chip.className = 'task-tag-chip';
        chip.textContent = '#' + tag;
        badgeHost.append(chip);
      }
    } else if (badgeHost) {
      badgeHost.remove();
    }
  }
  // 고정한 작업을 같은 묶음 안에서 맨 위로 올린다(열린 작업 / 휴면 작업 순서는 유지).
  for (const parent of new Set(rows.map(row => row.parentElement))) {
    const own = [...parent.children].filter(el => el.dataset.taskRow);
    const openRows = own.filter(r => r.dataset.dormant !== 'true');
    const dormantRows = own.filter(r => r.dataset.dormant === 'true');
    const sorted = [
      ...openRows.filter(r => r.dataset.pinned === 'true'),
      ...openRows.filter(r => r.dataset.pinned !== 'true'),
      ...dormantRows.filter(r => r.dataset.pinned === 'true'),
      ...dormantRows.filter(r => r.dataset.pinned !== 'true')
    ];
    if (sorted.every((row, i) => row === own[i])) continue;
    const anchor = own.at(-1).nextSibling;
    for (const row of sorted) parent.insertBefore(row, anchor);
  }
}

window.decorateTaskList = decorateTaskList;
syncTagOptions();
autoArchiveOldClosedTasks();
decorateTaskList();
setInterval(() => autoArchiveOldClosedTasks(), 24 * 60 * 60 * 1000);

// ── 작업 카드 우클릭 메뉴(공용 메뉴 showContextMenu는 panels.js) ─────────────────
function editTagsDialog(taskId) {
  const entry = getTaskMeta(meta, taskId);
  const content = toolDialog('작업 태그 편집');
  const field = toolElement('label', '', 'approval-rules-field');
  const input = document.createElement('input');
  input.id = 'task-tags-input';
  input.value = entry.tags.join(', ');
  input.placeholder = '예: auth, urgent, refactor (쉼표나 공백으로 구분)';
  field.append(toolElement('span', '태그 (최대 8개)'), input);
  const save = button('저장', () => {
    meta = setTaskTags(meta, taskId, input.value);
    persistMeta();
    toolsDialog.close();
  });
  save.className = 'primary';
  save.id = 'task-tags-save';
  const cancel = button('취소', () => toolsDialog.close());
  cancel.className = 'ghost';
  const actions = toolElement('div', '', 'actions');
  actions.append(cancel, save);
  content.append(field, actions);
  input.focus();
}

// 고정·태그·아카이브(왼쪽 줄 메뉴의 "정리" 하위 목록도 같은 항목을 쓴다).
function organizeItems(task) {
  const entry = getTaskMeta(meta, task.id);
  return [
    [entry.pinned ? '고정 해제' : '상단에 고정', () => { meta = togglePin(meta, task.id); persistMeta(); }],
    ['태그 편집…', () => editTagsDialog(task.id)],
    [entry.archived ? '아카이브에서 복원' : '아카이브', () => { meta = toggleArchive(meta, task.id); persistMeta(); }]
  ];
}

// 작업 하나의 메뉴 항목(기록의 닫은 작업 줄, 왼쪽 터미널 줄이 함께 쓴다).
function taskMenuItems(task) {
  const taskId = task.id;
  const state = runtime(task);
  const closed = closedTasks.has(taskId);
  return [
    [closed ? '다시 열기' : '세션으로 이동', () => chooseTask(task)],
    closed ? null : ['에이전트 다시 열기', () => reopenTaskSession(task)],
    // O6: 흐름 4개(이어받기·대기열·교차 검토·턴 기록)는 터미널 메뉴에 둔다.
    ...(closed ? [['다른 에이전트로 이어받기…', () => openHandoff(task)]] : [null, ...(window.hermitFlows?.items({ task, pane: sessionTabs?.get?.(task.id)?.activePane ?? null }) ?? []), null]),
    task.compareGroup ? ['결과 비교…', () => openCompare(task)] : null,
    state.pullRequest ? ['PR #' + state.pullRequest.number + ' 열기', () => window.openPullRequestTab && task.cwd
      ? window.openPullRequestTab({ cwd: task.cwd, repository: state.pullRequest.repository, number: state.pullRequest.number, title: state.pullRequest.title ?? '' })
      : api.githubOpen(state.pullRequest.repository, state.pullRequest.number)] : null,
    state.prFeedback ? ['PR 피드백을 터미널에 붙여넣기', () => sendPullRequestFeedback(task)] : null,
    null,
    ...(window.hermitChat?.chatMenuEntries(task) ?? []),
    ['클립보드의 채팅 주소 연결', () => window.hermitChat?.linkFromClipboard(task)],
    null,
    ...organizeItems(task),
    null,
    ['폴더 경로 복사', async () => { await api.copy(task.cwd); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }],
    ['탐색기에서 열기', () => api.openInExplorer(task.cwd)],
    null,
    closed ? ['목록에서 지우기…', () => forgetTask(task)] : ['작업 닫기…', () => requestCloseTask(task)]
  ];
}

taskList?.addEventListener('contextmenu', event => {
  const row = event.target.closest?.('[data-task-row]');
  const task = row && tasks.find(item => item.id === row.dataset.taskRow);
  if (!task) return;
  event.preventDefault();
  showContextMenu(taskMenuItems(task), event.clientX, event.clientY, task.name);
});

// ── 병합된 worktree 일괄 정리 ──────────────────────────────────
export async function cleanupMergedWorktrees() {
  const candidates = tasks.filter(task => task.worktree && closedTasks.has(task.id));
  if (!candidates.length) {
    toast('정리할 닫은 worktree 작업이 없습니다.', { kind: 'info' });
    return { cleaned: 0, skipped: 0 };
  }
  const ok = await confirmAction({
    title: '병합된 worktree 일괄 정리',
    details: [['대상 작업', candidates.length + '개']],
    note: '커밋하지 않은 변경이 없거나 병합된 닫은 작업의 worktree만 안전하게 정리합니다. 변경이 남은 worktree는 건너뜁니다.',
    confirmLabel: '정리 시작'
  });
  if (!ok) return { cleaned: 0, skipped: candidates.length };

  let cleaned = 0;
  let skipped = 0;
  for (const task of candidates) {
    try {
      const result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, false, task.worktree.base);
      if (result?.removed) {
        cleaned += 1;
        tasks = tasks.filter(t => t !== task);
        closedTasks.delete(task.id);
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }
  if (cleaned) {
    localStorage.setItem(closedTasksKey, JSON.stringify([...closedTasks]));
    persist();
    tasksSidebar();
  }
  toast(`worktree 일괄 정리 완료: ${cleaned}개 정리` + (skipped ? ` · ${skipped}개 건너뜀` : ''), { kind: 'info' });
  return { cleaned, skipped };
}

window.cleanupMergedWorktrees = cleanupMergedWorktrees;
window.hermitTaskMeta = {
  taskMenuItems,
  organizeItems,
  get: taskId => getTaskMeta(meta, taskId),
  togglePin: taskId => { meta = togglePin(meta, taskId); persistMeta(); },
  toggleArchive: taskId => { meta = toggleArchive(meta, taskId); persistMeta(); },
  setTags: (taskId, raw) => { meta = setTaskTags(meta, taskId, raw); persistMeta(); },
  setFilter: (view, tag = '') => {
    activeView = view;
    activeTag = tag;
    for (const [k, el] of Object.entries(viewButtons)) el.setAttribute('aria-pressed', String(k === view));
    decorateTaskList();
  },
  getAutoArchiveDays,
  setAutoArchiveDays,
  autoArchiveOldClosedTasks,
  cleanupMergedWorktrees
};
