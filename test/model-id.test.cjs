// 모델 이름 규칙은 한 벌이다: 고르는 화면, 저장, 실행 인수가 같은 이름을 받고, 못 넘기는 값은 빼지 않고 멈춘다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isModelId } = require('../renderer/core/model-id.cjs');
const agents = require('../agents.js');
const { agentArgs } = require('../main/terminal-launch.cjs');
const { launchValues } = require('../main/launch-values.cjs');
const { normalize } = require('../main/model-catalog.cjs');
const { buildSpawnSpec } = require('../main/chat-runner.cjs');

test('이름 규칙: [1m]은 Claude만, 나머지 괄호와 메타문자는 아무도 못 받는다', () => {
  const cases = [['claude', 'opus[1m]', true], ['claude', 'claude-opus-5-5[1m]', true], ['codex', 'opus[1m]', false], ['agy', 'gemini[1m]', false],
    ['claude', 'opus[2m]', false], ['claude', '[1m]', false], ['claude', 'a[1m]b', false], ['claude', 'opus & calc', false], ['codex', 'gpt-6.3-astra', true],
    ['codex', '', false], ['codex', 'x'.repeat(65), false], ['claude', 'x'.repeat(64) + '[1m]', true]];
  for (const [provider, value, ok] of cases) {
    assert.equal(isModelId(provider, value), ok, provider + ' ' + value);
    assert.equal(agents.isModelId(provider, value), ok, '화면 쪽 사본: ' + provider + ' ' + value);
  }
  assert.equal(isModelId(null, 'opus[1m]'), true, 'CLI를 모르면 받고, 보낼 때 다시 본다');
  assert.equal(isModelId('claude', null), false);
});

test('고른 [1m] 모델이 저장·목록·터미널·채팅까지 그대로 간다', async () => {
  const { isValidModelId, formatArgsPreview } = await import('../renderer/core/composer-rules.mjs');
  const { normalizeTargets } = await import('../renderer/core/handoff-target.mjs');
  const { normalizeStep } = await import('../renderer/agents/orchestrator.mjs');
  const caps = { model: { supported: true, flag: '--model' }, effort: { supported: true, flag: '--effort', values: ['high'] } };
  const id = 'opus[1m]';
  assert.equal(isValidModelId(id, 'claude'), true);
  assert.match(formatArgsPreview({ provider: 'claude', model: id, capabilities: caps }), /--model opus\[1m\]/);
  assert.equal(normalizeTargets({ claude: { model: id } }).claude.model, id);
  assert.equal(normalizeStep({ kind: 'agent', provider: 'claude', model: id }).model, id);
  assert.equal(normalize('claude', [{ id }])[0].id, id);
  assert.deepEqual(agentArgs('claude', { model: id }).slice(-2), ['--model', id]);
  assert.equal((await launchValues('claude', { model: id }, async () => caps)).model, id);
  const { args } = buildSpawnSpec('claude', 'claude.exe', { prompt: 'x', model: id, capabilities: caps });
  assert.equal(args[args.indexOf('--model') + 1], id);
});

test('채팅: 넘길 수 없는 모델과 추론 수준은 빼고 보내지 않고 까닭을 말한다', () => {
  const caps = { model: { supported: true, flag: '--model' }, effort: { supported: true, flag: '--effort', values: ['low', 'high'] } };
  const spec = extra => () => buildSpawnSpec('claude', 'claude.exe', { prompt: 'x', capabilities: caps, ...extra });
  assert.throws(spec({ model: 'opus & calc' }), /모델\(opus & calc\).*보내지 않았습니다/);
  assert.throws(spec({ effort: 'ultra' }), /추론 수준\(ultra\).*받지 않는 값/);
  assert.throws(spec({ model: 'opus', capabilities: null }), /확인하지 못했습니다/);
  assert.throws(() => buildSpawnSpec('agy', 'agy.exe', { prompt: 'x', model: 'gemini-4-neon' }), /이 채팅 방식이 받지 않습니다/);
  assert.ok(!spec({})().args.includes('--model'), '고르지 않았으면 CLI 기본값');
  assert.ok(!spec({ capabilities: null })().args.includes('--model'));
});

test('Codex에는 앱이 적어 둔 옛 모델 이름이 없다', () => {
  assert.deepEqual(agents.models('codex'), []);
  assert.deepEqual(agents.visibleModels('codex', []), []);
});

test('규칙의 사본이 다시 생기지 않는다', () => {
  const root = path.join(__dirname, '..'), found = [];
  const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(cjs|mjs|js)$/.test(entry.name) && /\[A-Za-z0-9\._:-\]\{1,64\}|MODEL_ID_RE =|VALID_MODEL_RE/.test(fs.readFileSync(file, 'utf8'))) found.push(path.relative(root, file).replaceAll('\\', '/'));
  } };
  walk(path.join(root, 'main')); walk(path.join(root, 'renderer'));
  assert.deepEqual(found, ['renderer/core/model-id.cjs']);
});
