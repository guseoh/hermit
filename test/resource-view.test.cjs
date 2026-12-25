// 리소스 메뉴의 합계와 안내: 터미널 조회에 실패해도 이미 아는 앱 메모리는 보인다.
const test = require('node:test');
const assert = require('node:assert/strict');
const snapshot = require('../resources.cjs');
const load = () => import('../renderer/core/resource-view.mjs');

test('터미널 메모리를 조회하지 못해도 앱 메모리를 남기고 실패했다고 적는다', async () => {
  const { resourceSummary } = await load();
  const metrics = [{ memory: { privateBytes: 1024 } }, { memory: { privateBytes: 1024 } }];
  const failed = await snapshot('C:\\없는-폴더\\powershell.exe', metrics, new Map([['p1', { pid: 1 }]]));
  assert.equal(failed.unavailable, true);
  const view = resourceSummary(failed, '10:00');
  assert.deepEqual([view.total, view.partial], [2 * 1024 * 1024, true]);
  assert.match(view.note, /^10:00 · 터미널 메모리 조회 실패/);
});

test('모두 읽었으면 합계, 하나라도 모르면 확인된 합계', async () => {
  const { resourceSummary } = await load();
  const base = { appBytes: 100, appProcesses: 1, terminals: [{ id: 'a', bytes: 20 }, { id: 'b', bytes: 30 }] };
  assert.deepEqual(resourceSummary(base, '10:00'), { total: 150, partial: false, note: '10:00 · 터미널 2개 · 전용 커밋 메모리 기준' });
  assert.deepEqual([resourceSummary({ ...base, terminals: [{ id: 'a', bytes: null }] }, '').total, resourceSummary({ ...base, terminals: [{ id: 'a', bytes: null }] }, '').partial], [100, true]);
  assert.equal(resourceSummary({ ...base, appBytes: null }, '').partial, true);
  assert.match(resourceSummary({ ...base, backgroundUnavailable: true }, '').note, /독립 작업 조회 실패$/);
});
