// Phase 3: 검토 범위와 변경 지문, worktree 준비 상태.
// - 검토 범위: 미커밋(HEAD → 지금 작업 트리) 또는 기준 브랜치 대비(merge-base → 지금 작업 트리).
//   작업 트리는 체크포인트와 같은 방법(임시 인덱스에 add -A 후 write-tree)으로 트리를 만들어 새 파일까지 같은 diff로 본다.
// - 변경 지문: 파일마다 기준 쪽 blob과 작업 트리 쪽 blob 해시를 묶은 값. diff 내용이 같으면 같고, 다시 고치면 바뀐다.
//   그래서 "검토함"으로 둔 뒤 다시 바뀐 파일만 "다시 검토"로 고를 수 있다.
// - worktree 준비 상태: 브랜치·기준 커밋·경로, 공유 폴더 정션과 lockfile 일치, 원본에만 있는 .env 파일.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { snapshotTree } = require('../checkpoints.cjs');

const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const shaPattern = /^[0-9a-f]{40,64}$/;
const refPattern = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/@{}^~-]{1,200}$/;
const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'];
const maxFiles = 2000;

const fingerprint = (oldBlob, newBlob) => crypto.createHash('sha1').update(oldBlob + ':' + newBlob).digest('hex').slice(0, 16);
const short = value => value ? value.slice(0, 8) : '';

async function rootOf(changes, cwd) {
  if (typeof cwd !== 'string' || !cwd || !path.isAbsolute(cwd)) return null;
  return (await changes.repositoryPaths(cwd))?.root ?? null;
}

