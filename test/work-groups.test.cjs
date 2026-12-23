// 작업 하나에 여러 세션을 붙이는 규칙(v3 4.1, 7단계).
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/work-groups.mjs');

test('세션이 둘 이상인 작업만 묶고, 작업이 없는 세션은 그대로 둔다', async () => {
  const { groupByWork } = await load();
  const items = [{ id: 1, work: 'a' }, { id: 2, work: null }, { id: 3, work: 'b' }, { id: 4, work: 'a' }];
  assert.deepEqual([...groupByWork(items, item => item.work)].map(([id, members]) => [id, members.map(item => item.id)]), [['a', [1, 4]]]);
  assert.equal(groupByWork([], item => item.work).size, 0);
});

test('묶음 요약: 사람이 볼 상태가 먼저이고 쉬는 것은 세지 않는다', async () => {
  const { workSummary } = await load();
  assert.deepEqual(workSummary(['working', 'idle', 'waiting', 'working'], state => state), { total: 4, counts: [['waiting', 1], ['working', 2]], top: 'waiting' });
  assert.deepEqual(workSummary(['idle'], state => state), { total: 1, counts: [], top: 'idle' });
});

test('저장본: 모르는 값은 버리고 두 번 읽어도 같다', async () => {
  const { normalizeWorkGroups } = await load();
  const read = normalizeWorkGroups({ sessions: { 'tab:1': { workId: 'w', role: 'review', extra: 1 }, 'tab:2': { role: '없는 역할' }, 'task:3': { role: 'build' }, 'tab:4': 'x' }, names: { w: ' 환불 ', x: 3 }, other: 1 });
  assert.deepEqual(read, { version: 1, sessions: { 'tab:1': { workId: 'w', role: 'review' }, 'task:3': { role: 'build' } }, names: { w: '환불' } });
  assert.deepEqual(normalizeWorkGroups(JSON.parse(JSON.stringify(read))), read);
  assert.deepEqual(normalizeWorkGroups('깨진 값'), { version: 1, sessions: {}, names: {} });
});
