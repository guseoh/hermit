// 끝 판정 하나와 단계 모양 하나(renderer/core/step-end.mjs, task-graph.mjs stepsOf). 같은 시나리오를 세 엔진에 넣어 결과를 견준다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createWorkflowEngine } = require('../main/service/workflow-engine.cjs');
const load = name => import('../renderer/' + name);

const plan = { goal: 'g', nodes: [{ id: 'a', title: '구현', kind: 'agent', provider: 'claude', instruction: 'x', dependsOn: [], scope: { write: ['src/**'] } }] };

// [이름, 창 엔진이 받는 신호, 실행 서비스의 실행기가 돌려주는 값, 끝난 상태, 오류]
const scenarios = [
  ['완료', { kind: 'hook', state: 'done' }, { ok: true }, 'done', ''],
  ['실패 알림', { kind: 'hook', state: 'failed' }, { ok: false }, 'failed', '에이전트 실행 실패'],
  ['한도 소진', { kind: 'hook', state: 'working', event: 'agy-quota' }, { ok: false, error: '한도 소진' }, 'failed', '한도 소진'],
  ['CLI가 오류로 종료', { kind: 'gone', reason: 'exited', exitCode: 3 }, { exitCode: 3 }, 'failed', '에이전트가 오류로 끝났습니다(종료 코드 3).'],
  ['완료를 알리지 않고 종료 코드 0', { kind: 'gone', reason: 'exited', exitCode: 0 }, { reason: 'exited', exitCode: 0 }, 'failed', '에이전트가 완료를 알리지 않고 끝났습니다(종료 코드 0).'],
  ['터미널 닫힘', { kind: 'gone', reason: 'closed' }, { reason: 'closed' }, 'failed', '단계 터미널이 닫혔습니다.'],
  ['프로세스 강제 종료', { kind: 'gone', reason: 'missing' }, { reason: 'missing' }, 'failed', '에이전트 프로세스가 강제로 끝났습니다.']
];

test('같은 시나리오는 파이프라인·DAG·실행 서비스에서 같은 단계 상태와 오류로 끝난다', async () => {
  const { agentOutcome, nodeEndEvent } = await load('core/step-end.mjs');
  const { stepsOf } = await load('core/task-graph.mjs');
  const { createPipelineRun, advancePipelineStep } = await load('agents/orchestrator.mjs');
  const { createDagRun, applyNodeEvent, nextRunnable } = await load('core/dag.mjs');
  for (const [name, signal, result, status, error] of scenarios) {
    const pipeline = createPipelineRun({ presetId: 'implement-review-verify', goal: 'g', cwd: 'C:\\r', autoAdvance: true });
    Object.assign(pipeline, { status: 'running', allowFallback: false });
    pipeline.steps[0].status = 'running';
    advancePipelineStep(pipeline, agentOutcome(signal));

    const dag = createDagRun({ plan, cwd: 'C:\\r', baseSha: 'a'.repeat(40), baseBranch: 'main', integrate: false, ctx: {}, now: 1 });
    assert.deepEqual(nextRunnable(dag), ['a']);
    const attempt = applyNodeEvent(dag, { nodeId: 'a', type: 'start', at: 2 }).attempt;
    applyNodeEvent(dag, { nodeId: 'a', attempt, type: 'prepared', branch: 'b', worktreePath: 'C:\\w', startSha: 'a'.repeat(40), at: 3 });
    const end = applyNodeEvent(dag, { ...nodeEndEvent(agentOutcome(signal), { id: 'a', attempt }), at: 4 });
    assert.equal(end.ok, true, name);
    if (status === 'done') applyNodeEvent(dag, { nodeId: 'a', attempt, type: 'checked', headSha: 'b'.repeat(40), changed: ['src/a.js'], dirty: false, violations: [], at: 5 });

    const service = async body => {
      const engine = createWorkflowEngine({ simulate: true, launcher: { launchStep: async () => result, launchNode: async () => result } });
      const started = await engine.startWorkflow({ cwd: 'C:\\r', integrate: false, ...body });
      return engine.getRun(started.runId);
    };
    const servicePipeline = await service({ run: { cwd: 'C:\\r', currentIndex: 0, steps: [{ id: 'a', title: '구현', status: 'pending' }] } });
    const serviceDag = await service({ plan });
    for (const [engine, run] of Object.entries({ 파이프라인: pipeline, DAG: dag, '서비스 파이프라인': servicePipeline, '서비스 DAG': serviceDag })) {
      const step = stepsOf(run)[0];
      assert.deepEqual([step.status, step.error], [status, error], `${name} · ${engine}`);
    }
  }
});

