// T04: 첫 요청(인계 본문) 전달 차단 판정과 인계 기록의 단계·ID.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', file)).href);

test('대상 에이전트·실행·작업이 바뀌면 사유와 함께 막는다', async () => {
  const { initialPromptBlock, bindRun } = await load('initial-prompt.mjs');
  const task = { id: 'T' };
  const pane = { launcher: 'claude', agentState: undefined, runId: undefined, tab: { task } };
  const expected = { launcher: 'claude', agent: true, runId: null };
  assert.equal(initialPromptBlock(pane, expected, { task }), null, '아직 시작 전');
  pane.agentState = 'started'; pane.agentName = 'claude'; pane.runId = 'run-1';
  bindRun(expected, pane);
  assert.equal(expected.runId, 'run-1', '처음 시작한 실행에 묶는다');
  assert.equal(initialPromptBlock(pane, expected, { task }), null);
  assert.equal(initialPromptBlock({ ...pane, agentName: 'codex' }, expected, { task }), 'target-changed', '같은 터미널에서 다른 에이전트');
  assert.equal(initialPromptBlock({ ...pane, runId: 'run-2' }, expected, { task }), 'run-changed', '같은 에이전트라도 새 실행');
  assert.equal(initialPromptBlock({ ...pane, agentState: 'missing' }, expected, { task }), 'cli-missing');
  assert.equal(initialPromptBlock({ ...pane, agentState: 'returned' }, expected, { task }), 'cli-exited');
  assert.equal(initialPromptBlock({ ...pane, launcher: 'shell' }, expected, { task }), 'target-changed');
  assert.equal(initialPromptBlock({ ...pane, tab: { task: { id: 'other' } } }, expected, { task }), 'task-changed');
  assert.equal(initialPromptBlock(pane, expected, { task, live: false }), 'pane-closed');
  assert.equal(initialPromptBlock({ ...pane, exited: true }, expected, { task }), 'pane-closed');
  // 셸 대상: 에이전트 이름으로 추정하지 않는다.
  assert.equal(initialPromptBlock({ launcher: 'shell', agentName: 'claude', tab: {} }, { launcher: 'shell', agent: false, runId: null }), null);
  // 시작 전에는 실행 ID에 묶지 않는다.
  const waiting = { launcher: 'codex', agent: true, runId: null };
  bindRun(waiting, { runId: 'old', agentState: 'missing' });
  assert.equal(waiting.runId, null);
});

test('인계 기록: 한 handoffId로 준비→붙여넣음→제출→확인→실행, 단계 시각은 처음 도달한 때만', async () => {
  const { createDelivery, advance, stamp } = await load('deliveries.mjs');
  const at = 5_000_000;
  let entry = createDelivery({ id: 'H1', kind: 'handoff', toTaskId: 'T2', at, state: 'preparing' });
  assert.equal(entry.handoffId, 'H1');
  assert.deepEqual(entry.stages, { preparing: at });
  entry = stamp({ ...entry, toPaneId: 'p2', executionId: 'run-9', at: at + 100 }, 'pasted', at + 100);
  entry = stamp(entry, 'sent', at + 150, { submission: 'auto' });
  entry = advance(entry, { id: 'run-9', paneId: 'p2', status: 'working', turnStartedAt: at + 200, turnId: 'run-9:t1' }, 'T2', at + 210);
  assert.equal(entry.state, 'accepted');
  const again = advance(entry, { id: 'run-9', paneId: 'p2', status: 'working', turnStartedAt: at + 300, turnId: 'run-9:t1' }, 'T2', at + 310);
  assert.equal(again, entry, '같은 턴의 두 번째 신호는 아무것도 바꾸지 않는다');
  entry = advance(entry, { id: 'run-9', paneId: 'p2', status: 'done', turnId: 'run-9:t1' }, 'T2', at + 400);
  assert.equal(entry.state, 'done');
  assert.deepEqual(Object.keys(entry.stages), ['preparing', 'pasted', 'sent', 'accepted', 'done']);
  assert.deepEqual(Object.values(entry.stages), [at, at + 100, at + 150, at + 200, at + 400]);
  assert.equal(entry.handoffId, 'H1');
  // 붙여넣은 뒤 실행이 끝나면 사유와 함께 실패.
  const ended = advance(stamp({ ...createDelivery({ id: 'H2', kind: 'handoff', toTaskId: 'T3', toPaneId: 'p3', at }), executionId: 'run-x' }, 'pasted', at),
    { id: 'run-x', paneId: 'p3', status: 'ended', reason: 'missing' }, 'T3', at + 50);
  assert.equal(ended.state, 'failed');
  assert.equal(ended.reason, 'run-missing');
  assert.equal(ended.stages.failed, at + 50);
  // 위임 등 인계가 아닌 기록에는 handoffId가 없다.
  assert.equal(createDelivery({ id: 'D', kind: 'delegate', at }).handoffId, undefined);
});

test('첫 요청은 CLI가 입력을 받기 시작한 뒤에 보낸다: 한 줄 요청도 붙여넣기 모드를 기다린다', async () => {
  const { promptReady } = await import('../renderer/agents/initial-prompt.mjs');
  const now = 100000, when = { startedAt: now - 5000, now };
  const pane = (launcher, on, extra = {}) => ({ launcher, agentState: 'started', lastOutputAt: now - 2000, terminal: { modes: { bracketedPasteMode: on } }, ...extra });
  for (const launcher of ['claude', 'codex']) {
    assert.equal(promptReady(pane(launcher, false), when), false, launcher + ': 표지만 뜨고 CLI는 아직 뜨지 않았다');
    assert.equal(promptReady(pane(launcher, true), when), true);
  }
  assert.deepEqual([promptReady(pane('agy', false), when), promptReady(pane('agy', true), when)], [false, true], 'agy도 1.6.4에서 같은 신호를 낸다');
  assert.equal(promptReady(pane('claude', true, { lastOutputAt: now - 500 }), when), false, '아직 그리는 중');
  assert.equal(promptReady(pane('claude', true, { agentState: 'starting' }), when), false);
  assert.equal(promptReady(pane('claude', true), { startedAt: now - 1000, now }), false);
  assert.equal(promptReady(pane('shell', false), { ...when, agent: false }), true, '셸에는 바로 보낸다');
});
