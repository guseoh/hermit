// G5 커밋 기록과 그래프, G6 커밋 상자 검사(고도화 §6, 레인 B).
// 기록: 최근 200개(브랜치·작성자·경로 필터). 레인 계산은 렌더러의 graph-lanes.mjs가 한다.
// 사용자가 누를 때만: 이 커밋부터 브랜치 만들기(체크아웃하지 않음), cherry-pick, revert(충돌 나면 바로 abort해 작업 트리를 되돌림).
// 외부 명령은 인자 배열로만 실행한다. 작성자 이메일은 렌더러에 보내지 않는다.
const path = require('node:path');
const { git, gitMessage } = require('./git-worktrees.cjs');

const LIMIT = 200;
const FIELD = '\x1f';
const RECORD = '\x1e';
const PATCH_LIMIT = 400 * 1024;

function checkCwd(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.length > 1000) throw new Error('작업 폴더가 올바르지 않습니다.');
  return cwd;
}
function checkHash(hash) {
  if (typeof hash !== 'string' || !/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error('커밋 해시가 올바르지 않습니다.');
  return hash;
}
// 필터 문자열: 옵션으로 읽히지 않게 '-'로 시작하는 값과 제어 문자를 막는다.
function filterText(value, max = 200) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > max || /[\0-\x1f]/.test(value) || value.trim().startsWith('-')) throw new Error('필터 값이 올바르지 않습니다.');
  return value.trim();
}

async function repoRoot(cwd) {
  return path.resolve((await git(checkCwd(cwd), ['rev-parse', '--show-toplevel'])).trim());
}

function parseLog(output) {
  return String(output ?? '').split(RECORD).map(record => record.replace(/^\r?\n/, '')).filter(Boolean).map(record => {
    const [hash, parents, author, at, decoration, subject] = record.split(FIELD);
    return {
      hash, parents: parents ? parents.split(' ').filter(Boolean) : [], author: author ?? '',
      at: Number(at) * 1000 || 0, decoration: decoration ?? '', subject: (subject ?? '').replace(/\r?\n$/, '')
    };
  }).filter(commit => /^[0-9a-f]{40}$/i.test(commit.hash));
}

async function refs(root) {
  const remotes = (await git(root, ['remote']).catch(() => '')).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const list = (await git(root, ['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', 'refs/heads', 'refs/remotes']).catch(() => ''))
    .split(/\r?\n/).map(line => line.trim()).filter(name => name && !name.endsWith('/HEAD') && !remotes.includes(name));
  return { remotes, branches: list.slice(0, 300) };
}

// options: { branch, author, path, limit }
async function history(cwd, options = {}) {
  const root = await repoRoot(cwd);
  const branch = filterText(options?.branch, 250);
  const author = filterText(options?.author);
  const file = filterText(options?.path, 500);
  const limit = Math.max(1, Math.min(LIMIT, Number(options?.limit) || LIMIT));
  const known = await refs(root);
  if (branch && !known.branches.includes(branch)) throw new Error('목록에 없는 브랜치입니다: ' + branch);
  const args = ['log', '--topo-order', '--no-color', '-n', String(limit + 1),
    '--format=%H' + '%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s' + '%x1e'];
  if (author) args.push('-i', '--fixed-strings', '--author=' + author);
  if (branch) args.push(branch.includes('/') && known.remotes.some(remote => branch.startsWith(remote + '/')) ? 'refs/remotes/' + branch : 'refs/heads/' + branch);
  else args.push('--branches', '--remotes', '--tags', 'HEAD');
  args.push('--');
  if (file) args.push(file);
  let commits = [];
  try { commits = parseLog(await git(root, args, 20000)); }
  catch (error) {
    // 커밋이 하나도 없는 저장소
    if (/does not have any commits|unknown revision|bad default revision/i.test(gitMessage(error))) commits = [];
    else throw new Error(gitMessage(error) || '커밋 기록을 읽지 못했습니다.');
  }
  const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
  const current = (await git(root, ['branch', '--show-current']).catch(() => '')).trim();
  return { root, head, branch: current, commits: commits.slice(0, limit), truncated: commits.length > limit, ...known };
}

