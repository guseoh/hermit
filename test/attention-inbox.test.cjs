// Phase 7B unit tests: Attention Inbox (확인함) dedup, read vs resolved, sorting, bulk-done-read, and selection stability.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'attention-inbox.mjs')).href);

test('7B Inbox: dedup on reconnect, read != resolved, sorting order, and stable selection on arrival', async () => {
  const { createInboxStore } = await load();
  const inbox = createInboxStore();

  const a1 = inbox.upsert({ sessionId: 's1', title: 'Claude 1', summary: 'Allow rm?', category: 'approval', requestId: 'req-1', at: 1000 });
  const a2 = inbox.upsert({ sessionId: 's2', title: 'Claude 2', summary: 'Allow git push?', category: 'approval', requestId: 'req-2', at: 2000 });
  // Reconnect replays req-1 -> must stay a single event
  inbox.upsert({ sessionId: 's1', title: 'Claude 1', summary: 'Allow rm?', category: 'approval', requestId: 'req-1', at: 1000 });
  assert.equal(inbox.size(), 2);

  // Select a2, then new event arrives -> selection must NOT auto-jump
  inbox.select(a2.key);
  inbox.upsert({ sessionId: 's3', title: 'Codex 3', summary: 'Build failed', category: 'failure', at: 3000 });
  assert.equal(inbox.getSelected(), a2.key);

  // Marking approval read does NOT resolve it!
  inbox.markRead(a1.key);
  assert.equal(inbox.get(a1.key).read, true);
  assert.equal(inbox.get(a1.key).resolved, false);
  assert.equal(inbox.counts().unresolvedApprovals, 2);

  // Resolving req-1 drops unresolved count
  inbox.resolve('req-1', 'accepted');
  assert.equal(inbox.get(a1.key).resolved, true);
  assert.equal(inbox.counts().unresolvedApprovals, 1);

  // Approvals sort: unresolved first, oldest first
  const { approval } = inbox.sortedItems();
  assert.equal(approval[0].requestId, 'req-2');
  assert.equal(approval[1].requestId, 'req-1');
});

test('7B Inbox: done bulk mark-read only affects done, failure record preserved, badge events vs session count separated', async () => {
  const { createInboxStore } = await load();
  const inbox = createInboxStore();

  // Same session s1 has 2 unresolved approvals + 1 done event
  inbox.upsert({ sessionId: 's1', title: 'S1', summary: 'A1', category: 'approval', requestId: 'r1', at: 100 });
  inbox.upsert({ sessionId: 's1', title: 'S1', summary: 'A2', category: 'approval', requestId: 'r2', at: 200 });
  const f1 = inbox.upsert({ sessionId: 's2', title: 'S2', summary: 'Exit 1', category: 'failure', at: 300 });
  const d1 = inbox.upsert({ sessionId: 's1', title: 'S1', summary: 'Done 1', category: 'done', id: 'd1', at: 400 });
  const d2 = inbox.upsert({ sessionId: 's3', title: 'S3', summary: 'Done 2', category: 'done', id: 'd2', at: 500 });

  const c1 = inbox.counts();
  assert.equal(c1.badgeEvents, 5, 'badge counts individual unresolved/unread events');
  assert.equal(c1.matchingSessions, 3, 'filter count counts distinct sessions');

  // Done sorted newest first
  assert.deepEqual(inbox.sortedItems().done.map(d => d.id), ['d2', 'd1']);

  // Bulk mark-all-done-read marks only done items
  const marked = inbox.markAllDoneRead();
  assert.equal(marked, 2);
  assert.equal(inbox.get(d1.key).read, true);
  assert.equal(inbox.get(d2.key).read, true);
  assert.equal(inbox.get(f1.key).read, false);
  assert.equal(inbox.get(f1.key).failurePreserved, true);
  assert.equal(inbox.counts().unresolvedApprovals, 2);
  assert.equal(inbox.counts().unresolvedFailures, 1);
  assert.equal(inbox.counts().unreadDone, 0);
});

test('F-01 reconcile: 기다림이 끝나거나 다음 요청으로 넘어가면 승인 기록이 해결되고, 닫힌 세션은 전체 목록일 때만 해결된다', async () => {
  const { createInboxStore } = await load();
  const inbox = createInboxStore();
  const wait = (sessionId, requestId) => inbox.upsert({ sessionId, category: 'approval', requestId, resolved: false });
  const a1 = wait('a', 'run:1');
  const b1 = wait('b', 'run:1b');
  const c1 = inbox.upsert({ sessionId: 'c', category: 'failure', resolved: false });

  // 같은 요청을 아직 기다린다 → 그대로. 거른 목록에 없는 세션도 그대로.
  assert.equal(inbox.reconcile([{ sessionId: 'a', state: 'waiting', requestId: 'run:1' }]), 0);
  // 다음 요청으로 넘어갔다 → 앞 요청만 해결.
  assert.equal(inbox.reconcile([{ sessionId: 'a', state: 'waiting', requestId: 'run:2' }]), 1);
  assert.equal(inbox.get(a1.key).resolvedReason, 'state-changed');
  const a2 = wait('a', 'run:2');
  // 터미널에서 직접 답해 작업 중이 됐다 → 해결. 실패는 실패 상태인 동안만 남는다.
  assert.equal(inbox.reconcile([{ sessionId: 'a', state: 'working' }, { sessionId: 'c', state: 'failed' }]), 1);
  assert.equal(inbox.get(a2.key).resolved, true);
  assert.equal(inbox.get(c1.key).resolved, false);
  assert.equal(inbox.reconcile([{ sessionId: 'c', state: 'working' }]), 1);
  // 닫힌 세션(목록 전체에 없음).
  assert.equal(inbox.reconcile([], { complete: true }), 1);
  assert.equal(inbox.get(b1.key).resolvedReason, 'closed');
  assert.equal(inbox.counts().unresolvedApprovals + inbox.counts().unresolvedFailures, 0);

  // 번호 없는(화면에서 읽은) 기다림이 다시 오면 다시 열린다.
  const s = inbox.upsert({ sessionId: 's', category: 'approval', resolved: false });
  inbox.reconcile([{ sessionId: 's', state: 'idle' }]);
  assert.equal(inbox.get(s.key).resolved, true);
  inbox.upsert({ sessionId: 's', category: 'approval', resolved: false });
  assert.equal(inbox.get(s.key).resolved, false);
});
