// 오케스트레이션 5단계: 검증 단계·제한된 재시도, 단계별 게이트, 병렬 단계 고르기, 저장·복원, 인계 계약, 프리셋, 환경 충돌 점검, 실행 저장소.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', file)).href);

test('검증 실패는 출력을 붙여 앞의 agent 단계로 한 번만 되돌리고, 두 번째 실패는 멈춘다', async () => {
  const { createPipelineRun, advancePipelineStep, buildPipelineStepPrompt } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'implement-review-verify', goal: '로그인 고치기', cwd: 'C:\\repo', autoAdvance: true });
  run.steps[2].command = 'npm test';
  run.steps[2].profileName = '단위 시험';
  run.status = 'running';
  assert.equal(advancePipelineStep(run, { ok: true }).action, 'next');
  assert.equal(advancePipelineStep(run, { ok: true }).action, 'next');
  assert.equal(run.steps[2].kind, 'verify');

  const retry = advancePipelineStep(run, { ok: false, verdict: '실패', output: 'FAIL login.test.js\nexpected 200', error: '단위 시험: 실패' });
  assert.equal(retry.action, 'retry');
  assert.equal(retry.stepIndex, 1, '바로 앞의 agent 단계(리뷰)로');
  assert.equal(run.retries, 1);
  assert.equal(run.steps[1].status, 'pending');
  const prompt = buildPipelineStepPrompt(run, 1);
  assert.match(prompt, /검증 실패 — 고쳐 주세요 \(재시도 1\/1\)/);
  assert.match(prompt, /expected 200/);
  assert.match(prompt, /npm test/);

  assert.equal(advancePipelineStep(run, { ok: true, summary: '고침' }).action, 'next');
  assert.equal(run.retry, null, '되돌아온 단계가 끝나면 실패 출력은 지운다');
  const second = advancePipelineStep(run, { ok: false, verdict: '실패', output: 'FAIL again' });
  assert.equal(second.action, 'failed');
  assert.equal(run.status, 'failed');
});

test('판정 불가(명령 오류)는 재시도하지 않고 멈춘다. 단계 gate는 자동 진행보다 앞선다', async () => {
  const { createPipelineRun, advancePipelineStep, resetCurrentStep } = await load('orchestrator.mjs');
  const run = createPipelineRun({
    autoAdvance: true,
    steps: [{ title: '구현', provider: 'claude' }, { title: '확인', kind: 'verify', command: 'npm test', gate: true }]
  });
  run.status = 'running';
  const gate = advancePipelineStep(run, { ok: true });
  assert.equal(gate.action, 'gate', '자동 진행이어도 gate: true인 단계 앞에서는 멈춘다');
  run.status = 'running';
  const stop = advancePipelineStep(run, { ok: false, verdict: '판정 불가', error: '명령 오류' });
  assert.equal(stop.action, 'failed');
  assert.equal(run.retries, 0);
  assert.ok(resetCurrentStep(run));
  assert.equal(run.status, 'awaiting_gate');
  assert.equal(run.steps[1].status, 'pending');
});

test('병렬 단계: 두 갈래가 끝나면 고르기, 모두 실패하면 알린다. 다시 온 알림은 무시', async () => {
  const { createPipelineRun, settleParallelLane, advancePipelineStep } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'parallel-compare-verify', goal: '검색 개선' });
  const step = run.steps[0];
  assert.equal(step.kind, 'parallel');
  assert.deepEqual(step.providers, ['claude', 'codex']);
  run.status = 'running';
  step.status = 'running';
  step.lanes.forEach(lane => { lane.status = 'running'; });
  assert.deepEqual(settleParallelLane(run, 0, 0, true), { allDone: false, anyOk: true });
  assert.equal(settleParallelLane(run, 0, 0, true).ignored, true);
  assert.deepEqual(settleParallelLane(run, 0, 1, false), { allDone: true, anyOk: true });
  assert.equal(run.status, 'awaiting_choice');
  run.status = 'running';
  assert.equal(advancePipelineStep(run, { ok: true, summary: '골랐다' }).action, 'gate');

  const failed = createPipelineRun({ presetId: 'parallel-compare-verify' });
  failed.steps[0].lanes.forEach(lane => { lane.status = 'running'; });
  settleParallelLane(failed, 0, 0, false);
  assert.deepEqual(settleParallelLane(failed, 0, 1, false), { allDone: true, anyOk: false });
});

test('저장한 실행을 읽을 때 모양을 맞추고, 상태 글을 만든다', async () => {
  const { createPipelineRun, normalizeSavedRun, pipelineStatusText } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'design-implement-review', goal: 'x' });
  run.status = 'awaiting_gate';
  run.currentIndex = 1;
  run.steps[0].status = 'completed';
  run.steps[0].taskId = 'task-1';
  const restored = normalizeSavedRun(JSON.parse(JSON.stringify(run)));
  assert.equal(restored.steps[0].taskId, 'task-1');
  assert.equal(restored.status, 'awaiting_gate');
  assert.equal(pipelineStatusText(restored), '2/3 · 승인 대기');
  assert.equal(normalizeSavedRun({ id: 'x', steps: [] }), null);
  assert.equal(normalizeSavedRun({ ...run, status: 'weird' }).status, 'interrupted');
});

