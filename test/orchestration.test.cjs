// 멀티 에이전트 오케스트레이션(파이프라인 상태 머신 + 비교 결과 파일 단위 선별 병합) 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { applyFileSelections, safeRelative } = require('../main/compare-merge.cjs');

const loadPipeline = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'orchestration', 'pipeline.mjs')).href);

test('파이프라인: 정상 진행 시 모든 단계를 순서대로 마치고 이전 출력을 다음 프롬프트에 포함한다', async () => {
  const { createPipelineRun, buildStepPrompt, advancePipeline, pipelineSummary } = await loadPipeline();
  const run = createPipelineRun({ presetId: 'implement-review', goal: '캐시 버그 수정', cwd: 'C:\\repo', maxRetries: 1 });
  assert.equal(run.steps.length, 2);
  assert.match(buildStepPrompt(run, 0, ''), /캐시 버그 수정/);

  const d1 = advancePipeline(run, { ok: true, output: 'src/cache.js를 수정했습니다.' });
  assert.equal(d1.action, 'next');
  assert.equal(d1.stepIndex, 1);
  assert.match(buildStepPrompt(run, 1, 'src/cache.js를 수정했습니다.'), /src\/cache\.js를 수정했습니다/);

  const d2 = advancePipeline(run, { ok: true, output: '리뷰 완료' });
  assert.equal(d2.action, 'done');
  assert.equal(run.status, 'completed');
  assert.deepEqual(pipelineSummary(run).done, 2);
});

test('파이프라인: 실패 시 maxRetries만큼 재시도한 뒤 다른 에이전트로 폴백한다', async () => {
  const { createPipelineRun, advancePipeline } = await loadPipeline();
  const run = createPipelineRun({
    presetId: 'implement-review',
    goal: '테스트',
    maxRetries: 1,
    allowFallback: true,
    fallbackOrder: ['codex', 'claude', 'agy']
  });
  // 1차 실패 → 같은 provider(codex)로 재시도
  const r1 = advancePipeline(run, { ok: false, error: 'timeout' });
  assert.equal(r1.action, 'retry');
  assert.equal(r1.provider, 'codex');
  // 재시도도 실패 → claude로 폴백
  const r2 = advancePipeline(run, { ok: false, error: 'timeout again' });
  assert.equal(r2.action, 'fallback');
  assert.equal(r2.provider, 'claude');
  // claude에서 재시도 1회 후 agy로 폴백
  assert.equal(advancePipeline(run, { ok: false, error: 'err' }).action, 'retry');
  const r4 = advancePipeline(run, { ok: false, error: 'err' });
  assert.equal(r4.action, 'fallback');
  assert.equal(r4.provider, 'agy');
  // agy에서도 모두 실패하면 최종 실패
  assert.equal(advancePipeline(run, { ok: false, error: 'err' }).action, 'retry');
  const r6 = advancePipeline(run, { ok: false, error: 'final' });
  assert.equal(r6.action, 'failed');
  assert.equal(run.status, 'failed');
});

test('비교 결과 파일 단위 선별 병합: 여러 worktree에서 고른 파일만 대상 폴더에 복사·삭제하고 경로 탈출을 막는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cmerge-'));
  const target = path.join(root, 'target');
  const wtA = path.join(root, 'wt-codex');
  const wtB = path.join(root, 'wt-claude');
  fs.mkdirSync(path.join(target, 'src'), { recursive: true });
  fs.mkdirSync(path.join(wtA, 'src'), { recursive: true });
  fs.mkdirSync(path.join(wtB, 'test'), { recursive: true });

  fs.writeFileSync(path.join(target, 'src', 'a.js'), 'old A');
  fs.writeFileSync(path.join(target, 'obsolete.txt'), 'remove me');
  fs.writeFileSync(path.join(wtA, 'src', 'a.js'), 'codex A');
  fs.writeFileSync(path.join(wtB, 'test', 'b.test.js'), 'claude test');

  const result = await applyFileSelections(target, [
    { sourceCwd: wtA, file: 'src/a.js' },
    { sourceCwd: wtB, file: 'test/b.test.js' },
    { sourceCwd: wtA, file: 'obsolete.txt' }
  ]);
  assert.deepEqual(result.copied, ['src/a.js', 'test/b.test.js']);
  assert.deepEqual(result.deleted, ['obsolete.txt']);
  assert.equal(fs.readFileSync(path.join(target, 'src', 'a.js'), 'utf8'), 'codex A');
  assert.equal(fs.readFileSync(path.join(target, 'test', 'b.test.js'), 'utf8'), 'claude test');
  assert.equal(fs.existsSync(path.join(target, 'obsolete.txt')), false);

  assert.throws(() => safeRelative('../outside.js'), /허용되지 않은/);
  assert.throws(() => safeRelative('.git/config'), /허용되지 않은/);
  fs.rmSync(root, { recursive: true, force: true });
});
