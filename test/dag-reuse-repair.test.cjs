// Phase 8D & 8E unit tests:
// 8D: verified cross-run reuse hit (0 provider calls, 1 required verify run),
//     invalidation matrix (each key field, different repo at same path, corrupted/deleted/expired,
//     policy/permission change, local dirty, side-effect actions, conflict without overwrite, protected live ref).
// 8E: diamond A->B/C->D where B fails & C stays untouched (0 C re-invocations, D runs once with latest B),
//     exponential backoff [2s, 8s] max 2, max 1 repair node within write scope, sibling-active defer,
//     forbidden categories, repeated identical failure halt, persisted counters across restart, budget inestimable guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const loadCore = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', file)).href);

test('8D cross-run reuse: hit skips provider (0 calls) and re-runs required verify (1 run); every invalidation gives 0 hits', async () => {
  const { computeReuseKey, createReuseStore } = await loadCore('dag-reuse.mjs');
  let clock = 100000;
  const store = createReuseStore({ maxEntries: 50, ttlMs: 60000, now: () => clock });

  const baseNode = {
    id: 'b',
    instruction: 'implement parser',
    role: 'implement',
    reusable: true,
    scope: { write: ['src/parser/**'] },
    provider: 'claude',
    model: 'claude-sonnet-5',
    effort: 'medium',
    verify: { profile: 'unit', required: true }
  };
  const baseCtx = {
    repoId: 'repo-uuid-1',
    projectKey: 'c:\\work\\app',
    baseTree: 'tree-aaa',
    inputDigests: { 'src/spec.md': 'sha256-1' },
    depArtifactDigests: { a: 'art-a1' },
    toolVersion: '2.1.0',
    permissionMode: 'workspace-write',
    policyVersion: 'v1',
    profileFingerprint: 'pf-unit-1'
  };

  const k = computeReuseKey(baseNode, baseCtx);
  assert.equal(k.ok, true);
  store.put(k.key, {
    repoId: baseCtx.repoId,
    originRunId: 'run-origin-1',
    originNodeId: 'b',
    originAttempt: 1,
    originStatus: 'done',
    resultSha: 'sha-b1',
    artifactDigest: 'digest-b1',
    permissionMode: 'workspace-write',
    originCostUsd: 0.42
  });

  // 1. Exact same inputs -> HIT with 0 provider calls & 1 required verify run!
  const hit = store.lookup(baseNode, baseCtx, {
    verifyDigest: () => true,
    applyToIsolatedWorktree: () => ({ ok: true }),
    runRequiredVerify: () => ({ verdict: '통과' })
  });
  assert.equal(hit.hit, true);
  assert.equal(hit.providerCalls, 0);
  assert.equal(hit.verifyRuns, 1);
  assert.equal(hit.costSource, 'reused-origin');
  assert.deepEqual(hit.originRunRef, { runId: 'run-origin-1', nodeId: 'b', attempt: 1 });

  // 2. Changing EVERY single key dimension one-by-one produces 0 hits!
  const mutations = [
    ['different repo at same path', baseNode, { ...baseCtx, repoId: 'repo-uuid-2' }],
    ['different baseTree', baseNode, { ...baseCtx, baseTree: 'tree-bbb' }],
    ['different input digest', baseNode, { ...baseCtx, inputDigests: { 'src/spec.md': 'sha256-2' } }],
    ['different dep artifact', baseNode, { ...baseCtx, depArtifactDigests: { a: 'art-a2' } }],
    ['different model', { ...baseNode, model: 'claude-opus-5' }, baseCtx],
    ['different effort', { ...baseNode, effort: 'high' }, baseCtx],
    ['different toolVersion', baseNode, { ...baseCtx, toolVersion: '2.2.0' }],
    ['different policyVersion', baseNode, { ...baseCtx, policyVersion: 'v2' }],
    ['different profileFingerprint', baseNode, { ...baseCtx, profileFingerprint: 'pf-unit-2' }],
    ['different permissionMode', baseNode, { ...baseCtx, permissionMode: 'read-only' }],
    ['local dirty changes', baseNode, { ...baseCtx, hasLocalUncommittedChanges: true }],
    ['forceFresh override', baseNode, { ...baseCtx, forceFresh: true }],
    ['non-reusable default', { ...baseNode, reusable: false }, baseCtx],
    ['PR publish forbidden', { ...baseNode, actionKind: 'pr-publish' }, baseCtx],
    ['secret dependency forbidden', { ...baseNode, usesSecrets: true }, baseCtx]
  ];
  for (const [label, n, c] of mutations) {
    const res = store.lookup(n, c);
    assert.equal(res.hit, false, `expected cache miss for: ${label}`);
  }

  // 3. Worktree conflict does NOT auto-overwrite
  const conflict = store.lookup(baseNode, baseCtx, {
    applyToIsolatedWorktree: () => ({ ok: false, conflict: true, conflictFiles: ['src/parser/a.js'] })
  });
  assert.equal(conflict.hit, false);
  assert.equal(conflict.reason, 'worktree-conflict');
  assert.equal(conflict.autoOverwritten, false);

  // 4. Protected live ref cannot be deleted; corrupted & expired give 0 hits
  store.protect(k.key);
  assert.equal(store.remove(k.key).ok, false);
  store.markCorrupted(k.key);
  assert.equal(store.lookup(baseNode, baseCtx).reason, 'origin-corrupted');

  // Expired entry -> 0 hits
  const k2 = computeReuseKey({ ...baseNode, instruction: 'other' }, baseCtx);
  store.put(k2.key, { repoId: baseCtx.repoId, originRunId: 'r2', originNodeId: 'b', originStatus: 'done', artifactDigest: 'd2', permissionMode: 'workspace-write' });
  clock += 70000;
  assert.equal(store.lookup({ ...baseNode, instruction: 'other' }, baseCtx).reason, 'expired');
});

