// G2 워크트리 관리(고도화 §6 G2): 표에 쓸 자세한 정보, prune, 기준 브랜치 가져오기(ff만), 정리(삭제).
// 렌더러가 넘긴 경로는 믿지 않고 git worktree 목록으로 원래 저장소와 대상 worktree를 다시 확인한다.
// 정리 순서: (렌더러가 preRemove 훅) → 정션·링크 떼어내기(기존 안전장치) → git worktree remove → 브랜치 삭제(병합된 경우에만).
// 외부 명령은 인자 배열로만 실행한다. 자동 병합·커밋·푸시는 하지 않는다.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const worktreeSetup = require('./worktree-setup.cjs');

const samePath = (first, second) => path.resolve(first).toLowerCase() === path.resolve(second).toLowerCase();
const gitMessage = error => (error?.stderr || error?.message || '').trim().split(/\r?\n/).at(-1);

function git(cwd, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', cwd, ...args],
      { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' } },
      (error, stdout, stderr) => {
        if (error) { error.stderr = String(stderr ?? ''); reject(error); return; }
        resolve(String(stdout ?? ''));
      });
  });
}
const gitOk = (cwd, args) => git(cwd, args).then(() => true, () => false);

// `git worktree list --porcelain -z` → [{ path, head, branch, bare, detached, locked, lockReason, prunable }]
function parseWorktreeList(output) {
  return String(output ?? '').split('\0\0').filter(Boolean).map(block => {
    const fields = block.split('\0').filter(Boolean);
    const read = key => fields.find(field => field === key || field.startsWith(key + ' '));
    const value = key => { const field = read(key); return field && field.length > key.length ? field.slice(key.length + 1) : null; };
    return {
      path: value('worktree'), head: value('HEAD'), branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
      bare: !!read('bare'), detached: !!read('detached'), locked: !!read('locked'), lockReason: value('locked'),
      prunable: !!read('prunable')
    };
  });
}

async function listWorktrees(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.length > 1000) throw new Error('작업 폴더가 올바르지 않습니다.');
  return parseWorktreeList(await git(cwd, ['worktree', 'list', '--porcelain', '-z']));
}

async function mainRoot(cwd) {
  const list = await listWorktrees(cwd);
  if (!list[0]?.path || list[0].bare) throw new Error('기본 worktree를 확인할 수 없습니다.');
  return { root: path.resolve(list[0].path), list };
}

function findEntry(list, directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('worktree 경로가 올바르지 않습니다.');
  const entry = list.slice(1).find(item => item.path && samePath(item.path, directory));
  if (!entry) throw new Error('이 저장소의 추가 worktree가 아닙니다.');
  return entry;
}

async function validBranch(root, name) {
  if (typeof name !== 'string' || !name || name.length > 250 || name.startsWith('-')) return false;
  if (!await gitOk(root, ['check-ref-format', '--branch', name])) return false;
  return gitOk(root, ['show-ref', '--verify', '--quiet', 'refs/heads/' + name]);
}

