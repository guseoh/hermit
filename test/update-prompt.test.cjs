// 종료 시 업데이트 안내(main/update-prompt.cjs): 언제 묻는지, 어떤 선택지를 주는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const { askOnQuit, quitDialog, choiceAt } = require('../main/update-prompt.cjs');

test('받아 둔 업데이트가 있고 아직 정하지 않았을 때만 종료를 묻는다', () => {
  assert.equal(askOnQuit({ pending: '0.1.9', available: true }), true);
  assert.equal(askOnQuit({ pending: '', available: true }), false, '받은 업데이트 없음');
  assert.equal(askOnQuit({ pending: '0.1.9', available: false }), false, 'updater 없음(개발 실행)');
  assert.equal(askOnQuit({ pending: '0.1.9', available: true, decided: true }), false, '이미 고름·지금 설치 중');
  assert.equal(askOnQuit({ pending: '0.1.9', available: true, systemEnding: true }), false, 'Windows 종료 중에는 막지 않는다');
  assert.equal(askOnQuit(), false);
});

test('종료 안내는 다시 시작을 기본으로, 창이 있을 때만 취소를 준다', () => {
  const dialog = quitDialog('0.1.9');
  assert.match(dialog.options.message, /v0\.1\.9/);
  assert.deepEqual(dialog.choices, ['restart', 'install', 'cancel']);
  assert.equal(dialog.options.buttons.length, 3);
  assert.equal(dialog.options.defaultId, 0);
  assert.equal(choiceAt(dialog, dialog.options.cancelId), 'cancel');
  assert.equal(choiceAt(dialog, 0), 'restart');
  assert.equal(choiceAt(dialog, 1), 'install');
  assert.equal(choiceAt(dialog, 9), 'cancel', '알 수 없는 응답은 취소로');

  const closed = quitDialog('', false);
  assert.deepEqual(closed.choices, ['restart', 'install']);
  assert.match(closed.options.message, /새 버전/);
  assert.equal(choiceAt(closed, closed.options.cancelId), 'install', '창이 없으면 Esc는 그냥 설치하고 종료');
  assert.equal(choiceAt(closed, 7), 'install');
});

const { hermitIdleSeconds, shouldIdleInstall, shouldCheck, IDLE_INSTALL_SECONDS, CHECK_INTERVAL_MS, CHECK_MIN_GAP_MS } = require('../main/update-prompt.cjs');

test('Hermit 유휴 시간: 포커스가 있으면 PC 유휴, 없으면 마지막 사용부터', () => {
  const now = 1_000_000_000;
  assert.equal(hermitIdleSeconds({ focused: true, systemIdle: 30, lastUsedAt: now - 3_600_000, now }), 30);
  assert.equal(hermitIdleSeconds({ focused: false, systemIdle: 0, lastUsedAt: now - 700_000, now }), 700, '다른 앱을 쓰는 중이어도 Hermit 기준으로 센다');
  assert.equal(hermitIdleSeconds({ focused: false, lastUsedAt: now + 5000, now }), 0, '시계가 거꾸로 가도 음수가 아니다');
  assert.equal(hermitIdleSeconds({ focused: true, systemIdle: 'x' }), 0, '잘못된 값은 0');
});

test('유휴 자동 설치는 받은 버전이 있고 작업·대기가 없고 10분 지났을 때만', () => {
  const base = { pending: '0.1.16', idleSeconds: IDLE_INSTALL_SECONDS };
  assert.equal(shouldIdleInstall(base), true);
  assert.equal(shouldIdleInstall({ ...base, idleSeconds: IDLE_INSTALL_SECONDS - 1 }), false);
  assert.equal(shouldIdleInstall({ ...base, working: 1 }), false, '에이전트 작업 중');
  assert.equal(shouldIdleInstall({ ...base, waiting: 2 }), false, '승인·입력 대기');
  assert.equal(shouldIdleInstall({ ...base, enabled: false }), false, '자동 업데이트 꺼짐');
  assert.equal(shouldIdleInstall({ ...base, pending: '' }), false);
  assert.equal(shouldIdleInstall(), false);
});

test('업데이트 확인: 처음엔 항상, 그 뒤로는 15분 간격 이상, 정기 주기는 1시간', () => {
  const now = 50_000_000;
  assert.equal(shouldCheck({ lastCheckAt: 0, now }), true);
  assert.equal(shouldCheck({ lastCheckAt: now - CHECK_INTERVAL_MS, now }), true);
  assert.equal(shouldCheck({ lastCheckAt: now - 60_000, now }), false, '포커스를 자주 바꿔도 몰아서 묻지 않는다');
  assert.equal(shouldCheck({ lastCheckAt: now - CHECK_MIN_GAP_MS, now }), true);
  assert.ok(CHECK_INTERVAL_MS <= 60 * 60 * 1000 && CHECK_MIN_GAP_MS < CHECK_INTERVAL_MS);
});
