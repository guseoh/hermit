// U5: DAG 실행 Git IPC(main/dag-git.cjs). 렌더러 오케스트레이터가 노드 준비·끝 검사·통합을 부른다.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const files = require('../files.cjs');
const { createDagGit } = require('../dag-git.cjs');

// 목표의 산출물 확인: 작업 폴더 안의 파일이 있는지와 내용 지문(SHA-256). 폴더 밖을 가리키면 없는 것으로 본다.
/** @param {{ cwd?: string, paths?: string[] }} [spec] */
async function goalArtifacts({ cwd, paths } = {}) {
  const list = Array.isArray(paths) ? paths.filter(item => typeof item === 'string').slice(0, 40) : [];
  return Object.fromEntries(await Promise.all(list.map(async name => {
    try { return [name, { exists: true, digest: createHash('sha256').update(await fs.readFile(await files.resolveFile(cwd, name))).digest('hex') }]; }
    catch { return [name, { exists: false, digest: '' }]; }
  })));
}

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
  handle('dag-goal-artifacts', goalArtifacts);
  handle('dag-integrate', spec => get().integrate(spec));
  handle('dag-inspect-merge', spec => get().inspectMerge(spec));
  handle('dag-merge-base', spec => get().mergeIntoBase(spec));
  handle('dag-fetch-pr-head', (cwd, number) => get().fetchPrHead({ cwd, number }));
};
module.exports.goalArtifacts = goalArtifacts;
