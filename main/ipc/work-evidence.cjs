// 작업 근거(오케스트레이션의 검증 근거·병렬 반영 확인·재시도 관계): 작업 폴더의 HEAD, 브랜치, 작업 트리 지문.
// 작업 트리 지문은 체크포인트와 같은 방법(임시 인덱스에 `git add -A` 후 write-tree)이라 추적·새 파일 내용이 같으면 같다.
// 사용자 인덱스는 건드리지 않는다. Git 폴더가 아니면 null.
const path = require('node:path');
const { snapshotTree } = require('../../checkpoints.cjs');

async function workEvidence(changes, cwd, now = Date.now) {
  if (typeof cwd !== 'string' || !cwd || !path.isAbsolute(cwd)) return null;
  const paths = await changes.repositoryPaths(cwd);
  if (!paths?.root) return null;
  const head = (await changes.git(paths.root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
  const branch = head ? (await changes.git(paths.root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim() : '';
  const { tree } = await snapshotTree(paths.root);
  return { head: /^[0-9a-f]{40,64}$/i.test(head) ? head : null, branch: branch === 'HEAD' ? '' : branch, tree, at: now() };
}

module.exports = ({ handle, changes }) => {
  handle('work-evidence', cwd => workEvidence(changes, cwd));
};
module.exports.workEvidence = workEvidence;
