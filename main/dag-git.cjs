// U5: DAG 실행의 Git 규칙(F7, docs/design/u5-u7-design.md §4).
//  - 노드 하나 = worktree 하나·브랜치 하나(changes.createTaskWorktree, 시작은 실행의 baseSha).
//  - 의존 노드의 결과는 그 브랜치를 위상 순서로 merge --no-ff 해서 받는다. 충돌하면 merge를 되돌리고 알린다(자동 해결 없음).
//  - 노드의 결과는 커밋뿐이다. 끝 검사는 커밋 안 한 변경, HEAD, startSha 이후 바뀐 파일과 줄 수를 사실로만 돌려준다
//    (범위 판정은 렌더러의 scope-glob.mjs가 한다).
//  - 통합: baseSha에서 새 worktree를 만들어 끝난 노드 브랜치를 합친다. 사용자 브랜치에 넣는 것은 버튼으로만(mergeIntoBase).
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const shaPattern = /^[0-9a-f]{40,64}$/;
const runIdPattern = /^pipe-\d{10,16}-[a-z0-9]{3,12}$/;
const nodeIdPattern = /^[a-z0-9][a-z0-9-]{0,39}$/;
const branchPattern = /^agent\/[a-z0-9-]+-[0-9a-f]{8}$/;
const mergeTimeout = 120000;

const gitMessage = error => (error?.stderr || error?.message || '').trim().split(/\r?\n/).at(-1);

