// 폴더의 저장소 위치 기억하기(main/repo-paths.cjs): git을 덜 띄우되, 저장소가 달라졌으면 반드시 다시 묻는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepoPaths } = require('../main/repo-paths.cjs');
const changes = require('../changes.cjs');

const run = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', encoding: 'utf8' });
const same = (a, b) => assert.equal(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase());
function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-paths-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const repo = path.join(base, 'repo'), sub = path.join(repo, 'a', 'b');
  fs.mkdirSync(sub, { recursive: true });
  run(repo, 'init', '-q', '-b', 'main');
  run(repo, 'config', 'user.name', 'Test');
  run(repo, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(sub, 'x.txt'), '1\n');
  run(repo, 'add', '.');
  run(repo, 'commit', '-q', '-m', 'init');
  let asked = 0;
  const { locate } = createRepoPaths(async (cwd, args) => { asked++; return (await promisify(execFile)('git', ['-C', cwd, ...args], { windowsHide: true })).stdout; });
  return { base, repo, sub, locate, count: () => { const n = asked; asked = 0; return n; } };
}

test('같은 폴더는 한 번만 묻고, 겹친 물음도 하나로 합친다', async t => {
  const { repo, sub, locate, count } = setup(t);
  const all = await Promise.all(Array.from({ length: 6 }, () => locate(sub)));
  assert.equal(count(), 1);
  for (const found of all) { same(found.root, repo); same(found.gitDir, path.join(repo, '.git')); }
  assert.deepEqual(await locate(sub), all[0], 'git이 적은 글자 그대로');
  assert.equal(count(), 0);
  // 답이 낡은 것을 여럿이 함께 알아채도 한 번만 다시 묻는다.
  fs.renameSync(path.join(repo, '.git'), path.join(repo, 'moved'));
  fs.cpSync(path.join(repo, 'moved'), path.join(repo, '.git'), { recursive: true });
  await Promise.all(Array.from({ length: 6 }, () => locate(sub)));
  assert.equal(count(), 1);
});

test('사이에 새 저장소가 생기거나, 저장소·폴더가 사라지면 다시 묻는다', async t => {
  const { repo, sub, locate, count } = setup(t);
  await locate(sub); await locate(repo); count();
  run(path.join(repo, 'a'), 'init', '-q');
  same((await locate(sub)).root, path.join(repo, 'a'));
  assert.equal(count(), 1);
  same((await locate(repo)).root, repo);
  assert.equal(count(), 0, '바깥 저장소는 그대로다');

  fs.rmSync(path.join(repo, 'a', '.git'), { recursive: true, force: true });
  same((await locate(sub)).root, repo);
  assert.equal(count(), 1, '안쪽 저장소를 지우면 바깥 것으로 돌아간다');

  fs.rmSync(path.join(repo, 'a'), { recursive: true, force: true });
  await assert.rejects(locate(sub), '없어진 폴더는 git의 오류를 그대로 낸다');
  fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });
  await assert.rejects(locate(repo), error => /not a git repository/i.test(error.stderr));
});

test('저장소가 아닌 폴더는 기억하지 않아 git init 뒤에 바로 알아본다', async t => {
  const { base, locate, count } = setup(t);
  const plain = path.join(base, 'plain');
  fs.mkdirSync(plain);
  const failed = await Promise.allSettled([locate(plain), locate(plain)]);
  assert.deepEqual(failed.map(result => result.status), ['rejected', 'rejected']);
  count();
  run(plain, 'init', '-q');
  same((await locate(plain)).root, plain);
  assert.equal(count(), 1);
});

test('worktree의 git 폴더를 알고, 같은 자리에 다른 worktree를 만들면 다시 묻는다', async t => {
  const { base, repo, locate, count } = setup(t);
  const tree = path.join(base, 'tree');
  run(repo, 'worktree', 'add', '-q', '-b', 'one', tree);
  same((await locate(tree)).gitDir, path.join(repo, '.git', 'worktrees', 'tree'));
  await locate(tree);
  assert.equal(count(), 1);
  run(repo, 'worktree', 'remove', tree);
  await assert.rejects(locate(tree));
  const other = path.join(base, 'other');
  fs.mkdirSync(other);
  run(other, 'init', '-q', '-b', 'main');
  run(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
  run(other, 'worktree', 'add', '-q', '-b', 'two', tree);
  same((await locate(tree)).gitDir, path.join(other, '.git', 'worktrees', 'tree'));
});

test('링크를 거친 폴더는 확인할 수 없으므로 매번 묻는다', async t => {
  const { repo, sub, locate, count } = setup(t);
  const link = path.join(repo, 'link');
  fs.symlinkSync(sub, link, 'junction');
  await locate(link); await locate(link);
  assert.equal(count(), 2);
});

test('변경 목록의 줄 수: 스테이지한 것만·안 한 것만·둘 다 있을 때 모두 맞다', async t => {
  const { repo, sub } = setup(t);
  const file = path.join(sub, 'x.txt'), counts = async () => (await changes.status(sub)).files.map(({ kind, added, removed }) => [kind, added, removed]);
  assert.deepEqual(await counts(), []);
  fs.writeFileSync(file, '1\n2\n3\n');
  assert.deepEqual(await counts(), [['unstaged', 2, 0]]);
  run(repo, 'add', '.');
  assert.deepEqual(await counts(), [['staged', 2, 0]]);
  fs.writeFileSync(file, '1\n2\n');
  assert.deepEqual(await counts(), [['staged', 2, 0], ['unstaged', 0, 1]]);
});
