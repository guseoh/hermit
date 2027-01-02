// 대표 상태 12개(설계 4.3): 무엇을 먼저 보이는가, 언제 모른다고 하는가.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core', file)).href);
const NOW = 1_800_000_000_000, MIN = 60000;
const item = (state, extra = {}) => ({ id: 'p1', agent: 'claude', state, signalAt: NOW - MIN, evidenceSource: 'hook', ...extra });

test('열두 상태의 이름·묶음·아이콘', async () => {
  const { workState, statusGroups } = await load('work-state.mjs');
  const { stateNames, stateIconNodes } = await load('glyphs.mjs');
  const step = (status, extra = {}) => ({ step: { status, reason: '까닭', ...extra } });
  const cases = [
    [item('waiting', { waitKind: 'permission' }), '승인 대기', 'waiting'], [item('waiting', { waitKind: 'question' }), '입력 대기', 'waiting'],
    [item('done', step('blocked')), '막힘', 'blocked'], [item('idle', step('interrupted')), '끊김', 'blocked'], [item('failed'), '실패', 'failed'],
    [item('working', { signalAt: NOW - 6 * MIN }), '확인 안 됨', 'unconfirmed'], [item('starting'), '시작 중', 'working'], [item('working'), '작업 중', 'working'],
    [item('done'), '완료', 'done'], [item('idle', { signal: 'interrupted' }), '중단됨', 'idle'], [item('idle', { exited: true }), '종료됨', 'idle'], [item('idle'), '유휴', 'idle']
  ];
  const seen = cases.map(([entry]) => workState(entry, NOW));
  assert.deepEqual(seen.map(({ label, group }) => [label, group]), cases.map(([, label, group]) => [label, group]));
  assert.equal(new Set(seen.map(state => state.id)).size, 12);
  for (const { glyph, group } of seen) {
    assert.ok(stateNames.includes(glyph), glyph);
    assert.ok(statusGroups.some(entry => entry.id === group), group);
  }
  // 새 상태는 저마다 다른 모양이다. 색만으로 구별하지 않는다.
  const shapes = ['blocked', 'disconnected', 'unconfirmed', 'aborted', 'exited', 'idle', 'failed'].map(name => JSON.stringify(stateIconNodes(name)));
  assert.equal(new Set(shapes).size, shapes.length);
});

test('답할 요청이 가장 앞이고, 다시 일하기 시작하면 지난 막힘을 앞세우지 않는다', async () => {
  const { workState } = await load('work-state.mjs');
  const blocked = { status: 'blocked', reason: '충돌한 파일 2개' };
  assert.equal(workState(item('waiting', { waitKind: 'approval', step: blocked }), NOW).id, 'approval');
  assert.equal(workState(item('working', { step: blocked }), NOW).id, 'working');
  assert.deepEqual((({ id, reason }) => [id, reason])(workState(item('done', { step: blocked }), NOW)), ['blocked', '충돌한 파일 2개']);
  assert.equal(workState(item('idle', { step: { status: 'blocked', approval: true } }), NOW).id, 'approval');
  assert.equal(workState(item('done', { step: { status: 'failed', reason: '테스트: 실패' } }), NOW).id, 'failed');
});

test('구현이 끝나고 검사가 돌면 작업은 작업 중, 그 세션의 머리는 완료 · 검사 중', async () => {
  const { workState, workStateText } = await load('work-state.mjs');
  const { paneHeadModel } = await load('pane-head-model.mjs');
  const checking = item('done', { checking: true });
  assert.equal(workStateText(checking), '작업 중 · 검사 중');
  assert.deepEqual((({ kind, text }) => [kind, text])(paneHeadModel({ item: checking, now: NOW })), ['done', '완료 · 검사 중']);
  assert.equal(workState(item('idle', { step: { status: 'verifying' } }), NOW).id, 'working');
});

