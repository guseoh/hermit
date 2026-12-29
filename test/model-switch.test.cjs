// U4-B 터미널 모델 전환 가드·inputDirty·대화 기록 확인 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/model-switch.mjs')).href);
}

test('canSendModelSwitch: done/running + waitKind 없음 + inputDirty 아님일 때만 true', async () => {
  const { canSendModelSwitch } = await load();
  assert.equal(canSendModelSwitch({ runStatus: 'done', waitKind: null, inputDirty: false }), true);
  assert.equal(canSendModelSwitch({ runStatus: 'running', waitKind: null, inputDirty: false }), true);

  assert.equal(canSendModelSwitch({ runStatus: 'working', waitKind: null, inputDirty: false }), false, '작업 중에는 금지');
  assert.equal(canSendModelSwitch({ runStatus: 'waiting', waitKind: 'approval', inputDirty: false }), false, '입력 대기 중에는 금지');
  assert.equal(canSendModelSwitch({ runStatus: 'done', waitKind: 'question', inputDirty: false }), false, 'waitKind가 있으면 금지');
  assert.equal(canSendModelSwitch({ runStatus: 'done', waitKind: null, inputDirty: true }), false, '치다 만 글이 있으면 금지');
  assert.equal(canSendModelSwitch({ runStatus: 'failed', waitKind: null, inputDirty: false }), false);
});

test('nextInputDirty: 글자 입력 시 true, Enter/Ctrl+C/Esc 시 false, 화살표 시퀀스 유지', async () => {
  const { nextInputDirty } = await load();
  let dirty = false;
  dirty = nextInputDirty(dirty, 'a');
  assert.equal(dirty, true);
  dirty = nextInputDirty(dirty, '\x1b[A'); // 위 화살표
  assert.equal(dirty, true, 'CSI 시퀀스는 inputDirty를 지우지 않는다');
  dirty = nextInputDirty(dirty, '\r');
  assert.equal(dirty, false, 'Enter는 false로 초기화');

  dirty = nextInputDirty(false, 'hello');
  assert.equal(dirty, true);
  dirty = nextInputDirty(dirty, '\x03'); // Ctrl+C
  assert.equal(dirty, false, 'Ctrl+C는 false로 초기화');

  dirty = nextInputDirty(false, 'x');
  dirty = nextInputDirty(dirty, '\x1b'); // 단독 Esc
  assert.equal(dirty, false, 'Esc는 false로 초기화');

  dirty = nextInputDirty(false, 'hi\r');
  assert.equal(dirty, false, 'Enter로 끝나는 입력은 false');
});

// 앱과 같은 비교 규칙(agents.js)을 넣는다.
const agents = require('../agents.js');
async function evidence(provider, request, session) {
  const { switchEvidence } = await load();
  return switchEvidence({ sentAt: 1000, ...request, session }, (a, b) => agents.sameModel(provider, a, b));
}

test('switchEvidence: CLI가 바꿨다고 한 것과 응답에서 본 것을 구분한다', async () => {
  const before = { model: 'claude-haiku-4-5', modelAt: 500 };
  for (const [target, printed] of [['opus', 'opus'], ['sonnet', 'Sonnet 5.5'], ['fable', 'claude-fable-5-5'], ['claude-opus-5-5', 'Opus 5.5']]) {
    const said = await evidence('claude', { targetModel: target }, { ...before, lastModelSwitch: { model: printed, at: 2000 } });
    assert.deepEqual([said.stage, said.same], ['accepted', true], target + ' ← ' + printed);
  }
  const answered = await evidence('claude', { targetModel: 'fable' }, { model: 'claude-fable-5-5', modelAt: 2000 });
  assert.deepEqual([answered.stage, answered.same], ['answered', true]);
  assert.equal(await evidence('claude', { targetModel: 'opus' }, { ...before, lastModelSwitch: { model: 'opus', at: 1000 } }), null, '보내기 전 기록은 근거가 아니다');
  assert.equal((await evidence('claude', { targetModel: 'opus' }, { ...before, lastModelSwitch: { model: 'Sonnet 5.5', at: 2000 } })).same, false);
});

