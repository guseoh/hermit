// Phase 7A unit tests: pure session-state reducer, provider capability matrix,
// CLI-running vs working separation, 2-hit screen hysteresis & 10s expiry, stale generation,
// approval persistence across plain output, and chip/row filter consistency.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'session-state.mjs')).href);

test('7A core scenario: 2 idle CLIs -> running 2, working 0; 1 turn starts -> running 1, working 1; waiting removes from working', async () => {
  const { createSessionState, reduceSessionEvent, selectSessionCounts, selectFilteredSessions } = await load();
  let t = 10000;
  let claude = createSessionState({ id: 's1', projectKey: 'p1', provider: 'claude', generation: 'g1', attemptId: 'a1' });
  let codex = createSessionState({ id: 's2', projectKey: 'p1', provider: 'codex', generation: 'g2', attemptId: 'a2' });

  // Both start CLI and print banner + prompt
  claude = reduceSessionEvent(claude, { kind: 'process-start', source: 'process', at: t }, t);
  claude = reduceSessionEvent(claude, { kind: 'banner', source: 'screen', at: t + 50 }, t + 50);
  claude = reduceSessionEvent(claude, { kind: 'prompt-ready', source: 'screen', at: t + 100 }, t + 100);
  codex = reduceSessionEvent(codex, { kind: 'process-start', source: 'process', at: t }, t);
  codex = reduceSessionEvent(codex, { kind: 'prompt-ready', source: 'screen', at: t + 100 }, t + 100);

  let counts = selectSessionCounts([claude, codex], t + 200);
  assert.equal(counts.running, 2);
  assert.equal(counts.working, 0);

  // Plain output & spinner do not start a turn
  claude = reduceSessionEvent(claude, { kind: 'output', source: 'screen', at: t + 300 }, t + 300);
  claude = reduceSessionEvent(claude, { kind: 'spinner', source: 'screen', at: t + 400 }, t + 400);
  counts = selectSessionCounts([claude, codex], t + 450);
  assert.equal(counts.running, 2);
  assert.equal(counts.working, 0);
  assert.equal(claude.turnCount, 0);

  // Claude starts an explicit turn -> running 1, working 1
  claude = reduceSessionEvent(claude, { kind: 'turn-start', turnId: 't1', source: 'hook', at: t + 500 }, t + 500);
  counts = selectSessionCounts([claude, codex], t + 550);
  assert.equal(counts.running, 1);
  assert.equal(counts.working, 1);
  assert.equal(claude.turnCount, 1);

  // Spinner repeat during turn does NOT increment turnCount
  claude = reduceSessionEvent(claude, { kind: 'spinner', source: 'screen', at: t + 600 }, t + 600);
  assert.equal(claude.turnCount, 1);

  // Claude requests approval -> leaves working count, enters waiting/approval
  claude = reduceSessionEvent(claude, {
    kind: 'turn-wait', waitKind: 'permission', requestId: 'req-1', waitSeq: 1,
    detail: 'Allow npm test?', source: 'hook', at: t + 700
  }, t + 700);
  counts = selectSessionCounts([claude, codex], t + 750);
  assert.equal(counts.working, 0);
  assert.equal(counts.running, 1);
  assert.equal(counts.waiting, 1);
  assert.equal(counts.approval, 1);

  // Plain output cannot clear active approval request
  claude = reduceSessionEvent(claude, { kind: 'output', source: 'screen', at: t + 800 }, t + 800);
  claude = reduceSessionEvent(claude, { kind: 'screen-match', detectedState: 'idle', source: 'screen', at: t + 900 }, t + 900);
  counts = selectSessionCounts([claude, codex], t + 950);
  assert.equal(counts.waiting, 1);
  assert.equal(counts.approval, 1);

  // Chip counts match filtered rows in every filter scope
  for (const filter of ['working', 'running', 'waiting', 'failed', 'done', 'attention']) {
    const res = selectFilteredSessions([claude, codex], { stateFilter: filter, projectKey: 'p1' }, t + 950);
    assert.equal(res.rows.length, res.counts[filter], `chip/row mismatch for filter ${filter}`);
  }
});

