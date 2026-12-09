const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const graph = require('../main/git-graph.cjs');

const lanes = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'graph-lanes.mjs')).href);

test('computeLanes: 일직선 기록은 한 레인', async () => {
  const { computeLanes } = await lanes();
  const { rows, width } = computeLanes([
    { hash: 'c', parents: ['b'] }, { hash: 'b', parents: ['a'] }, { hash: 'a', parents: [] }
  ]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map(row => row.col), [0, 0, 0]);
  assert.deepEqual(rows[0].segments, [{ x1: 0, y1: 0.5, x2: 0, y2: 1, lane: 0 }]);
  assert.deepEqual(rows[1].segments.map(s => [s.x1, s.y1, s.x2, s.y2]), [[0, 0, 0, 0.5], [0, 0.5, 0, 1]]);
  assert.equal(rows[2].root, true);
  assert.deepEqual(rows[2].segments.map(s => [s.x1, s.y1, s.x2, s.y2]), [[0, 0, 0, 0.5]]);
});

test('computeLanes: 갈라진 브랜치와 병합', async () => {
  const { computeLanes } = await lanes();
  // m = merge(d, f); d → c → a; f → e → a
  const { rows, width } = computeLanes([
    { hash: 'm', parents: ['d', 'f'] },
    { hash: 'f', parents: ['e'] },
    { hash: 'd', parents: ['c'] },
    { hash: 'e', parents: ['a'] },
    { hash: 'c', parents: ['a'] },
    { hash: 'a', parents: [] }
  ]);
  assert.equal(width, 2);
  const byHash = Object.fromEntries(rows.map(row => [row.hash, row]));
  assert.equal(byHash.m.merge, true);
  assert.equal(byHash.m.col, 0);
  assert.equal(byHash.f.col, 1);
  assert.equal(byHash.d.col, 0);
  assert.equal(byHash.e.col, 1);
  // 병합 커밋에서 두 번째 부모로 가는 선(0 → 1)
  assert.ok(byHash.m.segments.some(s => s.x1 === 0 && s.y1 === 0.5 && s.x2 === 1 && s.y2 === 1));
  // f 행에서 레인 0은 그대로 지나간다
  assert.ok(byHash.f.segments.some(s => s.x1 === 0 && s.y1 === 0 && s.x2 === 0 && s.y2 === 1));
  // a는 두 레인이 모두 들어와 합쳐진다
  const into = byHash.a.segments.filter(s => s.y2 === 0.5).map(s => s.x1).sort();
  assert.deepEqual(into, [0, 1]);
  assert.equal(byHash.a.col, 0);
});

test('computeLanes: 목록에 없는 부모는 끝까지 내려가고, 빈 레인은 다시 쓴다', async () => {
  const { computeLanes } = await lanes();
  const { rows } = computeLanes([
    { hash: 'x', parents: ['missing'] },
    { hash: 'y', parents: [] },
    { hash: 'z', parents: [] }
  ]);
  assert.equal(rows[0].col, 0);
  assert.equal(rows[1].col, 1);
  assert.ok(rows[1].segments.some(s => s.x1 === 0 && s.x2 === 0 && s.y1 === 0 && s.y2 === 1));
  // y가 끝난 레인 1을 z가 다시 쓴다
  assert.equal(rows[2].col, 1);
  assert.deepEqual(computeLanes(null), { rows: [], width: 0 });
});

test('parseRefs·matchCommit', async () => {
  const { parseRefs, matchCommit } = await lanes();
  assert.deepEqual(parseRefs('HEAD -> main, origin/main, origin/HEAD, tag: v1.0, feature/x'), [
    { kind: 'head', name: 'HEAD' }, { kind: 'branch', name: 'main', current: true },
    { kind: 'remote', name: 'origin/main' }, { kind: 'tag', name: 'v1.0' }, { kind: 'branch', name: 'feature/x' }
  ]);
  assert.deepEqual(parseRefs(''), []);
  const commit = { hash: 'abcdef1234', subject: '그래프 추가', author: 'Kim', refs: [{ name: 'feature/x' }] };
  assert.equal(matchCommit(commit, 'ABCD'), true);
  assert.equal(matchCommit(commit, '그래프'), true);
  assert.equal(matchCommit(commit, 'kim'), true);
  assert.equal(matchCommit(commit, 'feature'), true);
  assert.equal(matchCommit(commit, 'zzz'), false);
  assert.equal(matchCommit(commit, ''), true);
});

function run(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-01T10:00:00', GIT_COMMITTER_DATE: '2026-12-01T10:00:00' } }).trim();
}
function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-graph-'));
  run(dir, 'init', '-q', '-b', 'main');
  run(dir, 'config', 'user.email', 'a@example.com');
  run(dir, 'config', 'user.name', 'Alice');
  run(dir, 'config', 'commit.gpgsign', 'false');
  run(dir, 'config', 'core.autocrlf', 'false');
  const commit = (file, text, message, author) => {
    fs.writeFileSync(path.join(dir, file), text);
    run(dir, 'add', file);
    run(dir, 'commit', '-q', '-m', message, ...(author ? ['--author', author] : []));
    return run(dir, 'rev-parse', 'HEAD');
  };
  return { dir, commit };
}

