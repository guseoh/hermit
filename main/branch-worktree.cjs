// 대화를 갈라 나눌 때(명세 7절 F-3) 복사본이 일할 worktree. 두 쪽이 같은 파일에서 시작해야 나중에 견줄 수 있으므로,
// 커밋하지 않은 변경이 있으면 그때의 모습을 체크포인트 커밋으로 남기고 거기서 시작한다. 원래 폴더와 스테이지는 건드리지 않는다.
const path = require('node:path');
const { git, createTaskWorktree } = require('../changes.cjs');
const { createCheckpoint, snapshotTree } = require('../checkpoints.cjs');

/** id: worktree 이름에 쓸 번호. chatId: 갈라지는 대화(체크포인트를 그 대화의 것으로 남긴다). */
async function branchWorktree(cwd, name, id, chatId) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('작업 폴더가 올바르지 않습니다.');
  const top = (await git(cwd, ['rev-parse', '--show-toplevel']).catch(() => '')).trim();
  if (!top) throw new Error('Git 저장소가 아닌 폴더에서는 worktree를 만들 수 없습니다.');
  const source = path.resolve(top), inner = (await git(cwd, ['rev-parse', '--show-prefix'])).trim();
  const [head, clean] = (await git(source, ['rev-parse', 'HEAD', 'HEAD^{tree}']).catch(() => '')).trim().split(/\r?\n/);
  if (!head || !clean) throw new Error('커밋이 하나 이상 있어야 worktree를 만들 수 있습니다.');
  const dirty = (await snapshotTree(source)).tree !== clean;
  const start = dirty ? (await createCheckpoint(source, chatId, '대화를 나누기 전')).commit : head;
  const made = await createTaskWorktree(source, name, id, start), folder = path.join(made.path, inner);
  // 커밋된 파일이 없는 하위 폴더는 새 worktree에 없다.
  const there = await require('node:fs/promises').access(folder).then(() => true, () => false);
  return { ...made, source, dirty, folder: there ? path.resolve(folder) : made.path };
}

module.exports = { branchWorktree };