test('아직 끝나지 않은 신호는 null이고, 종료는 다른 에이전트로 넘기지 않는 표시(gone)를 단다', async () => {
  const { agentOutcome } = await load('core/step-end.mjs');
  for (const state of ['working', 'waiting', 'running', 'ended', undefined]) assert.equal(agentOutcome({ kind: 'hook', state }), null);
  assert.equal(agentOutcome(null), null);
  assert.equal(agentOutcome({ kind: 'gone', reason: 'closed' }).gone, true);
  assert.equal(agentOutcome({ kind: 'hook', state: 'failed' }).gone, false);
});

test('실행 서비스의 실행기가 오류를 던져도 단계가 진행 중에 머물지 않는다', async () => {
  const engine = createWorkflowEngine({ launcher: { launchStep: async () => { throw new Error('실행기 오류'); } } });
  const { runId } = await engine.startWorkflow({ cwd: 'C:\\r', run: { cwd: 'C:\\r', currentIndex: 0, steps: [{ id: 'a', title: 'A', status: 'pending' }] } });
  const run = engine.getRun(runId);
  assert.deepEqual([run.status, run.steps[0].status, run.steps[0].error], ['failed', 'failed', '실행기 오류']);
});

test('단계 모양은 세 엔진에서 같은 열쇠와 같은 상태 이름만 쓴다', async () => {
  const { stepsOf } = await load('core/task-graph.mjs');
  const { STEP_NAMES } = await load('core/state-names.mjs');
  const pipeline = { status: 'awaiting_choice', steps: [
    { id: 'p', title: '병렬', kind: 'parallel', status: 'choosing', lanes: [{ provider: 'claude', status: 'done', taskId: 't1' }, { provider: 'codex', status: 'failed' }] },
    { id: 'v', title: '검증', kind: 'verify', status: 'running', attempts: 2 }] };
  const service = { status: 'awaiting_gate', steps: [{ id: 's', title: 'S', status: 'blocked', gate: true, attempt: 1 }] };
  const dag = { status: 'running', nodes: [{ id: 'n', title: 'N', kind: 'agent', status: 'blocked', blockedReason: 'gate', attempt: 0, dependsOn: [] }, { id: 'm', status: 'ready', dependsOn: ['n'] }] };
  const all = [pipeline, service, dag].flatMap(run => stepsOf(run));
  const keys = Object.keys(all[0]).join();
  for (const step of all) { assert.equal(Object.keys(step).join(), keys); assert.ok(step.status in STEP_NAMES, step.status); }
  assert.deepEqual(all.map(step => step.status), ['done', 'failed', 'verifying', 'blocked', 'blocked', 'pending']);
  assert.deepEqual(all.map(step => step.waiting), [false, false, false, true, true, false]);
  assert.deepEqual(all[2].dependsOn, ['p:claude', 'p:codex']);
  assert.deepEqual(stepsOf(null), []);
});

test('끝 판정을 엔진이 따로 하지 않는다', () => {
  for (const name of ['renderer/agents/orchestrator.mjs', 'renderer/agents/dag-runner.mjs', 'main/service/workflow-engine.cjs']) {
    const source = fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
    assert.match(source, /agentOutcome\(/, name);
    assert.doesNotMatch(source, /agentGoneMessage|'agy-quota'/, name);
  }
});
