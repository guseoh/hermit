// F2·F3·F4: 막힌 까닭과 승인의 구분, 끊긴 실행, 자동 수정 예산. 화면 없이 규칙만 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = file => import('../renderer/' + file);
const NOW = 1_800_000_000_000;
const MIN = 60000;

const dagWith = (node, run = {}) => ({ id: 'pipe-d', goal: '결제', status: 'blocked', updatedAt: NOW, nodes: [{ id: 'a', title: '설계', status: 'done', dependsOn: [] }, { id: 'b', title: '구현', dependsOn: ['a'], ...node }], ...run });

test('F2: 시작 승인만 승인 대기이고, 다른 막힘은 까닭과 다음 조치를 말한다', async () => {
  const { runSummary } = await load('core/run-attention.mjs');
  const gate = runSummary(dagWith({ status: 'blocked', blockedReason: 'gate' }));
  assert.deepEqual([gate.state, gate.approval, gate.text], ['waiting', true, '2/2 구현 승인 대기']);
  const cases = [
    [{ blockedReason: 'conflict', conflictFiles: ['a.js', 'b.js'] }, /충돌한 파일 2개/, /해결/],
    [{ blockedReason: 'uncommitted' }, /커밋하지 않은 변경/, /커밋/],
    [{ blockedReason: 'scope', scopeViolations: ['x.js'] }, /범위 밖 파일 1개/, /받아들이/],
    [{ blockedReason: 'provider-unavailable' }, /담당 CLI/, /다른 CLI/],
    [{ blockedReason: 'gui-required' }, /앱 창/, /./],
    [{ blockedReason: '처음 보는 까닭' }, /까닭을 알 수 없음/, /./],
    [{ blockedReason: null }, /까닭을 알 수 없음/, /./]
  ];
  for (const [node, label, next] of cases) {
    const summary = runSummary(dagWith({ status: 'blocked', ...node }));
    assert.equal(summary.approval, false, JSON.stringify(node));
    assert.doesNotMatch(summary.text, /승인/, JSON.stringify(node));
    assert.match(summary.text, label);
    assert.match(summary.next, next);
    assert.equal(summary.state, 'blocked');
  }
});

test('F2: 파이프라인의 승인 대기와 결과 고르기를 작업 중으로 보이지 않는다', async () => {
  const { runSummary } = await load('core/run-attention.mjs');
  const pipe = (status, second) => ({ id: 'pipe-p', goal: 'g', status, currentIndex: 1, steps: [{ id: '1', title: '구현', kind: 'agent', status: 'completed' }, { id: '2', title: '리뷰', kind: 'agent', ...second }] });
  assert.deepEqual((({ state, approval, text }) => [state, approval, text])(runSummary(pipe('awaiting_gate', { status: 'pending' }))), ['waiting', true, '2/2 리뷰 승인 대기']);
  const choose = runSummary(pipe('awaiting_choice', { status: 'choosing' }));
  assert.deepEqual([choose.state, choose.approval], ['waiting', false]);
  assert.match(choose.text, /고르기/);
  assert.deepEqual((({ state, text }) => [state, text])(runSummary(pipe('running', { status: 'running' }))), ['working', '2/2 리뷰 중']);
  assert.deepEqual((({ state, text }) => [state, text])(runSummary(pipe('failed', { status: 'failed' }))), ['failed', '2/2 리뷰 실패']);
  assert.equal(runSummary({ ...pipe('completed', { status: 'completed' }), currentIndex: 2 }).text, '완료');
});

test('F2: 아래쪽 알림은 승인·입력·막힘을 섞어 승인 대기라고 부르지 않는다', async () => {
  const { attentionLabel } = await load('core/run-attention.mjs');
  const approval = { kind: 'waiting', badge: '승인' }, question = { kind: 'waiting', badge: '질문' }, stuck = { kind: 'blocked', badge: '단계 막힘' }, failed = { kind: 'failed', badge: '실패' };
  assert.equal(attentionLabel([approval, approval]).text, '승인 대기 2');
  assert.equal(attentionLabel([question]).text, '입력 대기 1');
  assert.equal(attentionLabel([stuck]).text, '막힘 1');
  assert.equal(attentionLabel([approval, stuck, failed]).text, '확인 필요 2');
  assert.deepEqual([attentionLabel([failed]).text, attentionLabel([failed]).tone], ['실패 1', 'failed']);
});

