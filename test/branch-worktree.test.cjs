// F-3: 대화를 갈라 나눌 때 쓰는 worktree. 갈라지는 순간의 파일(커밋하지 않은 것까지)에서 두 쪽이 똑같이 시작해야 견줄 수 있다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { branchWorktree } = require('../main/branch-worktree.cjs');
const changes = require('../changes.cjs');

const read = async file => (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n');
async function setup(t, { commit = true } = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hermit-branch-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'repo');
  await fs.mkdir(path.join(root, 'app'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  git(root, 'init', '-q', '-b', 'main'); git(root, 'config', 'user.email', 'test@example.org'); git(root, 'config', 'user.name', 'test');
  await fs.writeFile(path.join(root, 'app', 'a.txt'), 'base\n'); await fs.writeFile(path.join(root, '.gitignore'), 'secret.txt\n');
  if (commit) { git(root, 'add', '.'); git(root, 'commit', '-qm', 'base'); }
  return { root, git };
}

test('바뀐 것이 없으면 지금 커밋에서 시작한다(체크포인트 커밋을 끼우지 않는다)', async t => {
  const { root, git } = await setup(t);
  const made = await branchWorktree(root, '로그인 고치기', randomUUID(), randomUUID());
  assert.deepEqual([made.head, made.source, made.root, made.folder, made.dirty], [git(root, 'rev-parse', 'HEAD'), root, root, made.path, false]);
  assert.equal(git(made.path, 'branch', '--show-current'), made.branch);
});

test('커밋하지 않은 변경과 새 파일도 가져가고, 원래 폴더와 스테이지는 그대로다', async t => {
  const { root, git } = await setup(t);
  await fs.writeFile(path.join(root, 'app', 'a.txt'), 'mine\n'); await fs.writeFile(path.join(root, 'new.txt'), 'new\n'); await fs.writeFile(path.join(root, 'secret.txt'), 'x');
  const before = git(root, 'status', '--porcelain'), head = git(root, 'rev-parse', 'HEAD');
  const made = await branchWorktree(path.join(root, 'app'), 'x', randomUUID(), randomUUID());
  assert.deepEqual([await read(path.join(made.path, 'app', 'a.txt')), await read(path.join(made.path, 'new.txt'))], ['mine\n', 'new\n']);
  await assert.rejects(fs.access(path.join(made.path, 'secret.txt')), '무시한 파일은 옮기지 않는다');
  assert.deepEqual([made.folder, made.source, made.dirty], [path.join(made.path, 'app'), root, true], '하위 폴더에서 갈랐으면 그 하위 폴더에서 잇는다');
  assert.deepEqual([git(root, 'status', '--porcelain'), git(root, 'rev-parse', 'HEAD')], [before, head]);
  // 갈라진 때를 기준으로 견주면 두 쪽 모두 아직 바뀐 것이 없다
  for (const cwd of [made.source, made.path]) assert.deepEqual((await changes.treeReport(cwd, made.head, true)).files, []);
  await fs.writeFile(path.join(made.path, 'app', 'a.txt'), 'other\n');
  assert.deepEqual((await changes.treeReport(made.path, made.head)).files.map(file => file.name), ['app/a.txt']);
  assert.deepEqual((await changes.treeReport(made.source, made.head)).files, []);
});

test('Git 폴더가 아니거나 커밋이 없으면 까닭을 말하고 아무것도 만들지 않는다', async t => {
  const { root } = await setup(t, { commit: false });
  await assert.rejects(branchWorktree(root, 'x', randomUUID(), randomUUID()), /커밋이 하나 이상/);
  await assert.rejects(branchWorktree(path.dirname(root), 'x', randomUUID(), randomUUID()), /Git 저장소가 아닌/);
  assert.deepEqual(await fs.readdir(path.dirname(root)), ['repo']);
});
