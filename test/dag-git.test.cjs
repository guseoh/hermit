// U5-C: DAG Git 규칙(main/dag-git.cjs)을 임시 저장소에서 끝까지 확인한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const changes = require('../changes.cjs');
const { createDagGit } = require('../main/dag-git.cjs');

const runId = 'pipe-1700000000000-abcde';
// 이 PC의 core.autocrlf가 체크아웃 때 줄 끝을 바꿀 수 있어 내용만 비교한다.
const read = async file => (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n');

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermit-dag-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'repo');
  await fs.mkdir(root);
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.org');
  git(root, 'config', 'user.name', 'test');
  await fs.writeFile(path.join(root, 'shared.txt'), 'base\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'base');
  const dag = createDagGit({ git: changes.git, createTaskWorktree: changes.createTaskWorktree });
  const write = async (dir2, file, text) => {
    await fs.mkdir(path.dirname(path.join(dir2, file)), { recursive: true });
    await fs.writeFile(path.join(dir2, file), text);
  };
  const commit = (dir2, message) => { git(dir2, 'add', '-A'); git(dir2, 'commit', '-qm', message); };
  return { root, git, dag, write, commit };
}

test('runStart: 기준 커밋·브랜치, 커밋 안 한 변경 여부', async t => {
  const { root, git, dag, write } = await setup(t);
  const start = await dag.runStart(root);
  assert.equal(start.baseSha, git(root, 'rev-parse', 'HEAD'));
  assert.equal(start.baseBranch, 'main');
  assert.equal(start.dirty, false);
  await write(root, 'loose.txt', 'x');
  assert.equal((await dag.runStart(root)).dirty, true, '추적 안 하는 새 파일도 스레드에 들어가지 않으므로 알린다');
  await assert.rejects(dag.runStart(path.join(root, '..')), /Git 저장소/);
});

test('노드 준비·끝 검사·의존 merge·통합·기준 브랜치 fast-forward', async t => {
  const { root, git, dag, write, commit } = await setup(t);
  const { baseSha } = await dag.runStart(root);

  const a = await dag.nodePrepare({ cwd: root, runId, nodeId: 'db', attempt: 1, baseSha });
  assert.equal(a.conflict, false);
  assert.equal(a.startSha, baseSha);
  assert.match(a.branch, /^agent\/abcde-db-a1-[0-9a-f]{8}$/);
  await write(a.path, 'db/schema.sql', 'create table t;\n');
  let check = await dag.nodeCheck({ path: a.path, startSha: a.startSha });
  assert.equal(check.dirty, true, '커밋 안 한 변경은 결과로 치지 않는다');
  assert.deepEqual(check.changed, []);
  assert.deepEqual(await dag.nodeCommit({ path: a.path, message: 'hermit: 스키마' }).then(r => r.committed), true);
  check = await dag.nodeCheck({ path: a.path, startSha: a.startSha });
  assert.equal(check.dirty, false);
  assert.deepEqual(check.changed, ['db/schema.sql']);
  assert.deepEqual(check.diffstat, { files: 1, add: 1, del: 0 });

  // b는 a에 기댄다: a 결과를 받고, b의 변경 판정에는 a 파일이 들어가지 않는다.
  const b = await dag.nodePrepare({ cwd: root, runId, nodeId: 'api', attempt: 1, baseSha, deps: [{ nodeId: 'db', branch: a.branch }] });
  assert.equal(b.conflict, false);
  assert.notEqual(b.startSha, baseSha);
  assert.equal(await read(path.join(b.path, 'db', 'schema.sql')), 'create table t;\n');
  await write(b.path, 'src/api.js', 'export {};\n');
  commit(b.path, 'api');
  check = await dag.nodeCheck({ path: b.path, startSha: b.startSha });
  assert.deepEqual(check.changed, ['src/api.js'], '의존 노드에서 합친 변경은 이 노드의 변경이 아니다');

  const all = await dag.integrate({ cwd: root, runId, baseSha, branches: [{ nodeId: 'db', branch: a.branch }, { nodeId: 'api', branch: b.branch }] });
  assert.equal(all.conflict, false);
  assert.ok(await fs.stat(path.join(all.path, 'src', 'api.js')));

  const merged = await dag.mergeIntoBase({ cwd: root, baseBranch: 'main', baseSha, branch: all.branch });
  assert.deepEqual([merged.ok, merged.mode], [true, 'ff']);
  const confirmed=await dag.inspectMerge({cwd:root,baseBranch:'main',headSha:all.headSha});
  assert.equal(confirmed.headSha,all.headSha);
  assert.equal((await dag.inspectMerge({cwd:root,baseBranch:'other',headSha:all.headSha})).ok,false);
  assert.equal(git(root, 'rev-parse', 'HEAD'), all.headSha);
});