test('F2: 기다리는 일에서 승인과 다른 막힘의 이름이 다르다', async () => {
  const { collectNeedsYouItems } = await load('core/sidebar-model.mjs');
  const badge = reason => collectNeedsYouItems([], [dagWith({ status: 'blocked', blockedReason: reason })]).items[0];
  assert.equal(badge('gate').badge, '승인');
  for (const reason of ['conflict', 'uncommitted', 'scope', 'provider-unavailable', null]) {
    assert.equal(badge(reason).badge, '단계 막힘');
    assert.ok(badge(reason).next, reason);
  }
});

test('F3: 처리하지 않은 끊김은 31분이 지나도 기다리는 일에 남고, 닫으면 기록만 남는다', async () => {
  const { runNeeds, runDismissKey, runSummary } = await load('core/run-attention.mjs');
  const { runSettled } = await load('core/side-model.mjs');
  const { shownRuns } = await load('core/control-model.mjs');
  // 앱이 꺼지며 끊긴 실행은 단계가 running으로 남는다. '구현 중'이라고 하지 않는다.
  const run = { id: 'pipe-i', goal: '로그인', status: 'interrupted', currentIndex: 0, updatedAt: NOW - 31 * MIN, steps: [{ id: '1', title: '구현', kind: 'agent', status: 'running', attempts: 1, taskId: 't1' }] };
  assert.equal(runNeeds([run]).length, 1);
  assert.equal(runNeeds([run])[0].kind, 'blocked');
  assert.equal(runSettled(run, [], NOW), false);
  assert.equal(shownRuns([{ ...run, updatedAt: NOW - 5 * 60 * MIN }], NOW).length, 1, '관제에서도 사라지지 않는다');
  assert.deepEqual((({ state, text }) => [state, text])(runSummary(run)), ['blocked', '1/1 구현 끊김']);

  const closed = { ...run, dismissed: runDismissKey(run) };
  assert.equal(runNeeds([closed]).length, 0);
  assert.equal(runSettled(closed, [], NOW), true);
  assert.equal(closed.status, 'interrupted', '기록의 상태는 바꾸지 않는다');
  // 다시 실행했다가 또 끊기면 새 일이다.
  const again = { ...closed, steps: [{ ...run.steps[0], attempts: 2 }] };
  assert.equal(runNeeds([again]).length, 1);
});

test('F3: 끝나지 않은 실행은 오래 조용해도 유휴로 접지 않는다', async () => {
  const { runSettled } = await load('core/side-model.mjs');
  for (const status of ['awaiting_gate', 'awaiting_choice', 'blocked', 'running', 'integrating']) assert.equal(runSettled({ status, updatedAt: NOW - 60 * MIN }, [{ state: 'idle' }], NOW), false, status);
  for (const status of ['completed', 'failed', 'aborted']) assert.equal(runSettled({ status, updatedAt: NOW - 60 * MIN }, [{ state: 'idle' }], NOW), true, status);
});

test('F3: 닫은 표시는 저장했다 읽어도 남는다', async () => {
  const { normalizeSavedRun } = await load('agents/orchestrator.mjs');
  const { runDismissKey, runNeeds } = await load('core/run-attention.mjs');
  const raw = { id: 'pipe-saved', goal: 'g', cwd: 'C:/x', status: 'interrupted', currentIndex: 0, steps: [{ id: '1', title: '구현', kind: 'agent', provider: 'claude', status: 'running', attempts: 1 }] };
  const once = normalizeSavedRun(raw);
  assert.equal(runNeeds([once]).length, 1);
  once.dismissed = runDismissKey(once);
  const twice = normalizeSavedRun(JSON.parse(JSON.stringify(once)));
  assert.equal(twice.dismissed, once.dismissed);
  assert.equal(runNeeds([twice]).length, 0);
});

const repairRun = async (limit, ids = ['b']) => {
  const { createDagRun, applyNodeEvent, nextRunnable } = await load('core/dag.mjs');
  const run = Object.assign(createDagRun({ ctx: { profiles: ['unit'] }, integrate: false, plan: { goal: '고침', nodes: ids.map(id => ({ id, title: id.toUpperCase(), instruction: 'do', scope: { write: [id + '/**'] }, dependsOn: [], verify: { profile: 'unit', required: true } })) } }), { repairLimit: limit });
  const go = (id, verdict, error = '') => {
    nextRunnable(run);
    const node = run.nodes.find(item => item.id === id);
    if (node.status === 'blocked') applyNodeEvent(run, { nodeId: id, type: 'approve-gate', attempt: node.attempt });
    nextRunnable(run);
    const started = applyNodeEvent(run, { nodeId: id, type: 'start' });
    assert.equal(started.ok, true, id + ' 시작: ' + node.status);
    const { attempt } = node;
    applyNodeEvent(run, { nodeId: id, attempt, type: 'prepared', branch: id, worktreePath: 'wt/' + id, startSha: '0' });
    applyNodeEvent(run, { nodeId: id, attempt, type: 'agent-done' });
    applyNodeEvent(run, { nodeId: id, attempt, type: 'checked', headSha: 's' + attempt, changed: [id + '/1.js'], dirty: false, violations: [] });
    if (node.verify) applyNodeEvent(run, { nodeId: id, attempt, type: 'verify-result', verdict, error });
    return node;
  };
  return { run, go };
};

