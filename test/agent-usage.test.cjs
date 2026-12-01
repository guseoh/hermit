// 에이전트 사용량 표시 순수 로직(renderer/views/agent-usage.mjs) 및 Codex 한도 정규화 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizeCodexLimits } = require('../main/ipc/agent-limits.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'agent-usage.mjs')).href);

test('더 빠듯한 창 선택, 남음/사용 퍼센트 계산, 경고 임계치(25%·10%)', async () => {
  const { tightestWindow, displayPercent, limitSeverity, formatResetRelative } = await load();
  const entry = { session: { usedPercent: 52, resetsAt: 2000 }, weekly: { usedPercent: 91, resetsAt: 9000 } };
  assert.equal(tightestWindow(entry).usedPercent, 91);
  assert.equal(displayPercent(52, 'remaining'), 48);
  assert.equal(displayPercent(52, 'used'), 52);
  assert.equal(limitSeverity(52), 'normal');
  assert.equal(limitSeverity(80), 'warn');
  assert.equal(limitSeverity(95), 'critical');
  assert.equal(formatResetRelative(1000 + 3 * 3600 + 14 * 60, 1000 * 1000), '3시간 14분 후 초기화');
  assert.equal(formatResetRelative(1000 + 3 * 3600 + 14 * 60, 1000 * 1000, true), '3h');
});

test('조회 경과 시간과 초기화 시각 표기', async () => {
  const { formatAgo, formatResetClock } = await load();
  const now = new Date(2026, 11, 1, 10, 0).getTime();
  assert.equal(formatAgo(0, now), '');
  assert.equal(formatAgo(now - 20 * 1000, now), '방금');
  assert.equal(formatAgo(now - 5 * 60000, now), '5분 전');
  assert.equal(formatAgo(now - 3 * 3600000, now), '3시간 전');
  const sameDay = new Date(2026, 11, 1, 15, 20).getTime() / 1000;
  const otherDay = new Date(2026, 11, 4, 15, 20).getTime() / 1000;
  assert.match(formatResetClock(sameDay, now), /3:20/);
  assert.doesNotMatch(formatResetClock(sameDay, now), /12\./);
  assert.match(formatResetClock(otherDay, now), /12\. 4\./);
  assert.equal(formatResetClock(0, now), '');
});

test('agy 한도 소진 문구 감지', async () => {
  const { detectAgyQuotaExhausted } = await load();
  assert.equal(detectAgyQuotaExhausted('normal output'), null);
  assert.equal(detectAgyQuotaExhausted('Error: RESOURCE_EXHAUSTED on gemini-2.5-pro').detected, true);
  assert.equal(detectAgyQuotaExhausted('Individual quota reached on model claude-sonnet').model, 'claude-sonnet');
});

test('Codex rateLimits 응답에서 planType과 5h·주간 창을 정규화한다', () => {
  const res = normalizeCodexLimits({
    rateLimits: {
      planType: 'plus',
      primary: { usedPercent: 95, resetsAt: 1700000000 },
      secondary: { usedPercent: 50, resetsAt: 1700500000 }
    }
  });
  assert.equal(res.status, 'ok');
  assert.equal(res.plan, 'Plus');
  assert.equal(res.session.usedPercent, 95);
  assert.equal(res.weekly.usedPercent, 50);
});
