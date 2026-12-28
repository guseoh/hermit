// 채팅이 일할 자리(입력칸의 폴더·브랜치·[로컬 | Worktree]). worktree는 고를 때가 아니라 다음 요청을 보낼 때 만든다.
/* global tasksSidebar */

/** 자리를 고른다. 이미 만든 worktree에서는 다른 폴더를 골라야 나온다. */
export function setPlace(chat, { cwd, branch, worktree }) {
  if (chat.makingWorktree) return; // 만드는 중이다. 끝나면 거기서 일한다
  const moved = cwd !== undefined && cwd !== chat.workCwd;
  if (moved) {
    chat.workCwd = chat.tab.cwd = cwd;
    chat.selectedBranch = '';
    if (chat.worktreeCreated) Object.assign(chat, { worktreeCreated: false, worktreeRoot: null, useWorktree: false });
  }
  if (chat.worktreeCreated) return;
  // 지금 폴더의 브랜치는 바꾸지 않는다. 다른 브랜치를 고르면 거기서 시작하는 worktree로 간다.
  if (branch !== undefined) { chat.selectedBranch = branch; if (branch) chat.useWorktree = true; }
  if (worktree !== undefined) { chat.useWorktree = Boolean(worktree); if (!worktree) chat.selectedBranch = ''; }
  if (moved || branch !== undefined || worktree !== undefined) chat.view.syncFolder();
}

export const needsWorktree = chat => Boolean(chat.useWorktree && !chat.worktreeCreated && chat.workCwd);

/** 새 worktree를 만들어 채팅을 옮긴다. 못 만들면 던진다. 원래 폴더에서 대신 일하지 않는다. */
export async function enterWorktree(chat, title) {
  const from = chat.workCwd, start = chat.selectedBranch, name = title.trim().slice(0, 36) || chat.tab.name || '채팅';
  chat.makingWorktree = true;
  // 브랜치를 골랐으면 지금 폴더의 변경은 상관없다
  const leaving = start ? 0 : api.gitStatus(from).then(status => new Set((status?.files ?? []).map(file => file.name)).size, () => 0);
  try {
    const made = await api.taskWorktreeCreate(from, name, crypto.randomUUID(), start || undefined);
    const setup = await window.worktreeSetup?.prepare(made);
    // worktreeRoot: 실행 프로필은 원래 폴더에 등록돼 있다
    Object.assign(chat, { worktreeRoot: from, workCwd: made.folder, worktreeCreated: true, selectedBranch: '' });
    chat.tab.cwd = made.folder;
    chat.view.syncFolder();
    if (setup) window.worktreeSetup.afterCreate([{ id: chat.chatId, name, worktree: made, setup }]).catch(report);
    const left = await leaving;
    toast(`새 worktree에서 일합니다 · ${made.branch}` + (left ? `. 커밋하지 않은 변경 ${left}개는 원래 폴더에 남아 있습니다.` : ''), { kind: 'info', timeout: left ? 8000 : 4000 });
  } catch (error) {
    throw new Error('worktree를 만들지 못해 보내지 않았습니다: ' + String(error?.message ?? error).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
  } finally { chat.makingWorktree = false; chat.input.composerBar.sync(); }
  tasksSidebar();
}