test('F4: 3회를 고르면 한 단계의 서로 다른 실패를 세 번까지 고치고, 네 번째에는 한도를 알린다', async () => {
  const { repairAfterFailure } = await load('core/auto-repair.mjs');
  const { run, go } = await repairRun(3);
  const errors = ['값이 비어 있음', '형식이 틀림', '권한 오류', '시간 초과'];
  for (let i = 0; i < 3; i++) {
    go('b', '실패', errors[i]);
    const done = repairAfterFailure(run, NOW + i);
    assert.equal(done?.action, 'repair-node-added', `${i + 1}번째`);
    go(done.repairNodeId, '통과');
  }
  go('b', '실패', errors[3]);
  const last = repairAfterFailure(run, NOW + 9);
  assert.deepEqual([last.action, last.reason], ['halt', 'repair-budget-exhausted']);
  assert.equal(repairAfterFailure(run, NOW + 10), null, '같은 실패를 두 번 알리지 않는다');
  assert.equal(run.nodes.filter(node => node.id.startsWith('repair-')).length, 3);
});

test('F4: 한도는 단계들이 함께 쓰고, 앱을 다시 켜도 이어진다', async () => {
  const { repairAfterFailure } = await load('core/auto-repair.mjs');
  const { run, go } = await repairRun(1, ['b', 'c']);
  go('b', '실패', '오류 가');
  go('c', '실패', '오류 나');
  const first = repairAfterFailure(run, NOW);
  assert.deepEqual([first.action, first.nodeId], ['repair-node-added', 'b']);
  run.repairState = JSON.parse(JSON.stringify(run.repairState));
  const second = repairAfterFailure(run, NOW + 1);
  assert.deepEqual([second.action, second.reason, second.nodeId], ['halt', 'repair-budget-exhausted', 'c']);
});

test('자동 고침 한도는 고침 단계가 실제로 시작할 때 한 번만 준다', async () => {
  const { repairAfterFailure, repairUse } = await load('core/auto-repair.mjs');
  const { applyNodeEvent } = await load('core/dag.mjs');
  const { run, go } = await repairRun(1);
  const use = () => { const { used, waiting } = repairUse(run); return [used, waiting]; };
  go('b', '실패', '오류 가');
  const first = repairAfterFailure(run, NOW);
  assert.deepEqual(use(), [0, 1], '승인 전에는 쓰지 않았다');
  // 시작하지 않고 건너뛰면 몫이 돌아온다.
  assert.equal(applyNodeEvent(run, { nodeId: first.repairNodeId, type: 'skip', attempt: 0 }).ok, true);
  assert.deepEqual(use(), [0, 0]);
  go('b', '실패', '오류 가');
  const second = repairAfterFailure(run, NOW + 1);
  assert.equal(second?.action, 'repair-node-added', '고친 적이 없으므로 같은 실패의 되풀이가 아니다');
  go(second.repairNodeId, '통과');
  assert.deepEqual(use(), [1, 0]);
  // 다시 읽고 여러 번 셈해도 그대로다.
  run.repairState = JSON.parse(JSON.stringify(run.repairState));
  for (let i = 0; i < 3; i++) assert.equal(repairAfterFailure(run, NOW + 2 + i), null);
  assert.deepEqual(use(), [1, 0]);
  go('b', '실패', '다른 오류');
  assert.equal(repairAfterFailure(run, NOW + 9).reason, 'repair-budget-exhausted');
});

test('F4: 같은 실패가 되풀이되면 한도가 남아도 멈춘다', async () => {
  const { repairAfterFailure } = await load('core/auto-repair.mjs');
  const { run, go } = await repairRun(3);
  go('b', '실패', '기대 1, 실제 2');
  go(repairAfterFailure(run, NOW).repairNodeId, '통과');
  go('b', '실패', '기대 1, 실제 3');
  assert.equal(repairAfterFailure(run, NOW + 1).reason, 'repeated-same-failure');
});

