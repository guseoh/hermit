// O4 실행 카드 순수 함수: 상태 판정, 칸 나누기, 이유 줄, 파이프라인·DAG 카드 모델.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'run-card.mjs')).href);

const pipeline = (over = {}) => ({
  id: 'pipe-1', goal: '로그인 리팩터링\n자세한 설명', presetName: '구현 → 리뷰', cwd: 'C:\\work\\powershell-workbench',
  status: 'running', currentIndex: 1, createdAt: 0, updatedAt: 12 * 60000, retries: 0, maxRetries: 1,
  steps: [
    { id: 'implement', title: '구현', kind: 'agent', provider: 'claude', status: 'completed', taskId: 't1' },
    { id: 'review', title: '리뷰', kind: 'agent', provider: 'codex', status: 'running', taskId: 't2' },
    { id: 'verify', title: '검증', kind: 'verify', profileName: 'npm test', command: 'npm test', status: 'pending' }
  ],
  ...over
});

test('O4 파이프라인 상태는 B1 아이콘 이름으로 바뀐다', async () => {
  const { pipelineRunState, pipelineStepState } = await load();
  assert.equal(pipelineRunState({ status: 'running' }), 'working');
  assert.equal(pipelineRunState({ status: 'awaiting_gate' }), 'approval');
  assert.equal(pipelineRunState({ status: 'awaiting_choice' }), 'confirm');
  assert.equal(pipelineRunState({ status: 'failed' }), 'failed');
  assert.equal(pipelineRunState({ status: 'interrupted' }), 'blocked');
  assert.equal(pipelineRunState({ status: 'completed' }), 'done');
  assert.equal(pipelineRunState({ status: 'aborted' }), 'exited');
  const run = pipeline({ status: 'awaiting_gate', currentIndex: 1 });
  run.steps[1].status = 'pending';
  assert.equal(pipelineStepState(run, run.steps[1], 1), 'approval', '승인을 기다리는 단계');
  assert.equal(pipelineStepState(run, run.steps[0], 0), 'done');
  assert.equal(pipelineStepState(run, run.steps[2], 2), 'idle');
});

test('O4 DAG 상태: 게이트로 막히면 승인 대기, 통합 준비는 확인 필요, 충돌은 실패', async () => {
  const { dagRunState, dagNodeState } = await load();
  assert.equal(dagNodeState({ status: 'blocked', blockedReason: 'gate' }), 'approval');
  assert.equal(dagNodeState({ status: 'blocked', blockedReason: 'scope' }), 'confirm');
  assert.equal(dagNodeState({ status: 'verifying' }), 'working');
  assert.equal(dagRunState({ status: 'blocked', nodes: [{ status: 'blocked', blockedReason: 'gate' }] }), 'approval');
  assert.equal(dagRunState({ status: 'blocked', nodes: [{ status: 'blocked', blockedReason: 'uncommitted' }] }), 'confirm');
  assert.equal(dagRunState({ status: 'integrating', integration: { status: 'ready' } }), 'confirm');
  assert.equal(dagRunState({ status: 'integrating', integration: { status: 'conflict' } }), 'failed');
});

test('O4 칸 나누기: 응답 필요 · 진행 중 · 지난 실행', async () => {
  const { runBucket } = await load();
  for (const state of ['approval', 'confirm', 'failed', 'blocked']) assert.equal(runBucket({ state }), 'attention', state);
  assert.equal(runBucket({ state: 'working' }), 'live');
  assert.equal(runBucket({ state: 'idle' }), 'live');
  assert.equal(runBucket({ state: 'done' }), 'past');
  assert.equal(runBucket({ state: 'exited' }), 'past');
});

test('O4 이유 줄: 승인 질문, 실패 첫 줄, 검증 결과', async () => {
  const { pipelineReason, verifyLine } = await load();
  const gate = pipeline({ status: 'awaiting_gate' });
  assert.deepEqual(pipelineReason(gate), { tone: 'approval', text: '승인 대기: 리뷰 단계를 시작할까요?' });
  const failed = pipeline({ status: 'failed' });
  failed.steps[1].error = '\n  테스트 3개 실패\n자세한 로그';
  assert.deepEqual(pipelineReason(failed), { tone: 'failed', text: '테스트 3개 실패' });
  const done = pipeline({ status: 'completed', currentIndex: 2 });
  done.steps[2].status = 'completed';
  assert.deepEqual(pipelineReason(done), { tone: 'done', text: '작업 완료 · 검사 통과 · npm test' });
  assert.equal(verifyLine({ kind: 'verify', status: 'skipped' }), '검사 건너뜀(프로필 없음)');
  // D2: 검증에서 멈춘 실행은 작업 완료 · 검사 실패, 프로필이 없으면 작업 완료 · 검사 건너뜀, 검증 단계가 없으면 검사 없음.
  const lost = pipeline({ status: 'failed', currentIndex: 2 });
  lost.steps[1].status = 'completed';
  Object.assign(lost.steps[2], { status: 'failed', error: 'npm test: 실패', evidence: { verdict: '실패' } });
  assert.deepEqual(pipelineReason(lost), { tone: 'failed', text: '작업 완료 · 검사 실패 · npm test · npm test: 실패' });
  const skipped = pipeline({ status: 'completed', currentIndex: 2 });
  skipped.steps[1].status = 'completed';
  Object.assign(skipped.steps[2], { status: 'skipped', skippedReason: 'no-profile', command: '', profileName: '' });
  assert.deepEqual(pipelineReason(skipped), { tone: 'done', text: '작업 완료 · 검사 건너뜀(프로필 없음)' });
  const plain = pipeline({ status: 'completed', currentIndex: 1, steps: pipeline().steps.slice(0, 2).map(step => ({ ...step, status: 'completed' })) });
  assert.deepEqual(pipelineReason(plain), { tone: 'done', text: '작업 완료 · 검사 없음' });
  assert.equal(pipelineReason(pipeline()), null, '진행 중인 에이전트 단계는 이유 줄이 없다');
  assert.deepEqual(pipelineReason(pipeline(), { countdown: '5초 뒤 검증 시작' }), { tone: 'info', text: '5초 뒤 검증 시작' });
});

