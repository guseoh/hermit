// 계획에 적은 목표(설계 5.1): 계획에서 실행·저장본까지 사라지지 않고, 통합 결과에 묶인 근거가 있어야 병합이 열린다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', file)).href);
const sha = c => c.repeat(40);
const goals = [{ id: 'tests', type: 'profilePassed', profile: '테스트' }, { id: 'doc', type: 'artifactExists', path: 'docs/a.md' }, { id: 'look', type: 'manualReview', prompt: '화면 확인' }];
const plan = { version: 1, goal: '로그인', nodes: [{ id: 'a', title: 'A', instruction: 'x', scope: { write: ['a/**'] } }], goals };
const fence = value => '계획입니다.\n```hermit-plan\n' + JSON.stringify(value) + '\n```';

test('목표는 계획 글에서 실행과 저장본까지 이어진다', async () => {
  const { parsePlanFence } = await load('core/plan-fence.mjs');
  const { planCardModel } = await load('core/lead-chat.mjs');
  const { createDagRun } = await load('core/dag.mjs');
  const { normalizeSavedDagRun } = await load('agents/dag-runner.mjs');
  const parsed = parsePlanFence(fence(plan));
  assert.equal(parsed.plan.goals.length, 3);
  assert.equal(parsePlanFence(fence({ ...plan, goals: 'npm test' })).ok, false, '모양이 틀리면 조용히 버리지 않는다');
  assert.deepEqual(planCardModel(fence(plan), { profiles: ['테스트'] }).goals, ["'테스트' 통과", 'docs/a.md 있음', '직접 확인: 화면 확인']);
  assert.equal(planCardModel(fence({ ...plan, goals: [{ id: 'x', type: 'profilePassed', profile: '테스트', command: 'del' }] })).valid, false);
  const run = createDagRun({ plan: parsed.plan, cwd: 'C:\\repo', baseSha: sha('a'), baseBranch: 'main', ctx: { profiles: ['테스트'] } });
  run.goalEvidence = { at: 1, profileResults: { 테스트: { verdict: '통과', headSha: sha('c') } }, artifactsHead: sha('c'), artifacts: { 'docs/a.md': { exists: true } }, manualReviews: {} };
  const once = normalizeSavedDagRun(JSON.parse(JSON.stringify(run))), twice = normalizeSavedDagRun(JSON.parse(JSON.stringify(once)));
  assert.deepEqual(once.goals, run.goals.map(goal => ({ ...goal })));
  assert.deepEqual([twice.goals, twice.goalEvidence], [once.goals, once.goalEvidence]);
});

test('근거가 모두 지금 통합 결과의 것일 때만 병합을 연다', async () => {
  const { goalsAllowMerge, goalsOf, normalizeGoals } = await load('core/goal-verification.mjs');
  const run = { nodes: [], goals: normalizeGoals(goals).goals, integration: { status: 'ready', headSha: sha('c') } };
  const evidence = head => ({ profileResults: { 테스트: { verdict: '통과', headSha: head } }, artifactsHead: head, artifacts: { 'docs/a.md': { exists: true } }, manualReviews: { look: { approved: true, headSha: head } } });
  assert.equal(goalsAllowMerge({ nodes: [], integration: run.integration }), true, '목표를 적지 않은 옛 실행');
  assert.equal(goalsAllowMerge(run), false);
  assert.equal(goalsAllowMerge({ ...run, goalEvidence: evidence(sha('c')) }), true);
  assert.equal(goalsAllowMerge({ ...run, goalEvidence: evidence(sha('d')) }), false, '다시 합치기 전의 근거');
  const noReview = evidence(sha('c')); delete noReview.manualReviews.look;
  assert.equal(goalsOf({ ...run, goalEvidence: noReview }).verdict, 'awaiting-review');
  const failed = evidence(sha('c')); failed.profileResults.테스트.verdict = '실패';
  assert.equal(goalsOf({ ...run, goalEvidence: failed }).verdict, 'failed');
});

test('산출물은 작업 폴더 안의 파일만 확인한다', async t => {
  const { goalArtifacts } = require('../main/ipc/dag.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'goal-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'in'));
  await fs.writeFile(path.join(root, 'in', 'a.md'), 'x');
  await fs.writeFile(path.join(root, 'secret.txt'), 's');
  const found = await goalArtifacts({ cwd: path.join(root, 'in'), paths: ['a.md', 'none.md', '../secret.txt'] });
  assert.deepEqual(Object.entries(found).map(([name, item]) => [name, item.exists]), [['a.md', true], ['none.md', false], ['../secret.txt', false]]);
  assert.match(found['a.md'].digest, /^[0-9a-f]{64}$/);
});