test('인계 계약: 답의 마지막 인계 칸을 읽고, 없으면 답 전체를 요약으로 넘긴다', async () => {
  const { parseContract, buildContract, formatContract, contractRequest } = await load('handoff-contract.mjs');
  const answer = '작업했습니다.\n\n## 목표\n처음 목표\n\n### 목표\n로그인 오류 고치기\n### 바꾼 파일\n- src/login.js\n**검증 결과**\nnpm test 통과\n남은 일: 문서 갱신\n### 주의\n없음';
  const fields = parseContract(answer);
  assert.equal(fields.goal, '로그인 오류 고치기', '마지막 칸이 이긴다');
  assert.equal(fields.changed, '- src/login.js');
  assert.equal(fields.verification, 'npm test 통과');
  assert.equal(fields.remaining, '문서 갱신');
  assert.match(formatContract(fields), /^## 목표\n로그인 오류 고치기/);
  assert.match(contractRequest(), /### 바꾼 파일/);

  const plain = buildContract({ answer: '그냥 끝냈어요', files: ['M a.js'] });
  assert.equal(plain.structured, false);
  assert.equal(plain.summary, '그냥 끝냈어요');
  assert.equal(plain.fields.changed, '- M a.js');
});

test('다음 단계 지시에 앞 단계의 인계 칸이 들어간다', async () => {
  const { createPipelineRun, advancePipelineStep, buildPipelineStepPrompt, buildContract } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'implement-review', goal: '결제' });
  run.status = 'running';
  advancePipelineStep(run, { ok: true, summary: 'x', contract: buildContract({ answer: '### 남은 일\n환불 경로 확인' }) });
  const prompt = buildPipelineStepPrompt(run, 1);
  assert.match(prompt, /## 이전 단계\(구현\) 인계\n### 남은 일\n환불 경로 확인/);
  assert.match(prompt, /## 끝낼 때/);
});

test('프리셋 저장소: 기본 + 전역 + 이 프로젝트 것만, 역할 템플릿 추가', async () => {
  const { presetsFor, upsertPreset, removePreset, upsertRole, rolesFor, PIPELINE_PRESETS } = await load('orchestrator.mjs');
  let store = upsertPreset({}, { id: 'user-a', name: '내 흐름', scope: 'global', steps: [{ title: '구현', provider: 'codex' }, { kind: 'verify', title: '검증', profileName: '시험' }] });
  store = upsertPreset(store, { id: 'user-b', name: '다른 프로젝트', scope: 'c:\\other', steps: [{ title: '구현' }] });
  const names = presetsFor(store, 'c:\\repo').map(p => p.name);
  assert.equal(names.length, PIPELINE_PRESETS.length + 1);
  assert.ok(names.includes('내 흐름'));
  assert.equal(presetsFor(store, 'c:\\repo').at(-1).steps[1].profileName, '시험');
  store = removePreset(store, 'user-a');
  assert.equal(presetsFor(store, 'c:\\repo').length, PIPELINE_PRESETS.length);
  store = upsertRole(store, { id: 'role-sec', title: '보안 검토', provider: 'codex', instruction: '보안만 본다' });
  assert.equal(rolesFor(store).at(-1).title, '보안 검토');
});

test('병렬 전 환경 충돌: 정션 공유·설치 명령·고정 포트를 알린다', async () => {
  const { parallelEnvironmentWarnings } = await load('orchestrator.mjs');
  const warnings = parallelEnvironmentWarnings({
    setup: { share: true, dirs: ['node_modules'], postCreate: 'npm ci' },
    profiles: [{ name: '개발 서버', command: 'npm run dev -- --port 5173' }, { name: '시험', command: 'npm test' }]
  });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /node_modules/);
  assert.match(warnings[1], /npm ci/);
  assert.match(warnings[2], /5173/);
  assert.deepEqual(parallelEnvironmentWarnings({ setup: { share: false }, profiles: [] }), []);
});

test('실행 저장소: 저장·목록·삭제, 끝난 실행은 최근 것만 남긴다', async () => {
  const { createPipelineStore } = require('../main/pipelines.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-pipes-'));
  try {
    const store = createPipelineStore({ folder, keep: 1 });
    const make = (n, status) => ({ id: 'pipe-17000000000' + n + '-abcde', status, steps: [{ title: 'a' }] });
    await store.save(make(1, 'running'));
    await store.save(make(2, 'completed'));
    await store.save(make(3, 'failed'));
    const ids = (await store.list()).map(run => run.id).sort();
    assert.deepEqual(ids, ['pipe-170000000001-abcde', 'pipe-170000000003-abcde'], '진행 중은 남기고, 끝난 것은 최근 1개');
    await assert.rejects(store.save({ id: '../evil', steps: [] }));
    await store.remove('pipe-170000000001-abcde');
    assert.equal((await store.list()).length, 1);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('실행 저장소: 읽지 못한 기록은 .broken으로 옮기고 problems()로 한 번 알린다', async () => {
  const { createPipelineStore } = require('../main/pipelines.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-pipes-broken-'));
  try {
    const store = createPipelineStore({ folder });
    await store.save({ id: 'pipe-170000000001-abcde', status: 'running', steps: [{ title: 'a' }] });
    fs.writeFileSync(path.join(folder, 'pipe-170000000002-abcde.json'), '{ 깨진 json');
    fs.writeFileSync(path.join(folder, 'pipe-170000000003-abcde.json'), JSON.stringify({ version: 1, run: { id: 'other', steps: [] } }));
    const runs = await store.list();
    assert.deepEqual(runs.map(run => run.id), ['pipe-170000000001-abcde']);
    assert.deepEqual(store.problems().sort(), ['pipe-170000000002-abcde.json', 'pipe-170000000003-abcde.json']);
    assert.deepEqual(store.problems(), [], '한 번 알리면 비운다');
    assert.ok(fs.existsSync(path.join(folder, 'pipe-170000000002-abcde.json.broken')), '지우지 않고 옮겨 둔다');
    await store.list();
    assert.deepEqual(store.problems(), [], '옮긴 파일은 다시 읽지 않는다');
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test('병렬 고르기: 비교 화면에서 합친 기록이 있을 때만 반영했다고 요약하고, 저장·복원에도 남는다', async () => {
  const { createPipelineRun, settleParallelLane, noteAppliedMerge, choiceSummary, normalizeSavedRun } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'parallel-compare-verify', goal: '검색 개선', cwd: 'C:\\repo' });
  run.status = 'running';
  run.steps[0].status = 'running';
  run.steps[0].lanes.forEach(lane => { lane.status = 'running'; });
  assert.equal(noteAppliedMerge(run, { copied: ['a.js'] }), false, '고르기 전에는 적지 않는다');
  settleParallelLane(run, 0, 0, true);
  settleParallelLane(run, 0, 1, true);
  assert.equal(run.status, 'awaiting_choice');
  assert.match(choiceSummary(run), /합친 기록이 없습니다/);
  assert.doesNotMatch(choiceSummary(run), /반영했습니다/);
  assert.equal(noteAppliedMerge(run, { copied: [], deleted: [] }), false, '빈 병합은 적지 않는다');
  assert.equal(noteAppliedMerge(run, { copied: ['src/a.js', 'src/b.js'], deleted: ['old.js'] }), true);
  assert.equal(noteAppliedMerge(run, { copied: ['src/c.js'] }), true);
  assert.equal(run.steps[0].applied.count, 4);
  assert.match(choiceSummary(run), /파일 4개를 비교 화면에서 C:\\repo에 합쳤습니다: src\/a\.js, src\/b\.js, src\/c\.js, old\.js\(삭제\)/);
  const restored = normalizeSavedRun(JSON.parse(JSON.stringify(run)));
  assert.equal(restored.steps[0].applied.count, 4, '저장했다 읽어도 합친 기록이 남는다');
});

test('검증 단계 출력은 끝(실패 요약)을 남기고, 다른 단계는 앞부분을 남긴다', async () => {
  const { createPipelineRun, advancePipelineStep } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'implement-review-verify', goal: 'x', cwd: 'C:\\repo' });
  run.status = 'running';
  run.currentIndex = 2;
  run.maxRetries = 0;
  const long = 'x'.repeat(7000) + '\n# fail 3';
  advancePipelineStep(run, { ok: false, verdict: '실패', output: long, error: 'npm test: 실패' });
  assert.ok(run.steps[2].output.endsWith('# fail 3'), '검증 출력의 마지막 줄이 남는다');
  assert.ok(run.steps[2].output.length <= 6001);
  const other = createPipelineRun({ presetId: 'implement-review-verify', goal: 'x', cwd: 'C:\\repo' });
  other.status = 'running';
  advancePipelineStep(other, { ok: true, output: 'HEAD' + 'y'.repeat(7000) });
  assert.ok(other.steps[0].output.startsWith('HEAD'));
});

test('한도 인지: 남은 사용량이 10% 이하면 대체 순서에서 여유 있는 에이전트로 시작한다', async () => {
  const { createPipelineRun, providerForStart } = await load('orchestrator.mjs');
  const run = createPipelineRun({ steps: [{ title: '구현', provider: 'claude' }], fallbackOrder: ['claude', 'codex', 'agy'] });
  const step = run.steps[0];
  const usageData = { claude: { session: { usedPercent: 95 } }, codex: { session: { usedPercent: 92 } }, agy: { session: { usedPercent: 40 }, weekly: { usedPercent: 50 } } };
  assert.deepEqual(providerForStart(run, step, { usageData }), { provider: 'agy', switched: true, remaining: 5, from: 'claude', left: 50 });
  assert.equal(providerForStart(run, step, { usageData: { claude: { session: { usedPercent: 50 } } } }).switched, false);
  assert.equal(providerForStart(run, step, { usageData: null }).switched, false, '사용량을 모르면 그대로');
  run.allowFallback = false;
  assert.equal(providerForStart(run, step, { usageData }).provider, 'claude', '대체를 끈 실행은 그대로');
});
