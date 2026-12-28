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

test('작업 근거: 검증 뒤 작업 트리가 바뀌면 이전 상태의 검증으로 표시하고, 재시도 지시에 검증한 상태를 적는다', async () => {
  const { createPipelineRun, advancePipelineStep, buildPipelineStepPrompt, normalizeEvidence, formatEvidence, markStaleVerifications, normalizeSavedRun } = await load('orchestrator.mjs');
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  assert.equal(normalizeEvidence({ tree: 'nope' }), null);
  const ev = normalizeEvidence({ head: 'C'.repeat(40), branch: 'feat/x', tree: a, at: 0 });
  assert.equal(ev.head, 'c'.repeat(40));
  assert.equal(formatEvidence(ev), '브랜치 feat/x · HEAD ccccccc · 작업 트리 aaaaaaa');

  const run = createPipelineRun({ presetId: 'implement-review-verify', goal: 'x', cwd: 'C:\\repo', autoAdvance: true });
  run.status = 'running';
  run.currentIndex = 2;
  run.steps[2].command = 'npm test';
  run.steps[2].evidence = { ...ev, command: 'npm test', verdict: '실패', duration: 1000, changedDuringRun: false, stale: false };
  assert.equal(advancePipelineStep(run, { ok: false, verdict: '실패', output: '# fail 1', error: 'npm test: 실패' }).action, 'retry');
  assert.match(buildPipelineStepPrompt(run, run.currentIndex), /검증한 상태: 브랜치 feat\/x · HEAD ccccccc · 작업 트리 aaaaaaa/);

  assert.deepEqual(markStaleVerifications(run, { tree: a }).length, 0, '같은 작업 트리면 그대로');
  assert.equal(markStaleVerifications(run, { tree: b }).length, 1, '바뀌면 이전 상태');
  assert.equal(run.steps[2].evidence.stale, true);
  assert.equal(markStaleVerifications(run, { tree: b }).length, 0, '이미 표시한 것은 다시 알리지 않는다');
  const restored = normalizeSavedRun(JSON.parse(JSON.stringify(run)));
  assert.equal(restored.steps[2].evidence.stale, true, '저장했다 읽어도 남는다');
  assert.equal(restored.steps[2].evidence.tree, a);
});

test('시도 기록: 시작·끝 작업 트리로 그 시도가 파일을 바꿨는지 보고, 저장·복원에도 남는다', async () => {
  const { createPipelineRun, noteAttemptStart, noteAttemptEnd, attemptChanged, normalizeSavedRun } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'implement-review-verify', goal: 'x', cwd: 'C:\\repo' });
  const step = run.steps[0];
  step.attempts = 1;
  noteAttemptStart(step, { provider: 'claude', evidence: { tree: 'a'.repeat(40) }, at: 1 });
  const first = noteAttemptEnd(step, { result: 'ok', evidence: { tree: 'b'.repeat(40) }, at: 2 });
  assert.equal(attemptChanged(first), true);
  assert.equal(noteAttemptEnd(step, { result: 'ok' }), null, '끝난 시도는 다시 끝내지 않는다');
  step.attempts = 2;
  noteAttemptStart(step, { provider: 'codex', evidence: { tree: 'b'.repeat(40) }, at: 3 });
  assert.equal(attemptChanged(noteAttemptEnd(step, { result: 'ok', evidence: { tree: 'b'.repeat(40) }, at: 4 })), false, '파일 변화 없음');
  assert.equal(attemptChanged({ before: null, after: 'b'.repeat(40) }), null, '근거가 없으면 모른다');
  const restored = normalizeSavedRun(JSON.parse(JSON.stringify(run)));
  assert.deepEqual(restored.steps[0].history.map(item => [item.attempt, item.provider, item.result]), [[1, 'claude', 'ok'], [2, 'codex', 'ok']]);
});

test('병렬 고르기 요약: 작업 폴더 변화와 후보 기준 커밋 차이를 적는다', async () => {
  const { createPipelineRun, settleParallelLane, choiceSummary } = await load('orchestrator.mjs');
  const run = createPipelineRun({ presetId: 'parallel-compare-verify', goal: 'x', cwd: 'C:\\repo' });
  run.status = 'running';
  run.steps[0].lanes.forEach((lane, i) => { lane.status = 'running'; lane.base = (i ? 'e' : 'd').repeat(40); });
  settleParallelLane(run, 0, 0, true);
  settleParallelLane(run, 0, 1, true);
  assert.match(choiceSummary(run, { changed: true }), /합친 기록은 없지만 C:\\repo의 파일이 병렬 단계 시작 때와 달라졌습니다/);
  assert.match(choiceSummary(run, { changed: false }), /합친 기록이 없습니다.*파일은 병렬 단계 시작 때와 같습니다/);
  assert.match(choiceSummary(run), /기준 커밋이 서로 다릅니다\(Claude ddddddd, Codex eeeeeee\)/);
});

