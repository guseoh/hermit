// Phase 3: 검토 범위(미커밋·기준 브랜치 대비)와 변경 지문, 범위 diff, worktree 준비 상태.
const scope = require('../review-scope.cjs');

module.exports = ({ handle, changes }) => {
  handle('review-scope', (cwd, options) => scope.reviewScope(changes, cwd, options ?? {}));
  handle('review-diff', (cwd, base, name, options) => scope.reviewDiff(changes, cwd, base, name, options));
  handle('worktree-readiness', cwd => scope.worktreeReadiness(changes, cwd));
};
