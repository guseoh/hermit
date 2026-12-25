// 세션 숫자를 화면 글로 바꾸는 규칙(renderer/core/session-format.mjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'session-format.mjs')).href);

test('formatStripContext: 사용률·토큰 요약 및 80% 경고·90% 위험 단계 판정', async () => {
  const { formatStripContext } = await load();
  assert.equal(formatStripContext(null), null);
  assert.equal(formatStripContext({}), null);

  const ok = formatStripContext({ contextTokens: 84000, contextWindow: 200000 });
  assert.equal(ok.pct, 42);
  assert.equal(ok.shortLabel, '42%');
  assert.equal(ok.detailLabel, '84k/200k');
  assert.equal(ok.level, 'ok');
  assert.equal(ok.gauge.length, 5);

  const warn = formatStripContext({ contextTokens: 164000, contextWindow: 200000 });
  assert.equal(warn.pct, 82);
  assert.equal(warn.level, 'warn');

  const crit = formatStripContext({ contextTokens: 184000, contextWindow: 200000 });
  assert.equal(crit.pct, 92);
  assert.equal(crit.level, 'crit');
});

test('formatMiniGauge: 다섯 칸 막대', async () => {
  const { formatMiniGauge } = await load();
  assert.equal(formatMiniGauge(100, 5), '█████');
  assert.equal(formatMiniGauge(71, 5), '███▓░');
  assert.equal(formatMiniGauge(18, 5), '█░░░░');
  assert.equal(formatMiniGauge(0, 5), '░░░░░');
});
