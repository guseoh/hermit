// T06: 인계 상태 단일 표시 규칙(renderer/core/handoff-status.mjs)과 분류(terminal-model classify) 연결.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', file)).href);

test('시작 실패가 붙여넣음·제출 단계의 인계를 실패로 덮고, 수락된 인계는 그대로 둔다', async () => {
  const { handoffView } = await load('handoff-status.mjs');
  const pasted = { kind: 'handoff', state: 'pasted', at: 1 };
  assert.equal(handoffView(pasted).label, '인계 · 붙여넣음 · 제출 대기');
  const failed = handoffView(pasted, { kind: 'launch', label: '시작 실패' });
  assert.deepEqual([failed.state, failed.tone, failed.label], ['failed', 'failed', '인계 실패 · CLI를 찾지 못함']);
  assert.equal(handoffView({ kind: 'handoff', state: 'accepted' }, { kind: 'process', label: 'x' }).state, 'accepted', '이미 수락됐으면 덮지 않는다');
  assert.equal(handoffView({ kind: 'handoff', state: 'failed', reason: 'target-changed' }).label, '인계 실패 · 대상 에이전트가 바뀜');
  assert.equal(handoffView({ kind: 'handoff', state: 'uncertain', reason: 'app-restart' }).tone, 'attention');
  assert.equal(handoffView({ kind: 'delegate', state: 'failed' }), null, '인계가 아닌 전달은 표시하지 않는다');
});

test('받은 인계 중 최근 것, 실패 뒤 새 실행이 있으면 실패로 덮지 않는다', async () => {
  const { latestReceived, handoffBlocksState, handoffView } = await load('handoff-status.mjs');
  const list = [
    { id: 'a', kind: 'handoff', toTaskId: 'T', at: 1, stages: { preparing: 1, failed: 5 }, state: 'failed' },
    { id: 'b', kind: 'handoff', toTaskId: 'U', at: 9, stages: { preparing: 9 }, state: 'sent' },
    { id: 'c', kind: 'delegate', toTaskId: 'T', at: 20, state: 'sent' }
  ];
  const latest = latestReceived(list, 'T');
  assert.equal(latest.id, 'a');
  const view = handoffView(latest);
  assert.equal(handoffBlocksState(view, latest, undefined), true);
  assert.equal(handoffBlocksState(view, latest, 4), true, '실패 전 실행');
  assert.equal(handoffBlocksState(view, latest, 6), false, '실패 뒤 사용자가 다시 띄운 실행');
});

test('분류: 실패한 인계는 셸이 살아 있어도 실패, 문구는 인계 표시 규칙, 실행 실패는 실패 사유 문구', async () => {
  const { classify } = await load('terminal-model.mjs');
  const handoff = { state: 'failed', label: '인계 실패 · CLI가 종료됨' };
  const shellAlive = classify({ agent: 'claude', exited: false, handoffFailed: true, handoff, runStatus: 'running' });
  assert.deepEqual([shellAlive.state, shellAlive.text], ['failed', '인계 실패 · CLI가 종료됨']);
  const exit = classify({ agent: 'claude', tui: 'failed', failure: { kind: 'process', label: '실행 실패 · 종료 코드 2' } });
  assert.deepEqual([exit.state, exit.text], ['failed', '실행 실패 · 종료 코드 2']);
  const ok = classify({ agent: 'claude', tui: 'done', unseen: true, handoff: { state: 'done', label: '인계 실행됨' } });
  assert.equal(ok.state, 'done');
});