// 기본 브랜치: origin/HEAD가 가리키는 브랜치, 없으면 기본 worktree의 브랜치.
async function defaultBranch(root, list) {
  const remoteHead = (await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim();
  const fromRemote = remoteHead.replace(/^origin\//, '');
  if (fromRemote && await validBranch(root, fromRemote)) return fromRemote;
  for (const name of ['main', 'master', list[0]?.branch]) if (name && await validBranch(root, name)) return name;
  return null;
}

// 표의 정션 열: 얕게(2단계) 본다. 정리할 때는 worktree-setup의 전체 검사를 쓴다.
async function shallowLinks(worktree, depth = 2) {
  const top = path.resolve(worktree);
  const found = [];
  const walk = async (directory, level) => {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (directory === top && entry.name.toLowerCase() === '.git') continue;
      const full = path.join(directory, entry.name);
      const info = await fs.lstat(full).catch(() => null);
      if (!info) continue;
      if (info.isSymbolicLink()) {
        let target = null;
        try { target = path.resolve(directory, (await fs.readlink(full)).replace(/^\\\\\?\\/, '')); } catch { /* 모르면 바깥으로 본다 */ }
        if (!target || !worktreeSetup.within(target, top)) found.push(path.relative(top, full).split(path.sep).join('/'));
      } else if (info.isDirectory() && level < depth && entry.name !== 'node_modules') {
        await walk(full, level + 1);
      }
    }
  };
  await walk(top, 1);
  return found.slice(0, 20);
}

// links를 주면(표: 얕은 검사) 그것을 쓰고, 없으면 전체 검사(정리·빨리 감기 판단)를 한다.
async function dirtyCount(worktree, given) {
  const links = given ?? (await worktreeSetup.findOuterLinks(worktree)).links;
  const entries = (await git(worktree, ['status', '--porcelain', '-z', '--untracked-files=normal'])).split('\0').filter(Boolean)
    // 이름 바꾸기(R/C)는 원래 이름이 다음 칸에 따로 온다.
    .filter((entry, index, all) => !(index > 0 && /^[RC]/.test(all[index - 1]) && !/^.. /.test(entry)));
  return worktreeSetup.withoutLinks(entries, links).length;
}

// 표 한 줄씩. bases: { <worktree 경로(소문자)>: 기준 브랜치 }(작업의 task.worktree.base).
async function details(cwd, options = {}) {
  const { root, list } = await mainRoot(cwd);
  const fallback = await defaultBranch(root, list);
  const bases = options?.bases && typeof options.bases === 'object' ? options.bases : {};
  const mergedCache = new Map();
  const mergedFor = base => {
    if (!mergedCache.has(base)) {
      mergedCache.set(base, git(root, ['for-each-ref', '--merged=refs/heads/' + base, '--format=%(refname:short)', 'refs/heads'])
        .then(output => new Set(output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)), () => new Set()));
    }
    return mergedCache.get(base);
  };
  const rows = await Promise.all(list.map(async (entry, index) => {
    const row = { ...entry, path: entry.path ? path.resolve(entry.path) : null, main: index === 0, base: null, ahead: null, behind: null,
      changes: null, lastCommitAt: null, merged: null, links: [] };
    if (entry.bare || !entry.path) return row;
    const wanted = bases[path.resolve(entry.path).toLowerCase()];
    const base = typeof wanted === 'string' && await validBranch(root, wanted) ? wanted : fallback;
    row.base = base;
    if (entry.prunable) return row;
    const links = await shallowLinks(entry.path).catch(() => []);
    const [counts, changes, last] = await Promise.all([
      base && base !== entry.branch ? git(entry.path, ['rev-list', '--left-right', '--count', 'refs/heads/' + base + '...HEAD']).catch(() => null) : Promise.resolve('0 0'),
      dirtyCount(entry.path, links.map(relative => ({ relative }))).catch(() => null),
      git(entry.path, ['log', '-1', '--format=%ct', 'HEAD']).catch(() => '')
    ]);
    if (counts) {
      const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
      row.behind = Number.isFinite(behind) ? behind : null;
      row.ahead = Number.isFinite(ahead) ? ahead : null;
    }
    row.changes = changes;
    row.lastCommitAt = /^\d+$/.test(last.trim()) ? Number(last.trim()) * 1000 : null;
    row.links = links;
    if (base && entry.branch && !row.main && entry.branch !== base) row.merged = (await mergedFor(base)).has(entry.branch);
    return row;
  }));
  return { root, defaultBranch: fallback, rows, prunable: rows.filter(row => row.prunable).length };
}

async function prune(cwd) {
  const { root } = await mainRoot(cwd);
  const before = (await listWorktrees(root)).filter(item => item.prunable).length;
  await git(root, ['worktree', 'prune']);
  const after = (await listWorktrees(root)).filter(item => item.prunable).length;
  return { pruned: before - after };
}

