// 승인 바 판정(renderer/core/approval-rules.mjs) 및 agents.js 키 표 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const agents = require('../agents.js');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'approval-rules.mjs')).href);

test('agents.js: Claude만 승인 키 표를 두고 Codex·agy는 비워 둔다', () => {
  assert.deepEqual(agents.approvalKeys('claude'), { allow: '\r', deny: '\x1b' });
  assert.equal(agents.approvalKeys('codex'), null);
  assert.equal(agents.approvalKeys('agy'), null);
});

test('approvalActions: permission이고 키 표가 있을 때만 허용·거절을 보이고, 그 밖은 이동·닫기만 보인다', async () => {
  const { approvalActions } = await load();
  const claudeKeys = agents.approvalKeys('claude');

  const perm = approvalActions({ agent: 'claude', waitKind: 'permission', keys: claudeKeys });
  assert.deepEqual(perm.map(a => a.id), ['allow', 'deny', 'go', 'close']);
  assert.equal(perm[0].seq, '\r');
  assert.equal(perm[1].seq, '\x1b');

  for (const kind of ['other', 'unknown', null, undefined]) {
    const acts = approvalActions({ agent: 'claude', waitKind: kind, keys: claudeKeys });
    assert.deepEqual(acts.map(a => a.id), ['go', 'close']);
  }

  const codexActs = approvalActions({ agent: 'codex', waitKind: 'permission', keys: agents.approvalKeys('codex') });
  assert.deepEqual(codexActs.map(a => a.id), ['go', 'close']);
});

test('canSendApproval: 상태·세대(waitSeq)·종류가 모두 맞을 때만 전송을 허용한다', async () => {
  const { canSendApproval } = await load();
  const keys = agents.approvalKeys('claude');
  const validRun = { status: 'waiting', waitSeq: 3, waitKind: 'permission' };

  assert.deepEqual(canSendApproval({ run: validRun, expectedWaitSeq: 3, keys }), { ok: true });
  assert.equal(canSendApproval({ run: { ...validRun, status: 'working' }, expectedWaitSeq: 3, keys }).ok, false);
  assert.equal(canSendApproval({ run: { ...validRun, waitSeq: 4 }, expectedWaitSeq: 3, keys }).ok, false);
  assert.equal(canSendApproval({ run: { ...validRun, waitKind: 'other' }, expectedWaitSeq: 3, keys }).ok, false);
  assert.equal(canSendApproval({ run: validRun, expectedWaitSeq: 3, keys: null }).ok, false);
  assert.equal(canSendApproval({ run: null, expectedWaitSeq: 3, keys }).ok, false);
});

test('isClaudeDecisionKey: 단일 결정 키만 인정하고 붙여넣기나 일반 글자는 무시한다', async () => {
  const { isClaudeDecisionKey } = await load();
  for (const key of ['\r', '\x1b', '1', '2', '9', 'y', 'n', 'Y', 'N']) {
    assert.equal(isClaudeDecisionKey(key), true, JSON.stringify(key));
  }
  for (const key of ['', '0', 'a', 'y\r', '12', 'hello\r', '\x1b[A']) {
    assert.equal(isClaudeDecisionKey(key), false, JSON.stringify(key));
  }
});

test('7C approval accuracy: inferred rejected, project/generation/request/content checked, double-click 0 dupes, lost response -> uncertain', async () => {
  const { canSendApproval, createApprovalGuard } = await load();
  const keys = agents.approvalKeys('claude');
  const run = {
    status: 'waiting', waitSeq: 5, waitKind: 'permission',
    projectKey: 'proj/a', generation: 'gen-2', requestId: 'req-A', contentVersion: 7
  };

  // Screen-only inferred approval must be rejected
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, confidence: 'inferred', keys }).reason, 'inferred-only');
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, source: 'screen', keys }).reason, 'inferred-only');

  // Mismatches rejected
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, expectedProjectKey: 'proj/b', keys }).reason, 'project-mismatch');
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, expectedGeneration: 'gen-1', keys }).reason, 'stale-generation');
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, expectedRequestId: 'req-B', keys }).reason, 'request-mismatch');
  assert.equal(canSendApproval({ run, expectedWaitSeq: 5, expectedContentVersion: 6, keys }).reason, 'content-changed');

  // Double-click / concurrent dispatch sends at most ONCE
  const guard = createApprovalGuard();
  let sent = 0;
  let release;
  const target = {
    paneId: 'p1', runId: 'r1', waitSeq: 5, requestId: 'req-A',
    run, expectedWaitSeq: 5, expectedProjectKey: 'proj/a', expectedGeneration: 'gen-2', expectedRequestId: 'req-A', keys
  };
  const p1 = guard.dispatch(target, () => new Promise(res => { sent++; release = () => res({ ok: true }); }));
  const p2 = guard.dispatch(target, () => { sent++; return Promise.resolve({ ok: true }); });
  assert.equal((await p2).reason, 'in-flight');
  release();
  assert.equal((await p1).ok, true);
  assert.equal(sent, 1, 'double click must send exactly once');

  // Lost response marks uncertain and blocks automatic retransmit
  const targetB = { ...target, requestId: 'req-B', expectedRequestId: 'req-B', run: { ...run, requestId: 'req-B' } };
  let sentB = 0;
  const lost = await guard.dispatch(targetB, async () => { sentB++; return { lostResponse: true }; });
  assert.equal(lost.ok, false);
  assert.equal(lost.state, 'uncertain');
  const retryB = await guard.dispatch(targetB, async () => { sentB++; return { ok: true }; });
  assert.equal(retryB.duplicate, true);
  assert.equal(sentB, 1, 'lost response must never auto-retransmit');
});