test('history: 기록·ref·필터(브랜치·작성자·경로), 이메일은 보내지 않는다', async () => {
  const { dir, commit } = makeRepo();
  try {
    commit('a.txt', '1\n', 'first');
    run(dir, 'switch', '-q', '-c', 'feature/x');
    commit('b.txt', 'b\n', 'feature work', 'Bob <b@example.com>');
    run(dir, 'switch', '-q', 'main');
    commit('a.txt', '2\n', 'second');
    run(dir, 'tag', 'v1');
    run(dir, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature/x');
    const all = await graph.history(dir);
    assert.equal(all.commits.length, 4);
    assert.equal(all.branch, 'main');
    assert.equal(all.commits[0].subject, 'merge feature');
    assert.equal(all.commits[0].parents.length, 2);
    assert.match(all.commits[0].decoration, /HEAD -> main/);
    assert.ok(all.commits.some(c => /tag: v1/.test(c.decoration)));
    assert.ok(all.branches.includes('feature/x'));
    assert.equal(JSON.stringify(all).includes('example.com'), false);
    const bob = await graph.history(dir, { author: 'bob' });
    assert.deepEqual(bob.commits.map(c => c.subject), ['feature work']);
    const onlyB = await graph.history(dir, { path: 'b.txt' });
    assert.deepEqual(onlyB.commits.map(c => c.subject), ['feature work']);
    const feature = await graph.history(dir, { branch: 'feature/x' });
    assert.deepEqual(feature.commits.map(c => c.subject), ['feature work', 'first']);
    await assert.rejects(graph.history(dir, { branch: 'nope' }), /목록에 없는/);
    await assert.rejects(graph.history(dir, { author: '--all' }), /필터 값/);
    const limited = await graph.history(dir, { limit: 2 });
    assert.equal(limited.commits.length, 2);
    assert.equal(limited.truncated, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('createBranch·apply(cherry-pick·revert·충돌 abort·변경 있으면 거부·병합 거부)·compare·stagedDiff', async () => {
  const { dir, commit } = makeRepo();
  try {
    const first = commit('a.txt', 'base\n', 'first');
    run(dir, 'switch', '-q', '-c', 'side');
    const pick = commit('p.txt', 'pick\n', 'pickable');
    const clash = commit('a.txt', 'side\n', 'clash');
    run(dir, 'switch', '-q', 'main');
    commit('a.txt', 'main\n', 'main change');

    const made = await graph.createBranch(dir, 'from-first', first.slice(0, 10));
    assert.equal(made.hash, first);
    assert.equal(run(dir, 'branch', '--show-current'), 'main', '체크아웃하지 않는다');
    await assert.rejects(graph.createBranch(dir, 'from-first', first), /이미 있는/);
    await assert.rejects(graph.createBranch(dir, 'bad..name', first), /쓸 수 없습니다/);
    await assert.rejects(graph.createBranch(dir, '-x', first), /올바르지/);
    await assert.rejects(graph.createBranch(dir, 'ok', 'not-a-hash'), /해시/);

    const picked = await graph.apply(dir, pick, 'cherry-pick');
    assert.equal(picked.ok, true);
    assert.equal(picked.subject, 'pickable');
    assert.equal(fs.readFileSync(path.join(dir, 'p.txt'), 'utf8'), 'pick\n');

    const head = run(dir, 'rev-parse', 'HEAD');
    const conflict = await graph.apply(dir, clash, 'cherry-pick');
    assert.equal(conflict.ok, false);
    assert.equal(conflict.reason, 'conflict');
    assert.equal(run(dir, 'rev-parse', 'HEAD'), head);
    assert.equal(run(dir, 'status', '--porcelain'), '', '충돌 뒤 작업 트리를 되돌린다');

    const reverted = await graph.apply(dir, pick, 'revert');
    assert.equal(reverted.ok, true);
    assert.equal(fs.existsSync(path.join(dir, 'p.txt')), false);

    fs.writeFileSync(path.join(dir, 'a.txt'), 'dirty\n');
    const dirty = await graph.apply(dir, pick, 'cherry-pick');
    assert.equal(dirty.reason, 'dirty');
    await assert.rejects(graph.apply(dir, pick, 'reset'), /지원하지 않는/);

    const diff = await graph.compare(dir, first);
    assert.match(diff.stat, /a\.txt/);
    assert.match(diff.patch, /\+dirty/);

    fs.writeFileSync(path.join(dir, 'key.txt'), 'token = ghp_' + 'a'.repeat(36) + '\n');
    run(dir, 'add', 'key.txt');
    const staged = await graph.stagedDiff(dir);
    assert.deepEqual(staged.files, ['key.txt']);
    assert.match(staged.diff, /\+token = ghp_/);
    run(dir, 'reset', '-q', 'key.txt');
    run(dir, 'checkout', '-q', '--', 'a.txt');

    run(dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side', '-X', 'ours');
    const merge = run(dir, 'rev-parse', 'HEAD');
    const refused = await graph.apply(dir, merge, 'revert');
    assert.equal(refused.reason, 'merge');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