test('switchEvidence: 재시작 전 응답은 값이 같아도 확인이 아니다', async () => {
  const old = { model: 'gpt-5.4', modelAt: 900, updatedAt: 5000 };
  assert.equal(await evidence('codex', { targetModel: 'gpt-5.4' }, old), null, '파일이 바뀐 시각은 새 응답의 증거가 아니다');
  assert.equal(await evidence('codex', { targetModel: 'gpt-5.4' }, { model: 'gpt-5.4', updatedAt: 5000 }), null, '응답 시각을 모르면 확인하지 않는다');
  assert.equal(await evidence('codex', { targetModel: 'gpt-5.4' }, { model: 'gpt-5.4', modelSource: 'screen', modelAt: 2000 }), null, '화면 글로는 확인하지 않는다');
  assert.equal((await evidence('codex', { targetModel: 'gpt-5.4' }, { ...old, modelAt: 2000 })).same, true);
  assert.equal((await evidence('codex', { targetModel: 'gpt-5' }, { model: 'gpt-5-mini', modelAt: 2000 })).same, false);
});

test('switchEvidence: 추론은 기록에 있을 때만 확인한다', async () => {
  const seen = effort => evidence('codex', { targetModel: 'gpt-5.4', targetEffort: 'xhigh' }, { model: 'gpt-5.4', effort, modelAt: 2000 });
  assert.deepEqual((await seen('xhigh')), { stage: 'answered', model: 'gpt-5.4', same: true, effort: true });
  assert.equal((await seen('low')).effort, false);
  assert.equal((await seen(null)).effort, null, '기록이 없으면 모른다');
});

test('sameModel: 별칭은 계열, 버전을 고르면 버전까지 본다', () => {
  const same = (a, b, p = 'claude') => agents.sameModel(p, a, b);
  assert.equal(same('sonnet', 'Sonnet 5.5'), true);
  assert.equal(same('opus[1m]', 'claude-opus-5-5'), true);
  assert.equal(same('claude-opus-5-5', 'Opus 5.5'), true);
  assert.equal(same('claude-opus-4-1', 'claude-opus-4-1-20250805'), true);
  assert.equal(same('claude-opus-5-5', 'Opus 4.8'), false);
  assert.equal(same('opus', 'Fable 5.5'), false);
  assert.equal(same('claude-opus-5-5', 'opus'), null, '버전을 모르면 같다고 하지 않는다');
  assert.equal(same('opus', 'Default'), null);
  assert.equal(same('gpt-5.4', 'GPT-5.4', 'codex'), true);
  assert.equal(same('gpt-5', 'gpt-5-mini', 'codex'), false);
  assert.equal(same('opus', ''), null);
});

test('전환 상태의 말: 받음·시작함·확인됨·다름을 섞지 않는다', async () => {
  const { switchStatusText } = await load();
  const name = m => agents.displayModel('claude', m);
  assert.equal(switchStatusText({ stage: 'accepted', same: true, model: 'Opus 5.5', effort: null }, {}, name).text, '다음 요청부터 Opus 5.5');
  assert.equal(switchStatusText({ stage: 'answered', same: true, model: 'claude-opus-5-5', effort: null }, {}, name).text, '✓ 적용 확인됨');
  assert.equal(switchStatusText({ stage: 'answered', same: true, model: 'claude-opus-5-5', effort: null }, { targetEffort: 'high' }, name).text, '모델 확인됨 · 추론은 기록에 없음');
  const other = switchStatusText({ stage: 'answered', same: false, model: 'claude-sonnet-5-5', effort: null }, {}, name);
  assert.deepEqual([other.text, other.kind], ['요청과 다름 · 실제 Sonnet 5.5', 'warn']);
});
