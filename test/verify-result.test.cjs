// D2 완료와 검증 구분: verifyResult(파이프라인·DAG), 보드 필터, 늦게 온 결과, 파이프라인의 '건너뜀(프로필 없음)' 진행.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'verify-result.mjs')).href);
const loadOrchestrator = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'orchestrator.mjs')).href);

const step = (kind, status, extra = {}) => ({ id: kind + status, title: kind === 'verify' ? '검증' : '구현', kind, status, ...extra });

test('checkKind: 실행 프로필 결과 글자', async () => {
  const { checkKind } = await load();
  assert.equal(checkKind('통과'), 'passed');
  assert.equal(checkKind('실패'), 'failed');
  assert.equal(checkKind('건너뜀'), 'skipped');
  assert.equal(checkKind('건너뜀(프로필 없음)'), 'skipped');
  assert.equal(checkKind('판정 불가'), 'unknown');
  assert.equal(checkKind('?'), null);
});

test('파이프라인: 작업 완료와 검사 결과를 나눈다', async () => {
  const { verifyResult } = await load();
  const passed = verifyResult({ status: 'completed', currentIndex: 1, steps: [step('agent', 'completed'), step('verify', 'completed', { profileName: 'npm test', evidence: { verdict: '통과' } })] });
  assert.deepEqual([passed.work, passed.check, passed.label], ['done', 'passed', '작업 완료 · 검사 통과']);
  const lost = verifyResult({ status: 'failed', currentIndex: 1, steps: [step('agent', 'completed'), step('verify', 'failed', { command: 'npm test', evidence: { verdict: '실패' } })] });
  assert.deepEqual([lost.work, lost.check], ['done', 'failed'], '검증에서 멈췄으면 작업은 완료');
  const unknown = verifyResult({ status: 'failed', currentIndex: 1, steps: [step('agent', 'completed'), step('verify', 'failed', { command: 'x', evidence: { verdict: '판정 불가' } })] });
  assert.equal(unknown.check, 'unknown');
  const agentFailed = verifyResult({ status: 'failed', currentIndex: 0, steps: [step('agent', 'failed'), step('verify', 'pending')] });
  assert.deepEqual([agentFailed.work, agentFailed.check], ['failed', 'pending']);
  const skipped = verifyResult({ status: 'completed', currentIndex: 1, steps: [step('agent', 'completed'), step('verify', 'skipped', { skippedReason: 'no-profile' })] });
  assert.deepEqual([skipped.check, skipped.label], ['skipped', '작업 완료 · 검사 건너뜀(프로필 없음)']);
  const none = verifyResult({ status: 'completed', currentIndex: 0, steps: [step('agent', 'completed')] });
  assert.equal(none.check, 'none');
  const stale = verifyResult({ status: 'completed', currentIndex: 1, steps: [step('verify', 'completed', { evidence: { verdict: '통과', stale: true } }), step('agent', 'completed')] });
  assert.equal(stale.checkLabel, '검사 통과 · 이후 파일이 바뀜');
  const gate = verifyResult({ status: 'awaiting_gate', currentIndex: 1, steps: [step('agent', 'completed'), step('verify', 'pending')] });
  assert.equal(gate.work, 'waiting');
});

test('DAG: 노드 verifyResult로 판정하고 검사에서 진 노드는 작업 완료로 본다', async () => {
  const { verifyResult, aggregateChecks } = await load();
  const node = (id, status, verdict, verify = true) => ({ id, title: id, status, ...(verify ? { verify: { profile: 'test' } } : {}), ...(verdict ? { verifyResult: { profile: 'test', verdict } } : {}) });
  const mixed = verifyResult({ status: 'completed', nodes: [node('a', 'done', '통과'), node('b', 'done', '건너뜀'), node('c', 'done', null, false)] });
  assert.deepEqual([mixed.work, mixed.check], ['done', 'passed'], '일부 건너뜀이면 통과로 모은다');
  const allSkipped = verifyResult({ status: 'completed', nodes: [node('a', 'done', '건너뜀')] });
  assert.equal(allSkipped.check, 'skipped');
  const lost = verifyResult({ status: 'failed', nodes: [node('a', 'done', '통과'), node('b', 'failed', '실패')] });
  assert.deepEqual([lost.work, lost.check], ['done', 'failed']);
  const broken = verifyResult({ status: 'failed', nodes: [node('a', 'failed', null), node('b', 'failed', '실패')] });
  assert.equal(broken.work, 'failed', '에이전트가 실패한 노드가 있으면 작업 실패');
  const running = verifyResult({ status: 'running', nodes: [node('a', 'verifying', null)] });
  assert.deepEqual([running.work, running.check], ['running', 'running']);
  assert.equal(aggregateChecks([]), 'none');
});

test('보드 필터와 늦게 온 결과', async () => {
  const { matchesCheckFilter, noteLateResult, normalizeLateResults, CHECK_FILTERS } = await load();
  assert.deepEqual(CHECK_FILTERS.map(([id]) => id), ['check-failed', 'check-skipped', 'check-passed']);
  assert.equal(matchesCheckFilter({ check: 'unknown' }, 'check-failed'), true);
  assert.equal(matchesCheckFilter({ check: 'skipped' }, 'check-skipped'), true);
  assert.equal(matchesCheckFilter({ check: 'passed' }, 'check-skipped'), false);
  assert.equal(matchesCheckFilter({ check: 'passed' }, 'all'), false);
  const target = { status: 'running', attempt: 3 };
  for (let i = 0; i < 12; i++) noteLateResult(target, { attempt: i, verdict: '실패', at: i });
  assert.equal(target.lateResults.length, 10);
  assert.equal(target.lateResults[0].attempt, 2);
  assert.equal(target.status, 'running', '지금 상태는 바꾸지 않는다');
  assert.deepEqual(normalizeLateResults([{ attempt: 1, verdict: '통과', at: 5 }, null, 'x']), [{ attempt: 1, kind: 'verify', verdict: '통과', at: 5, late: true }]);
});

test('파이프라인: 프로필 없는 검증은 건너뜀(프로필 없음)으로 두고 다음으로 간다', async () => {
  const { createPipelineRun, advancePipelineStep, normalizeSavedRun } = await loadOrchestrator();
  const run = createPipelineRun({ goal: 'g', cwd: 'C:\\w', steps: [{ kind: 'verify', title: '검증', command: '' }, { kind: 'agent', provider: 'claude', title: '정리' }], autoAdvance: true });
  run.status = 'running';
  run.steps[0].status = 'running';
  const decision = advancePipelineStep(run, { ok: true, skipped: true, verdict: '건너뜀', summary: '검증 건너뜀(프로필 없음)' });
  assert.equal(run.steps[0].status, 'skipped');
  assert.equal(run.steps[0].skippedReason, 'no-profile');
  assert.equal(decision.action, 'next');
  run.steps[0].lateResults = [{ attempt: 1, verdict: '실패', at: 1 }];
  const saved = normalizeSavedRun(JSON.parse(JSON.stringify(run)));
  assert.equal(saved.steps[0].skippedReason, 'no-profile');
  assert.equal(saved.steps[0].lateResults.length, 1);
});
