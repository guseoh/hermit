const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const snapshots = require('../checkpoints.cjs');
const api = require('../main/ipc/git-extra.cjs');

function fixture(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-discard-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  const write = (file, data) => fs.writeFileSync(path.join(dir, file), data);
  const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('a.txt', 'index\n');
  write('b.txt', 'base\n');
  git('add', 'a.txt', 'b.txt');
  write('a.txt', 'local\n');
  write('new.txt', 'new\n');
  const patch = git('diff', '--', 'a.txt');
  const discard = kind => kind === 'hunk' ? api.gitApplyPatch(dir, patch, { reverse: true })
    : api.gitDiscard(dir, kind === 'new' ? 'new.txt' : 'a.txt', kind);
  return { dir, git, write, read, patch, discard };
}

test('Windows 자동 줄바꿈 변환 중에도 복구한 파일의 바이트를 유지한다', async t => {
  const { git, read, discard } = fixture(t);
  git('config', 'core.autocrlf', 'true');
  const { undoId } = await discard('unstaged');
  await api.undoDiscard(undoId);
  assert.equal(read('a.txt'), 'local\n');
});

for (const failure of ['throw', 'null']) {
  test('백업 ' + failure + ' 때 파일, 새 파일, 헝크를 버리지 않는다', async t => {
    const { discard, read, git } = fixture(t);
    const index = git('ls-files', '-s');
    t.mock.method(snapshots, 'createCheckpoint', async () => {
      if (failure === 'throw') throw new Error('시험용 실패');
      return null;
    });
    for (const kind of ['unstaged', 'new', 'hunk']) {
      await assert.rejects(discard(kind), /백업/);
      assert.equal(read('a.txt'), 'local\n');
      assert.equal(read('new.txt'), 'new\n');
    }
    assert.equal(git('ls-files', '-s'), index);
  });
}

test('백업 중 바뀐 대상, 새 파일로 잘못 분류된 파일, 폴더는 건드리지 않는다', async t => {
  const { dir, read, write, discard } = fixture(t);
  const original = snapshots.createCheckpoint;
  t.mock.method(snapshots, 'createCheckpoint', async (...args) => {
    const snapshot = await original(...args);
    write('a.txt', 'later\n');
    return snapshot;
  });
  await assert.rejects(discard('unstaged'), /바뀌/);
  await assert.rejects(api.gitDiscard(dir, 'a.txt', 'new'));
  fs.mkdirSync(path.join(dir, 'folder'));
  write('folder/a', 'keep');
  await assert.rejects(api.gitDiscard(dir, 'folder', 'new'));
  assert.equal(read('folder/a'), 'keep');
  assert.equal(read('a.txt'), 'later\n');
});

for (const kind of ['unstaged', 'new', 'hunk']) {
  test(kind + ' 하나만 복구하고 후속 편집과 인덱스를 보존한다', async t => {
    const { discard, git, write, read } = fixture(t);
    const index = git('ls-files', '-s');
    const result = await discard(kind);
    write('b.txt', 'later');
    write('c.txt', 'keep');
    await api.undoDiscard(result.undoId);
    assert.equal(read('a.txt'), 'local\n');
    assert.equal(read('new.txt'), 'new\n');
    assert.equal(read('b.txt'), 'later');
    assert.equal(read('c.txt'), 'keep');
    assert.equal(git('ls-files', '-s'), index);
    await assert.rejects(api.undoDiscard(result.undoId), /만료/);
  });
}

test('확인 중과 버린 직후의 재편집은 새 내용으로 덮지 않는다', async t => {
  const { dir, write, read, discard } = fixture(t);
  const preview = await api.previewDiscard(dir, 'a.txt', 'unstaged');
  write('a.txt', 'later\n');
  await assert.rejects(api.gitDiscard(dir, 'a.txt', 'unstaged', preview), /바뀌/);
  const { undoId } = await discard('unstaged');
  write('a.txt', 'even later\n');
  await assert.rejects(api.undoDiscard(undoId), /바뀌/);
  assert.equal(read('a.txt'), 'even later\n');
});

test('삭제된 파일의 변경을 버렸다가 복구하면 삭제 상태만 되살린다', async t => {
  const { dir, discard, read } = fixture(t);
  fs.unlinkSync(path.join(dir, 'a.txt'));
  const { undoId } = await discard('unstaged');
  assert.equal(read('a.txt'), 'index\n');
  await api.undoDiscard(undoId);
  assert.equal(fs.existsSync(path.join(dir, 'a.txt')), false);
});
