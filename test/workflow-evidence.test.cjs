// F12: 실행 서비스는 필요한 실행기·Git 검사기·검증기가 없거나 근거가 맞지 않으면 성공을 만들지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkflowEngine } = require('../main/service/workflow-engine.cjs');
const load = name => import('../renderer/' + name);

const plan = (verify = { profile: 'unit-test', required: true }) => ({
  goal: '필수 검사', nodes: [{ id: 'a', title: '구현', instruction: 'x', scope: { write: ['src/**'] }, dependsOn: [], ...(verify ? { verify } : {}) }]
});
const HEAD = 'a'.repeat(40);

function rig({ launcher = true, git = true, verifier = null, ...options } = {}) {
  const calls = { launch: 0, git: 0, verify: 0 };
  const notices = [];
  const engine = createWorkflowEngine({
    launcher: launcher ? { launchNode: async () => { calls.launch++; return { ok: true, taskId: 't' }; }, launchStep: async () => { calls.launch++; return { ok: true }; } } : null,
    git: git ? {
      prepare: async () => ({ ok: true, branch: 'agent/a', worktreePath: 'C:\\w', startSha: HEAD }),
      check: async () => { calls.git++; return { headSha: HEAD, changed: ['src/a.js'], dirty: false, violations: [] }; }
    } : null,
    verifier: verifier ? { verify: async (...args) => { calls.verify++; return verifier(...args); } } : null,
    notifier: { notify: notice => notices.push(notice) }, ...options
  });
  const start = async (extra = {}) => {
    const result = await engine.startWorkflow({ plan: plan(), cwd: 'C:\\r', integrate: false, ...extra });
    return { result, run: engine.getRun(result.runId) };
  };
  return { engine, calls, notices, start };
}

test('실행기·Git 검사기·검증기가 모두 없으면 시작 전에 막히고 가상 커밋을 만들지 않는다', async () => {
  const { start, notices } = rig({ launcher: false, git: false });
  const { result, run } = await start();
  assert.equal(result.status, 'blocked');
  assert.equal(run.blockedReason, 'adapter-missing');
  assert.deepEqual(run.missing.map(item => item.part), ['launcher', 'git', 'verifier']);
  assert.equal(run.nodes[0].attempt, 0);
  assert.equal(run.nodes[0].headSha, '');
  assert.notEqual(run.nodes[0].verifyResult?.verdict, '통과');
  assert.equal(notices.length, 1);
  assert.match(result.message, /실행기.*Git 검사기.*검증기/);
});

test('필수 검증기만 없으면 에이전트를 띄우지 않고 검사 상태를 판정 불가로 남긴다', async () => {
  const { start, calls } = rig();
  const { run } = await start();
  assert.equal(run.status, 'blocked');
  assert.deepEqual(calls, { launch: 0, git: 0, verify: 0 });
  assert.equal(run.nodes[0].verifyResult.verdict, '판정 불가');
});

test('검증기가 실패를 돌려주면 실패를 그대로 남긴다', async () => {
  const { start, calls } = rig({ verifier: () => ({ verdict: '실패', headSha: HEAD, error: '테스트 1건 실패' }) });
  const { run } = await start();
  assert.deepEqual([run.status, run.nodes[0].status, run.nodes[0].verifyResult.verdict, run.nodes[0].error], ['blocked', 'failed', '실패', '테스트 1건 실패']);
  assert.equal(calls.verify, 1);
});

test('같은 커밋에 대한 명시적인 통과만 완료가 된다', async () => {
  const { start, calls } = rig({ verifier: () => ({ verdict: '통과', headSha: HEAD }) });
  const { run } = await start();
  assert.deepEqual([run.status, run.nodes[0].status, run.nodes[0].verifyResult.verdict], ['completed', 'done', '통과']);
  assert.deepEqual(calls, { launch: 1, git: 1, verify: 1 });
});

test('근거가 없거나 다른 커밋을 검사한 통과, 빈 결과, 던진 오류는 판정 불가다', async () => {
  const cases = {
    '대상 커밋 없음': () => ({ verdict: '통과' }),
    '다른 커밋': () => ({ verdict: '통과', headSha: 'b'.repeat(40) }),
    '빈 결과': () => undefined,
    '모르는 판정': () => ({ verdict: 'ok', headSha: HEAD }),
    '모의 결과': () => ({ verdict: '통과', headSha: HEAD, simulated: true }),
    '오류': () => { throw new Error('검증기 오류'); }
  };
  for (const [name, verifier] of Object.entries(cases)) {
    const { run } = await rig({ verifier }).start();
    assert.equal(run.nodes[0].verifyResult.verdict, '판정 불가', name);
    assert.notEqual(run.nodes[0].status, 'done', name);
    assert.notEqual(run.status, 'completed', name);
  }
});

