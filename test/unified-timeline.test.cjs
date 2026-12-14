// Phase 7D unit tests: unified timeline with 10,000 events cursor pagination, dedup,
// out-of-order, deleted source, gap marker, unattributed repo-change label, A->B handoff failure linkage,
// and derived index cleanup on session delete.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'unified-timeline.mjs')).href);

test('7D timeline: 10,000 events paginated by cursor (100/page) with dedup and out-of-order insertion', async () => {
  const { createUnifiedTimeline } = await load();
  const tl = createUnifiedTimeline({ maxEvents: 15000 });

  // Insert 10,000 events in interleaved/out-of-order timestamps
  for (let i = 0; i < 10000; i++) {
    const at = 1700000000000 + ((i * 7919) % 10000) * 10;
    tl.add({
      eventId: `ev-${i}`,
      kind: i % 10 === 0 ? 'verify' : 'turn-done',
      verdict: i % 20 === 0 ? 'failed' : 'passed',
      sessionId: `s-${i % 5}`,
      runId: 'run-big',
      attempt: (i % 3) + 1,
      at,
      seq: i
    });
  }
  // Duplicate must be ignored
  assert.equal(tl.add({ eventId: 'ev-42', kind: 'turn-done', sessionId: 's-2', at: 1700000000000 }).duplicate, true);
  assert.equal(tl.size(), 10000);

  // Page 1: latest 100
  const p1 = tl.queryPage({ limit: 100 });
  assert.equal(p1.items.length, 100);
  assert.equal(p1.hasMore, true);
  assert.ok(p1.items[0].at >= p1.items[99].at, 'descending chronological order');

  // Page 2 via cursor: strictly continues without overlap
  const p2 = tl.queryPage({ cursor: p1.nextCursor, limit: 100 });
  assert.equal(p2.items.length, 100);
  const p1Ids = new Set(p1.items.map(e => e.eventId));
  assert.equal(p2.items.some(e => p1Ids.has(e.eventId)), false, 'cursor pages must not overlap');

  // Filter by onlyFailed + attempt
  const failedAttempt1 = tl.queryPage({ limit: 100, attempt: 1, onlyFailed: true });
  assert.ok(failedAttempt1.items.length > 0);
  assert.equal(failedAttempt1.items.every(e => e.failed && e.attempt === 1), true);
});

test('7D timeline: unattributed git change labeled repo change, A->B handoff failure linked <= 2 hops, session delete cleans index', async () => {
  const { createUnifiedTimeline } = await load();
  const tl = createUnifiedTimeline();

  // Unattributed git change in folder -> '저장소 변경' (authoredByAgent = false)
  const rc = tl.add({ kind: 'repo-change', sessionId: 'sA', at: 1000, summary: '2 files modified' }).event;
  assert.equal(rc.label, '저장소 변경');
  assert.equal(rc.authoredByAgent, false);

  // A hands off to B, B fails verification
  tl.add({ kind: 'handoff', sessionId: 'sA', handoffId: 'ho-99', at: 2000, summary: 'A -> B handoff' });
  tl.add({ kind: 'verify', sessionId: 'sB', handoffId: 'ho-99', verdict: 'failed', at: 3000, summary: 'unit tests failed' });
  // Gap & source deletion markers
  const gap = tl.add({ kind: 'gap', sessionId: 'sA', gapCount: 5, at: 2500, summary: '5 events missed during disconnect' }).event;
  assert.equal(gap.gapCount, 5);

  const linked = tl.findLinkedFailures('sA');
  assert.equal(linked.length, 1);
  assert.equal(linked[0].targetSessionId, 'sB');
  assert.ok(linked[0].hops <= 2);

  // Mark deleted source preserves event with marker
  assert.equal(tl.markSourceDeleted('sB'), 1);
  assert.equal(tl.queryPage({ sessionId: 'sB' }).items[0].sourceDeleted, true);

  // Deleting session removes events and cleans derived index
  assert.ok(tl.removeSession('sB') > 0);
  assert.equal(tl.hasSessionIndex('sB'), false);
  assert.equal(tl.findLinkedFailures('sA').length, 0);
});
