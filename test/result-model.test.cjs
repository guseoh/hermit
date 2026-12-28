const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/result-model.mjs');

test('복귀 요약은 다른 실행의 로그와 새 검사 중인 이전 통과를 현재 근거로 쓰지 않는다', async () => {
  const { returnCheck } = await load();
  const saved = { runId: 'verification-1', at: 25, worktree: 'C:/src', command: 'npm test', output: '과거 결과' };
  const pass = { state: 'passed', label: '통과' };
  const current = { id: 'agent-1', startedAt: 10, cwd: 'c:/SRC/' };
  assert.equal(returnCheck(current, pass, saved).log, 'npm test\n과거 결과');
  const other = returnCheck({ ...current, startedAt: 30 }, pass, saved);
  assert.doesNotMatch(other.label, /통과/);
  assert.doesNotMatch(other.log, /과거 결과/);
  assert.doesNotMatch(returnCheck({...current, cwd:'C:/other'}, pass, saved).log, /과거 결과/);
  for (const state of ['changed', 'unknown', 'running']) {
    assert.doesNotMatch(returnCheck(current, {state}, saved).log, /과거 결과/);
  }
});
const cd = (id, more = {}) => ({ id, command: 'cd x', ok: true, exitCode: 0, ...more });

test('셸 기록만 있으면 작업 결과는 0이다', async () => {
  const { resultCounts, resultCountLabel } = await load();
  assert.deepEqual(resultCounts({ records: [cd('1'), cd('2')] }), { results: 0, shell: 2, failed: 0, hidden: 0 });
  assert.equal(resultCountLabel(0), '수집된 작업 결과 없음');
});

test('한 요청의 답과 검증은 한 건이고, 숨긴 기록은 세지 않는다', async () => {
  const { resultCounts } = await load();
  const counts = resultCounts({ run: { reply: { text: '끝' } }, verification: { result: '실패' }, records: [cd('1', { hidden: true }), cd('2', { ok: false })] });
  assert.deepEqual(counts, { results: 1, shell: 1, failed: 1, hidden: 1 });
  assert.equal(resultCounts({ verification: { result: '통과' } }).results, 1);
  assert.equal(resultCounts({ run: { prompt: { text: '해 줘' } }, verification: {} }).results, 0, '요청만 있고 답이 없으면 결과가 아니다');
});

test('답을 못 이은 것을 답이 없다고 말하지 않는다', async () => {
  const { emptyResultText } = await load();
  assert.match(emptyResultText({ agent: true, prompted: true }), /연결하지 못했습니다/);
  assert.match(emptyResultText({ agent: true, prompted: true, working: true }), /아직 답이 없습니다/);
  assert.match(emptyResultText({}), /수집된 작업 결과가 없습니다/);
});

test('기록 삭제는 보관한 결과를 남긴다', async () => {
  const { deletionPlan } = await load();
  const plan = deletionPlan([cd('1'), cd('2'), cd('3', { pinned: true })], ['2']);
  assert.deepEqual([plan.remove.map(item => item.id), plan.keep], [['1'], 2]);
  assert.deepEqual(deletionPlan([cd('1')], ['1']), { remove: [], keep: 1 });
});

test('하단 칩은 실패한 명령만 보인다', async () => {
  const { showsCommandChip } = await load();
  assert.deepEqual([showsCommandChip(cd('1')), showsCommandChip(cd('1', { ok: false })), showsCommandChip(undefined)], [false, true, false]);
  assert.equal(showsCommandChip(cd('1', { ok: false, hidden: true })), false);
});

test('복귀 요약은 보고와 검사, 승인과 질문을 구분한다', async () => {
  const { returnFacts } = await load();
  assert.deepEqual(returnFacts({}, null, null), ['변경 기록 없음', '검사 미확인', '대기 정보 없음']);
  assert.deepEqual(returnFacts({ files: ['a', 'a', 'b'] }, { label: '변경 뒤 검사 없음' }, { state: 'waiting', waitKind: 'approval' }),
    ['변경 기록 2개 파일', '변경 뒤 검사 없음', '승인 요청 1건']);
});

test('건너뛴 요청만 되찾고 새 요청이나 사라진 요청은 대신 처리하지 않는다', async () => {
  const { reviewOrder } = await import('../renderer/core/control-model.mjs');
  const order = ['a', 'b', 'c', 'd', 'e'];
  const live = ['e', 'b', 'f', 'a', 'd'];
  assert.deepEqual(reviewOrder(order, live, ['a', 'b']), { next: 'd', held: ['a','b'], remaining: 2, gone: 1 });
  assert.deepEqual(reviewOrder(order, ['a','f'], ['a','e']), { next: null, held: ['a'], remaining: 0, gone: 4 });
});

test('에이전트 응답을 리뷰 승인이나 병합 가능으로 간주하지 않는다', async () => {
  const { reviewFacts } = await import('../renderer/core/result-model.mjs');
  assert.deepEqual(reviewFacts({ reply: { text: '완료' } }, null), ['응답 있음', '미확인', '미확인']);
  assert.deepEqual(reviewFacts(null, { reviewDecision: 'CHANGES_REQUESTED' }), ['보고 없음', '수정 요청', '미확인']);
});

test('검토 순서는 유지하고 교체된 질문은 보류를 상속하지 않고 맨 뒤에 둔다', async () => {
  const { syncReviewBatch } = await import('../renderer/core/control-model.mjs');
  const batch = { ids: ['a', 'b'], stamps: new Map([['a', 1], ['b', 2]]), skipped: ['a'] };
  syncReviewBatch(batch, [{ key: 'b', at: 2 }, { key: 'a', at: 3 }, { key: 'c', at: 1 }, { key: 'c', at: 1 }]);
  assert.deepEqual(batch.ids, ['b', 'a', 'c']);
  assert.deepEqual(batch.skipped, []);
  assert.equal(batch.stamps.get('a'), 3);
});
