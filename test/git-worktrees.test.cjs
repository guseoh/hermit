const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const worktrees = require('../main/git-worktrees.cjs');

function setup() {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-wt-')));
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { windowsHide: true, stdio: 'pipe' }).toString();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 'T');
  const commit = (cwd, file, text) => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', file); git(cwd, 'commit', '-q', '-m', file); };
  commit(root, 'a.txt', 'a');
  return { base, root, git, commit };
}

test('worktree 목록 파싱: locked·prunable·detached', () => {
  const text = 'worktree C:/r\0HEAD ' + 'a'.repeat(40) + '\0branch refs/heads/main\0\0' +
    'worktree C:/r-x\0HEAD ' + 'b'.repeat(40) + '\0detached\0locked reason here\0\0' +
    'worktree C:/gone\0HEAD ' + 'c'.repeat(40) + '\0branch refs/heads/gone\0prunable gitdir file points to non-existent location\0\0';
  const list = worktrees.parseWorktreeList(text);
  assert.deepEqual(list.map(item => [item.branch, item.detached, item.locked, item.lockReason, item.prunable]),
    [['main', false, false, null, false], [null, true, true, 'reason here', false], ['gone', false, false, null, true]]);
});

test('표: ahead/behind·변경 수·병합 여부·정션 열, 병합 판정은 기준 브랜치와 맞는다', async () => {
  const { base, root, git, commit } = setup();
  const merged = path.join(base, 'merged');
  const ahead = path.join(base, 'ahead');
  git(root, 'worktree', 'add', '-q', '-b', 'feat-merged', merged);
  commit(merged, 'm.txt', 'm');
  git(root, 'merge', '-q', '--ff-only', 'feat-merged');
  git(root, 'worktree', 'add', '-q', '-b', 'feat-ahead', ahead);
  commit(ahead, 'x.txt', 'x');
  commit(root, 'b.txt', 'b');
  fs.writeFileSync(path.join(ahead, 'dirty.txt'), 'dirty');
  // 공유 정션(node_modules)은 변경으로 세지 않는다.
  const shared = path.join(base, 'shared-node-modules');
  fs.mkdirSync(shared);
  fs.writeFileSync(path.join(shared, 'keep.js'), 'keep');
  fs.symlinkSync(shared, path.join(ahead, 'node_modules'), 'junction');
  const result = await worktrees.details(root);
  assert.equal(result.defaultBranch, 'main');
  const byBranch = Object.fromEntries(result.rows.map(row => [row.branch, row]));
  assert.equal(byBranch.main.main, true);
  assert.equal(byBranch['feat-merged'].merged, true);
  assert.equal(byBranch['feat-ahead'].merged, false);
  assert.deepEqual([byBranch['feat-ahead'].ahead, byBranch['feat-ahead'].behind], [1, 1]);
  assert.equal(byBranch['feat-ahead'].changes, 1, 'dirty.txt만(정션 제외)');
  assert.deepEqual(byBranch['feat-ahead'].links, ['node_modules']);
  assert.equal(byBranch['feat-merged'].changes, 0);
  assert.ok(byBranch['feat-ahead'].lastCommitAt > 0);
  // 기준을 작업 정보로 바꿀 수 있다.
  const other = await worktrees.details(root, { bases: { [ahead.toLowerCase()]: 'feat-merged' } });
  assert.equal(other.rows.find(row => row.branch === 'feat-ahead').base, 'feat-merged');

  // 정리: 변경이 있으면 force 없이 지우지 않는다. force면 백업 ref를 남기고, 정션 너머 원본은 남는다.
  const refused = await worktrees.remove(root, ahead, { force: false });
  assert.deepEqual(refused, { removed: false, dirty: 1 });
  const forced = await worktrees.remove(root, ahead, { force: true, deleteBranch: true, base: 'main' });
  assert.equal(forced.removed, true);
  assert.match(forced.backup, /^refs\/workbench\/discarded\//);
  assert.equal(forced.branchDeleted, false, '병합 안 된 브랜치는 지우지 않는다');
  assert.ok(fs.existsSync(path.join(shared, 'keep.js')), '정션 원본이 남는다');
  assert.ok(!fs.existsSync(ahead));
  const cleaned = await worktrees.remove(root, merged, { deleteBranch: true, base: 'main' });
  assert.deepEqual([cleaned.removed, cleaned.branchDeleted], [true, true]);
  await assert.rejects(worktrees.remove(root, root, {}), /추가 worktree가 아닙니다/);
  fs.rmSync(base, { recursive: true, force: true });
});

test('기준 브랜치 가져오기: ff만, 갈라졌거나 변경이 있으면 실행하지 않는다', async () => {
  const { base, root, git, commit } = setup();
  const behind = path.join(base, 'behind');
  const diverged = path.join(base, 'diverged');
  git(root, 'worktree', 'add', '-q', '-b', 'behind', behind);
  git(root, 'worktree', 'add', '-q', '-b', 'diverged', diverged);
  commit(diverged, 'd.txt', 'd');
  commit(root, 'n.txt', 'n');
  const ok = await worktrees.fastForward(root, behind, 'main');
  assert.equal(ok.ok, true);
  assert.equal(git(behind, 'rev-parse', 'HEAD').trim(), git(root, 'rev-parse', 'main').trim());
  const no = await worktrees.fastForward(root, diverged, 'main');
  assert.deepEqual([no.ok, no.reason], [false, 'diverged']);
  assert.equal((await worktrees.fastForward(root, behind, 'main')).reason, 'up-to-date');
  commit(root, 'm.txt', 'm');
  fs.writeFileSync(path.join(behind, 'wip.txt'), 'wip');
  assert.equal((await worktrees.fastForward(root, behind, 'main')).reason, 'dirty');
  await assert.rejects(worktrees.fastForward(root, behind, '--evil'), /기준 브랜치/);
  // prune: 폴더가 사라진 worktree만 지운다.
  fs.rmSync(diverged, { recursive: true, force: true });
  assert.equal((await worktrees.details(root)).prunable, 1);
  assert.deepEqual(await worktrees.prune(root), { pruned: 1 });
  fs.rmSync(base, { recursive: true, force: true });
});
