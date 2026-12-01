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
