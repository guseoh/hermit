// U5-F: DAG 화면의 동작 규칙(renderer/views/dag-view.mjs nodeActions·runStatusText).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'dag-view.mjs')).href);
const run = (extra = {}) => ({ status: 'running', integration: null, ...extra });
const actions = (list) => list.map(([, action]) => action);

test('nodeActions: 막힌 이유마다 푸는 단추, 다시 실행은 실패·막힘만', async () => {
  const { nodeActions } = await load();
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'gate' })), ['approve', 'rerun', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'uncommitted', taskId: 't' })), ['open', 'commit', 'ask-commit', 'rerun', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'scope', taskId: 't' })), ['open', 'accept-scope', 'rerun', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'conflict' })), ['resolved', 'rerun', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'failed', taskId: 't' })), ['open', 'rerun', 'reassign', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'blocked', blockedReason: 'provider-unavailable' })), ['reassign', 'rerun', 'skip']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'done', taskId: 't' })), ['open']);
  assert.deepEqual(actions(nodeActions(run(), { status: 'pending' })), ['skip']);
  assert.deepEqual(actions(nodeActions(run({ status: 'aborted' }), { status: 'failed', taskId: 't' })), ['open'], '중단한 실행은 터미널로만');
});

test('runStatusText: 통합 상태를 먼저 말한다', async () => {
  const { runStatusText, nodeGlyph } = await load();
  assert.equal(runStatusText(run()), '진행 중');
  assert.equal(runStatusText(run({ status: 'integrating', integration: { status: 'conflict' } })), '통합 충돌');
  assert.equal(runStatusText(run({ status: 'integrating', integration: { status: 'ready' } })), '통합 준비됨');
  assert.equal(runStatusText(run({ status: 'completed', integration: { status: 'merged' } })), '기준 브랜치에 병합함');
  assert.equal(runStatusText(run({ status: 'completed', integration: { status: 'kept' } })), '브랜치로 남김');
  assert.deepEqual(['done', 'failed', 'blocked', 'running', 'skipped', 'x'].map(nodeGlyph), ['✓', '✗', '?', '◐', '–', '·']);
});

test('U6-B permissionText: 붙은 권한, 못 붙인 권한, 기본', async () => {
  const { permissionText } = await load();
  assert.equal(permissionText('plan', 'plan'), '읽기 전용');
  assert.equal(permissionText(null, 'acceptEdits'), 'CLI 기본 권한');
  assert.equal(permissionText(null, 'default'), '');
  assert.equal(permissionText(null, null), '');
});
