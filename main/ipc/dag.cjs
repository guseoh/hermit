// U5: DAG 실행 Git IPC(main/dag-git.cjs). 렌더러 오케스트레이터가 노드 준비·끝 검사·통합을 부른다.
const { createDagGit } = require('../dag-git.cjs');

module.exports = ({ handle, changes }) => {
  // 처음 부를 때 만든다(등록만 확인하는 시험은 changes 없이 부른다).
  let dag = null;
  const get = () => {
    if (!dag) {
      const source = changes ?? require('../../changes.cjs');
      dag = createDagGit({ git: source.git, createTaskWorktree: source.createTaskWorktree });
    }
    return dag;
  };
  handle('dag-run-start', cwd => get().runStart(cwd));
  handle('dag-node-prepare', spec => get().nodePrepare(spec));
  handle('dag-node-resume', spec => get().nodeResume(spec));
  handle('dag-node-check', spec => get().nodeCheck(spec));
  handle('dag-node-commit', spec => get().nodeCommit(spec));
  handle('dag-integrate', spec => get().integrate(spec));
  handle('dag-inspect-merge', spec => get().inspectMerge(spec));
  handle('dag-merge-base', spec => get().mergeIntoBase(spec));
  handle('dag-fetch-pr-head', (cwd, number) => get().fetchPrHead({ cwd, number }));
};
