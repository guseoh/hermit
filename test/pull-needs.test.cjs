const test = require('node:test');
const assert = require('node:assert/strict');
const pull = more => ({ number: 12, repository: 'a/b', head: 'c1', state: 'OPEN', ciState: 'fail', failed: ['lint', 'test'], title: '로그인 고치기', ...more });

test('검사에 실패한 PR: 같은 커밋은 하나, 치우면 새 커밋에서만 돌아온다', async () => {
  const { pullNeeds } = await import('../renderer/core/pull-model.mjs');
  const one = { id: 't1' }, two = { id: 't2' };
  const [entry, ...rest] = pullNeeds([{ pr: pull(), task: one }, { pr: pull(), task: two }]);
  assert.equal(rest.length, 0);
  assert.deepEqual([entry.title, entry.summary, entry.pull.step.label, entry.pull.task], ['PR #12', '검사 2개 실패', '고칠 내용 붙여넣기', one]);
  assert.deepEqual(pullNeeds([{ pr: pull(), task: one }, { pr: pull(), task: two, hidden: entry.key }]), [], '한 작업에서 치우면 같은 PR의 다른 작업에서도 빠진다');
  assert.equal(pullNeeds([{ pr: pull({ head: 'c2' }), task: one, hidden: entry.key }]).length, 1);
  assert.equal(pullNeeds([{ pr: pull(), task: one, sent: true }])[0].pull.step.label, '다시 붙여넣기');
  assert.equal(pullNeeds([{ pr: pull({ failed: undefined }), task: one }])[0].summary, '검사 실패', '몇 개인지 모르면 세지 않는다');
});

test('검사 중·통과·모름·조회 실패·끝난 PR은 넣지 않는다', async () => {
  const { pullNeeds } = await import('../renderer/core/pull-model.mjs');
  for (const more of [{ ciState: 'pending' }, { ciState: 'pass' }, { ciState: 'unknown' }, { ciState: '' }, { ciState: '처음 보는 말' }, { lookupFailed: true }, { state: 'MERGED' }, { state: 'CLOSED' }, { head: '' }])
    assert.deepEqual(pullNeeds([{ pr: pull(more), task: {} }]), [], JSON.stringify(more));
  assert.deepEqual(pullNeeds([{ pr: null, task: {} }]), []);
});

test('순서: 기다리는 것, 실패한 작업, 검사에 실패한 PR', async () => {
  const { collectNeedsYouItems } = await import('../renderer/core/sidebar-model.mjs');
  const { orderNeeds } = await import('../renderer/core/run-attention.mjs');
  const { items } = collectNeedsYouItems([{ id: 'f', state: 'failed', since: 0 }, { id: 'w', state: 'waiting', since: 5 }], [], [{ pr: pull(), task: {} }]);
  const kinds = list => list.map(entry => entry.pull ? 'pr' : entry.kind);
  assert.deepEqual(kinds(items), ['waiting', 'failed', 'pr']);
  assert.deepEqual(kinds(orderNeeds([...items].reverse())), ['waiting', 'failed', 'pr']);
});