test('7A screen heuristics: 2-hit confirmation, 10s expiry, never enables direct approval, never overrides hook', async () => {
  const { createSessionState, reduceSessionEvent, selectSessionView, SCREEN_STALE_MS } = await load();
  let t = 50000;
  let s = createSessionState({ id: 's-screen', projectKey: 'p1', provider: 'claude', generation: 'g1', attemptId: 'a1' });
  s = reduceSessionEvent(s, { kind: 'process-start', source: 'process', at: t }, t);

  // Single screen hit is NOT enough to promote
  s = reduceSessionEvent(s, { kind: 'screen-match', detectedState: 'waiting', waitKind: 'approval', detail: '계속할까요?', source: 'screen', at: t + 100 }, t + 100);
  assert.equal(selectSessionView(s, t + 100).state, 'running');

  // Second consecutive hit promotes to inferred waiting, but canDirectApprove MUST stay false!
  s = reduceSessionEvent(s, { kind: 'screen-match', detectedState: 'waiting', waitKind: 'approval', detail: '계속할까요?', source: 'screen', at: t + 200 }, t + 200);
  const v2 = selectSessionView(s, t + 250);
  assert.equal(v2.state, 'waiting');
  assert.equal(v2.isInferred, true);
  assert.equal(v2.canDirectApprove, false, 'screen pattern alone must never create direct approval action');

  // After 10s without refresh, screen-only inference expires to unknown confidence
  const vExp = selectSessionView(s, t + 200 + SCREEN_STALE_MS + 1);
  assert.equal(vExp.inferredExpired, true);
  assert.equal(vExp.confidence, 'unknown');

  // Confirmed hook approval does NOT expire after 10s and enables direct approval for Claude
  s = reduceSessionEvent(s, { kind: 'turn-wait', waitKind: 'permission', requestId: 'r2', waitSeq: 2, source: 'hook', at: t + 20000 }, t + 20000);
  const vHook = selectSessionView(s, t + 20000 + SCREEN_STALE_MS * 5);
  assert.equal(vHook.state, 'waiting');
  assert.equal(vHook.isApproval, true);
  assert.equal(vHook.canDirectApprove, true);
  assert.equal(vHook.inferredExpired, false);
});

test('7A replay determinism, stale generation, late idle, long silent work, disconnect/reconnect, and provider capabilities', async () => {
  const { createSessionState, reduceSessionEvent, selectSessionView, getProviderCapabilities } = await load();
  const events = [
    { kind: 'process-start', generation: 'g1', attemptId: 'a1', source: 'service', at: 1000 },
    { kind: 'turn-start', generation: 'g1', attemptId: 'a1', turnId: 't1', source: 'hook', at: 2000 },
    // Old generation event must be ignored
    { kind: 'turn-fail', generation: 'g0', attemptId: 'a0', source: 'hook', at: 2500 },
    // Late idle for older turn must be ignored
    { kind: 'turn-idle', generation: 'g1', attemptId: 'a1', turnId: 't0', source: 'hook', at: 2600 },
    // Long silent working turn (no output for 5 minutes) stays working
    { kind: 'screen-match', generation: 'g1', attemptId: 'a1', detectedState: 'idle', source: 'screen', at: 300000 }
  ];

  const replay = () => events.reduce((acc, ev) => reduceSessionEvent(acc, ev, ev.at), createSessionState({ id: 's3', provider: 'claude', generation: 'g1', attemptId: 'a1' }));
  const r1 = replay();
  const r2 = replay();
  assert.deepEqual(r1, r2, 'identical event stream must produce identical state');

  const view = selectSessionView(r1, 305000);
  assert.equal(view.state, 'working');
  assert.equal(view.confidence, 'authoritative');

  // Disconnect & reconnect preserve lastSignalAt and mark unknown without guessing done/failed
  let disc = reduceSessionEvent(r1, { kind: 'disconnect', source: 'service', at: 310000 }, 310000);
  assert.equal(selectSessionView(disc, 310000).confidence, 'unknown');
  assert.equal(selectSessionView(disc, 310000).lastSignalAt, 2000);
  assert.notEqual(selectSessionView(disc, 310000).state, 'done');
  assert.notEqual(selectSessionView(disc, 310000).state, 'failed');

  // Ended attempt ignores late progress
  let ended = reduceSessionEvent(r1, { kind: 'process-exit', generation: 'g1', attemptId: 'a1', exitCode: 0, source: 'service', at: 320000 }, 320000);
  ended = reduceSessionEvent(ended, { kind: 'turn-start', generation: 'g1', attemptId: 'a1', turnId: 't2', source: 'hook', at: 321000 }, 321000);
  assert.equal(selectSessionView(ended, 321000).state, 'exited');

  // Provider capability matrix: agy is NOT a chat provider; only Claude allows directApproval
  assert.equal(getProviderCapabilities('agy').chatProvider, false);
  assert.equal(getProviderCapabilities('agy').directApproval, false);
  assert.equal(getProviderCapabilities('codex').directApproval, false);
  assert.equal(getProviderCapabilities('claude').directApproval, true);
  assert.equal(getProviderCapabilities('shell').hook, false);
});