function createDagGit({ git, createTaskWorktree }) {
  const lines = text => String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);

  // Hermit이 만든 worktree 경로(…\<저장소>.worktrees\<slug>-<id8>)만 받는다.
  function checkWorktreePath(dir) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('worktree 경로가 올바르지 않습니다.');
    const target = path.resolve(dir);
    if (!path.dirname(target).toLowerCase().endsWith('.worktrees')) throw new Error('Hermit이 만든 worktree가 아닙니다.');
    return target;
  }
  const checkSha = (sha, label = '기준 커밋') => {
    if (typeof sha !== 'string' || !shaPattern.test(sha)) throw new Error(label + '이 올바르지 않습니다.');
    return sha;
  };
  const checkBranches = list => {
    if (!Array.isArray(list) || list.length > 20) throw new Error('합칠 브랜치 목록이 올바르지 않습니다.');
    return list.map(item => {
      if (!item || !branchPattern.test(item.branch ?? '') || !nodeIdPattern.test(item.nodeId ?? '')) throw new Error('합칠 브랜치가 올바르지 않습니다.');
      return { nodeId: item.nodeId, branch: item.branch };
    });
  };

  const head = async dir => (await git(dir, ['rev-parse', 'HEAD'])).trim();
  const dirtyFiles = async dir => lines(await git(dir, ['status', '--porcelain', '--untracked-files=all']));
  const unmerged = async dir => lines(await git(dir, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''));
  const merging = async dir => !!(await git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).catch(() => '')).trim();

  // 브랜치를 차례로 합친다. 충돌이면 그 merge를 되돌리고 { conflict, nodeId, files }.
  async function mergeAll(dir, branches) {
    for (const { nodeId, branch } of branches) {
      try { await git(dir, ['merge', '--no-ff', '--no-edit', branch], mergeTimeout); }
      catch (error) {
        const files = await unmerged(dir);
        await git(dir, ['merge', '--abort']).catch(() => {});
        if (files.length) return { conflict: true, nodeId, files };
        throw new Error(`'${nodeId}' 결과를 합치지 못했습니다: ${gitMessage(error)}`);
      }
    }
    return { conflict: false, files: [] };
  }

  // 실행 시작: 기준 커밋·브랜치와, 커밋 안 한 변경이 있는지(스레드에 들어가지 않으므로 경고용).
  async function runStart(cwd) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('작업 폴더가 올바르지 않습니다.');
    let baseSha;
    try { baseSha = await head(cwd); }
    catch (error) {
      if (/not a git repository/i.test(error?.stderr ?? '')) throw new Error('Git 저장소에서만 DAG 실행을 할 수 있습니다.');
      throw new Error('기준 커밋을 읽지 못했습니다: ' + gitMessage(error));
    }
    const baseBranch = (await git(cwd, ['branch', '--show-current'])).trim();
    const dirty = await dirtyFiles(cwd);
    return { baseSha, baseBranch, dirty: dirty.length > 0, dirtyCount: dirty.length };
  }

  // 노드 준비: baseSha에서 worktree를 만들고 의존 노드 브랜치를 합친다. 충돌해도 worktree는 남긴다(직접 해결할 수 있게).
  async function nodePrepare({ cwd, runId, nodeId, attempt, baseSha, deps = [] } = {}) {
    if (!runIdPattern.test(runId ?? '') || !nodeIdPattern.test(nodeId ?? '') || !Number.isInteger(attempt) || attempt < 1 || attempt > 99) {
      throw new Error('노드 정보가 올바르지 않습니다.');
    }
    checkSha(baseSha);
    const branches = checkBranches(deps);
    const worktreeId = randomUUID();
    const name = `${runId.slice(-5)}-${nodeId}-a${attempt}`.slice(0, 80);
    const created = await createTaskWorktree(cwd, name, worktreeId, baseSha);
    const merged = await mergeAll(created.path, branches);
    return {
      worktreeId, path: created.path, branch: created.branch, root: created.root, base: created.base,
      startSha: await head(created.path), conflict: merged.conflict, conflictNode: merged.nodeId ?? null, files: merged.files
    };
  }

  // 충돌을 사용자가 직접 해결한 뒤: 아직 merge 중이거나 해결 안 된 파일이 있으면 알리고, 아니면 새 startSha.
  async function nodeResume({ path: dir } = {}) {
    const target = checkWorktreePath(dir);
    const files = await unmerged(target);
    const inMerge = await merging(target);
    return { ready: !files.length && !inMerge, merging: inMerge, files, startSha: await head(target) };
  }

  const shortstat = text => {
    const pick = pattern => Number(pattern.exec(text)?.[1] ?? 0);
    return { files: pick(/(\d+) files? changed/), add: pick(/(\d+) insertions?\(\+\)/), del: pick(/(\d+) deletions?\(-\)/) };
  };

  // 노드 끝 검사: 커밋 안 한 변경, HEAD, startSha 이후 바뀐 파일(의존 노드에서 합친 변경은 포함되지 않음).
  async function nodeCheck({ path: dir, startSha } = {}) {
    const target = checkWorktreePath(dir);
    checkSha(startSha, '시작 커밋');
    const dirty = await dirtyFiles(target);
    const headSha = await head(target);
    const changed = lines(await git(target, ['diff', '--name-only', startSha + '..' + headSha]));
    const diffstat = shortstat(await git(target, ['diff', '--shortstat', startSha + '..' + headSha]));
    return { dirty: dirty.length > 0, dirtyFiles: dirty.slice(0, 50), headSha, changed: changed.slice(0, 500), diffstat };
  }

  // [Hermit이 커밋]: 사용자가 눌렀을 때만. 신원은 사용자 git 설정을 쓴다.
  async function nodeCommit({ path: dir, message } = {}) {
    const target = checkWorktreePath(dir);
    const text = String(message ?? '').replace(/[\x00-\x08\x0b-\x1f]/g, ' ').trim().slice(0, 200);
    if (!text) throw new Error('커밋 메시지가 없습니다.');
    if (!(await dirtyFiles(target)).length) return { committed: false, headSha: await head(target) };
    await git(target, ['add', '-A']);
    try { await git(target, ['commit', '-m', text], 60000); }
    catch (error) { throw new Error('커밋하지 못했습니다: ' + gitMessage(error)); }
    return { committed: true, headSha: await head(target) };
  }

  // 통합: baseSha에서 새 worktree를 만들고 끝난 노드 브랜치를 위상 순서로 합친다.
  async function integrate({ cwd, runId, baseSha, branches = [] } = {}) {
    if (!runIdPattern.test(runId ?? '')) throw new Error('실행 ID가 올바르지 않습니다.');
    checkSha(baseSha);
    const list = checkBranches(branches);
    if (!list.length) throw new Error('합칠 노드 결과가 없습니다.');
    const worktreeId = randomUUID();
    const created = await createTaskWorktree(cwd, `run-${runId.slice(-5)}-all`, worktreeId, baseSha);
    const merged = await mergeAll(created.path, list);
    return {
      worktreeId, path: created.path, branch: created.branch, headSha: await head(created.path),
      conflict: merged.conflict, conflictNode: merged.nodeId ?? null, files: merged.files
    };
  }

  // [기준 브랜치에 병합]: cwd가 그 브랜치에 있고 커밋 안 한 변경이 없어야 한다.
  // 기준 브랜치가 baseSha에서 움직이지 않았으면 fast-forward, 움직였으면 allowMerge(확인을 거친 경우)일 때만 merge --no-ff.
  async function inspectMerge({cwd,baseBranch,headSha}={}) {
    if (typeof cwd!=='string' || !path.isAbsolute(cwd)) throw Error('작업 폴더를 확인하세요.');
    checkSha(headSha);
    const current=(await git(cwd,['branch','--show-current'])).trim();
    if (!current || current!==baseBranch) return {ok:false,reason:'branch-moved'};
    const tip=await head(cwd);
    if (tip===headSha) return {ok:true,mode:'ff',headSha:tip};
    const parents=(await git(cwd,['show','-s','--format=%P',tip])).trim().split(' ');
    if (parents.slice(1).includes(headSha)) return {ok:true,mode:'merge',headSha:tip};
    return {ok:false,reason:'unknown'};
  }

  async function mergeIntoBase({ cwd, baseBranch, baseSha, branch, allowMerge = false } = {}) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('작업 폴더가 올바르지 않습니다.');
    checkSha(baseSha);
    if (!branchPattern.test(branch ?? '')) throw new Error('합칠 브랜치가 올바르지 않습니다.');
    const current = (await git(cwd, ['branch', '--show-current'])).trim();
    if (!current || current !== baseBranch) return { ok: false, reason: 'branch-moved', current };
    if ((await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim()) return { ok: false, reason: 'dirty' };
    const now = await head(cwd);
    if (now === baseSha) {
      await git(cwd, ['merge', '--ff-only', branch], mergeTimeout);
      return { ok: true, mode: 'ff', headSha: await head(cwd) };
    }
    if (!allowMerge) return { ok: false, reason: 'base-moved', headSha: now };
    const merged = await mergeAll(cwd, [{ nodeId: 'integration', branch }]);
    if (merged.conflict) return { ok: false, reason: 'conflict', files: merged.files };
    return { ok: true, mode: 'merge', headSha: await head(cwd) };
  }

  // U7-C: PR head 커밋을 원격에서 가져온다(git fetch origin pull/<n>/head → FETCH_HEAD).
  async function fetchPrHead({ cwd, number } = {}) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('작업 폴더가 올바르지 않습니다.');
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('잘못된 PR 번호입니다.');
    try {
      await git(cwd, ['fetch', 'origin', `pull/${number}/head`], mergeTimeout);
    } catch (error) {
      throw new Error(`PR #${number} 커밋을 가져오지 못했습니다: ${gitMessage(error)}`);
    }
    const sha = (await git(cwd, ['rev-parse', 'FETCH_HEAD'])).trim();
    checkSha(sha, 'PR 커밋');
    return { sha };
  }

  return { runStart, nodePrepare, nodeResume, nodeCheck, nodeCommit, integrate, inspectMerge, mergeIntoBase, fetchPrHead };
}

module.exports = { createDagGit, branchPattern };
