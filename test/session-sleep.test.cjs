// 7단계 선택 기능의 규칙: 재우기는 잃을 것이 없다고 확인된 때만, 한도 회복은 확인한 것과 시각만 지난 것을 나눈다.
const test = require('node:test');
const assert = require('node:assert/strict');

test('재우기: 모든 조건이 확인돼야 하고, 모르는 값은 안 되는 쪽이다', async () => {
  const { sleepBlock } = await import('../renderer/core/session-sleep.mjs');
  const ok = { launched: true, canResume: true, conversationId: 'x', visible: false, state: 'done', unseen: false, draft: false, openTool: false, checking: false, background: 0, queued: 0, managed: false };
  assert.equal(sleepBlock(ok), null);
  const bad = { launched: false, canResume: false, conversationId: null, visible: true, state: 'waiting', unseen: true, draft: true, openTool: true, checking: true, background: 2, queued: 1, managed: true };
  for (const [key, value] of Object.entries(bad)) {
    assert.ok(sleepBlock({ ...ok, [key]: value }), key + ' 하나만 어긋나도 재우지 않는다');
    const { [key]: _gone, ...rest } = ok;
    assert.ok(sleepBlock(rest), key + '를 모르면 재우지 않는다');
  }
  for (const state of ['working', 'waiting', 'failed', 'unconfirmed']) assert.ok(sleepBlock({ ...ok, state }), state);
});

test('재우기: 마지막 활동과 가려진 때 가운데 늦은 쪽부터 30분', async () => {
  const { sleepDue, SLEEP_IDLE_MS } = await import('../renderer/core/session-sleep.mjs');
  const now = 100 * 60 * 1000;
  assert.equal(sleepDue({ lastActivityAt: now - SLEEP_IDLE_MS, hiddenSince: now - SLEEP_IDLE_MS }, now), true);
  assert.equal(sleepDue({ lastActivityAt: 0, hiddenSince: now - 60000 }, now), false);
  assert.equal(sleepDue({ lastActivityAt: now - 60000, hiddenSince: 1 }, now), false);
  assert.equal(sleepDue({ lastActivityAt: 0 }, now), false);
});

test('한도: 풀릴 시각은 다 쓴 창이 먼저이고, 없으면 CLI가 말한 시각', async () => {
  const { recoveryAt } = await import('../renderer/core/limit-resume.mjs');
  const now = new Date(2026, 11, 24, 14, 0).getTime();
  assert.equal(recoveryAt({ session: { usedPercent: 100, resetsAt: now / 1000 + 600 }, weekly: { usedPercent: 40, resetsAt: now / 1000 + 90000 } }, '3:00 pm', now), now + 600000);
  assert.equal(recoveryAt({ session: { usedPercent: 100, resetsAt: now / 1000 + 600 }, weekly: { usedPercent: 99, resetsAt: now / 1000 + 90000 } }, '', now), now + 90000000);
  assert.equal(recoveryAt(null, '3:00 pm (Asia/Seoul)', now), new Date(2026, 11, 24, 15, 0).getTime());
  assert.equal(recoveryAt(null, '1:30 am', now), new Date(2026, 11, 25, 1, 30).getTime());
  for (const text of ['', '25:00', '13:00 pm', '곧']) assert.equal(recoveryAt(null, text, now), null, text);
});

test('한도: Codex가 날짜까지 말하면 그 날짜로, 지난 날짜면 모름으로 둔다', async () => {
  const { recoveryAt } = await import('../renderer/core/limit-resume.mjs');
  const now = new Date(2026, 11, 20, 14, 0).getTime();
  assert.equal(recoveryAt(null, 'Dec 23rd, 2026 1:26 PM', now), new Date(2026, 11, 23, 13, 26).getTime());
  assert.equal(recoveryAt(null, 'Jan 1st, 2027 12:05 AM', now), new Date(2027, 0, 1, 0, 5).getTime());
  assert.equal(recoveryAt(null, 'Dec 3rd, 2026 1:26 PM', now), null);
  assert.equal(recoveryAt(null, 'Foo 3rd, 2026 1:26 PM', now), null);
});

test('한도: 저장해 둔 기다림은 알아볼 수 있고 오래되지 않은 것만 읽는다', async () => {
  const { readLimitWaits } = await import('../renderer/core/limit-resume.mjs');
  const day = 86400000, now = 100 * day;
  const good = { key: 'task:a', provider: 'claude', hitAt: now - day, at: now + 1000, next: now + 61000, ready: '' };
  const asked = { key: 'chat:b', provider: 'codex', hitAt: now - 2 * day, at: null, next: now, ready: 'passed' };
  const read = readLimitWaits(JSON.stringify([good, asked]), now);
  assert.deepEqual(read, [good, asked]);
  assert.deepEqual(readLimitWaits(JSON.stringify(read), now), read, '두 번 읽어도 같다');
  assert.deepEqual(readLimitWaits(JSON.stringify([{ ...good, hitAt: now - 9 * day }, { ...good, hitAt: now + day }, { ...good, key: 'x' }, { ...good, provider: 3 }, null]), now), []);
  assert.deepEqual(readLimitWaits(JSON.stringify([{ ...good, at: 'x', next: null, ready: 'sure' }]), now), [{ ...good, at: null, next: now, ready: '' }], '모르는 값은 풀렸다고 읽지 않는다');
  for (const raw of [null, '', '{', '{}', '3']) assert.deepEqual(readLimitWaits(raw, now), []);
});

test('한도: 걸린 뒤에 조회한 값으로만 풀렸다고 말한다', async () => {
  const { limitDecision } = await import('../renderer/core/limit-resume.mjs');
  const base = { hitAt: 1000, at: 5000 };
  assert.equal(limitDecision({ ...base, remaining: 80, checkedAt: 6000 }, 6000).state, 'recovered');
  assert.equal(limitDecision({ ...base, remaining: 80, checkedAt: 500 }, 4000).state, 'wait', '걸리기 전에 조회한 값은 근거가 아니다');
  assert.equal(limitDecision({ ...base, remaining: null, checkedAt: 0 }, 6000).state, 'passed');
  const still = limitDecision({ ...base, remaining: 0, checkedAt: 6000 }, 6000);
  assert.equal(still.state, 'wait');
  assert.ok(still.next > 6000);
  assert.equal(limitDecision({ hitAt: 1000, at: null, remaining: null }, 2000).state, 'wait');
});
