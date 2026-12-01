// Stage D1: 작업 고정(Pin)·아카이브·태그 필터, 병합된 worktree 일괄 정리, 탭 우클릭 메뉴.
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

const taskList = byId('task-list');
taskList?.parentElement?.insertBefore(filterBar, taskList);

function syncTagOptions() {
  const tags = collectAllTags(meta);
  tagSelect.hidden = !tags.length;
  const current = activeTag;
  tagSelect.replaceChildren(new Option('모든 태그', ''), ...tags.map(t => new Option('#' + t, t)));
  if (tags.includes(current)) tagSelect.value = current;
  else activeTag = '';
}

let observer = null;

function decorateTaskList() {
  if (!taskList) return;
  observer?.disconnect();
  try {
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
    // 고정한 작업을 같은 묶음(프로젝트·닫은 작업) 안에서 맨 위로 올린다. 순서가 이미 맞으면 건드리지 않는다.
    for (const parent of new Set(rows.map(row => row.parentElement))) {
      const own = [...parent.children].filter(el => el.dataset.taskRow);
      const sorted = [...own.filter(r => r.dataset.pinned === 'true'), ...own.filter(r => r.dataset.pinned !== 'true')];
      if (sorted.every((row, i) => row === own[i])) continue;
      const anchor = own.at(-1).nextSibling;
      for (const row of sorted) parent.insertBefore(row, anchor);
    }
  } finally {
    observer?.observe(taskList, { childList: true, subtree: true });
  }
}

// tasksSidebar()가 DOM을 다시 그릴 때마다 메타 장식을 유지한다.
if (taskList) {
  observer = new MutationObserver(() => decorateTaskList());
  observer.observe(taskList, { childList: true, subtree: true });
}
syncTagOptions();
decorateTaskList();

// ── 작업 카드 우클릭 메뉴 ──────────────────────────────────────
const contextMenu = document.createElement('div');
contextMenu.id = 'task-meta-menu';
contextMenu.className = 'status-menu task-context-menu';
contextMenu.popover = 'auto';
document.body.append(contextMenu);

function showContextMenu(x, y, items) {
  contextMenu.replaceChildren(...items.map(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => { contextMenu.hidePopover(); Promise.resolve().then(fn).catch(report); };
    return b;
  }));
  contextMenu.style.left = Math.min(x, innerWidth - 220) + 'px';
  contextMenu.style.top = Math.min(y, innerHeight - (items.length * 36 + 24)) + 'px';
  contextMenu.showPopover();
  contextMenu.querySelector('button')?.focus();
}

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

taskList?.addEventListener('contextmenu', event => {
  const row = event.target.closest?.('[data-task-row]');
  if (!row) return;
  const taskId = row.dataset.taskRow;
  const entry = getTaskMeta(meta, taskId);
  event.preventDefault();
  showContextMenu(event.clientX, event.clientY, [
    [entry.pinned ? '고정 해제' : '상단에 고정', () => { meta = togglePin(meta, taskId); persistMeta(); }],
    ['태그 편집…', () => editTagsDialog(taskId)],
    [entry.archived ? '아카이브에서 복원' : '아카이브', () => { meta = toggleArchive(meta, taskId); persistMeta(); }]
  ]);
});

// ── 탭 우클릭 컨텍스트 메뉴 ────────────────────────────────────
document.addEventListener('contextmenu', event => {
  const tabEl = event.target.closest?.('.work-tab');
  if (!tabEl) return;
  const area = tabEl.closest('.workspace-panel')?.workArea;
  const tab = area?.tabs?.find(t => t.element === tabEl);
  if (!tab) return;
  event.preventDefault();
  const folder = tab.cwd ?? tab.sourceFile?.root ?? tab.diffFile?.root ?? actionTask()?.cwd;
  const items = [];
  if (typeof splitPanel === 'function' && area?.panel) {
    items.push(['오른쪽으로 패널 분할', () => splitPanel(area.panel, 'horizontal')]);
  }
  if (area?.tabs?.length > 1) {
    items.push(['다른 탭 모두 닫기', () => {
      for (const other of [...area.tabs]) {
        if (other !== tab && typeof closeDocumentTab === 'function') closeDocumentTab(other);
      }
    }]);
  }
  if (folder) {
    items.push(['폴더 경로 복사', () => api.copy(folder).then(() => toast('경로를 복사했습니다.', { kind: 'info' }))]);
  }
  if (tab.sourceFile && api.editorOpen) {
    items.push(['외부 편집기에서 열기', () => api.editorOpen(null, tab.sourceFile.root, tab.sourceFile.path, tab.sourceLine ?? 1, false)]);
  }
  if (items.length) showContextMenu(event.clientX, event.clientY, items);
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
  cleanupMergedWorktrees
};
