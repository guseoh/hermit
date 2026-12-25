// 작업 고정(Pin)·아카이브·태그 저장, 병합된 worktree 일괄 정리, 작업 메뉴(왼쪽 줄과 기록 화면이 함께 쓴다).
import {
  loadTaskMeta, saveTaskMeta, getTaskMeta, togglePin, toggleArchive,
  setTaskTags
} from '../core/task-meta.mjs';

let meta = loadTaskMeta(localStorage);

function persistMeta() {
  saveTaskMeta(localStorage, meta);
  window.scheduleTerminalList?.();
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

autoArchiveOldClosedTasks();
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
  getAutoArchiveDays,
  setAutoArchiveDays,
  autoArchiveOldClosedTasks,
  cleanupMergedWorktrees
};
