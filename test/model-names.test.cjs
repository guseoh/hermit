const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const agents = require('../agents.js');

test('displayModel: Claude·Codex·agy·알 수 없는 모델 표의 모든 예를 정확히 변환한다', () => {
  // Claude
  assert.equal(agents.displayModel('claude', 'claude-opus-5-5'), 'Opus 5.5');
  assert.equal(agents.displayModel('claude', 'claude-sonnet-5-5[1m]'), 'Sonnet 5.5 · 1M');
  assert.equal(agents.displayModel('claude', 'claude-sonnet-5-5[1m]', { compact: true }), 'Sonnet 5.5');
  assert.equal(agents.displayModel('claude', 'claude-opus-4-1-20250805'), 'Opus 4.1');
  assert.equal(agents.displayModel('claude', 'claude-3-5-sonnet-20241022'), 'Sonnet 3.5');
  assert.equal(agents.displayModel('claude', 'claude-fable-5-2'), 'Fable 5.2');
  assert.equal(agents.displayModel('claude', 'claude-opus-4'), 'Opus 4');
  assert.equal(agents.displayModel('claude', 'opus'), 'Opus · 별칭');
  assert.equal(agents.displayModel('claude', 'opus', { resolved: 'claude-opus-5-5' }), 'Opus 5.5');

  // Codex
  assert.equal(agents.displayModel('codex', 'gpt-5.4'), 'GPT-5.4');
  assert.equal(agents.displayModel('codex', 'gpt-5.3-codex'), 'GPT-5.3 Codex');
  assert.equal(agents.displayModel('codex', 'gpt-5-mini'), 'GPT-5 mini');
  assert.equal(agents.displayModel('codex', 'gpt-5-nano'), 'GPT-5 nano');
  assert.equal(agents.displayModel('codex', 'gpt-5.3-codex-max'), 'GPT-5.3 Codex Max');
  assert.equal(agents.displayModel('codex', 'gpt-5.4-pro'), 'GPT-5.4 Pro');
  assert.equal(agents.displayModel('codex', 'gpt-6.2-sol'), 'GPT-6.2 Sol', '모르는 꼬리말도 이름처럼 적는다');
  assert.equal(agents.displayModel('codex', 'o3'), 'o3');
  assert.equal(agents.displayModel('codex', 'o4-mini'), 'o4-mini');

  // agy
  assert.equal(agents.displayModel('agy', 'Gemini 4 Neon (High)'), 'Gemini 4 Neon');
  assert.equal(agents.displayModel('agy', 'gemini-4-neon'), 'Gemini 4 Neon');
  assert.equal(agents.displayModel('agy', 'gemini-2.5-pro'), 'Gemini 2.5 Pro');

  // 모름 / 긴 ID
  assert.equal(agents.displayModel('unknown', 'custom-experimental-model-v999999'), 'custom-experimental-mode');
  assert.equal(agents.displayModel('unknown', 'custom-experimental-model-v999999').length, 24);
  assert.equal(agents.displayModel('claude', ''), '');

  // Stage 2: 짧은 고정 모델 칩(말줄임 방지)
  assert.equal(agents.displayModel('claude', 'claude-opus-5-5', { chip: true }), 'Opus');
  assert.equal(agents.displayModel('claude', 'claude-sonnet-5-5[1m]', { chip: true }), 'Sonnet');
  assert.equal(agents.displayModel('claude', 'claude-3-haiku-20240307', { chip: true }), 'Haiku');
  assert.equal(agents.displayModel('claude', 'opus', { chip: true }), 'Opus');
  assert.equal(agents.displayModel('codex', 'gpt-5.3-codex', { chip: true }), '5.3c');
  assert.equal(agents.displayModel('codex', 'gpt-5.3-codex-max', { chip: true }), '5.3c+');
  assert.equal(agents.displayModel('codex', 'gpt-5.4', { chip: true }), '5.4');
  assert.equal(agents.displayModel('codex', 'gpt-5.4-pro', { chip: true }), '5.4p');
  assert.equal(agents.displayModel('codex', 'gpt-5-mini', { chip: true }), '5m');
  assert.equal(agents.displayModel('codex', 'o4-mini', { chip: true }), 'o4m');
  assert.equal(agents.displayModel('agy', 'Gemini 4 Neon (High)', { chip: true }), 'Neon');
  assert.equal(agents.displayModel('agy', 'gemini-2.5-pro', { chip: true }), '2.5p');
  assert.equal(agents.displayModelChip('agy', 'gemini-2.5-flash'), '2.5f');
});

test('isModelAlias & inferAliasFromModel: 별칭 판별과 실제 ID에서 별칭 역추론', () => {
  assert.equal(agents.isModelAlias('claude', 'opus'), true);
  assert.equal(agents.isModelAlias('claude', 'sonnet'), true);
  assert.equal(agents.isModelAlias('claude', 'claude-opus-5-5'), false);
  assert.equal(agents.isModelAlias('codex', 'gpt-5.4'), false);

  assert.equal(agents.inferAliasFromModel('claude', 'claude-opus-5-5'), 'opus');
  assert.equal(agents.inferAliasFromModel('claude', 'claude-3-5-sonnet-20241022'), 'sonnet');
  assert.equal(agents.inferAliasFromModel('claude', 'claude-haiku-4-5'), 'haiku');
  assert.equal(agents.inferAliasFromModel('claude', 'opus'), null);
});

test('normalizeAliasCache: 제공자별 별칭 캐시 정규화', async () => {
  const { normalizeAliasCache } = await import(
    pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'session-tracker.mjs')).href
  );
  const clean = normalizeAliasCache({
    claude: { alias: 'OPUS', modelId: 'claude-opus-5-5', at: 1700000000000 },
    bad: { alias: '', modelId: 'x' },
    empty: null
  });
  assert.deepEqual(clean, {
    claude: { opus: { modelId: 'claude-opus-5-5', at: 1700000000000 } }
  });
});

test('별칭 캐시: 계열이 다른 값은 읽을 때 버리고, 두 번 읽어도 같다', async () => {
  const { normalizeAliasCache } = await import(
    pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'session-tracker.mjs')).href
  );
  const stored = { claude: {
    opus: { modelId: 'Sonnet 5.5', at: 1 }, fable: { modelId: 'Default', at: 1 },
    sonnet: { modelId: 'claude-sonnet-5-5', at: 2 }, haiku: { modelId: 'Haiku 4.5', at: 3 }
  } };
  const once = normalizeAliasCache(stored, agents.inferAliasFromModel);
  assert.deepEqual(Object.keys(once.claude), ['sonnet', 'haiku']);
  assert.deepEqual(normalizeAliasCache(once, agents.inferAliasFromModel), once);
});