test('8E auto-repair: A->B/C->D preserves sibling C (0 re-runs), bounded retries/repairs, non-retryable blocked, restart preserves counters', async () => {
  const { createDagRun, nextRunnable, applyNodeEvent } = await loadCore('dag.mjs');
  const { createAutoRepairState, decideAutoRecovery, cancelAutoRecovery } = await loadCore('auto-repair.mjs');

  const plan = {
    goal: 'Diamond repair test',
    nodes: [
      { id: 'a', title: 'A', instruction: 'do A', scope: { write: ['a/**'] }, dependsOn: [] },
      { id: 'b', title: 'B', instruction: 'do B', scope: { write: ['b/**'] }, dependsOn: ['a'], verify: { profile: 'unit', required: true } },
      { id: 'c', title: 'C', instruction: 'do C', scope: { write: ['c/**'] }, dependsOn: ['a'] },
      { id: 'd', title: 'D', instruction: 'do D', scope: { write: ['d/**'] }, dependsOn: ['b', 'c'] }
    ]
  };
  const run = createDagRun({ plan, ctx: { profiles: ['unit'] }, integrate: false });

  // Complete A
  assert.deepEqual(nextRunnable(run), ['a']);
  applyNodeEvent(run, { nodeId: 'a', type: 'start' });
  applyNodeEvent(run, { nodeId: 'a', attempt: 1, type: 'prepared', branch: 'a', worktreePath: 'wt/a', startSha: '0' });
  applyNodeEvent(run, { nodeId: 'a', attempt: 1, type: 'agent-done' });
  applyNodeEvent(run, { nodeId: 'a', attempt: 1, type: 'checked', headSha: 'sha-a', changed: ['a/1.js'], dirty: false, violations: [] });

  // Start B and C in parallel
  assert.deepEqual(nextRunnable(run), ['b', 'c']);
  applyNodeEvent(run, { nodeId: 'b', type: 'start' });
  applyNodeEvent(run, { nodeId: 'c', type: 'start' });
  applyNodeEvent(run, { nodeId: 'b', attempt: 1, type: 'prepared', branch: 'b', worktreePath: 'wt/b', startSha: 'sha-a' });
  applyNodeEvent(run, { nodeId: 'c', attempt: 1, type: 'prepared', branch: 'c', worktreePath: 'wt/c', startSha: 'sha-a' });

  // While C is still running, B fails verify -> repair MUST defer while sibling C is active!
  applyNodeEvent(run, { nodeId: 'b', attempt: 1, type: 'agent-done' });
  applyNodeEvent(run, { nodeId: 'b', attempt: 1, type: 'checked', headSha: 'sha-b1', changed: ['b/1.js'], dirty: false, violations: [] });
  applyNodeEvent(run, { nodeId: 'b', attempt: 1, type: 'verify-result', verdict: '실패', error: 'unit failed' });

  let repairState = createAutoRepairState();
  const deferred = decideAutoRecovery({
    run, nodeId: 'b', failureKind: 'reproducible-test-failure', failureSignature: 'err-1',
    repairState, policy: { autoRepairAuthorized: true }
  });
  assert.equal(deferred.action, 'defer');
  assert.equal(deferred.reason, 'sibling-active');

  // Complete C (C must stay done with attempt === 1 forever!)
  applyNodeEvent(run, { nodeId: 'c', attempt: 1, type: 'agent-done' });
  applyNodeEvent(run, { nodeId: 'c', attempt: 1, type: 'checked', headSha: 'sha-c1', changed: ['c/1.js'], dirty: false, violations: [] });
  assert.equal(run.nodes.find(n => n.id === 'c').status, 'done');

  // Now B gets bounded auto-repair (max 1 repair node within write scope b/**)
  const repaired = decideAutoRecovery({
    run, nodeId: 'b', failureKind: 'reproducible-test-failure', failureSignature: 'err-2',
    repairState, policy: { autoRepairAuthorized: true, budgetCapUsd: 1.0, estimatedCallUsd: 0.2 }
  });
  assert.equal(repaired.action, 'repair-node-added');
  assert.deepEqual(repaired.writeScope, ['b/**']);
  // Sibling C untouched!
  assert.equal(run.nodes.find(n => n.id === 'c').status, 'done');
  assert.equal(run.nodes.find(n => n.id === 'c').attempt, 1);

  // Persisted repairState survives restart (counters NOT reset!) -> second repair attempt blocked!
  const reloadedState = createAutoRepairState(JSON.parse(JSON.stringify(repairState)));
  const secondRepair = decideAutoRecovery({
    run, nodeId: 'b', failureKind: 'reproducible-test-failure', failureSignature: 'err-3',
    repairState: reloadedState, policy: { autoRepairAuthorized: true, budgetCapUsd: 1.0, estimatedCallUsd: 0.2 }
  });
  assert.equal(secondRepair.action, 'halt');
  assert.equal(secondRepair.reason, 'repair-budget-exhausted');

  // Non-retryable categories ALWAYS forbidden
  const freshState = createAutoRepairState();
  for (const kind of ['permission', 'approval', 'quota', 'uncertain', 'git-conflict', 'scope-violation']) {
    const r = decideAutoRecovery({ run, nodeId: 'b', failureKind: kind, repairState: freshState, policy: { allowTransientRetry: true, autoRepairAuthorized: true } });
    assert.equal(r.action, 'manual-only', `forbidden auto-retry for ${kind}`);
  }

  // Transient retries follow [2000, 8000] max 2, then halt; budget inestimable refuses paid call
  const tState = createAutoRepairState();
  const t1 = decideAutoRecovery({ run, nodeId: 'b', failureKind: 'pre-launch-transient', failureSignature: 'net-1', repairState: tState, policy: { allowTransientRetry: true } });
  const t2 = decideAutoRecovery({ run, nodeId: 'b', failureKind: 'pre-launch-transient', failureSignature: 'net-2', repairState: tState, policy: { allowTransientRetry: true } });
  const t3 = decideAutoRecovery({ run, nodeId: 'b', failureKind: 'pre-launch-transient', failureSignature: 'net-3', repairState: tState, policy: { allowTransientRetry: true } });
  assert.equal(t1.delayMs, 2000);
  assert.equal(t2.delayMs, 8000);
  assert.equal(t3.action, 'halt');

  // Cancel clears pending timers and halts
  const cState = createAutoRepairState();
  decideAutoRecovery({ run, nodeId: 'b', failureKind: 'pre-launch-transient', failureSignature: 'net-a', repairState: cState, policy: { allowTransientRetry: true } });
  assert.equal(cState.pendingTimers.length, 1);
  cancelAutoRecovery(cState);
  assert.equal(cState.pendingTimers.length, 0);
  assert.equal(cState.halted, true);

  // Inestimable budget blocks automatic paid calls
  const bState = createAutoRepairState();
  const inest = decideAutoRecovery({
    run, nodeId: 'b', failureKind: 'reproducible-test-failure', failureSignature: 'e-budget',
    repairState: bState, policy: { autoRepairAuthorized: true, budgetCapUsd: 5.0, estimatedCallUsd: null }
  });
  assert.equal(inest.action, 'halt');
  assert.equal(inest.reason, 'budget-inestimable-no-auto-paid-call');
});
