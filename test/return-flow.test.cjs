// D1 복귀 동선: 알림 대상(run·node·attempt) 확인, 이동 전 자리 스택, '마지막 실행 확인' 기록 줄.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'return-flow.mjs')).href);

const dagRun = { id: 'pipe-d', goal: '로그인 고치기\n자세히', nodes: [{ id: 'n1', title: '구현', status: 'done', attempt: 2, taskId: 't-1', summaryLine: '완료', lateResults: [{ attempt: 1, verdict: '실패', at: 0 }] }] };
const pipelineRun = { id: 'pipe-p', goal: '정리', steps: [{ id: 's1', title: '구현', kind: 'agent', provider: 'claude', status: 'completed', attempts: 1, taskId: 't-2', summary: '다 했습니다\n자세히' }, { id: 's2', title: '검증', kind: 'verify', status: 'skipped', skippedReason: 'no-profile', attempts: 1 }] };

test('resolveRunTarget: run·node·attempt를 확인한다', async () => {
  const { resolveRunTarget } = await load();
  const ok = resolveRunTarget({ kind: 'dag', runId: 'pipe-d', nodeId: 'n1', attempt: 2 }, { dagRun });
  assert.deepEqual([ok.ok, ok.taskId, ok.stale, ok.title], [true, 't-1', false, '구현']);
  const stale = resolveRunTarget({ kind: 'dag', runId: 'pipe-d', nodeId: 'n1', attempt: 1 }, { dagRun });
  assert.deepEqual([stale.ok, stale.stale, stale.attempt, stale.currentAttempt], [true, true, 1, 2], '이전 시도의 알림');
  assert.equal(resolveRunTarget({ kind: 'dag', runId: 'pipe-d', nodeId: 'zz' }, { dagRun }).ok, false);
  assert.match(resolveRunTarget({ kind: 'dag', runId: 'pipe-gone', nodeId: 'n1' }, { dagRun: null }).reason, /실행 기록이 없습니다/);
  const step = resolveRunTarget({ kind: 'pipeline', runId: 'pipe-p', stepIndex: 0, attempt: 1 }, { pipelineRun });
  assert.deepEqual([step.ok, step.title, step.taskId, step.stale], [true, '1.구현', 't-2', false]);
  assert.equal(resolveRunTarget({ kind: 'pipeline', runId: 'pipe-p', stepIndex: 9 }, { pipelineRun }).ok, false);
  assert.equal(resolveRunTarget(null).ok, false);
  assert.equal(resolveRunTarget({ kind: 'x', runId: 'a' }).ok, false);
});

test('createReturnStack: 최근 20개, 같은 자리 연달아 넣지 않음', async () => {
  const { createReturnStack } = await load();
  const stack = createReturnStack(3);
  stack.push({ key: 'a' });
  stack.push({ key: 'a' });
  assert.equal(stack.size, 1);
  for (const key of ['b', 'c', 'd']) stack.push({ key });
  assert.equal(stack.size, 3);
  assert.equal(stack.pop().key, 'd');
  assert.equal(stack.peek().key, 'c');
  stack.push(null);
  assert.equal(stack.size, 2);
  stack.clear();
  assert.equal(stack.pop(), null);
});

test('recordRows: DAG Receipt·노드 상태·파이프라인 단계', async () => {
  const { resolveRunTarget, recordRows } = await load();
  const resolved = resolveRunTarget({ kind: 'dag', runId: 'pipe-d', nodeId: 'n1', attempt: 2 }, { dagRun });
  const rows = Object.fromEntries(recordRows(resolved, {
    attempt: 2, result: 'ok', provider: 'claude', model: 'sonnet', assignment: { label: 'Claude · sonnet (opus 한도로 대체 실행)' },
    verify: { profile: 'npm test', verdict: '건너뜀' }, diffstat: { add: 3, del: 1, files: 2 }, summaryLine: '완료 · +3 −1'
  }, { verifyLabel: verdict => verdict === '건너뜀' ? '검사 건너뜀(프로필 없음)' : verdict }));
  assert.equal(rows['실행'], '로그인 고치기');
  assert.equal(rows['시도'], '2회째');
  assert.equal(rows['담당'], 'Claude · sonnet (opus 한도로 대체 실행)');
  assert.equal(rows['결과'], '완료');
  assert.equal(rows['검사'], '검사 건너뜀(프로필 없음) · npm test');
  assert.equal(rows['변경'], '+3 −1 · 파일 2');
  assert.match(rows['늦게 온 결과'], /^1회째 검사 실패/);
  const stale = resolveRunTarget({ kind: 'dag', runId: 'pipe-d', nodeId: 'n1', attempt: 1 }, { dagRun });
  assert.equal(Object.fromEntries(recordRows(stale))['시도'], '1회째 (지금은 2회째)');
  assert.equal(Object.fromEntries(recordRows(stale))['상태'], '완료', 'Receipt가 없으면 노드 상태');
  const step = resolveRunTarget({ kind: 'pipeline', runId: 'pipe-p', stepIndex: 1 }, { pipelineRun });
  const stepRows = Object.fromEntries(recordRows(step));
  assert.equal(stepRows['상태'], '건너뜀(프로필 없음)');
  assert.equal(stepRows['담당'], '실행 프로필');
  const first = Object.fromEntries(recordRows(resolveRunTarget({ kind: 'pipeline', runId: 'pipe-p', stepIndex: 0 }, { pipelineRun })));
  assert.equal(first['요약'], '다 했습니다');
  assert.deepEqual(recordRows({ ok: false }), []);
});