test('5분 동안 신호가 없으면 확인 안 됨이고, 근거가 있으면 더 기다린다', async () => {
  const { workState, workStateText, signalLostSince } = await load('work-state.mjs');
  const silent = (minutes, extra) => workState(item('working', { signalAt: NOW - minutes * MIN, ...extra }), NOW).id;
  assert.deepEqual([silent(5), silent(5.1)], ['working', 'unconfirmed']);
  assert.match(workStateText({ ...item('working'), signalAt: Date.now() - 7 * MIN }), /^확인 안 됨 · 마지막 신호 7분 전$/);
  assert.deepEqual([silent(20, { openTool: true }), silent(31, { openTool: true })], ['working', 'unconfirmed'], '끝나지 않은 도구(긴 시험)');
  assert.deepEqual([silent(10, { screenBusy: true, outputAt: NOW - 1000 }), silent(16, { screenBusy: true, outputAt: NOW - 1000 })], ['working', 'unconfirmed'], '화면의 시계만으로는 계속 믿지 않는다');
  assert.equal(silent(10, { screenBusy: true, outputAt: NOW - 5 * MIN }), 'unconfirmed', '화면도 멈췄다');
  assert.equal(silent(10, { evidenceSource: 'screen', outputAt: NOW - MIN }), 'working', '훅이 없는 CLI는 화면이 신호다');
  assert.equal(silent(10, { checking: true }), 'working', '별도 검사가 살아 있다');
  assert.equal(silent(10, { isChat: true }), 'working');
  assert.equal(signalLostSince(item('working', { signalAt: 0 }), NOW), 0, '받은 신호가 없으면 시간을 잴 수 없다');
  assert.equal(signalLostSince(item('done', { signalAt: 1 }), NOW), 0);
});

test('답이 끝났어도 뒤에서 도는 일을 함께 말한다. 상태와 묶음은 그대로다', async () => {
  const { workState, workStateText } = await load('work-state.mjs');
  const { nowText } = await load('side-model.mjs');
  const { paneHeadModel } = await load('pane-head-model.mjs');
  const { activityCounts } = await load('terminal-model.mjs');
  const done = item('done', { backgroundTasks: 2 }), idle = item('idle', { backgroundTasks: 1 }), run = { reply: { text: '고쳤습니다' }, prompt: { text: '고쳐 줘' } };
  assert.deepEqual([workState(done, NOW).group, workStateText(done), workState(idle, NOW).group, workStateText(idle)], ['done', '완료 · 백그라운드 작업 2', 'idle', '유휴 · 백그라운드 작업 1']);
  assert.deepEqual([nowText(done, run), nowText(idle, run)], ['백그라운드 작업 2 · 고쳤습니다', '백그라운드 작업 1 · 고쳐 줘']);
  assert.deepEqual([paneHeadModel({ item: done, run, now: NOW }), paneHeadModel({ item: idle, run, now: NOW })].map(({ kind, text }) => [kind, text]),
    [['done', '완료 · 백그라운드 작업 2'], ['idle', '백그라운드 작업 1']]);
  // 모르는 것(null)은 0이 아니다. 아무 말이 없으면(undefined·0) 적지 않는다.
  assert.equal(workStateText(item('idle', { backgroundTasks: null })), '유휴 · 백그라운드 작업 확인 안 됨');
  assert.deepEqual([undefined, 0].map(backgroundTasks => workStateText(item('done', { backgroundTasks }))), ['완료', '완료']);
  // 답할 것·실패·하는 일이 앞이고, 셸과 끝난 터미널에는 붙지 않는다.
  for (const [entry, text] of [[item('waiting', { waitKind: 'approval' }), '승인 대기'], [item('failed'), '실패'], [item('working'), '작업 중'], [item('idle', { agent: 'shell' }), '유휴'], [item('idle', { exited: true }), '종료됨']])
    assert.deepEqual([workState({ ...entry, backgroundTasks: 3 }, NOW).label, workState({ ...entry, backgroundTasks: 3 }, NOW).reason], [text, '']);
  // 유휴 자동 업데이트는 뒤에서 도는 일이 있으면 미룬다.
  assert.deepEqual(activityCounts([done, idle, item('idle')]), { working: 0, waiting: 1, busy: 2 });
});