test('실행 타임라인(Phase 4): 상태가 바뀐 것만 사건으로 남기고, 단계 걸린 시간과 시작부터 지난 시간을 센다', async () => {
  const { stateOf, noteEvents, timelineRows, normalizeEvents } = await import(require('node:url').pathToFileURL(require('node:path').join(__dirname, '..', 'renderer', 'agents', 'orchestrator.mjs')).href);
  const run = { status: 'running', currentIndex: 0, createdAt: 0, steps: [
    { title: '구현', kind: 'agent', provider: 'codex', status: 'running', attempts: 1 },
    { title: '검증', kind: 'verify', profileName: 'npm test', status: 'pending', attempts: 0 }] };
  let last = { status: 'pending', steps: [] };
  noteEvents(run, last, 1000); last = stateOf(run);
  assert.deepEqual(run.events.map(event => event.text), ['1.구현 시작(codex)', '파이프라인 시작']);
  assert.equal(noteEvents(run, last, 1500).length, 0, '바뀐 것이 없으면 남기지 않는다');
  run.steps[0].status = 'completed'; run.steps[1].status = 'running'; run.currentIndex = 1;
  noteEvents(run, last, 61000); last = stateOf(run);
  run.steps[1].status = 'failed'; run.steps[1].error = '검증 실패: exit 1\n자세한 출력'; run.status = 'failed';
  noteEvents(run, last, 91000);
  const rows = timelineRows(run);
  assert.deepEqual(rows.map(row => [row.text, row.offset, row.duration]), [
    ['1.구현 시작(codex)', 0, null], ['파이프라인 시작', 0, null],
    ['1.구현 완료', 60000, 60000], ['2.검증 시작(npm test)', 60000, null],
    ['2.검증 실패 · 검증 실패: exit 1', 90000, 30000], ['파이프라인 실패', 90000, null]]);
  assert.equal(normalizeEvents([{ at: 'x' }, { at: 1, text: 'ok', step: 'a' }]).length, 1, '모양이 틀린 사건은 버린다');
});

test('O5: 단계 모델·추론은 형식을 검사하고, 다른 에이전트로 대체되면 쓰지 않는다', async () => {
  const { normalizeStep, stepModelFor } = await load('orchestrator.mjs');
  const step = normalizeStep({ kind: 'agent', provider: 'codex', model: 'gpt-5.4', effort: 'high' });
  assert.deepEqual([step.model, step.effort, step.modelFor], ['gpt-5.4', 'high', 'codex']);
  assert.deepEqual(stepModelFor(step), { model: 'gpt-5.4', effort: 'high' });
  assert.deepEqual(stepModelFor({ ...step, provider: 'claude' }), { model: null, effort: null }, '대체되면 버린다');
  const bad = normalizeStep({ kind: 'agent', provider: 'codex', model: 'gpt 5; rm -rf', effort: 'HIGH!' });
  assert.equal(bad.model, undefined);
  assert.equal(bad.effort, undefined);
  assert.equal(normalizeStep({ kind: 'verify', model: 'gpt-5.4' }).model, undefined, '검증 단계는 모델이 없다');
  assert.equal(normalizeStep({ kind: 'agent', provider: 'claude', model: 'claude-opus-5-5[1m]' }).model, 'claude-opus-5-5[1m]');
});

test('F-19: CLI가 끝나거나 터미널이 닫히면 대체 에이전트로 저절로 넘기지 않고 실패로 멈춘다', async () => {
  const { createPipelineRun, advancePipelineStep } = await load('orchestrator.mjs');
  const make = () => {
    const run = createPipelineRun({ presetId: 'implement-review-verify', goal: '로그인 고치기', cwd: 'C:\\repo', autoAdvance: true });
    run.allowFallback = true;
    run.status = 'running';
    return run;
  };
  const gone = make();
  const result = advancePipelineStep(gone, { ok: false, gone: true, error: '단계 터미널이 닫혔습니다.' });
  assert.equal(result.action, 'failed');
  assert.equal(gone.status, 'failed');
  assert.equal(gone.steps[0].error, '단계 터미널이 닫혔습니다.');
  // 한도 소진 같은 실행 실패는 예전처럼 대체 에이전트로 이어간다.
  assert.equal(advancePipelineStep(make(), { ok: false, error: '한도 소진' }).action, 'fallback');

  const { agentGoneMessage } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'agent-gone.mjs')).href);
  assert.match(agentGoneMessage({ reason: 'exited', exitCode: 0 }), /완료를 알리지 않고 끝났습니다\(종료 코드 0\)/);
  assert.match(agentGoneMessage({ reason: 'exited', exitCode: 3 }), /오류로 끝났습니다\(종료 코드 3\)/);
  assert.match(agentGoneMessage({ reason: 'missing' }), /강제로/);
});

test('선택한 단계의 쓰기 지침과 검증 재시도 상한을 보존한다', async () => {
  const { normalizeStep, buildPipelineStepPrompt } = await load('orchestrator.mjs');
  const step = normalizeStep({ title: '구현', writeHint: 'src/ui만' });
  assert.match(buildPipelineStepPrompt({ steps: [step], goal: '수정' }, 0), /src\/ui만/);
  assert.equal(normalizeStep({ kind: 'verify', retryLimit: 0 }).retryLimit, 0);
  assert.equal(normalizeStep({ kind: 'verify', retryLimit: -1 }).retryLimit, undefined);
});
