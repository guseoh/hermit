// T02: 단계형·DAG가 같은 형식의 시도 ID를 쓰고, 재시도는 attempt만 오른다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', file)).href);

test('attemptId: 형식·검증·되읽기', async () => {
  const { attemptId, parseAttemptId } = await load('core/ids.mjs');
  assert.equal(attemptId('run-1', 'step-2', 3), 'run-1/step-2/3');
  assert.equal(attemptId('run-1', 'a/b', 1), 'run-1/a_b/1', '구분자는 이름 안에 남지 않는다');
  assert.equal(attemptId('run-1', 'step-2', 0), null);
  assert.equal(attemptId('', 'step', 1), null);
  assert.deepEqual(parseAttemptId('run-1/step-2/3'), { workflowId: 'run-1', unitId: 'step-2', attempt: 3 });
  assert.equal(parseAttemptId('broken'), null);
});

test('단계형 시도 기록과 늦은 결과에 attemptId가 남고, 재시도는 새 ID다', async () => {
  const { noteAttemptStart, noteAttemptEnd, normalizeSavedRun, createPipelineRun } = await load('agents/orchestrator.mjs');
  const { noteLateResult, normalizeLateResults } = await load('agents/verify-result.mjs');
  const step = { id: 'impl', attempts: 1, history: [] };
  noteAttemptStart(step, { provider: 'claude', workflowId: 'wf-9', at: 1 });
  noteAttemptEnd(step, { result: 'failed', at: 2 });
  step.attempts = 2;
  noteAttemptStart(step, { provider: 'codex', workflowId: 'wf-9', at: 3 });
  assert.deepEqual(step.history.map(entry => entry.attemptId), ['wf-9/impl/1', 'wf-9/impl/2']);
  assert.equal(step.history[0].result, 'failed', '이전 시도 결과는 바뀌지 않는다');
  const late = noteLateResult(step, { attempt: 1, attemptId: 'wf-9/impl/1', verdict: '통과' });
  assert.equal(late.attemptId, 'wf-9/impl/1');
  assert.equal(normalizeLateResults(step.lateResults)[0].attemptId, 'wf-9/impl/1');
  assert.ok(typeof normalizeSavedRun === 'function' && typeof createPipelineRun === 'function');
});
