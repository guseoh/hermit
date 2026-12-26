// 대화를 갈라 나눌 때 복사본이 일할 worktree 만들기.
const { branchWorktree } = require('../branch-worktree.cjs');
module.exports = ({ handle }) => {
  handle('branch-worktree', (cwd, name, id, chatId) => branchWorktree(cwd, name, id, chatId));
};