async function isClean(root) {
  return !(await git(root, ['status', '--porcelain', '--untracked-files=no'])).trim();
}

async function createBranch(cwd, name, hash) {
  const root = await repoRoot(cwd);
  checkHash(hash);
  if (typeof name !== 'string' || !name.trim() || name.length > 250 || name.trim().startsWith('-')) throw new Error('브랜치 이름이 올바르지 않습니다.');
  const branch = name.trim();
  try { await git(root, ['check-ref-format', '--branch', branch]); }
  catch { throw new Error('브랜치 이름으로 쓸 수 없습니다: ' + branch); }
  const exists = await git(root, ['show-ref', '--verify', '--quiet', 'refs/heads/' + branch]).then(() => true, () => false);
  if (exists) throw new Error('이미 있는 브랜치입니다: ' + branch);
  await git(root, ['branch', '--no-track', branch, hash + '^{commit}']).catch(error => { throw new Error(gitMessage(error) || '브랜치를 만들지 못했습니다.'); });
  return { branch, hash: (await git(root, ['rev-parse', 'refs/heads/' + branch])).trim() };
}

// kind: 'cherry-pick' | 'revert'. 작업 트리에 변경이 있으면 실행하지 않는다. 충돌이면 abort해 원래대로 돌린다.
async function apply(cwd, hash, kind) {
  const root = await repoRoot(cwd);
  checkHash(hash);
  if (kind !== 'cherry-pick' && kind !== 'revert') throw new Error('지원하지 않는 동작입니다.');
  const parents = (await git(root, ['rev-list', '--parents', '-n', '1', hash])).trim().split(/\s+/).slice(1);
  if (parents.length > 1) return { ok: false, reason: 'merge', message: '병합 커밋은 ' + kind + '하지 않습니다(부모를 골라야 합니다). 터미널에서 직접 실행하세요.' };
  if (!await isClean(root)) return { ok: false, reason: 'dirty', message: '커밋하지 않은 변경이 있어 ' + kind + '하지 않았습니다. 먼저 커밋하거나 치워 두세요.' };
  const args = kind === 'revert' ? ['revert', '--no-edit', hash] : ['cherry-pick', hash];
  try { await git(root, args, 30000); }
  catch (error) {
    const message = gitMessage(error);
    await git(root, [kind, '--abort']).catch(() => {});
    return { ok: false, reason: 'conflict', message: kind + '이(가) 끝나지 않아 되돌렸습니다(' + (message || '충돌') + ').' };
  }
  const head = (await git(root, ['log', '-1', '--format=%h%x1f%s'])).trim().split(FIELD);
  return { ok: true, head: head[0], subject: head[1] ?? '' };
}

// G4-8 비교 범위가 없을 때 쓰는 대신 보기: 이 커밋 ↔ 작업 트리.
async function compare(cwd, hash) {
  const root = await repoRoot(cwd);
  checkHash(hash);
  const stat = await git(root, ['diff', '--no-color', '--no-ext-diff', '-M', '--stat', hash + '^{commit}', '--']);
  let patch = await git(root, ['diff', '--no-color', '--no-ext-diff', '-M', hash + '^{commit}', '--'], 20000);
  const truncated = patch.length > PATCH_LIMIT;
  if (truncated) patch = patch.slice(0, PATCH_LIMIT);
  return { root, hash, stat, patch, truncated };
}

// G6: 스테이지된 추가 줄(비밀 값 검사용)과 파일 이름. 너무 크면 앞부분만 본다.
async function stagedDiff(cwd) {
  const root = await repoRoot(cwd);
  const files = (await git(root, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean);
  let diff = files.length ? await git(root, ['diff', '--cached', '--no-color', '--no-ext-diff', '-U0'], 20000) : '';
  const truncated = diff.length > 512 * 1024;
  if (truncated) diff = diff.slice(0, 512 * 1024);
  return { root, files, diff, truncated };
}

module.exports = { history, createBranch, apply, compare, stagedDiff, parseLog, LIMIT };
