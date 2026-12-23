// 사용량(v3 7.1): 한 번 실패했다고 지난 값을 빈 값으로 덮거나, 실패 시각을 마지막 성공 시각으로 적지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLimitsMemory } = require('../main/ipc/agent-limits.cjs');
const ok = (used, at) => ({ provider: 'codex', installed: true, plan: 'Plus', session: { usedPercent: used, resetsAt: 9 }, weekly: null, status: 'ok', reason: '', updatedAt: at });
const failed = at => ({ provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: at });

for (const provider of ['codex', 'agy']) test(provider + ': 실패하면 지난 성공 값과 시각을 지키고 실패 시각을 따로 적는다', () => {
  const remember = createLimitsMemory();
  assert.equal(remember(provider, ok(40, 100), 100).failedAt, null);
  const held = remember(provider, failed(500), 500);
  assert.deepEqual([held.status, held.session.usedPercent, held.updatedAt, held.failedAt, held.heldReason, held.plan], ['ok', 40, 100, 500, '조회 실패', 'Plus']);
  const again = remember(provider, ok(60, 900), 900);
  assert.deepEqual([again.session.usedPercent, again.updatedAt, again.failedAt, again.heldReason], [60, 900, null, undefined]);
});

test('성공한 적이 없으면 조회한 적 없는 것으로 두고, 로그아웃은 지난 값을 버린다', () => {
  const remember = createLimitsMemory();
  assert.deepEqual([remember('codex', failed(500), 500).updatedAt, remember('codex', failed(500), 500).status], [0, 'failed']);
  remember('codex', ok(40, 600), 600);
  assert.equal(remember('codex', { ...failed(700), status: 'signed-out' }, 700).session, null);
  assert.equal(remember('codex', failed(800), 800).session, null, '로그아웃 뒤에는 옛 계정의 값을 되살리지 않는다');
});

test('공급자가 다시 시도할 시각을 알려 주면 그대로 남긴다', () => {
  const remember = createLimitsMemory();
  remember('claude', ok(10, 100), 100);
  const limited = remember('claude', { ...failed(200), status: 'rate-limited', reason: '요청 제한', failedAt: 200, retryAt: 900 }, 210);
  assert.deepEqual([limited.updatedAt, limited.failedAt, limited.retryAt], [100, 200, 900]);
});
