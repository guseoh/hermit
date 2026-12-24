// 이어받을 대상(에이전트·모델·추론)의 규칙(renderer/core/handoff-target.mjs)과 저장값.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);
const rules = () => load('renderer/core/handoff-target.mjs');
const catalog = (source = 'cli') => ({ source, models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', efforts: ['low', 'high', 'ultra'] }, { id: 'gpt-6-luna', label: 'GPT-6 Luna', efforts: ['low'] }, { id: 'old', label: 'old', removed: true, efforts: null }] });

test('지난번 값: 에이전트마다 읽고, 틀린 항목은 그 에이전트만 버린다', async () => {
  const { normalizeTargets } = await rules();
  const once = normalizeTargets({ codex: { model: 'gpt-6.3-astra', effort: 'ultra', extra: 1 }, claude: { model: 'opus; calc', effort: 'high' }, agy: { model: null, effort: 'none' }, nope: { model: 'x' } });
  assert.deepEqual(once, { codex: { model: 'gpt-6.3-astra', effort: 'ultra' }, agy: { model: null, effort: 'none' } });
  assert.deepEqual(normalizeTargets(once), once, '두 번 읽어도 같다');
  assert.deepEqual(normalizeTargets({ claude: { model: 'opus', effort: 'ultra' } }), { claude: { model: 'opus', effort: null } }, '그 CLI가 못 받는 단계만 지운다');
  for (const bad of [null, [], 'x', { codex: null }]) assert.deepEqual(normalizeTargets(bad), {});
});

test('모델을 바꾸면 못 받는 추론 수준은 CLI 기본값으로 돌리고 알린다', async () => {
  const { checkTarget } = await rules();
  assert.deepEqual(checkTarget({ provider: 'codex', model: 'gpt-6.3-astra', effort: 'ultra', catalog: catalog() }), { model: 'gpt-6.3-astra', effort: 'ultra', note: '' });
  const fit = checkTarget({ provider: 'codex', model: 'gpt-6-luna', effort: 'high', catalog: catalog() });
  assert.deepEqual([fit.model, fit.effort], ['gpt-6-luna', null]);
  assert.match(fit.note, /'높음'이\(가\) 없어 CLI 기본값으로/);
  // 단계를 알려 주지 않은 모델에서는 고른 값을 지우지 않는다.
  assert.equal(checkTarget({ provider: 'claude', model: 'opus', effort: 'max', catalog: { source: 'config', models: [{ id: 'opus', efforts: null }] } }).effort, 'max');
});

test('사라진 모델: CLI가 준 목록에 없을 때만 기본값으로 돌린다', async () => {
  const { checkTarget } = await rules();
  for (const model of ['gone', 'old']) {
    const result = checkTarget({ provider: 'codex', model, effort: 'high', catalog: catalog() });
    assert.deepEqual([result.model, result.effort], [null, 'high'], model);
    assert.match(result.note, /목록에서 찾지 못해/);
  }
  assert.equal(checkTarget({ provider: 'codex', model: 'gone', effort: 'ultra', catalog: catalog() }).effort, null, '기본 모델이 받는지 모르는 단계는 넘기지 않는다');
  assert.equal(checkTarget({ provider: 'codex', model: null, effort: 'ultra', catalog: null }).effort, null, '모델을 기본값으로 돌렸을 때도 같다');
  // 목록을 못 읽었거나(fallback) 별칭만 아는 Claude(config)에서는 없다고 단정하지 않는다.
  for (const source of ['fallback', 'config']) assert.equal(checkTarget({ provider: 'codex', model: 'gone', effort: null, catalog: catalog(source) }).model, 'gone', source);
  assert.deepEqual(checkTarget({ provider: 'codex', model: 'gone', effort: 'low', catalog: null }), { model: 'gone', effort: 'low', note: '' }, '아직 목록이 안 왔다');
});

test('이름: 에이전트와 모델을 사람이 읽는 이름으로', async () => {
  const { modelName, targetDetail } = await rules();
  const displayModel = require('../agents.js').displayModel;
  assert.equal(modelName('claude', 'opus', displayModel), 'Opus');
  assert.equal(modelName('codex', 'gpt-6.3-astra', displayModel), 'GPT-6.3 astra');
  assert.equal(modelName('codex', null, displayModel), '');
  assert.equal(targetDetail({ provider: 'claude', model: 'opus', effort: 'high' }, displayModel), 'Opus · 추론 높음');
  assert.equal(targetDetail({ provider: 'claude', model: null, effort: null }, displayModel), 'CLI 기본값');
  assert.equal(targetDetail({ provider: 'claude', model: null, effort: 'max' }, displayModel), 'CLI 기본 모델 · 추론 최대');
});

test('새 작업에 넣을 값: 지난번 값을 그대로 썼을 때만 표시한다', async () => {
  const { taskTarget, targetOf, keepsModel } = await rules();
  assert.deepEqual(taskTarget({ model: 'opus', effort: 'high', from: 'user' }), { model: 'opus', effort: 'high' });
  assert.deepEqual(taskTarget({ model: 'opus', effort: null, from: 'last' }), { model: 'opus', lastModel: 'opus' });
  assert.deepEqual(taskTarget({ model: null, effort: null, from: 'last' }), {});
  assert.deepEqual(taskTarget(null), {});
  // 한도 자동 전환을 막는 것은 사용자가 고른 모델뿐이다. 표시가 없는 옛 작업은 사용자가 고른 것으로 본다.
  assert.deepEqual([keepsModel({}), keepsModel({ model: 'opus' }), keepsModel({ model: 'opus', lastModel: 'opus' }), keepsModel(null)], [false, true, false, false]);
  assert.equal(keepsModel({ model: 'sonnet', lastModel: 'opus' }), true, '시작한 뒤 모델을 바꿨으면 사용자가 고른 것이다');
  // 다시 인계할 때는 실패한 작업의 값을 그대로 넘긴다.
  for (const task of [{ model: 'opus', effort: 'high' }, { model: 'opus', lastModel: 'opus' }, {}]) assert.deepEqual(taskTarget(targetOf(task)), task);
});

test('못 넘긴 값은 무엇이 왜인지 한 줄로 적는다', async () => {
  const { droppedText } = await rules();
  assert.equal(droppedText([]), '');
  assert.equal(droppedText(undefined), '');
  assert.equal(droppedText([{ field: 'model', value: 'gemini', reason: 'unsupported' }]), '요청한 모델(gemini)로 시작하지 못함 · 이 CLI가 받지 않는 값');
  assert.equal(droppedText([{ field: 'effort', value: 'max', reason: 'unknown' }, { field: 'permission', value: 'plan', reason: 'unsupported' }]),
    '요청한 추론 수준(최대), 권한(plan)으로 시작하지 못함 · CLI가 받는지 확인하지 못함');
});

test('이어받기 설정: targets가 없던 저장값도 읽고, 다른 설정을 저장해도 남는다', async () => {
  const { normalizePrefs } = await load('renderer/agents/quota-watch.mjs');
  assert.deepEqual(normalizePrefs({ autoSwitch: true, delaySec: 5, fallbackOrder: ['codex'] }), { autoSwitch: true, delaySec: 5, fallbackOrder: ['codex', 'claude', 'agy'], targets: {} });
  const saved = normalizePrefs({ targets: { codex: { model: 'gpt-6.3-astra', effort: 'high' }, claude: 'x' } });
  assert.deepEqual(saved.targets, { codex: { model: 'gpt-6.3-astra', effort: 'high' } });
  assert.deepEqual(normalizePrefs({ ...saved, autoSwitch: true }).targets, saved.targets);
  assert.deepEqual(normalizePrefs(saved), saved);
});

test('한도 자동 전환: 직접 고른 모델만 막고, 막았으면 그렇다고 말한다', async () => {
  const { autoSwitchPlan } = await rules();
  const plan = (source, over = {}) => autoSwitchPlan({ source, enabled: true, hasAvailable: true, recommended: 'codex', ...over });
  assert.deepEqual(plan({}), { run: true, blocked: false }, '모델을 안 정한 작업');
  assert.deepEqual(plan({ model: 'opus', lastModel: 'opus' }), { run: true, blocked: false }, '지난번 값으로 이어받은 작업');
  assert.deepEqual(plan({ model: 'opus' }), { run: false, blocked: true }, '직접 고른 작업과 옛 작업');
  // 어차피 넘기지 않을 때는 까닭을 붙이지 않는다.
  for (const over of [{ enabled: false }, { hasAvailable: false }, { recommended: null }, { done: true }]) assert.deepEqual(plan({ model: 'opus' }, over), { run: false, blocked: false });
});

test('배너에 적을 지난번 값: 고른 적이 없으면 비운다', async () => {
  const { lastDetail } = await rules();
  const displayModel = require('../agents.js').displayModel;
  const targets = { claude: { model: 'opus', effort: 'high' }, agy: { model: null, effort: null } };
  assert.equal(lastDetail('claude', targets, displayModel), 'Opus · 추론 높음');
  assert.deepEqual([lastDetail('agy', targets, displayModel), lastDetail('codex', targets, displayModel), lastDetail('codex', undefined, displayModel)], ['', '', '']);
});
