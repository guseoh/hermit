const test = require('node:test');
const assert = require('node:assert/strict');

test('알림이 끊긴 터미널만 표시하고, 알림이 다시 오면 사라진다', async () => {
  const { hookHealth, SILENT_MS } = await import('../renderer/core/hook-health.mjs');
  const now = 1_000_000, base = { agent: 'claude', startedAt: 900_000 };
  assert.equal(hookHealth({ ...base }, now), null, '아직 일하지 않는다');
  assert.equal(hookHealth({ ...base, hookAt: 910_000, workSeenAt: 920_000 }, now), null, '이번 실행의 알림이 왔다');
  assert.equal(hookHealth({ ...base, refusedAt: 950_000, refusedCount: 3 }, now).reason, 'refused');
  assert.match(hookHealth({ ...base, refusedAt: 950_000, refusedCount: 3 }, now).why, /3번/);
  assert.equal(hookHealth({ ...base, refusedAt: 950_000, hookAt: 960_000 }, now), null, '거절한 뒤에 알림이 왔다');
  assert.equal(hookHealth({ ...base, refusedAt: 850_000 }, now), null, '지난 실행의 거절');
  assert.equal(hookHealth({ ...base, workSeenAt: now - SILENT_MS + 1 }, now), null, '오지 않는다고 바로 실패로 적지 않는다');
  assert.equal(hookHealth({ ...base, workSeenAt: now - SILENT_MS }, now).reason, 'silent');
  assert.equal(hookHealth({ ...base, agent: 'codex', workSeenAt: 1 }, now), null, 'codex는 턴이 끝날 때만 알린다');
});
