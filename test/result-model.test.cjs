const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/result-model.mjs');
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

test('하단 칩은 새 화면에서 실패한 명령만 보인다', async () => {
  const { showsCommandChip } = await load();
  assert.deepEqual([showsCommandChip(cd('1')), showsCommandChip(cd('1', { ok: false })), showsCommandChip(cd('1'), { next: false }), showsCommandChip(undefined)], [false, true, true, false]);
  assert.equal(showsCommandChip(cd('1', { ok: false, hidden: true })), false);
});
