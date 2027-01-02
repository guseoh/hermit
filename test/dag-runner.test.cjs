// U5-D: DAG 실행기의 순수 부분(renderer/agents/dag-runner.mjs): 노드 프롬프트, 결과 기록, 요약 줄, 저장본 복원, 재시작 맞춤.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', file)).href);
const node = (id, extra = {}) => ({ id, title: id.toUpperCase(), instruction: id + ' 하기', scope: { write: [id + '/**'] }, dependsOn: [], ...extra });
const sha = c => c.repeat(40);

async function makeRun(nodes) {
  const { createDagRun } = await load('core/dag.mjs');
  return createDagRun({ plan: { goal: '로그인 기능', nodes }, cwd: 'C:\\repo', baseSha: sha('a'), baseBranch: 'main', now: 1700000000000, rand: () => 0.5 });
}

test('buildNodePrompt: 목표·지시·범위·앞 노드 인계·커밋 요청·인계 형식을 담는다', async () => {
  const { buildNodePrompt } = await load('agents/dag-runner.mjs');
  const run = await makeRun([node('db'), node('api', { dependsOn: ['db'] }), node('docs', { scope: { write: [] } })]);
  const api = run.nodes[1];
  api.worktreePath = 'C:\\repo.worktrees\\x';
  api.branch = 'agent/x-12345678';
  const prompt = buildNodePrompt(run, api, [{ node: run.nodes[0], receipt: { contract: { fields: { changed: '- db/schema.sql', remaining: '인덱스' } } } }]);
  assert.match(prompt, /노드 2\/3: API/);
  assert.match(prompt, /브랜치 agent\/x-12345678/);
  assert.match(prompt, /## 전체 목표\n로그인 기능/);
  assert.match(prompt, /## 쓰기 범위\n.*\n- api\/\*\*/);
  assert.match(prompt, /### DB \(db\)\n#### 바꾼 파일\n- db\/schema\.sql/);
  assert.match(prompt, /커밋하지 않은 변경은 결과로 치지 않습니다/);
  assert.match(prompt, /### 주의/, '인계 형식 요청');
  assert.match(buildNodePrompt(run, run.nodes[2]), /제한이 없습니다/);
  assert.doesNotMatch(buildNodePrompt(run, run.nodes[2]), /앞 노드 결과/);
});

test('nodeSummaryLine·buildReceipt: 상태별 한 줄과 결과 기록', async () => {
  const { nodeSummaryLine, buildReceipt } = await load('agents/dag-runner.mjs');
  const run = await makeRun([node('a')]);
  const a = run.nodes[0];
  Object.assign(a, { status: 'done', attempt: 2, diffstat: { add: 12, del: 3, files: 2 }, verifyResult: { profile: '테스트', verdict: '통과' }, changed: ['a/x.js'], startSha: sha('b'), headSha: sha('c'), assignment: { provider: 'codex', model: 'm1' } });
  assert.equal(nodeSummaryLine(a), '완료 · +12 −3 · 파일 2 · 검증 통과');
  const receipt = buildReceipt(run, a, { contract: { fields: { goal: 'x'.repeat(3000) }, structured: true }, startedAt: 1, endedAt: 2 });
  assert.deepEqual([receipt.runId, receipt.nodeId, receipt.attempt, receipt.result, receipt.provider, receipt.model], [run.id, 'a', 2, 'ok', 'codex', 'm1']);
  assert.equal(receipt.contract.fields.goal.length, 2500);
  assert.deepEqual(receipt.changedFiles, ['a/x.js']);
  for (const [patch, line] of [
    [{ status: 'blocked', blockedReason: 'conflict', conflictFiles: ['x', 'y'] }, '충돌한 파일 2개'],
    [{ status: 'blocked', blockedReason: 'uncommitted' }, '커밋하지 않은 변경이 있음'],
    [{ status: 'blocked', blockedReason: 'scope', scopeViolations: ['p'] }, '범위 밖 파일 1개'],
    [{ status: 'failed', error: '한도 소진' }, '실패 · 한도 소진'],
    [{ status: 'skipped' }, '건너뜀'],
    [{ status: 'pending' }, '앞 노드 대기']
  ]) assert.equal(nodeSummaryLine({ ...a, ...patch }), line);
  assert.equal(buildReceipt(run, { ...a, status: 'failed', error: '중단됨' }).result, 'aborted');
});

test('normalizeSavedDagRun: 저장본을 맞추고, 틀린 값은 버린다', async () => {
  const { normalizeSavedDagRun } = await load('agents/dag-runner.mjs');
  const run = await makeRun([node('a'), node('b', { dependsOn: ['a'] })]);
  Object.assign(run.nodes[0], { status: 'done', attempt: 1, startSha: 'nope', headSha: sha('d'), worktreeId: 'bad', changed: ['a/1'] });
  run.integration = { status: 'weird', branch: 'agent/run-x', headSha: sha('e') };
  const back = normalizeSavedDagRun(JSON.parse(JSON.stringify(run)));
  assert.equal(back.kind, 'dag');
  assert.deepEqual(back.order, ['a', 'b']);
  assert.equal(back.nodes[0].status, 'done');
  assert.equal(back.nodes[0].startSha, '', 'SHA 형식이 아니면 버린다');
  assert.equal(back.nodes[0].headSha, sha('d'));
  assert.equal(back.nodes[0].worktreeId, null);
  assert.equal(back.integration.status, 'ready');
  assert.equal(normalizeSavedDagRun({ ...run, kind: undefined }), null, '단계형 실행은 이쪽이 아니다');
  assert.equal(normalizeSavedDagRun({ ...run, nodes: [] }), null);
  assert.equal(normalizeSavedDagRun({ ...run, status: 'bogus' }).status, 'interrupted');
});

test('reconcileRestoredRun: 열린 터미널은 이어 가고, 검사 중은 다시 검사, 나머지 실행 중은 끊김 실패', async () => {
  const { reconcileRestoredRun } = await load('agents/dag-runner.mjs');
  const run = await makeRun([node('a'), node('b'), node('c'), node('d')]);
  Object.assign(run.nodes[0], { status: 'running', taskId: 't-open', attempt: 1 });
  Object.assign(run.nodes[1], { status: 'running', taskId: 't-closed', attempt: 1 });
  Object.assign(run.nodes[2], { status: 'verifying', worktreePath: 'C:\\w', startSha: sha('b'), attempt: 1 });
  Object.assign(run.nodes[3], { status: 'verifying', attempt: 1 });
  run.status = 'interrupted';
  const actions = reconcileRestoredRun(run, id => id === 't-open');
  assert.deepEqual(actions, ['check:c', 'schedule']);
  assert.deepEqual(run.nodes.map(n => n.status), ['running', 'failed', 'verifying', 'failed']);
  assert.match(run.nodes[1].error, /다시 켜며 끊겼습니다/);
  assert.equal(run.status, 'running');
  run.status = 'completed';
  assert.deepEqual(reconcileRestoredRun(run), [], '끝난 실행은 건드리지 않는다');
});

test('U6 assignNode: 정책·사용량·실패 이력으로 담당을 정하고, Receipt에 사유를 남긴다', async () => {
  const { assignNode, noteFailedProvider, buildReceipt, nodeSummaryLine } = await load('agents/dag-runner.mjs');
  const { normalizePolicy } = await load('core/agent-policy.mjs');
  const policy = normalizePolicy(null);
  const usage = { data: { claude: { session: { usedPercent: 95 } }, codex: { session: { usedPercent: 20 } } } };
  const node = { id: 'a', role: 'implement', provider: null };
  const swapped = assignNode(node, { policy, usage });
  assert.deepEqual([swapped.provider, swapped.reason, swapped.from, swapped.fromRemaining], ['codex', 'fallback:quota', 'claude', 5]);
  // 이 노드에서 codex가 실패했다 → 다음 시도는 codex를 피한다(claude는 여유가 적어 agy).
  node.assignment = swapped;
  noteFailedProvider(node);
  assert.deepEqual(node.failedProviders, ['codex']);
  assert.equal(assignNode(node, { policy, usage }).provider, 'agy');
  // 고정한 담당이 바닥이면 막힌다.
  const pinned = assignNode({ id: 'b', role: 'implement', provider: 'claude', pinned: true }, { policy, usage: { data: { claude: { weekly: { usedPercent: 100 } } } } });
  assert.equal(pinned.blocked, 'quota');
  const run = await makeRun([{ id: 'a', title: 'A', instruction: 'x', scope: { write: [] } }]);
  Object.assign(run.nodes[0], { status: 'done', attempt: 1, assignment: swapped });
  assert.deepEqual(buildReceipt(run, run.nodes[0]).assignment, { reason: 'fallback:quota', from: 'claude', fromRemaining: 5, pinned: false, permission: 'acceptEdits', label: 'Codex (Claude 한도 5%로 대체)' });
  assert.equal(nodeSummaryLine({ status: 'blocked', blockedReason: 'provider-unavailable', error: 'Claude 한도 소진' }), 'Claude 한도 소진');
});

test('U7-C resolveStartOptions·integrate:false·prUrl 형식 검사', async () => {
  const { resolveStartOptions, normalizeSavedDagRun } = await load('agents/dag-runner.mjs');
  const { createDagRun, deriveRunStatus } = await load('core/dag.mjs');

  assert.deepEqual(resolveStartOptions(), { useExplicitBase: false, baseSha: '', baseBranch: '', integrate: true });
  assert.deepEqual(
    resolveStartOptions({ baseSha: sha('f'), baseBranch: 'feat/pr', integrate: false }),
    { useExplicitBase: true, baseSha: sha('f'), baseBranch: 'feat/pr', integrate: false }
  );
  assert.throws(() => resolveStartOptions({ baseSha: 'not-a-sha' }), /기준 커밋/);

  const reviewRun = createDagRun({
    plan: { goal: 'PR #1 리뷰', nodes: [{ id: 'review', title: 'PR 리뷰', role: 'review', instruction: '보기', scope: { write: [] } }] },
    cwd: 'C:\\repo',
    baseSha: sha('f'),
    baseBranch: 'feat/pr',
    integrate: false
  });
  assert.equal(reviewRun.integrate, false);
  reviewRun.nodes[0].status = 'done';
  assert.equal(deriveRunStatus(reviewRun), 'completed', 'integrate:false면 통합하지 않고 바로 completed가 된다');

  reviewRun.integration = { status: 'ready', branch: 'agent/run-1-all-12345678', headSha: sha('e'), prUrl: 'https://github.com/guseoh/hermit/pull/9' };
  const okSaved = normalizeSavedDagRun(JSON.parse(JSON.stringify(reviewRun)));
  assert.equal(okSaved.integrate, false);
  assert.equal(okSaved.integration.prUrl, 'https://github.com/guseoh/hermit/pull/9');

  reviewRun.integration.prUrl = 'https://evil.example/guseoh/hermit/pull/9';
  const badSaved = normalizeSavedDagRun(JSON.parse(JSON.stringify(reviewRun)));
  assert.equal(badSaved.integration.prUrl, '', 'GitHub PR URL 형식이 아니면 버린다');
});

test('새 단계 멈춤: 저장하고 다시 읽어도 멈춰 있고, 옛 저장본은 멈추지 않은 것이다', async () => {
  const { normalizeSavedDagRun, reconcileRestoredRun } = await load('agents/dag-runner.mjs');
  const saved = { kind: 'dag', id: 'pipe-p', status: 'running', order: ['a', 'b'], nodes: [{ id: 'a', instruction: 'x', status: 'done' }, { id: 'b', instruction: 'x', status: 'pending', once: { provider: 'codex', model: 'm', effort: 3 } }] };
  assert.equal(normalizeSavedDagRun(saved).paused, undefined);
  const again = normalizeSavedDagRun(JSON.parse(JSON.stringify(normalizeSavedDagRun({ ...saved, paused: { at: 5 } }))));
  assert.deepEqual(again.paused, { at: 5 });
  assert.deepEqual(again.nodes[1].once, { provider: 'codex', model: 'm', effort: null });
  assert.equal(normalizeSavedDagRun({ ...saved, nodes: [{ id: 'a', instruction: 'x', once: { provider: 'x' } }] , order: ['a'] }).nodes[0].once, undefined);
  reconcileRestoredRun(again);
  const { nextRunnable } = await load('core/dag.mjs');
  assert.deepEqual(nextRunnable(again), []);
});

test('고치지 않는 리뷰: 커밋을 시키지 않고, 찾은 결함을 다음 단계로 가는 칸에 적게 한다', async () => {
  const { buildNodePrompt } = await import('../renderer/agents/dag-runner.mjs');
  const node = (role, write) => ({ id: 'r', title: '리뷰', role, instruction: '봐라', scope: { write } }), say = one => buildNodePrompt({ order: ['r'], nodes: [one] }, one);
  const review = say(node('review', []));
  assert.match(review, /읽기만 하세요/);
  assert.match(review, /"남은 일"에 파일과 줄/);
  assert.match(review, /### 남은 일/, '적으라고 한 칸이 양식에 있다');
  assert.doesNotMatch(review, /제한이 없습니다|변경을 커밋하세요/);
  for (const other of [node('review', ['docs/**']), node('build', [])]) assert.match(say(other), /변경을 커밋하세요/);
});