// 기준 브랜치 가져오기: merge --ff-only만 한다. 빨리 감기가 안 되거나 변경이 있으면 실행하지 않고 이유만 돌려준다.
async function fastForward(cwd, directory, base) {
  const { root, list } = await mainRoot(cwd);
  const entry = samePath(list[0].path, directory) ? list[0] : findEntry(list, directory);
  if (entry.prunable || entry.bare) throw new Error('폴더가 없는 worktree입니다.');
  if (!await validBranch(root, base)) throw new Error('기준 브랜치가 올바르지 않습니다.');
  if (entry.branch === base) return { ok: false, reason: 'same', message: '기준 브랜치 자신입니다.' };
  const target = path.resolve(entry.path);
  const behind = Number((await git(target, ['rev-list', '--count', 'HEAD..refs/heads/' + base])).trim()) || 0;
  if (!behind) return { ok: false, reason: 'up-to-date', message: '이미 기준 브랜치를 포함합니다.' };
  if (!await gitOk(target, ['merge-base', '--is-ancestor', 'HEAD', 'refs/heads/' + base])) {
    return { ok: false, reason: 'diverged', message: '갈라져 있어 빨리 감기할 수 없습니다. 충돌 가능성이 있어 실행하지 않았습니다. 터미널에서 직접 병합하거나 리베이스하세요.' };
  }
  const dirty = await dirtyCount(target);
  if (dirty) return { ok: false, reason: 'dirty', message: '커밋하지 않은 변경 ' + dirty + '개가 있어 실행하지 않았습니다.' };
  try { await git(target, ['merge', '--ff-only', 'refs/heads/' + base], 60000); }
  catch (error) { return { ok: false, reason: 'failed', message: '빨리 감기하지 못했습니다: ' + gitMessage(error) }; }
  return { ok: true, behind, head: (await git(target, ['rev-parse', 'HEAD'])).trim() };
}

// 정리(삭제). options: { force, deleteBranch, base }. 변경이 있으면 force 없이는 지우지 않는다(force면 먼저 백업 ref).
async function remove(cwd, directory, options = {}) {
  const force = options === true || options?.force === true;
  const { root, list } = await mainRoot(cwd);
  const entry = findEntry(list, directory);
  if (entry.locked) throw new Error('잠긴 worktree입니다. git worktree unlock 뒤에 정리하세요.');
  const target = path.resolve(entry.path);
  let backup = null;
  let removed = false;
  if (!entry.prunable) {
    const dirty = await dirtyCount(target);
    if (dirty && !force) return { removed: false, dirty };
    if (dirty) {
      const name = (path.basename(target).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'worktree').slice(0, 60);
      backup = (await require('../checkpoints.cjs').backupWorktree(target, name)).ref;
    }
    // git worktree remove는 정션을 따라 들어가 원본까지 지울 수 있다. 링크를 먼저 떼고, 실패하면 되돌린다.
    const { detached } = await worktreeSetup.detachOuterLinks(target);
    try {
      await git(root, ['worktree', 'remove', ...(force ? ['--force'] : []), '--', target], 60000);
      removed = true;
    } catch (error) {
      const still = (await listWorktrees(root)).some(item => item.path && samePath(item.path, target));
      if (still) {
        await worktreeSetup.restoreLinks(detached);
        throw new Error(/permission denied|being used|busy|resource|invalid argument/i.test(gitMessage(error))
          ? 'worktree 폴더를 사용 중입니다. 그 폴더의 터미널·편집기를 닫고 다시 시도하세요.' : 'worktree를 지우지 못했습니다: ' + gitMessage(error));
      }
      await git(root, ['worktree', 'prune']);
      await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
      removed = true;
    }
  } else {
    await git(root, ['worktree', 'prune']);
    removed = true;
  }
  // 브랜치는 사용자가 고르고(기본: 병합된 경우만 체크) 기준 브랜치의 조상일 때만 지운다.
  let branchDeleted = false;
  const branch = entry.branch;
  if (options?.deleteBranch === true && branch && branch !== list[0].branch) {
    const base = await validBranch(root, options.base) ? options.base : await defaultBranch(root, list);
    const merged = !!base && base !== branch && await gitOk(root, ['merge-base', '--is-ancestor', 'refs/heads/' + branch, 'refs/heads/' + base]);
    if (merged) branchDeleted = await gitOk(root, ['branch', '-D', '--', branch]);
  }
  return { removed, branch, branchDeleted, branchKept: !!branch && !branchDeleted, backup };
}

module.exports = { parseWorktreeList, listWorktrees, details, prune, fastForward, remove, shallowLinks, defaultBranch, git, gitMessage };