test('merge 충돌: 되돌리고 파일을 알린다. 직접 해결하면 nodeResume이 새 startSha를 준다', async t => {
  const { root, git, dag, write, commit } = await setup(t);
  const { baseSha } = await dag.runStart(root);
  const a = await dag.nodePrepare({ cwd: root, runId, nodeId: 'a', attempt: 1, baseSha });
  await write(a.path, 'shared.txt', 'from a\n');
  commit(a.path, 'a');
  const b = await dag.nodePrepare({ cwd: root, runId, nodeId: 'b', attempt: 1, baseSha });
  await write(b.path, 'shared.txt', 'from b\n');
  commit(b.path, 'b');

  const c = await dag.nodePrepare({ cwd: root, runId, nodeId: 'c', attempt: 1, baseSha, deps: [{ nodeId: 'a', branch: a.branch }, { nodeId: 'b', branch: b.branch }] });
  assert.equal(c.conflict, true);
  assert.equal(c.conflictNode, 'b');
  assert.deepEqual(c.files, ['shared.txt']);
  assert.equal(git(c.path, 'status', '--porcelain'), '', 'merge를 되돌려 작업 트리가 깨끗하다');
  assert.equal(await read(path.join(c.path, 'shared.txt')), 'from a\n', '앞 노드 결과는 남는다');

  // 사용자가 직접 merge하다 멈춘 상태 → 아직 준비 안 됨. 해결해 커밋하면 준비됨.
  try { git(c.path, 'merge', '--no-ff', '--no-edit', b.branch); } catch {}
  let resume = await dag.nodeResume({ path: c.path });
  assert.deepEqual([resume.ready, resume.merging, resume.files], [false, true, ['shared.txt']]);
  await write(c.path, 'shared.txt', 'from a and b\n');
  commit(c.path, 'resolve');
  resume = await dag.nodeResume({ path: c.path });
  assert.equal(resume.ready, true);
  assert.equal(resume.startSha, git(c.path, 'rev-parse', 'HEAD'));

  const all = await dag.integrate({ cwd: root, runId, baseSha, branches: [{ nodeId: 'a', branch: a.branch }, { nodeId: 'b', branch: b.branch }] });
  assert.deepEqual([all.conflict, all.conflictNode, all.files], [true, 'b', ['shared.txt']]);
});

test('기준 브랜치 병합: 브랜치가 바뀌었거나, 변경이 있거나, 기준이 움직였으면 확인 없이 하지 않는다', async t => {
  const { root, git, dag, write, commit } = await setup(t);
  const { baseSha } = await dag.runStart(root);
  const a = await dag.nodePrepare({ cwd: root, runId, nodeId: 'a', attempt: 1, baseSha });
  await write(a.path, 'a.txt', 'a\n');
  commit(a.path, 'a');
  await write(root, 'shared.txt', 'dirty\n');
  assert.equal((await dag.mergeIntoBase({ cwd: root, baseBranch: 'main', baseSha, branch: a.branch })).reason, 'dirty');
  git(root, 'checkout', '-q', '--', 'shared.txt');
  assert.equal((await dag.mergeIntoBase({ cwd: root, baseBranch: 'dev', baseSha, branch: a.branch })).reason, 'branch-moved');
  await write(root, 'other.txt', 'later\n');
  commit(root, 'later on main');
  const moved = await dag.mergeIntoBase({ cwd: root, baseBranch: 'main', baseSha, branch: a.branch });
  assert.equal(moved.reason, 'base-moved');
  const merged = await dag.mergeIntoBase({ cwd: root, baseBranch: 'main', baseSha, branch: a.branch, allowMerge: true });
  assert.deepEqual([merged.ok, merged.mode], [true, 'merge']);
  assert.ok(await fs.stat(path.join(root, 'a.txt')));
});

test('입력 검사: 경로·ID·브랜치·SHA', async t => {
  const { root, dag } = await setup(t);
  const { baseSha } = await dag.runStart(root);
  await assert.rejects(dag.nodePrepare({ cwd: root, runId: '../x', nodeId: 'a', attempt: 1, baseSha }), /노드 정보/);
  await assert.rejects(dag.nodePrepare({ cwd: root, runId, nodeId: 'a', attempt: 0, baseSha }), /노드 정보/);
  await assert.rejects(dag.nodePrepare({ cwd: root, runId, nodeId: 'a', attempt: 1, baseSha: 'HEAD' }), /기준 커밋/);
  await assert.rejects(dag.nodePrepare({ cwd: root, runId, nodeId: 'a', attempt: 1, baseSha, deps: [{ nodeId: 'x', branch: 'main' }] }), /브랜치/);
  await assert.rejects(dag.nodeCheck({ path: root, startSha: baseSha }), /Hermit이 만든 worktree/);
  await assert.rejects(dag.nodeCommit({ path: 'relative', message: 'm' }), /경로/);
  await assert.rejects(dag.integrate({ cwd: root, runId, baseSha, branches: [] }), /합칠 노드 결과가 없습니다/);
  await assert.rejects(dag.mergeIntoBase({ cwd: root, baseBranch: 'main', baseSha, branch: 'feature/x' }), /브랜치/);
  await assert.rejects(dag.fetchPrHead({ cwd: root, number: 0 }), /PR 번호/);
  await assert.rejects(dag.fetchPrHead({ cwd: root, number: '1' }), /PR 번호/);
});

test('U7-C fetchPrHead: 원격 refs/pull/1/head를 가져와 FETCH_HEAD 커밋 SHA를 돌려준다', async t => {
  const { root, git, dag, write, commit } = await setup(t);
  const remoteDir = path.join(path.dirname(root), 'remote.git');
  git(path.dirname(root), 'init', '--bare', '-q', remoteDir);
  git(root, 'remote', 'add', 'origin', remoteDir);
  git(root, 'push', '-q', 'origin', 'main');

  // PR 브랜치 커밋을 만들어 원격 refs/pull/1/head로 올린 뒤 로컬 브랜치는 지워 fetch만 검증한다.
  git(root, 'checkout', '-q', '-b', 'pr-feature');
  await write(root, 'pr.txt', 'hello pr\n');
  commit(root, 'pr commit');
  const prSha = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', 'HEAD:refs/pull/1/head');
  git(root, 'checkout', '-q', 'main');
  git(root, 'branch', '-q', '-D', 'pr-feature');

  const fetched = await dag.fetchPrHead({ cwd: root, number: 1 });
  assert.equal(fetched.sha, prSha);
});
