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

test('didModelSwitchConfirm: 로컬 명령 기록 또는 assistant 모델 변경으로 적용 확인', async () => {
  const { didModelSwitchConfirm } = await load();
  assert.equal(didModelSwitchConfirm({
    targetModel: 'opus',
    baselineModel: 'claude-sonnet-4-6',
    baselineSwitchAt: 1000,
    session: { model: 'claude-sonnet-4-6', lastModelSwitch: { model: 'opus', at: 2000 } }
  }), true, 'Set model to 기록이 전송 이후에 남으면 확인');

  assert.equal(didModelSwitchConfirm({
    targetModel: 'opus',
    baselineModel: 'claude-sonnet-4-6',
    baselineSwitchAt: 1000,
    session: { model: 'claude-opus-4-6', lastModelSwitch: null }
  }), true, '다음 assistant model이 바뀌면 확인');

  assert.equal(didModelSwitchConfirm({
    targetModel: 'opus',
    baselineModel: 'claude-sonnet-4-6',
    baselineSwitchAt: 2000,
    session: { model: 'claude-sonnet-4-6', lastModelSwitch: { model: 'sonnet', at: 2000 } }
  }), false, '이전 기록만 있으면 미확인');
});

test('E3 didConfigSwitchConfirm: 재개 재시작 뒤 모델·추론 확인', async () => {
  const { didConfigSwitchConfirm } = await load();
  assert.equal(didConfigSwitchConfirm({
    targetModel: 'gpt-5.4',
    baselineModel: 'gpt-5.3-codex',
    baselineSwitchAt: 1000,
    session: { model: 'gpt-5.4', updatedAt: 2000 }
  }), true);

  assert.equal(didConfigSwitchConfirm({
    targetModel: null,
    targetEffort: 'high',
    baselineSwitchAt: 1000,
    session: { model: 'claude-opus-5-5', effort: 'high', updatedAt: 2000 }
  }), true);

  assert.equal(didConfigSwitchConfirm({
    targetModel: 'gpt-5.4',
    baselineModel: 'gpt-5.3-codex',
    baselineSwitchAt: 1000,
    session: { model: 'gpt-5.3-codex', updatedAt: 1500 }
  }), false);
});

test('모델과 추론 모두 관측돼야 적용 확인',async()=>{
  const {didConfigSwitchConfirm, didModelSwitchConfirm}=await load();
  const request={targetModel:'opus',targetEffort:'xhigh'};
  for(const effort of [undefined,'low','xhigh']){
    assert.equal(didConfigSwitchConfirm({...request,session:{model:'claude-opus-4',effort,updatedAt:999}}),effort==='xhigh');
  }
  assert.equal(didModelSwitchConfirm({...request,session:{lastModelSwitch:{model:'sonnet',at:10}}}),false);
  assert.equal(didConfigSwitchConfirm({targetModel:'gpt-5',session:{model:'gpt-5-mini'}}),false);
});