test('F4: 고치지 못한 시도는 횟수에도 반복 판정에도 들어가지 않는다', async () => {
  const { createAutoRepairState, decideAutoRecovery } = await load('core/auto-repair.mjs');
  const { run, go } = await repairRun(3);
  const node = go('b', '실패', '오류');
  const repairState = createAutoRepairState();
  const ask = () => decideAutoRecovery({ run, nodeId: 'b', failureKind: 'reproducible-test-failure', failureSignature: 'sig', repairState, policy: { autoRepairAuthorized: true, maxRepairs: 3 } });
  const { write } = node.scope;
  node.scope.write = [];
  for (let i = 0; i < 3; i++) assert.deepEqual([ask().action, ask().reason], ['manual-only', 'missing-write-scope']);
  assert.deepEqual([repairState.repairCountByNode, repairState.lastFailureSigByNode, repairState.halted], [{}, {}, false]);
  // 다른 단계가 돌아 미룬 것도 실패를 되풀이한 것이 아니다.
  node.scope.write = write;
  run.nodes.push({ id: 'z', status: 'running', dependsOn: [], scope: { write: [] } });
  assert.equal(ask().action, 'defer');
  run.nodes.pop();
  assert.equal(ask().action, 'repair-node-added');
});

test('F4: 멈춘 까닭마다 안내가 다르다', async () => {
  const { repairStopText } = await load('core/auto-repair.mjs');
  const reasons = ['repeated-same-failure', 'repair-budget-exhausted', 'missing-write-scope', 'max-nodes-reached', 'add-repair-rejected'];
  const texts = reasons.map(reason => repairStopText({ reason, title: '구현' }, 3));
  assert.equal(new Set(texts).size, reasons.length);
  assert.match(texts[0], /같은/);
  assert.match(texts[1], /3번/);
  assert.match(texts[2], /수정 범위/);
  assert.ok(texts.slice(1).every(text => !/또 실패/.test(text)));
});

test('부록 B: 현재 커밋을 모르면 지난 통과를 쓰지 않는다', async () => {
  const { evaluateRunGoals } = await load('core/goal-verification.mjs');
  const run = verifyResult => ({ nodes: [{ id: 'a', status: 'done', headSha: 's1', verify: { profile: 'unit', required: true }, verifyResult }] });
  assert.equal(evaluateRunGoals(run({ verdict: '통과', headSha: 's1' })).verdict, 'satisfied');
  assert.equal(evaluateRunGoals(run({ verdict: '통과', headSha: 's0' })).items[0].status, 'stale');
  assert.equal(evaluateRunGoals(run({ verdict: '통과' })).items[0].status, 'unknown', '무엇을 검사했는지 모른다');
  const goals = { nodes: [], goals: [{ id: 'g', type: 'profilePassed', profile: 'unit', required: true }] };
  const past = { unit: { verdict: '통과', headSha: 's1', treeHash: 't1' } };
  assert.equal(evaluateRunGoals(goals, { profileResults: past }).items[0].status, 'unknown', '지금 커밋을 모른다');
  assert.equal(evaluateRunGoals(goals, { profileResults: past, headSha: 's1' }).verdict, 'satisfied');
  assert.equal(evaluateRunGoals(goals, { profileResults: { unit: { verdict: '실패', headSha: 's1' } } }).items[0].status, 'failed', '실패는 숨기지 않는다');
});

test('부록 B: 검증한 커밋은 앱을 다시 켜도 남는다', async () => {
  const { normalizeSavedDagRun } = await load('agents/dag-runner.mjs');
  const sha = 'a'.repeat(40);
  const saved = normalizeSavedDagRun({ kind: 'dag', id: 'pipe-1', status: 'completed', nodes: [{ id: 'a', title: 'A', instruction: 'x', status: 'done', headSha: sha, scope: { write: ['a/**'] }, verify: { profile: 'unit', required: true }, verifyResult: { profile: 'unit', verdict: '통과', headSha: sha, treeHash: sha, at: 5, stale: true, simulated: true, durationMs: 7 } }] });
  assert.deepEqual(saved.nodes[0].verifyResult, { profile: 'unit', verdict: '통과', durationMs: 7, headSha: sha, treeHash: sha, at: 5, stale: true, simulated: true });
});