async function revParse(changes, root, ref) {
  const value = (await changes.git(root, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']).catch(() => '')).trim();
  return shaPattern.test(value) ? value : null;
}

// 기준 브랜치: 원격 기본 브랜치(origin/HEAD)가 있으면 그것, 없으면 로컬 main·master 중 있는 것.
async function defaultBase(changes, root) {
  const remote = (await changes.git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim();
  if (remote && await revParse(changes, root, remote)) return remote;
  for (const name of ['main', 'master', 'origin/main', 'origin/master']) if (await revParse(changes, root, name)) return name;
  return null;
}

// diff --raw -z: ":old_mode new_mode old_blob new_blob status\0path\0"
function parseRaw(output) {
  const tokens = output.split('\0');
  const files = [];
  for (let index = 0; index < tokens.length - 1; index++) {
    const header = tokens[index];
    if (!header.startsWith(':')) continue;
    const [, , oldBlob, newBlob, status] = header.slice(1).split(' ');
    const name = tokens[++index];
    if (name) files.push({ name, status: status[0], fingerprint: fingerprint(oldBlob, newBlob) });
  }
  return files;
}

function parseNumstat(output) {
  const counts = new Map();
  for (const record of output.split('\0')) {
    const [added, removed, ...parts] = record.split('\t');
    if (removed === undefined) continue;
    counts.set(parts.join('\t'), { added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) });
  }
  return counts;
}

// scope: 'uncommitted' | 'branch'. base는 기준 브랜치 이름(없으면 기본값).
async function reviewScope(changes, cwd, options = {}) {
  const root = await rootOf(changes, cwd);
  if (!root) return { root: null, files: [] };
  const scope = options.scope === 'branch' ? 'branch' : 'uncommitted';
  const head = await revParse(changes, root, 'HEAD');
  const branch = head ? (await changes.git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim() : '';
  let baseRef = 'HEAD';
  let baseCommit = head;
  let mergeBase = null;
  if (scope === 'branch') {
    const requested = typeof options.base === 'string' && refPattern.test(options.base) ? options.base : null;
    baseRef = requested ?? await defaultBase(changes, root);
    if (!baseRef) return { root, scope, head, branch: branch === 'HEAD' ? '' : branch, error: '기준 브랜치를 찾지 못했습니다.', files: [] };
    const baseHead = await revParse(changes, root, baseRef);
    if (!baseHead) return { root, scope, head, branch, baseRef, error: baseRef + ' 브랜치를 찾지 못했습니다.', files: [] };
    mergeBase = head ? (await changes.git(root, ['merge-base', 'HEAD', baseHead]).catch(() => '')).trim() : '';
    if (!shaPattern.test(mergeBase)) return { root, scope, head, branch, baseRef, error: baseRef + '와 공통 조상이 없습니다.', files: [] };
    baseCommit = mergeBase;
  }
  const { tree } = await snapshotTree(root);
  const from = baseCommit ?? emptyTree;
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--full-index'];
  const [raw, numstat] = await Promise.all([
    changes.git(root, [...args, '--raw', '-z', from, tree], 30000),
    changes.git(root, [...args, '--numstat', '-z', from, tree], 30000).catch(() => '')
  ]);
  const counts = parseNumstat(numstat);
  const files = parseRaw(raw).slice(0, maxFiles).map(file => ({ ...file, ...(counts.get(file.name) ?? {}) }));
  return { root, scope, head, branch: branch === 'HEAD' ? '' : branch, baseRef, baseCommit, mergeBase, tree, files };
}

// 범위 diff 한 파일: base(커밋) → 지금 작업 트리. 파일 이름은 지금 범위에 있는 것만 받는다.
async function reviewDiff(changes, cwd, base, name, options) {
  const root = await rootOf(changes, cwd);
  if (!root) throw new Error('Git 작업 폴더를 찾을 수 없습니다.');
  if (typeof base !== 'string' || !(shaPattern.test(base) || base === emptyTree)) throw new Error('잘못된 기준 커밋입니다.');
  if (typeof name !== 'string' || !name) throw new Error('파일 이름이 없습니다.');
  const { tree } = await snapshotTree(root);
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', ...(options?.ignoreWhitespace === true ? ['-w'] : []), base, tree, '--', name];
  try { return await changes.git(root, args, 30000); }
  catch (error) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return error.stdout + '\n… (일부만 표시)';
    throw error;
  }
}

async function hashFile(file) {
  try { return crypto.createHash('sha1').update(await fs.readFile(file)).digest('hex'); }
  catch { return null; }
}

// worktree 준비 상태. stages: 브랜치·Worktree·정션·환경, 각각 state: ok | warn | none.
async function worktreeReadiness(changes, cwd) {
  const root = await rootOf(changes, cwd);
  if (!root) return null;
  const list = await changes.worktrees(root).catch(() => []);
  const main = list[0]?.path ? path.resolve(list[0].path) : root;
  const same = (first, second) => path.resolve(first).toLowerCase() === path.resolve(second).toLowerCase();
  const isWorktree = !same(main, root);
  const entry = list.find(item => item.path && same(item.path, root));
  const head = await revParse(changes, root, 'HEAD');
  const branch = entry?.branch ?? '';
  const mainBranch = list[0]?.branch ?? '';
  const baseCommit = isWorktree && head && mainBranch
    ? (await changes.git(root, ['merge-base', 'HEAD', 'refs/heads/' + mainBranch]).catch(() => '')).trim() || null : null;
  const stages = [];
  stages.push({ id: 'branch', label: '브랜치', state: branch ? 'ok' : 'warn',
    detail: branch ? branch + (baseCommit ? ' · 기준 ' + (mainBranch ? mainBranch + ' ' : '') + short(baseCommit) : '') : '분리된 HEAD ' + short(head) });
  stages.push({ id: 'worktree', label: 'Worktree', state: isWorktree ? 'ok' : 'none', detail: isWorktree ? root : '기본 작업 폴더' });

  // 맨 위 항목 중 폴더 밖을 가리키는 링크(정션)만 본다. 공유 의존성이면 lockfile이 원본과 같아야 안전하다.
  const links = [];
  if (isWorktree) {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const item of entries) {
      if (item.name.toLowerCase() === '.git') continue;
      const full = path.join(root, item.name);
      const info = await fs.lstat(full).catch(() => null);
      if (!info?.isSymbolicLink()) continue;
      let target = null;
      try { target = path.resolve(root, (await fs.readlink(full)).replace(/^\\\\\?\\/, '')); } catch { /* 대상을 읽지 못함 */ }
      const alive = await fs.stat(full).then(() => true, () => false);
      links.push({ name: item.name, target, alive });
    }
  }
  const lockDiffers = [];
  if (isWorktree) {
    for (const name of lockfiles) {
      const [left, right] = await Promise.all([hashFile(path.join(main, name)), hashFile(path.join(root, name))]);
      if (left && right && left !== right) lockDiffers.push(name);
    }
  }
  const broken = links.filter(link => !link.alive);
  const sharesDependencies = links.some(link => link.name.toLowerCase() === 'node_modules');
  let junction;
  if (!isWorktree) junction = { state: 'none', detail: '해당 없음' };
  else if (!links.length) junction = { state: 'none', detail: '공유 폴더 없음' };
  else if (broken.length) junction = { state: 'warn', detail: '끊긴 정션: ' + broken.map(link => link.name).join(', ') };
  else if (sharesDependencies && lockDiffers.length) junction = { state: 'warn', detail: links.map(link => link.name).join(', ') + ' · lockfile 다름(' + lockDiffers.join(', ') + ')' };
  else junction = { state: 'ok', detail: links.map(link => link.name).join(', ') + (sharesDependencies ? ' · lockfile 같음' : '') };
  stages.push({ id: 'junction', label: '정션', ...junction });

  // 원본에는 있는데 worktree에 없는 .env* 파일(커밋하지 않는 설정이라 worktree에 자동으로 오지 않는다).
  let env = { state: 'none', detail: '해당 없음' };
  if (isWorktree) {
    const names = (await fs.readdir(main, { withFileTypes: true }).catch(() => []))
      .filter(item => item.isFile() && /^\.env(\..+)?$/i.test(item.name) && !/\.(example|sample|template)$/i.test(item.name)).map(item => item.name);
    const missing = [];
    for (const name of names) if (!(await fs.stat(path.join(root, name)).then(() => true, () => false))) missing.push(name);
    env = !names.length ? { state: 'none', detail: '.env 파일 없음' }
      : missing.length ? { state: 'warn', detail: '없음: ' + missing.join(', ') } : { state: 'ok', detail: names.join(', ') };
  }
  stages.push({ id: 'env', label: '환경', ...env });
  return { root, main, isWorktree, branch, head, mainBranch, baseCommit, links, lockDiffers, stages };
}

module.exports = { reviewScope, reviewDiff, worktreeReadiness, defaultBase, parseRaw, fingerprint, emptyTree };
