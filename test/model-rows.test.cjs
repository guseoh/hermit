// 모델 창의 줄 묶기(renderer/core/model-rows.mjs)와 CLI 설정의 추론 수준.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalize } = require('../main/model-catalog.cjs');
const { readCliConfig } = require('../main/cli-config-reader.cjs');
const load = () => import('../renderer/core/model-rows.mjs');

const agy = ['helium-high', 'helium-xhigh', 'helium-low', '4-hydrogen-high', '4-hydrogen-medium']
  .map(id => ({ id: 'gemini-' + id, label: 'Gemini ' + (id.includes('helium') ? 'Helium' : 'Hydrogen') + ' (' + id.split('-').at(-1) + ')' }));

test('Antigravity: 같은 모델은 한 줄이고, 고른 수준은 CLI가 준 이름으로 돌아간다', async () => {
  const { modelRows, pickModel, hasModel } = await load();
  const rows = modelRows('agy', normalize('agy', agy));
  assert.deepEqual(rows.map(row => [row.label, Object.keys(row.levels)]), [['Gemini Helium', ['high', 'xhigh', 'low']], ['Gemini Hydrogen', ['high', 'medium']]]);
  assert.equal(pickModel(rows[0], 'low'), 'gemini-helium-low', '쓰던 수준을 지킨다');
  assert.equal(pickModel(rows[1], 'low'), 'gemini-4-hydrogen-high', '없는 수준이면 CLI가 먼저 적은 것');
  assert.deepEqual(rows.map(row => hasModel(row, 'gemini-4-hydrogen-medium')), [false, true]);
  assert.equal(hasModel(rows[0], null), false);
});

test('사라진 수준은 고를 수 없고, 모두 사라진 줄만 제거됨으로 남는다', async () => {
  const { modelRows, pickModel } = await load();
  const gone = ids => normalize('agy', agy.map(model => ({ ...model, removed: ids.includes(model.id) })));
  const some = modelRows('agy', gone(['gemini-helium-high']));
  assert.deepEqual([some[0].removed, pickModel(some[0], 'high')], [false, 'gemini-helium-xhigh']);
  const all = modelRows('agy', gone(['gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium']));
  assert.deepEqual([all[1].removed, all[1].levels], [true, {}]);
});

test('다른 CLI의 모델은 이름이 수준으로 끝나도 묶지 않는다', async () => {
  const { modelRows, pickModel } = await load();
  const rows = modelRows('codex', [{ id: 'gpt-5-max', label: 'GPT-5 Max' }, { id: 'gpt-5', label: 'GPT-5' }]);
  assert.deepEqual(rows.map(row => [row.id, row.label, row.levels, pickModel(row, 'high')]), [['gpt-5-max', 'GPT-5 Max', null, 'gpt-5-max'], ['gpt-5', 'GPT-5', null, 'gpt-5']]);
});

test('지금 쓸 수준: 이름의 수준과 따로 고른 수준이 다르면 정하지 않는다', async () => {
  const { effortInUse } = await load();
  assert.equal(effortInUse('agy', 'gemini-helium-high'), 'high');
  assert.equal(effortInUse('agy', 'gemini-helium-high', 'high'), 'high');
  assert.equal(effortInUse('agy', 'gemini-helium-high', 'low'), null);
  assert.equal(effortInUse('agy', null, 'low'), 'low');
  assert.equal(effortInUse('codex', 'gpt-5-max', 'low'), 'low');
  assert.equal(effortInUse('claude', 'opus'), null);
});

test('CLI 설정의 추론 수준: Claude는 모델마다, Codex는 하나다. 버전을 모르면 말하지 않는다', async t => {
  const { settingEffort } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-effort-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = value => { fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(value)); return readCliConfig('claude', { homeDir: dir, claudeConfigDir: dir }); };
  const claude = read({ model: 'opus', modelSettings: { 'claude-opus-5-6': { effortLevel: 'high', other: 'x' }, 'claude-haiku-5-5': { effortLevel: 'nope' }, 'bad id': { effortLevel: 'low' }, 'claude-sonnet-5-6': null } });
  assert.deepEqual(claude.efforts, { 'claude-opus-5-6': 'high' }, '모르는 단계와 이상한 이름은 버린다');
  assert.deepEqual([settingEffort(claude, 'claude-opus-5-6[1m]'), settingEffort(claude, 'opus'), settingEffort(claude, null)], ['high', null, null]);
  assert.equal('efforts' in read({ model: 'opus', modelSettings: [] }), false);
  assert.equal(settingEffort({ effort: 'medium' }, 'gpt-6.2-sol'), 'medium');
  assert.equal(settingEffort(null, 'opus'), null);
});