test('선택 검사는 검증기가 없어도 진행하지만 통과로 적지 않는다', async () => {
  const { start } = rig();
  const { run } = await start({ plan: plan({ profile: 'unit-test' }) });
  assert.equal(run.nodes[0].status, 'done');
  assert.equal(run.nodes[0].verifyResult.verdict, '건너뜀');
});

test('합치기·단계형 실행도 연결되지 않은 부품을 성공으로 바꾸지 않는다', async () => {
  const merged = await rig({ verifier: () => ({ verdict: '통과', headSha: HEAD }) }).start({ integrate: true });
  assert.deepEqual([merged.run.status, merged.run.missing.map(item => item.part)], ['blocked', ['integrate']]);

  const steps = { cwd: 'C:\\r', currentIndex: 0, steps: [{ id: 's', title: 'S', status: 'pending' }] };
  const none = createWorkflowEngine();
  const started = await none.startWorkflow({ cwd: 'C:\\r', run: steps });
  assert.equal(started.status, 'blocked');
  assert.equal(none.getRun(started.runId).steps[0].status, 'pending');

  // 실행기가 아무 결과도 주지 않으면 성공이 아니다.
  const silent = createWorkflowEngine({ launcher: { launchStep: async () => undefined } });
  const result = await silent.startWorkflow({ cwd: 'C:\\r', run: steps });
  assert.equal(result.status, 'failed');
});

test('모의 실행은 따로 고를 때만 돌고, 그 결과는 실제 검사 근거가 되지 않는다', async () => {
  const { start } = rig({ launcher: false, git: false, simulate: true });
  const { run } = await start();
  assert.equal(run.status, 'completed');
  assert.equal(run.simulated, true);
  assert.equal(run.nodes[0].verifyResult.simulated, true);
  const { evaluateRunGoals } = await load('core/goal-verification.mjs');
  assert.equal(evaluateRunGoals(run).verdict, 'blocked');
  const { verifyResult } = await load('agents/verify-result.mjs');
  assert.equal(verifyResult(run).check, 'unknown');
});

test('막힌 실행은 부품이 연결된 뒤 이어 가면 처음부터 정상으로 돈다', async () => {
  const launcher = {};
  const git = { prepare: async () => ({ ok: true, worktreePath: 'C:\\w', startSha: HEAD }), check: async () => ({ headSha: HEAD, changed: [], dirty: false, violations: [] }) };
  const verifier = { verify: async () => ({ verdict: '통과', headSha: HEAD }) };
  const engine = createWorkflowEngine({ launcher, git, verifier });
  const started = await engine.startWorkflow({ plan: plan(), cwd: 'C:\\r', integrate: false });
  assert.equal(started.status, 'blocked');
  launcher.launchNode = async () => ({ ok: true });
  const resumed = await engine.resumeWorkflow({ runId: started.runId });
  assert.equal(resumed.status, 'completed');
  const run = engine.getRun(started.runId);
  assert.equal(run.blockedReason, undefined);
  assert.equal(run.nodes[0].attempt, 1);
});

test('창의 DAG도 프로필이 없는 선택 검사를 통과로 덮어쓰지 않고, 필수 검사는 건너뜀으로 끝나지 않는다', async () => {
  const { createDagRun, nextRunnable, applyNodeEvent } = await load('core/dag.mjs');
  const run = (verify) => {
    const dag = createDagRun({ plan: plan(verify), cwd: 'C:\\r', baseSha: HEAD, integrate: false, now: 1 });
    nextRunnable(dag);
    applyNodeEvent(dag, { nodeId: 'a', type: 'start', at: 2 });
    for (const event of [{ type: 'prepared', worktreePath: 'C:\\w', startSha: HEAD }, { type: 'agent-done' }, { type: 'checked', headSha: HEAD, changed: [], dirty: false }, { type: 'verify-result', verdict: '건너뜀' }]) applyNodeEvent(dag, { nodeId: 'a', attempt: 1, at: 3, ...event });
    return dag.nodes[0];
  };
  const optional = run({ profile: 'unit-test' });
  assert.deepEqual([optional.status, optional.verifyResult.verdict], ['done', '건너뜀']);
  assert.equal(run({ profile: 'unit-test', required: true }).status, 'failed');
});
