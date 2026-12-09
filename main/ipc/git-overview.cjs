// Git 개요 탭(고도화 §6, 레인 B)의 IPC. git-extra.cjs(레인 A)와 나눠 둔다.
// G3 git-identity·git-ssh-check, G1 git-activity. 모든 외부 명령은 인자 배열로만 실행한다.
const path = require('node:path');
const identityModule = require('../git-identity.cjs');
const activityModule = require('../git-activity.cjs');

const identity = identityModule.createIdentityService();

function expectedEmail(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 200 || /\s/.test(value.trim())) throw new Error('기대 이메일 형식이 올바르지 않습니다.');
  return value.trim();
}

module.exports = ({ handle, app }) => {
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
};

module.exports.identity = identity;
