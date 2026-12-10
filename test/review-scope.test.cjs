// Phase 3 검토 범위(main/review-scope.cjs): 미커밋·기준 브랜치 대비 파일 목록, 변경 지문, 범위 diff, worktree 준비 상태.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const changes = require('../changes.cjs');
const scope = require('../main/review-scope.cjs');

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
const write = (root, name, text) => fs.writeFileSync(path.join(root, name), text);

function repository() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-scope-')));
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'a.txt', 'one\n');
  write(root, 'b.txt', 'bee\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

test('미커밋 범위: 수정·새 파일을 함께 보고, 내용이 다시 바뀐 파일만 지문이 바뀐다', async () => {
  const root = repository();
  try {
    assert.deepEqual((await scope.reviewScope(changes, root)).files, []);
    write(root, 'a.txt', 'two\n');
    write(root, 'c.txt', 'new\n');
    const first = await scope.reviewScope(changes, root);
    assert.equal(first.scope, 'uncommitted');
    assert.equal(first.baseRef, 'HEAD');
    assert.equal(first.baseCommit, git(root, 'rev-parse', 'HEAD'));
    assert.deepEqual(first.files.map(file => [file.name, file.status]), [['a.txt', 'M'], ['c.txt', 'A']]);
    assert.equal(first.files[0].added, 1);
    const again = await scope.reviewScope(changes, root);
    assert.deepEqual(again.files.map(file => file.fingerprint), first.files.map(file => file.fingerprint), '같은 내용이면 같은 지문');
    write(root, 'a.txt', 'three\n');
    const changed = await scope.reviewScope(changes, root);
    assert.notEqual(changed.files[0].fingerprint, first.files[0].fingerprint, '다시 고친 파일은 지문이 바뀐다');
    assert.equal(changed.files[1].fingerprint, first.files[1].fingerprint, '그대로인 파일은 지문이 같다');
    assert.equal(git(root, 'status', '--porcelain'), 'M a.txt\n?? c.txt', '사용자 인덱스는 그대로(맨 앞 공백은 trim으로 빠짐)');
    const patch = await scope.reviewDiff(changes, root, first.baseCommit, 'a.txt');
    assert.match(patch, /^-one$/m);
    assert.match(patch, /^\+three$/m);
    await assert.rejects(scope.reviewDiff(changes, root, 'HEAD; rm', 'a.txt'), /기준 커밋/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('기준 브랜치 대비: merge-base부터 작업 트리까지(커밋한 변경 + 미커밋 변경), 기준 브랜치의 이후 커밋은 빼고 본다', async () => {
  const root = repository();
  try {
    git(root, 'switch', '-q', '-c', 'feature');
    write(root, 'a.txt', 'feature\n');
    git(root, 'commit', '-qam', 'feature');
    write(root, 'd.txt', 'draft\n');
    git(root, 'switch', '-q', 'main');
    git(root, 'stash', '-q', '-u');
    write(root, 'b.txt', 'main moved\n');
    git(root, 'commit', '-qam', 'main');
    const mainHead = git(root, 'rev-parse', 'HEAD');
    git(root, 'switch', '-q', 'feature');
    git(root, 'stash', 'pop', '-q');
    const result = await scope.reviewScope(changes, root, { scope: 'branch' });
    assert.equal(result.baseRef, 'main');
    assert.notEqual(result.mergeBase, mainHead, 'merge-base는 기준 브랜치 끝이 아니다');
    assert.deepEqual(result.files.map(file => file.name), ['a.txt', 'd.txt'], 'main에서 바뀐 b.txt는 보이지 않는다');
    const missing = await scope.reviewScope(changes, root, { scope: 'branch', base: 'nope' });
    assert.match(missing.error, /찾지 못했습니다/);
    assert.deepEqual(missing.files, []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('worktree 준비 상태: 브랜치·기준 커밋, 정션과 lockfile, 원본에만 있는 .env', async () => {
  const root = repository();
  const worktree = root + '-wt';
  try {
    write(root, 'package-lock.json', '{"v":1}');
    write(root, '.gitignore', 'node_modules/\n.env\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'lock');
    fs.mkdirSync(path.join(root, 'node_modules'));
    write(root, '.env', 'KEY=1\n');
    git(root, 'worktree', 'add', '-q', '-b', 'task', worktree);
    const plain = await scope.worktreeReadiness(changes, root);
    assert.equal(plain.isWorktree, false);
    assert.equal(plain.stages.find(stage => stage.id === 'worktree').state, 'none');

    let ready = await scope.worktreeReadiness(changes, worktree);
    const stage = id => ready.stages.find(item => item.id === id);
    assert.equal(ready.isWorktree, true);
    assert.equal(ready.branch, 'task');
    assert.equal(ready.baseCommit, git(root, 'rev-parse', 'HEAD'));
    assert.match(stage('branch').detail, /^task · 기준 main /);
    assert.equal(stage('junction').state, 'none');
    assert.equal(stage('env').state, 'warn');
    assert.match(stage('env').detail, /\.env/);

    fs.symlinkSync(path.join(root, 'node_modules'), path.join(worktree, 'node_modules'), 'junction');
    fs.copyFileSync(path.join(root, '.env'), path.join(worktree, '.env'));
    ready = await scope.worktreeReadiness(changes, worktree);
    assert.equal(stage('junction').state, 'ok');
    assert.match(stage('junction').detail, /lockfile 같음/);
    assert.equal(stage('env').state, 'ok');

    write(worktree, 'package-lock.json', '{"v":2}');
    ready = await scope.worktreeReadiness(changes, worktree);
    assert.equal(stage('junction').state, 'warn');
    assert.match(stage('junction').detail, /lockfile 다름/);
  } finally {
    try { fs.unlinkSync(path.join(worktree, 'node_modules')); } catch { /* 없으면 그만 */ }
    fs.rmSync(worktree, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('검토 표시(review-scope.mjs): 지문이 같으면 검토함, 바뀌면 다시 검토, worktree·범위마다 따로 센다', async () => {
  const { pathToFileURL } = require('node:url');
  const marks = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'review-scope.mjs')).href);
  const result = { root: 'C:/repo', scope: 'uncommitted', baseRef: 'HEAD', files: [{ name: 'a.txt', fingerprint: 'f1' }, { name: 'b.txt', fingerprint: 'g1' }] };
  let saved = {};
  assert.equal(marks.reviewState(saved, result, result.files[0]), 'todo');
  saved = marks.toggleMark(saved, result, result.files[0]);
  assert.equal(marks.reviewState(saved, result, result.files[0]), 'reviewed');
  assert.deepEqual(marks.summarize(saved, result), { total: 2, reviewed: 1, stale: 0, todo: 1 });
  assert.equal(marks.progressText(marks.summarize(saved, result)), '검토 1/2');
  const changed = { ...result, files: [{ name: 'a.txt', fingerprint: 'f2' }, result.files[1]] };
  assert.equal(marks.reviewState(saved, changed, changed.files[0]), 'stale', '표시한 뒤 다시 바뀌면 다시 검토');
  assert.equal(marks.progressText(marks.summarize(saved, changed)), '검토 0/2 · 다시 검토 1');
  saved = marks.toggleMark(saved, changed, changed.files[0]);
  assert.equal(marks.reviewState(saved, changed, changed.files[0]), 'reviewed', '다시 표시하면 새 지문으로');
  assert.equal(marks.reviewState(marks.toggleMark(saved, changed, changed.files[0]), changed, changed.files[0]), 'todo', '한 번 더 누르면 해제');
  const otherWorktree = { ...result, root: 'C:/repo-wt' };
  assert.equal(marks.reviewState(saved, otherWorktree, result.files[0]), 'todo', '다른 worktree는 따로');
  const branchScope = { ...result, scope: 'branch', baseRef: 'main' };
  assert.equal(marks.reviewState(saved, branchScope, changed.files[0]), 'todo', '범위가 다르면 따로');
  const many = {};
  for (let index = 0; index < 10; index++) many['k' + index] = 'v';
  assert.deepEqual(Object.keys(marks.pruneMarks(many, 3)), ['k7', 'k8', 'k9'], '오래된 표시부터 지운다');
});

test('G4a 공백 무시: 범위 diff와 변경 diff 모두 -w를 받으면 공백만 바뀐 줄을 뺀다', async () => {
  const root = repository();
  try {
    write(root, 'a.txt', 'one\nkeep this\n');
    git(root, 'commit', '-qam', 'two lines');
    write(root, 'a.txt', 'one\n  keep   this\n');
    const base = git(root, 'rev-parse', 'HEAD');
    assert.match(await scope.reviewDiff(changes, root, base, 'a.txt'), /^\+  keep   this$/m);
    assert.doesNotMatch(await scope.reviewDiff(changes, root, base, 'a.txt', { ignoreWhitespace: true }), /^@@/m);
    assert.match(await changes.diff(root, 'a.txt', 'unstaged'), /^\+  keep   this$/m);
    assert.doesNotMatch(await changes.diff(root, 'a.txt', 'unstaged', { ignoreWhitespace: true }), /^@@/m);
    assert.match(await changes.diff(root, 'a.txt', 'unstaged', { ignoreWhitespace: 'yes' }), /^@@/m, 'true가 아니면 -w를 붙이지 않는다');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('G4d 세션 기준점: 체크포인트 → 작업 트리, 기준점이 없으면 HEAD(폴더 전체), 잘못된 ref는 받지 않는다', async () => {
  const checkpoints = require('../checkpoints.cjs');
  const root = repository();
  try {
    write(root, 'a.txt', 'before run\n');
    const snap = await checkpoints.createCheckpoint(root, '0a1b2c3d-0000-4000-8000-00000000abcd', '세션 시작');
    write(root, 'b.txt', 'agent changed\n');
    write(root, 'c.txt', 'agent new\n');
    const session = await scope.reviewScope(changes, root, { scope: 'session', checkpoint: { taskId: '0a1b2c3d-0000-4000-8000-00000000abcd', ref: snap.ref } });
    assert.equal(session.scope, 'session');
    assert.equal(session.fallback, false);
    assert.equal(session.baseRef, snap.ref);
    assert.equal(session.baseCommit, snap.commit);
    assert.deepEqual(session.files.map(file => file.name).sort(), ['b.txt', 'c.txt'], '기준점 전에 바뀐 a.txt는 빠진다');
    const fallback = await scope.reviewScope(changes, root, { scope: 'session' });
    assert.equal(fallback.fallback, true);
    assert.deepEqual(fallback.files.map(file => file.name).sort(), ['a.txt', 'b.txt', 'c.txt']);
    const forged = await scope.reviewScope(changes, root, { scope: 'session', checkpoint: { taskId: '0a1b2c3d-0000-4000-8000-00000000abcd', ref: 'refs/heads/main' } });
    assert.equal(forged.fallback, true, '체크포인트 모양이 아닌 ref는 기준점으로 쓰지 않는다');
    // 범위 diff도 같은 기준점에서 본다.
    assert.match(await scope.reviewDiff(changes, root, session.baseCommit, 'b.txt'), /^\+agent changed$/m);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('G4d 커밋·브랜치 비교: A..B와 A..작업 트리, 허용 목록 밖 참조는 거부, 범위 diff target', async () => {
  const root = repository();
  try {
    const first = git(root, 'rev-parse', 'HEAD');
    git(root, 'checkout', '-q', '-b', 'feature');
    write(root, 'a.txt', 'feature\n');
    git(root, 'commit', '-qam', 'feature');
    const second = git(root, 'rev-parse', 'HEAD');
    write(root, 'b.txt', 'dirty\n');
    const between = await scope.reviewScope(changes, root, { scope: 'compare', from: 'main', to: 'feature' });
    assert.equal(between.baseRef, 'main..feature');
    assert.equal(between.baseCommit, first);
    assert.equal(between.targetCommit, second);
    assert.deepEqual(between.files.map(file => file.name), ['a.txt'], '작업 트리 변경은 빼고 두 커밋 사이만');
    const toWorktree = await scope.reviewScope(changes, root, { scope: 'compare', from: first.slice(0, 10), to: 'worktree' });
    assert.equal(toWorktree.targetCommit, null);
    assert.equal(toWorktree.baseRef, first.slice(0, 10) + '..worktree');
    assert.deepEqual(toWorktree.files.map(file => file.name).sort(), ['a.txt', 'b.txt']);
    for (const bad of ['main~1', 'HEAD^', 'main..feature', '-p', '@{u}', 'a b', ':/x', 'nope']) {
      const result = await scope.reviewScope(changes, root, { scope: 'compare', from: bad, to: 'worktree' });
      assert.ok(result.error, bad + ' 거부');
      assert.deepEqual(result.files, []);
    }
    assert.ok((await scope.reviewScope(changes, root, { scope: 'compare', from: 'main', to: 'x..y' })).error);
    // 범위 diff: target이 있으면 그 커밋까지만(작업 트리의 b.txt 변경은 없다).
    assert.match(await scope.reviewDiff(changes, root, first, 'a.txt', { target: second }), /^\+feature$/m);
    assert.equal(await scope.reviewDiff(changes, root, first, 'b.txt', { target: second }), '');
    assert.match(await scope.reviewDiff(changes, root, first, 'b.txt'), /^\+dirty$/m);
    await assert.rejects(scope.reviewDiff(changes, root, first, 'a.txt', { target: 'main' }), /비교 커밋/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('G4d·F9 범위 diff 바이너리: 기준 → 커밋·작업 트리 정보 객체, 검토 표시·노트는 비교 대상마다 따로', async () => {
  const root = repository();
  try {
    const bin = size => Buffer.from(Array.from({ length: size }, (_, i) => i % 5 === 0 ? 0 : i % 251));
    fs.writeFileSync(path.join(root, 'x.bin'), bin(100));
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'bin');
    const base = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'x.bin'), bin(140));
    git(root, 'commit', '-qam', 'bin2');
    const target = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'x.bin'), bin(200));
    const toCommit = await scope.reviewDiff(changes, root, base, 'x.bin', { binary: true, target });
    assert.deepEqual([toCommit.binary, toCommit.status, toCommit.oldRef, toCommit.newRef, toCommit.oldSize, toCommit.newSize], [true, 'modified', base, target, 100, 140]);
    assert.equal(toCommit.newLabel, target.slice(0, 8));
    const toWorktree = await scope.reviewDiff(changes, root, base, 'x.bin', { binary: true });
    assert.deepEqual([toWorktree.newRef, toWorktree.newSize, toWorktree.newLabel], [null, 200, '작업 트리']);
    assert.match(await scope.reviewDiff(changes, root, base, 'x.bin'), /Binary files/, '옵션이 없으면 예전 문자열');
    assert.equal(typeof await scope.reviewDiff(changes, root, base, 'a.txt', { binary: true }), 'string', '텍스트는 그대로');

    const { pathToFileURL } = require('node:url');
    const marks = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'review-scope.mjs')).href);
    const file = { name: 'a.txt', fingerprint: 'f1' };
    const session = { root: 'C:/repo', scope: 'session', baseRef: 'refs/workbench/checkpoints/p/1', files: [file] };
    const saved = marks.toggleMark({}, session, file);
    assert.equal(marks.reviewState(saved, session, file), 'reviewed');
    assert.equal(marks.reviewState(saved, { ...session, baseRef: 'refs/workbench/checkpoints/p/2' }, file), 'todo', '다른 기준점은 따로');
    assert.equal(marks.reviewState(saved, { ...session, scope: 'compare', baseRef: 'main..worktree' }, file), 'todo');
    assert.equal(marks.reviewState(saved, session, { ...file, fingerprint: 'f2' }), 'stale', '다시 바뀌면 다시 검토');
    assert.equal(marks.scopeHeading({ scope: 'session', fallback: true, files: [file] }), '폴더 전체 변경 1');
    assert.equal(marks.scopeHeading({ scope: 'compare', baseRef: 'main..feature', files: [] }), 'main..feature 0');

    const notes = require('../review-notes.js');
    const note = notes.createNote({ file: 'a.txt', kind: 'unstaged', lines: [{ side: 'new', line: 1, text: '+x' }], body: 'b', compare: 'uncommitted|HEAD' });
    assert.equal(note.compare, 'uncommitted|HEAD');
    assert.equal(notes.createNote({ ...note, body: 'edited' }).compare, 'uncommitted|HEAD', '고쳐도 비교 대상 유지');
    assert.equal('compare' in notes.createNote({ file: 'a.txt', lines: note.lines, body: 'old' }), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
