// Git 1차 기능(main/ipc/git-extra.cjs) 단위 테스트: 브랜치 조회·생성·전환, 변경 버리기+백업 복구, stash, shortstat.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  gitBranches, gitCheckout, gitDiscard, gitStashList, gitStashPush, gitStashAction,
  gitShortstat, gitProjectSummary, parseShortstat, summarizeRollup
} = require('../main/ipc/git-extra.cjs');
const checkpoints = require('../checkpoints.cjs');

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-git-extra-'));
  const run = args => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
  run(['init', '-b', 'main']);
  run(['config', 'user.name', 'Test']);
  run(['config', 'user.email', 'test@example.com']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'line 1\n');
  run(['add', '.']);
  run(['commit', '-m', 'init']);
  return dir;
}

test('브랜치 목록·생성·전환과 잘못된 브랜치 이름 거부', async () => {
  const dir = makeRepo();
  try {
    const info1 = await gitBranches(dir);
    assert.equal(info1.current, 'main');
    assert.equal(info1.detached, false);
    assert.equal(info1.local.length, 1);

    await gitCheckout(dir, { branch: 'feat/test', create: true });
    const info2 = await gitBranches(dir);
    assert.equal(info2.current, 'feat/test');
    assert.equal(info2.local.length, 2);

    await gitCheckout(dir, { branch: 'main' });
    assert.equal((await gitBranches(dir)).current, 'main');

    await assert.rejects(() => gitCheckout(dir, { branch: '--bad-flag', create: true }));
    await assert.rejects(() => gitCheckout(dir, { branch: 'bad..name', create: true }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('변경 버리기 시 자동 백업을 만들고 checkpointRestore로 되돌릴 수 있다', async () => {
  const dir = makeRepo();
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'changed content\n');
    const stat = await gitShortstat(dir);
    assert.equal(stat.files, 1);
    assert.ok(stat.summary.includes('파일 1개'));

    const res = await gitDiscard(dir, 'a.txt', 'unstaged');
    assert.equal(res.ok, true);
    assert.ok(res.backupRef, '자동 백업 ref가 생성돼야 한다');
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').trim(), 'line 1');

    await checkpoints.restoreCheckpoint(dir, res.backupTaskId, res.backupRef);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').trim(), 'changed content');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('잠시 보관(stash push·list·pop)과 CI rollup·shortstat 파싱', async () => {
  const dir = makeRepo();
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'stashed\n');
    await gitStashPush(dir, { message: '임시 보관', includeUntracked: true });
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').trim(), 'line 1');
    const list = await gitStashList(dir);
    assert.equal(list.length, 1);
    assert.ok(list[0].message.includes('임시 보관'));

    await gitStashAction(dir, 'pop', list[0].ref);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').trim(), 'stashed');
    assert.equal((await gitStashList(dir)).length, 0);

    assert.equal(summarizeRollup([{ conclusion: 'SUCCESS' }]), 'pass');
    assert.equal(summarizeRollup([{ conclusion: 'SUCCESS' }, { conclusion: 'FAILURE' }]), 'fail');
    assert.equal(summarizeRollup([{ status: 'IN_PROGRESS' }]), 'pending');
    assert.equal(parseShortstat(' 4 files changed, 120 insertions(+), 34 deletions(-)').summary, '파일 4개 +120 −34');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('U2-2 gitProjectSummary: Git 저장소 요약(branch·dirty·add·del·worktrees)과 비저장소 null 반환', async () => {
  const dir = makeRepo();
  const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-nongit-'));
  try {
    assert.equal(await gitProjectSummary(nonGit), null);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'line 1\nline 2\nline 3\n');
    const summary = await gitProjectSummary(dir);
    assert.equal(summary.branch, 'main');
    assert.equal(summary.dirty, 1);
    assert.equal(summary.add, 2);
    assert.equal(summary.del, 0);
    assert.equal(summary.hasUpstream, false);
    assert.equal(summary.worktrees, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(nonGit, { recursive: true, force: true });
  }
});

test('F2 ref 허용 목록: HEAD, 7–40자 SHA, 체크포인트 ref, 검증한 브랜치만', async () => {
  const { allowedRef, blobPath } = require('../main/ipc/git-extra.cjs');
  const dir = makeRepo();
  try {
    assert.equal(await allowedRef(dir, 'HEAD'), 'HEAD');
    assert.equal(await allowedRef(dir, 'ABCDEF1'), 'abcdef1');
    assert.equal(await allowedRef(dir, 'a'.repeat(40)), 'a'.repeat(40));
    assert.equal(await allowedRef(dir, 'refs/workbench/checkpoints/task-1/1700000000000-ab12'), 'refs/workbench/checkpoints/task-1/1700000000000-ab12');
    assert.equal(await allowedRef(dir, 'main'), 'main');
    assert.equal(await allowedRef(dir, 'feature/x'), 'feature/x');
    for (const bad of ['', '-p', '--output=x', 'HEAD~1', 'HEAD^', 'main..dev', 'a:b', '@{-1}', 'refs/heads/main', 'refs/workbench/other/x', 'abc def', 'x\0y', 'name.lock', 'trailing/']) {
      await assert.rejects(allowedRef(dir, bad), /허용되지 않은 Git 참조/, JSON.stringify(bad));
    }
    assert.equal(blobPath('src\\a.png'), 'src/a.png');
    for (const bad of ['', '../x', 'a/../../x', '/etc/passwd', 'C:/x', '.git/config', 'a/./b']) assert.throws(() => blobPath(bad), /허용되지 않은 파일 경로/, bad);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F2 git-blob: 그 ref의 바이트와 종류, 없는 파일·폴더는 거절', async () => {
  const { gitBlob } = require('../main/ipc/git-extra.cjs');
  const dir = makeRepo();
  const run = args => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
  try {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
    fs.mkdirSync(path.join(dir, 'img'));
    fs.writeFileSync(path.join(dir, 'img', 'shot.png'), png);
    run(['add', '.']);
    run(['commit', '-m', 'image']);
    const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim();
    fs.writeFileSync(path.join(dir, 'img', 'shot.png'), Buffer.from('changed'));
    const blob = await gitBlob(dir, 'HEAD', 'img/shot.png');
    assert.deepEqual([blob.kind, blob.mime, blob.size, blob.path, blob.ref], ['image', 'image/png', png.length, 'img/shot.png', 'HEAD']);
    assert.deepEqual([...blob.bytes], [...png], '작업 트리가 아니라 HEAD의 내용');
    assert.ok(blob.mtime > 0);
    assert.equal((await gitBlob(dir, sha.slice(0, 7), 'img/shot.png')).size, png.length);
    const head = await gitBlob(dir, 'HEAD', 'img/shot.png', { head: true, maxBytes: 16 });
    assert.deepEqual([head.bytes.length, head.truncated], [16, true]);
    await assert.rejects(gitBlob(dir, 'HEAD', 'missing.png'), /이 파일이 없습니다/);
    await assert.rejects(gitBlob(dir, 'HEAD', 'img'), /파일이 아닙니다/);
    await assert.rejects(gitBlob(dir, 'HEAD~1', 'img/shot.png'), /허용되지 않은 Git 참조/);
    await assert.rejects(gitBlob(dir, 'HEAD', '../a.txt'), /허용되지 않은 파일 경로/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
