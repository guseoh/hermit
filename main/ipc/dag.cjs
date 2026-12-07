// U5: DAG 실행 Git IPC(main/dag-git.cjs). 렌더러 오케스트레이터가 노드 준비·끝 검사·통합을 부른다.
const { createDagGit } = require('../dag-git.cjs');

module.exports = ({ handle, changes }) => {
  const dag = createDagGit({ git: changes.git, createTaskWorktree: changes.createTaskWorktree });
  handle('dag-run-start', cwd => dag.runStart(cwd));
  handle('dag-node-prepare', spec => dag.nodePrepare(spec));
  handle('dag-node-resume', spec => dag.nodeResume(spec));
  handle('dag-node-check', spec => dag.nodeCheck(spec));
  handle('dag-node-commit', spec => dag.nodeCommit(spec));
  handle('dag-integrate', spec => dag.integrate(spec));
  handle('dag-merge-base', spec => dag.mergeIntoBase(spec));
};
