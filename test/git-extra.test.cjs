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
