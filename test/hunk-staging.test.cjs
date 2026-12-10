// G4c 헝크·줄 단위 스테이징: diff.mjs의 selectionPatch(순수 함수)와 git-apply-patch(main/ipc/git-extra.cjs).
// 만든 patch는 실제 git apply --check로 검증하고, 적용 결과가 git diff --cached와 맞는지 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const gitExtra = require('../main/ipc/git-extra.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'diff.mjs')).href);
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const check = (cwd, patch) => execFileSync('git', ['-C', cwd, 'apply', '--check', '--cached', '-'], { encoding: 'utf8', input: patch });
const lines = count => Array.from({ length: count }, (_, i) => 'line ' + (i + 1));

function repository(name, body) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-hunk-')));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(root, name), body);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

// 1~30줄 파일에서 3줄과 25줄을 바꾸고 12줄 뒤에 두 줄을 넣는다 → 헝크 셋.
function edited() {
  const next = lines(30);
  next[2] = 'line 3 changed';
  next.splice(12, 0, 'inserted A', 'inserted B');
  next[26] = 'line 25 changed';
  return next.join('\n') + '\n';
}
const indexOf = (content, text) => content.split('\n').indexOf(text);

test('selectionPatch: 헝크 하나만 스테이지하면 git diff --cached가 그 헝크와 같다', async () => {
  const { selectionPatch, hunkChangeIndexes } = await load();
  const root = repository('a.txt', lines(30).join('\n') + '\n');
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), edited());
    const content = git(root, 'diff', '--', 'a.txt');
    const hunks = content.split('\n').map((line, index) => line.startsWith('@@ ') ? index : -1).filter(index => index >= 0);
    assert.equal(hunks.length, 3);
    const patch = selectionPatch(content, hunkChangeIndexes(content, hunks[1]));
    check(root, patch);
    const result = await gitExtra.gitApplyPatch(root, patch, { cached: true });
    assert.equal(result.cached, true);
    assert.equal(result.backupRef, null, '인덱스만 바꾸면 백업하지 않는다');
    const staged = git(root, 'diff', '--cached', '--', 'a.txt');
    assert.match(staged, /^\+inserted A$/m);
    assert.match(staged, /^\+inserted B$/m);
    assert.doesNotMatch(staged, /changed/, '다른 헝크는 스테이지되지 않는다');
    const rest = git(root, 'diff', '--', 'a.txt');
    assert.match(rest, /^\+line 3 changed$/m);
    assert.match(rest, /^\+line 25 changed$/m);
    assert.doesNotMatch(rest, /inserted/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('selectionPatch: 줄 단위 — 넣은 두 줄 중 하나와, 바꾼 줄의 추가 쪽만 스테이지', async () => {
  const { selectionPatch } = await load();
  const root = repository('a.txt', lines(30).join('\n') + '\n');
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), edited());
    const content = git(root, 'diff', '--', 'a.txt');
    const patch = selectionPatch(content, [indexOf(content, '+inserted B'), indexOf(content, '+line 25 changed')]);
    await gitExtra.gitApplyPatch(root, patch, { cached: true });
    const index = git(root, 'show', ':a.txt').split('\n');
    // '-line 25'를 고르지 않았으므로 옛 줄은 남고 새 줄이 그 뒤에 더해진다.
    assert.deepEqual(index.slice(11, 14), ['line 12', 'inserted B', 'line 13']);
    assert.deepEqual(index.slice(25, 28), ['line 25', 'line 25 changed', 'line 26']);
    assert.equal(index[2], 'line 3');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('selectionPatch reverse: 스테이지된 헝크 하나 취소, 작업 트리 헝크 하나 버리기(자동 백업)', async () => {
  const { selectionPatch, hunkChangeIndexes } = await load();
  const root = repository('a.txt', lines(30).join('\n') + '\n');
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), edited());
    git(root, 'add', 'a.txt');
    const staged = git(root, 'diff', '--cached', '--', 'a.txt');
    const first = staged.split('\n').findIndex(line => line.startsWith('@@ '));
    const unstage = selectionPatch(staged, hunkChangeIndexes(staged, first), { reverse: true });
    await gitExtra.gitApplyPatch(root, unstage, { cached: true, reverse: true });
    assert.doesNotMatch(git(root, 'diff', '--cached', '--', 'a.txt'), /line 3 changed/);
    assert.match(git(root, 'diff', '--cached', '--', 'a.txt'), /inserted A/);
    assert.match(git(root, 'diff', '--', 'a.txt'), /^\+line 3 changed$/m, '취소한 헝크는 작업 트리 변경으로 남는다');

    // 작업 트리의 그 헝크(3줄 변경)를 버린다 → 파일이 인덱스와 같아지고, 백업 ref가 생긴다.
    const worktree = git(root, 'diff', '--', 'a.txt');
    const hunk = worktree.split('\n').findIndex(line => line.startsWith('@@ '));
    const discard = selectionPatch(worktree, hunkChangeIndexes(worktree, hunk), { reverse: true });
    const result = await gitExtra.gitApplyPatch(root, discard, { reverse: true });
    assert.match(result.backupRef ?? '', /^refs\/workbench\/checkpoints\//);
    assert.equal(git(root, 'diff', '--', 'a.txt'), '');
    assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8').split('\n')[2], 'line 3');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('selectionPatch: 줄 선택 reverse — 바꾼 줄의 삭제 쪽만 고르면 옛 줄만 되살아난다, 끝 줄바꿈 없음 표시도 따라간다', async () => {
  const { selectionPatch } = await load();
  const root = repository('b.txt', 'one\ntwo\nthree');
  try {
    fs.writeFileSync(path.join(root, 'b.txt'), 'one\nTWO\nthree');
    const content = git(root, 'diff', '--', 'b.txt');
    const patch = selectionPatch(content, [indexOf(content, '-two')], { reverse: true });
    await gitExtra.gitApplyPatch(root, patch, { reverse: true });
    assert.equal(fs.readFileSync(path.join(root, 'b.txt'), 'utf8'), 'one\ntwo\nTWO\nthree');
    // 마지막 줄(줄바꿈 없음)을 바꾼 diff에서 추가 쪽만 스테이지
    fs.writeFileSync(path.join(root, 'b.txt'), 'one\ntwo\nTHREE');
    const tail = git(root, 'diff', '--', 'b.txt');
    const stage = selectionPatch(tail, [indexOf(tail, '+THREE')]);
    assert.match(stage, /\+THREE\n\\ No newline at end of file\n$/);
    check(root, stage);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('selectionPatch: 고른 변경이 없거나, 새 파일·이름 변경·바이너리 diff는 만들지 않는다', async () => {
  const { selectionPatch } = await load();
  const sample = ['diff --git a/a b/a', 'index 1..2 100644', '--- a/a', '+++ b/a', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new', ''].join('\n');
  assert.equal(selectionPatch(sample, []), null);
  assert.equal(selectionPatch(sample.replace('index 1..2 100644', 'new file mode 100644'), [6]), null);
  assert.equal(selectionPatch(sample.replace('index 1..2 100644', 'similarity index 90%\nrename from b\nrename to a'), [8]), null);
  assert.equal(selectionPatch('diff --git a/x b/x\nBinary files a/x and b/x differ\n', [1]), null);
  assert.equal(selectionPatch(sample, [6, 7]), sample.replace('@@ -1,2 +1,2 @@', '@@ -1,2 +1,2 @@'));
});

test('git-apply-patch: 허용 목록 밖 patch와 경로는 거절한다', async () => {
  const root = repository('a.txt', 'one\n');
  try {
    const good = ['diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -1 +1 @@', '-one', '+two', ''].join('\n');
    assert.equal(gitExtra.checkPatch(good), 'a.txt');
    const reject = async (patch, pattern) => assert.rejects(gitExtra.gitApplyPatch(root, patch, { cached: true }), pattern);
    await reject(good.replaceAll('a.txt', '../out.txt'), /허용되지 않은 파일 경로/);
    await reject(good.replaceAll('a.txt', '.git/config'), /허용되지 않은 파일 경로/);
    await reject(good.replace('+++ b/a.txt', '+++ b/other.txt'), /같은 파일/);
    await reject(good + good, /파일 하나/);
    await reject(good.replace('--- a/a.txt', 'new file mode 100644\n--- a/a.txt'), /허용하지 않는 patch 머리/);
    await reject('rm -rf /', /patch 형식/);
    await reject(good.replace('-one', '-zzz'), /적용할 수 없습니다/);
    // 따옴표 경로(한글 파일 이름)도 풀어서 검사한다.
    assert.equal(gitExtra.checkPatch(good.replace('--- a/a.txt', '--- "a/\\355\\225\\234.txt"').replace('+++ b/a.txt', '+++ "b/\\355\\225\\234.txt"')), '한.txt');
    // cached·reverse 말고 다른 선택은 무시된다(인덱스만 바뀌고 작업 트리는 그대로).
    await gitExtra.gitApplyPatch(root, good, { cached: true, index: true, '3way': true });
    assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\n');
    assert.equal(git(root, 'show', ':a.txt'), 'two\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('selectionPatch: CRLF 파일도 줄 끝을 지켜 적용된다', async () => {
  const { selectionPatch } = await load();
  const root = repository('c.txt', 'one\r\ntwo\r\nthree\r\n');
  try {
    fs.writeFileSync(path.join(root, 'c.txt'), 'one\r\nTWO\r\nthree\r\nfour\r\n');
    const content = git(root, 'diff', '--', 'c.txt');
    const patch = selectionPatch(content, [content.split('\n').findIndex(line => line.startsWith('+four'))]);
    await gitExtra.gitApplyPatch(root, patch, { cached: true });
    assert.equal(git(root, 'show', ':c.txt'), 'one\r\ntwo\r\nthree\r\nfour\r\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
