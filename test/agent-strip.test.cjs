// E1 에이전트 실행 줄 순수 포맷터 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'agent-strip.mjs')).href);

test('E1 formatStripContext: 사용률·토큰 요약 및 80% 경고·90% 위험 단계 판정', async () => {
  const { formatStripContext } = await load();
  assert.equal(formatStripContext(null), null);
  assert.equal(formatStripContext({}), null);

  const ok = formatStripContext({ contextTokens: 84000, contextWindow: 200000 });
  assert.equal(ok.pct, 42);
  assert.equal(ok.shortLabel, '42%');
  assert.equal(ok.detailLabel, '84k/200k');
  assert.equal(ok.level, 'ok');

  const warn = formatStripContext({ contextTokens: 164000, contextWindow: 200000 });
  assert.equal(warn.pct, 82);
  assert.equal(warn.level, 'warn');

  const crit = formatStripContext({ contextTokens: 184000, contextWindow: 200000 });
  assert.equal(crit.pct, 92);
  assert.equal(crit.level, 'crit');
});

test('E1 formatStripUsage: Claude/Codex 턴·입출력·어림값 및 agy 미지원 문구', async () => {
  const { formatStripUsage } = await load();

  const claude = formatStripUsage('claude', {
    turns: 23,
    input: 1200000,
    output: 48000,
    estimatedCostUsd: 3.1
  });
  assert.equal(claude.muted, false);
  assert.match(claude.text, /23턴/);
  assert.match(claude.text, /입력 1\.2M/);
  assert.match(claude.text, /출력 48k/);
  assert.match(claude.text, /≈\$3\.10 어림값/);
  assert.match(claude.tooltip, /구독 요금제와 무관/);

  const agy = formatStripUsage('agy', { model: 'Gemini 4 Neon', modelSource: 'screen' });
  assert.equal(agy.text, '세션 기록 미지원');
  assert.equal(agy.muted, true);

  const screenOnly = formatStripUsage('claude', { model: 'claude-opus-5-5', modelSource: 'screen' });
  assert.equal(screenOnly.text, '');
});
