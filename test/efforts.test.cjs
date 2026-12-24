// 추론 단계의 정본(renderer/core/efforts.cjs)과, 시작할 때 못 넘긴 값(main/launch-values.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { effortLevels, isEffort, effortLabel, effortChoices, isHighEffort } = require('../renderer/core/efforts.cjs');

test('에이전트마다 받는 단계가 다르고, 이름은 한 곳에서 온다', () => {
  assert.deepEqual(effortLevels('claude'), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(effortLevels('codex'), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
  assert.deepEqual(effortLevels('agy'), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual([isEffort('claude', 'ultra'), isEffort('codex', 'ultra'), isEffort('claude', 'none'), isEffort('agy', 'none')], [false, true, false, true]);
  assert.equal(isEffort('codex', 'high; calc'), false);
  // 에이전트를 아직 정하지 않았으면(역할 정책) 어느 한 곳이라도 받는 값인지 본다.
  assert.deepEqual([isEffort(null, 'ultra'), isEffort(null, 'nope'), isEffort('codex', null)], [true, false, false]);
  assert.deepEqual(['medium', 'ultra', null].map(effortLabel), ['중간', 'ultra', '']);
  assert.deepEqual(['none', 'medium', 'high', 'ultra', 'x'].map(isHighEffort), [false, false, true, true, false]);
});

test('고를 단계: 모델이 알려 준 것만, 모르면 흔한 단계만 보인다', () => {
  assert.deepEqual(effortChoices('codex', ['ultra', 'low', 'high']), ['low', 'high', 'ultra'], '약한 것부터');
  assert.deepEqual(effortChoices('codex', []), [], '받는 단계가 없는 모델');
  assert.deepEqual(effortChoices('codex', null), ['low', 'medium', 'high', 'xhigh'], '모르는 모델에 ultra를 권하지 않는다');
  assert.deepEqual(effortChoices('claude'), ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('추론 단계 목록은 efforts.cjs 밖에 다시 적지 않는다', () => {
  const skip = new Set(['node_modules', 'vendor', 'dist', 'test', '.git', '.claude', 'docs', 'output', 'profile']);
  const found = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) { if (!skip.has(entry.name)) walk(path.join(dir, entry.name)); continue; }
      if (!/\.(?:c|m)?js$/.test(entry.name) || entry.name === 'efforts.cjs') continue;
      const text = fs.readFileSync(path.join(dir, entry.name), 'utf8');
      if (/'medium',\s*'high'/.test(text) || /medium:\s*'[^']+',\s*high:/.test(text)) found.push(path.relative(root, path.join(dir, entry.name)).replaceAll('\\', '/'));
    }
  })(root);
  // agent-detector는 화면 글자를 단계로 바꾸는 표라 목록이 아니다.
  assert.deepEqual(found.filter(file => file !== 'renderer/core/agent-detector.mjs'), []);
});

test('시작 값: 못 넘긴 값은 버린 까닭과 함께 돌려준다', async () => {
  const { launchValues } = require('../main/launch-values.cjs');
  const caps = extra => async () => ({ model: { supported: true }, effort: { supported: true, values: ['low', 'high'] }, permissionModes: { supported: true, values: ['read-only', 'workspace-write'] }, ...extra });
  assert.deepEqual(await launchValues('codex', { model: 'gpt-6.3-astra', effort: 'ultra', permission: 'acceptEdits' }, caps()),
    { permission: 'acceptEdits', model: 'gpt-6.3-astra', effort: 'ultra' });
  assert.deepEqual(await launchValues('claude', { model: 'opus', effort: 'ultra' }, caps()),
    { permission: null, model: 'opus', effort: null, dropped: [{ field: 'effort', value: 'ultra', reason: 'unsupported' }] });
  assert.deepEqual(await launchValues('claude', { model: 'opus; calc' }, caps()),
    { permission: null, model: null, effort: null, dropped: [{ field: 'model', value: 'opus; calc', reason: 'invalid' }] });
  // Antigravity는 도움말에서 확인한 것만 넘긴다.
  assert.deepEqual(await launchValues('agy', { model: 'gemini', effort: 'max' }, caps({ model: { supported: false } })),
    { permission: null, model: null, effort: null, dropped: [{ field: 'model', value: 'gemini', reason: 'unsupported' }, { field: 'effort', value: 'max', reason: 'unsupported' }] });
  assert.deepEqual(await launchValues('claude', { permission: 'acceptEdits' }, caps({ permissionModes: { supported: false } })),
    { permission: null, model: null, effort: null, dropped: [{ field: 'permission', value: 'acceptEdits', reason: 'unsupported' }] });
  // 고르지 않은 값과 '기본'은 버린 것이 아니다.
  for (const options of [undefined, null, {}, { model: null, effort: '', permission: 'default' }]) assert.deepEqual(await launchValues('claude', options, caps()), { permission: null, model: null, effort: null });
  // 능력을 읽지 못해도 터미널은 연다(Claude·Codex는 허용 목록만 보고 넘긴다).
  assert.deepEqual(await launchValues('claude', { effort: 'high', permission: 'plan' }, async () => { throw Error('x'); }), { permission: 'plan', model: null, effort: 'high' });
  const agy = await launchValues('agy', { model: 'gemini' }, async () => { throw Error('x'); });
  assert.deepEqual([agy.model, agy.dropped[0].reason], [null, 'unknown']);
});
