// 관제에서 바로 답하기(E-2): 고르기 질문을 기록에서 꺼내고, 화면에 그 질문이 보일 때만 숫자 키로 답한다. 미룬 일은 때가 되면 돌아온다.
// 질문 창의 모양과 숫자 키의 동작은 진짜 Claude Code 2.1.358에서 본 것이다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyWork, applyClaudeWork, snapshotWork } = require('../main/session-work.cjs');
const rules = () => import('../renderer/core/approval-rules.mjs');

const color = { question: '어느 색으로 할까요?', header: '색', multiSelect: false, options: [{ label: '파랑', description: '차분하다' }, { label: '초록' }] };
const said = questions => ({ type: 'assistant', timestamp: '2026-12-26T01:00:00Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions } }] } });
const asked = questions => { const work = emptyWork(); applyClaudeWork(work, said(questions), {}); return work; };
const askOf = questions => snapshotWork(asked(questions)).tools[0].ask;

test('질문: 하나에서 하나를 고르는 것만 항목을 남기고, 나머지는 글만 남긴다', () => {
  assert.deepEqual(askOf([color]), { text: '어느 색으로 할까요?', options: [{ label: '파랑', hint: '차분하다' }, { label: '초록', hint: '' }] });
  assert.deepEqual(askOf([{ ...color, multiSelect: true }]), { text: '어느 색으로 할까요?', options: [] }, '여러 개를 고르는 질문은 키 하나로 답할 수 없다');
  assert.deepEqual(askOf([color, { ...color, question: '크기는요?' }]), { text: '어느 색으로 할까요?\n크기는요?', options: [] });
  assert.deepEqual(askOf([{ ...color, options: [{ label: '파랑' }, { label: '긴'.repeat(200) }] }]).options, [], '잘라야 하는 항목이 있으면 고르게 하지 않는다');
  for (const broken of [undefined, [], 'x', [null], [{ options: [] }]]) assert.equal(askOf(broken) ?? null, null);
  assert.equal(askOf([{ ...color, question: '이 키를 쓸까요? sk-ant-api03-' + 'a1B2'.repeat(12) }]) ?? null, null, '비밀 값이 있으면 남기지 않는다');
});

test('질문: 답하면 글과 항목을 지운다', () => {
  const work = asked([color]);
  applyClaudeWork(work, { type: 'user', timestamp: '2026-12-26T01:01:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: '초록' }] } }, {});
  assert.equal(snapshotWork(work).tools[0].ask, undefined);
});

test('묻는 글: 질문이면 기록의 질문을 보이고, 승인이면 전과 같이 명령을 보인다', async () => {
  const { askText } = await import('../renderer/core/side-model.mjs');
  const run = { tools: [{ name: 'AskUserQuestion', done: false, ask: { text: '어느 색으로 할까요?', options: [] } }] };
  assert.equal(askText({ state: 'waiting', waitKind: 'question', detectedSummary: '1. 파랑' }, run), '어느 색으로 할까요?');
  assert.equal(askText({ state: 'waiting', waitKind: 'approval', pane: { detectedCommand: 'npm test' } }, run), 'npm test');
});

const SCREEN = '  Ask · 색\n\n  어느 색으로 할까요?\n\n  ❯ 1. 파랑\n       차분하다\n    2. 초록\n    3. Type something else\n\n  ↑/↓ to navigate · enter to select · esc to cancel';
test('화면 확인: 질문과 항목이 모두 보일 때만 숫자로 답한다', async () => {
  const { choiceOnScreen } = await rules();
  const ask = askOf([color]);
  assert.equal(choiceOnScreen(SCREEN, ask), true);
  assert.equal(choiceOnScreen(SCREEN.replace('어느 색으로 할까요?', '어느 색으\n  로 할까요?'), ask), true, '좁은 창에서 줄이 나뉘어도 같은 질문이다');
  assert.equal(choiceOnScreen('  Do you want to proceed?\n  ❯ 1. Yes\n    2. No', ask), false, '명령 승인 창이다');
  assert.equal(choiceOnScreen('  어느 색으로 할까요?\n  Bash command\n  ❯ 1. Yes\n    2. No', ask), false, '질문 글만 남아 있다');
  assert.equal(choiceOnScreen(SCREEN.replace('2. 초록', '2. 빨강'), ask), false);
  assert.equal(choiceOnScreen('❯ ', ask), false, '이미 답했다');
  assert.equal(choiceOnScreen(SCREEN, { text: '', options: [] }), false);
  const long = '어느 색으로 할까요? '.repeat(20).trim(), cut = askOf([{ ...color, question: long }]);
  assert.match(cut.text, /…$/);
  assert.equal(choiceOnScreen(SCREEN.replace(color.question, long), cut), true, '기록에서 줄인 긴 질문도 앞부분으로 알아본다');
});

test('보내기: 훅이 확인한 질문이고 아직 같은 물음일 때만 한 번 보낸다', async () => {
  const { canSendApproval, createApprovalGuard } = await rules();
  const run = { status: 'waiting', waitSeq: 2, waitKind: 'question', evidence: 'hook' };
  const target = { run, expectedWaitSeq: 2, waitKind: 'question', paneId: 'p', runId: 'r', waitSeq: 2 };
  assert.equal(canSendApproval(target).ok, true);
  assert.equal(canSendApproval({ ...target, waitKind: undefined }).ok, false, '승인 단추는 질문에 답하지 않는다');
  assert.equal(canSendApproval({ ...target, run: { ...run, waitKind: 'permission' } }).ok, false, '질문 단추는 승인에 답하지 않는다');
  assert.equal(canSendApproval({ ...target, run: { ...run, waitSeq: 3 } }).ok, false);
  assert.equal(canSendApproval({ ...target, run: { ...run, evidence: 'osc' } }).reason, 'signal-only');
  let sent = 0;
  const guard = createApprovalGuard();
  await Promise.all([1, 2].map(() => guard.dispatch(target, async () => { sent++; })));
  assert.equal(sent, 1);
});

test('미루기: 10분 동안 빠졌다가 돌아오고, 새로 물은 것은 바로 보인다', async () => {
  const { splitLater } = await import('../renderer/core/run-attention.mjs');
  const entries = [{ key: 'a', at: 100 }, { key: 'b', at: 200 }], later = new Map([['a', { at: 100, until: 1000 }], ['gone', { at: 1, until: 1000 }]]);
  const keys = list => list.map(entry => entry.key);
  let split = splitLater(entries, later, 999);
  assert.deepEqual([keys(split.open), keys(split.later)], [['b'], ['a']]);
  split = splitLater(entries, later, 1000);
  assert.deepEqual([keys(split.open), keys(split.later)], [['a', 'b'], []], '때가 되면 돌아온다');
  assert.deepEqual(keys(splitLater([{ key: 'a', at: 500 }], later, 999).open), ['a'], '같은 작업이 다시 실패하거나 물으면 새 일이다');
});
