// Git 개요 탭(고도화 §6, 레인 B)의 IPC. git-extra.cjs(레인 A)와 나눠 둔다.
// G3 git-identity·git-ssh-check, G1 git-activity, G2 git-worktree-prune·ff·remove(git-worktrees 확장은 main.cjs). 모든 외부 명령은 인자 배열로만 실행한다.
const path = require('node:path');
const identityModule = require('../git-identity.cjs');
const activityModule = require('../git-activity.cjs');
const worktrees = require('../git-worktrees.cjs');
const graph = require('../git-graph.cjs');

const identity = identityModule.createIdentityService();

function expectedEmail(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 200 || /\s/.test(value.trim())) throw new Error('기대 이메일 형식이 올바르지 않습니다.');
  return value.trim();
}

module.exports = ({ handle, app, finishCloses }) => {
  // options: { refresh, expected }. expected는 설정의 '저장소별 기대 이메일'(비면 검사 안 함).
  handle('git-identity', async (cwd, options = {}) => {
    const expected = expectedEmail(options?.expected);
    const value = await identity.identity(cwd, options?.refresh === true);
    return { ...value, warnings: identityModule.identityWarnings(value, expected), summary: identityModule.summaryLine(value), expected };
  });
  // 네트워크를 쓰므로 사용자가 [SSH 확인]을 눌렀을 때만 부른다.
  handle('git-ssh-check', (cwd, host) => identity.sshCheck(cwd, host ?? 'github.com'));

  // G1 잔디. request: { source: 'local'|'github', folders: [...], emails: [...], refresh }
  let activity = null;
  const activityService = () => activity ??= activityModule.createActivityService({
    cacheFile: path.join(app.getPath('userData'), 'git-activity.json'),
    ghStatus: refresh => identity.ghStatus(refresh)
  });
  handle('git-activity', request => {
    const source = request?.source === 'github' ? 'github' : 'local';
    if (source === 'github') return activityService().githubCalendar(request?.refresh === true);
    const folders = request?.folders;
    if (!Array.isArray(folders) || folders.length > activityModule.MAX_REPOS * 3) throw new Error('저장소 목록이 올바르지 않습니다.');
    const emails = Array.isArray(request?.emails) ? request.emails.slice(0, 20) : [];
    return activityService().local(folders, emails);
  });

  // G2 워크트리: prune, 기준 브랜치 가져오기(ff만), 정리(삭제). 경로는 main/git-worktrees.cjs가 worktree 목록으로 다시 확인한다.
  handle('git-worktree-prune', cwd => worktrees.prune(cwd));
  handle('git-worktree-ff', (cwd, directory, base) => worktrees.fastForward(cwd, directory, base));
  // options: { force, deleteBranch, base }. 예전 호출(세 번째 인자 false)도 받는다.
  handle('git-worktree-remove', async (cwd, directory, options) => {
    if (options !== undefined && options !== null && typeof options !== 'boolean' && typeof options !== 'object') throw new Error('정리 옵션이 올바르지 않습니다.');
    await finishCloses?.(); // 방금 닫은 셸이 폴더를 잡고 있지 않게
    return worktrees.remove(cwd, directory, typeof options === 'boolean' ? { force: options } : options ?? {});
  });

  // G5 커밋 그래프. 브랜치 만들기·cherry-pick·revert는 렌더러가 확인 대화상자를 거친 뒤에만 부른다.
  handle('git-graph-log', (cwd, options) => graph.history(cwd, options ?? {}));
  handle('git-graph-branch', (cwd, name, hash) => graph.createBranch(cwd, name, hash));
  handle('git-graph-apply', (cwd, hash, kind) => graph.apply(cwd, hash, kind));
  handle('git-graph-compare', (cwd, hash) => graph.compare(cwd, hash));
  // G6 커밋 전 검사(비밀 값): 스테이지된 diff
  handle('git-staged-diff', cwd => graph.stagedDiff(cwd));
};

module.exports.identity = identity;