test('O4 파이프라인 카드 모델: 머리줄과 단계 칩', async () => {
  const { pipelineCardModel } = await load();
  const model = pipelineCardModel(pipeline(), { now: 12 * 60000 });
  assert.equal(model.kind, 'pipeline');
  assert.equal(model.kindLabel, '파이프라인');
  assert.equal(model.title, '로그인 리팩터링');
  assert.equal(model.space, 'powershell-workbench');
  assert.equal(model.elapsed, '12분');
  assert.equal(model.progress, '1/3');
  assert.equal(model.levels.length, 3, '단계마다 단 하나');
  assert.deepEqual(model.levels.map(level => level[0].state), ['done', 'working', 'idle']);
  assert.deepEqual(model.levels[1][0].providers, ['codex']);
  assert.deepEqual(model.levels[1][0].taskIds, ['t2']);
  assert.equal(model.levels[1][0].current, true);
  assert.deepEqual(model.levels[2][0].providers, [], '검증 단계는 에이전트 없음');
  assert.equal(model.levels[2][0].detail, 'npm test');
});

test('O4 DAG 카드 모델: 단마다 칩을 묶고 대체 배정 이유를 남긴다', async () => {
  const { dagCardModel } = await load();
  const run = {
    id: 'dag-1', goal: '결제 모듈', cwd: 'C:\\w\\shop', baseBranch: 'main', status: 'blocked', createdAt: 0, updatedAt: 0, maxParallel: 2,
    levels: [['a', 'b'], ['c']],
    nodes: [
      { id: 'a', title: '모델', status: 'done', provider: 'claude', dependsOn: [] },
      { id: 'b', title: 'API', status: 'running', assignment: { provider: 'agy', reason: 'fallback:quota', from: 'codex' }, dependsOn: [] },
      { id: 'c', title: '통합', status: 'blocked', blockedReason: 'gate', kind: 'cli', dependsOn: ['a', 'b'], summaryLine: '시작 승인을 기다림' }
    ]
  };
  const model = dagCardModel(run, { now: 0, assignmentLabel: a => (a.provider === 'agy' ? 'agy (Codex 한도 5%로 대체)' : a.provider) });
  assert.equal(model.kindLabel, '리드 계획');
  assert.equal(model.branch, 'main');
  assert.equal(model.state, 'approval');
  assert.deepEqual(model.levels.map(level => level.map(chip => chip.id)), [['a', 'b'], ['c']]);
  assert.equal(model.levels[0][1].detail, 'Codex 한도 5%로 대체');
  assert.equal(model.levels[1][0].warn, '리드 CLI · 범위 제한 없음');
  assert.equal(model.levels[1][0].detail, '정책', '담당이 없으면 정책');
  assert.deepEqual(model.reason, { tone: 'approval', text: '통합: 시작 승인을 기다림' });
  assert.equal(model.progress, '1/3');
});

test('O4 경과 시간 표기', async () => {
  const { formatElapsed } = await load();
  assert.equal(formatElapsed(10_000), '1분 미만');
  assert.equal(formatElapsed(59 * 60000), '59분');
  assert.equal(formatElapsed(60 * 60000), '1시간');
  assert.equal(formatElapsed(95 * 60000), '1시간 35분');
  assert.equal(formatElapsed(50 * 3600000), '2일');
});

test('O8: 카드 읽기 이름은 "상태, 이름, 다음 동작" 순서다', async () => {
  const { cardAriaLabel, pipelineCardModel } = await load();
  const model = pipelineCardModel({
    id: 'p1', goal: '로그인 리팩터링', cwd: 'C:\\work\\app', status: 'awaiting_gate', currentIndex: 1, createdAt: 0,
    steps: [{ title: '구현', kind: 'agent', provider: 'claude', status: 'completed' }, { title: '리뷰', kind: 'agent', provider: 'codex', status: 'pending' }]
  }, { now: 60000 });
  assert.equal(cardAriaLabel(model, '다음: 리뷰(Codex) 시작'), '승인 대기, 로그인 리팩터링, 다음 동작: 다음: 리뷰(Codex) 시작');
  assert.equal(cardAriaLabel({ state: 'done', title: '' }), '끝남, (이름 없음), 다음 동작 없음');
});
