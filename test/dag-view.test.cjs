// U5-F: DAG 화면의 동작 규칙(renderer/views/dag-view.mjs nodeActions).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'dag-view.mjs')).href);
const run = (extra = {}) => ({ status: 'running', integration: null, ...extra });
const actions = (list) => list.map(([, action]) => action);

test('nodeActions: 막힌 이유마다 푸는 단추, 다시 실행은 실패·막힘만, 멈추기는 도는 단계만', async () => {
  const { nodeActions } = await load();
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'gate' })), ['approve', 'rerun', 'once', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'uncommitted', taskId: 't' })), ['open', 'commit', 'ask-commit', 'rerun', 'once', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'scope', taskId: 't' })), ['open', 'accept-scope', 'rerun', 'once', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'conflict' })), ['resolved', 'rerun', 'once', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'failed', taskId: 't' })), ['open', 'rerun', 'once', 'reassign', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'provider-unavailable' })), ['reassign', 'rerun', 'once', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'done', taskId: 't' })), ['open']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'running', taskId: 't' })), ['open', 'stop']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'verifying', taskId: 't' })), ['open']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'pending' })), ['skip']);
  assert.deepEqual(actions(nodeActions(run({ status: 'aborted' }), { status: 'failed', taskId: 't' })), ['open'], '중단한 실행은 터미널로만');
});
