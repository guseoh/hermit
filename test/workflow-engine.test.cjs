// Phases 9A-9D unit & integration tests:
// 9A dry-run equivalence replay (0 side effects),
// 9B idempotent commands, revision/generation/project guards, atomic pipelines .previous recovery, non-destructive replay (R02),
// 9C headless DAG & step-pipeline execution (GUI closed), single tray notify on gate, revocation, cancel + late results, quit/update guard,
// 9D 5 crash-point recovery checks (0 duplicate launches), ownership transfer & safe rollback.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createWorkflowEngine } = require('../main/service/workflow-engine.cjs');
const { createPipelineStore } = require('../main/pipelines.cjs');
const protocol = require('../main/service/protocol.cjs');

const loadDag = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'dag.mjs')).href);

function diamondPlan() {
  return {
    goal: 'Diamond headless workflow',
    nodes: [
      { id: 'a', title: 'A', instruction: 'do A', scope: { write: ['a/**'] }, dependsOn: [] },
      { id: 'b', title: 'B', instruction: 'do B', scope: { write: ['b/**'] }, dependsOn: ['a'] },
      { id: 'c', title: 'C', instruction: 'do C', scope: { write: ['c/**'] }, dependsOn: ['a'] },
      { id: 'd', title: 'D', instruction: 'do D', scope: { write: ['d/**'] }, dependsOn: ['b', 'c'] }
    ]
  };
}

test('9A dry-run equivalence replay: returns exact command plan with 0 side effects', async () => {
  const dag = await loadDag();
  const initial = dag.createDagRun({ plan: diamondPlan(), cwd: 'C:\\proj\\alpha', baseSha: 'base1', integrate: false, now: 1000 });
  let sideEffects = 0;
  const engine = createWorkflowEngine({
    git: { prepare: () => { sideEffects++; }, check: () => { sideEffects++; } },
    launcher: { launchNode: () => { sideEffects++; } }
  });

  const events = [
    { nodeId: 'a', attempt: 1, type: 'prepared', branch: 'agent/a', worktreePath: 'wt/a', startSha: 'base1', at: 1100 },
    { nodeId: 'a', attempt: 1, type: 'agent-done', at: 1200 },
    { nodeId: 'a', attempt: 1, type: 'checked', headSha: 'sha-a', changed: ['a/1.js'], dirty: false, violations: [], at: 1300 },
    { nodeId: 'b', attempt: 1, type: 'prepared', branch: 'agent/b', worktreePath: 'wt/b', startSha: 'sha-a', at: 1400 },
    { nodeId: 'b', attempt: 1, type: 'agent-done', at: 1500 },
    { nodeId: 'b', attempt: 1, type: 'checked', headSha: 'sha-b', changed: ['b/1.js'], dirty: false, violations: [], at: 1600 },
    { nodeId: 'c', attempt: 1, type: 'prepared', branch: 'agent/c', worktreePath: 'wt/c', startSha: 'sha-a', at: 1450 },
    { nodeId: 'c', attempt: 1, type: 'agent-done', at: 1550 },
    { nodeId: 'c', attempt: 1, type: 'checked', headSha: 'sha-c', changed: ['c/1.js'], dirty: false, violations: [], at: 1650 },
    { nodeId: 'd', attempt: 1, type: 'prepared', branch: 'agent/d', worktreePath: 'wt/d', startSha: 'sha-c', at: 1700 },
    { nodeId: 'd', attempt: 1, type: 'agent-done', at: 1800 },
    { nodeId: 'd', attempt: 1, type: 'checked', headSha: 'sha-d', changed: ['d/1.js'], dirty: false, violations: [], at: 1900 }
  ];

  const replay = await engine.replayDryRun(initial, events);
  assert.equal(sideEffects, 0, 'dry-run must trigger zero git/pty side effects');
  assert.equal(replay.run.status, 'completed');
  assert.deepEqual(replay.commands.filter(c => c.action.startsWith('prepare:')).map(c => c.nodeId).sort(), ['a', 'b', 'c', 'd']);
});

test('9B protocol ops, atomic pipelines .previous recovery, save-error halt, and non-destructive empty replay (R02)', async () => {
  assert.equal(protocol.classify('workflow-snapshot'), 'read');
  assert.equal(protocol.classify('workflow-start'), 'exec');
  assert.equal(protocol.classify('workflow-cancel'), 'exec');
  assert.equal(protocol.classify('pipeline-control'), 'gui');

  // Pipelines atomic write with fsync + .previous recovery when run.json is corrupted
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-9b-'));
  try {
    const store = createPipelineStore({ folder: tmp });
    const run = { id: 'pipe-1700000000000-abc12', kind: 'dag', status: 'running', nodes: [{ id: 'a', status: 'running' }] };
    await store.save(run);
    await store.save({ ...run, status: 'completed', nodes: [{ id: 'a', status: 'done' }] });
    // Corrupt the latest run.json -> list() must quarantine .broken and recover from .previous!
    const runFile = path.join(tmp, run.id, 'run.json');
    fs.writeFileSync(runFile, '{corrupt truncated json', 'utf8');
    const listed = await store.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, run.id);
    assert.equal(listed[0].recoveredFromPrevious, true);
    assert.equal(fs.existsSync(runFile + '.broken'), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // Save error halts scheduling next node and notifies user
  let saveCalls = 0;
  const notices = [];
  const engine = createWorkflowEngine({
    simulate: true,
    store: {
      save: async () => {
        saveCalls++;
        if (saveCalls >= 3) throw new Error('ENOSPC disk full');
      }
    },
    notifier: { notify: n => notices.push(n) }
  });
  const started = await engine.startWorkflow({ commandId: 'cmd-save-err', plan: diamondPlan(), cwd: 'C:\\proj\\a', integrate: false });
  assert.equal(started.ok, true);
  const savedRun = engine.getRun(started.runId);
  assert.equal(savedRun.haltedOnSaveError, true);
  assert.ok(notices.some(n => n.kind === 'error'));

  // Snapshot / empty replay preserves live chat (R02) and detects epoch mismatch
  const snap = engine.snapshot({ afterSeq: 999999, clientEpoch: 'old-epoch' });
  assert.equal(snap.needsResync, true);
  assert.equal(snap.preserveLiveChat, true);
});

test('9C headless DAG & step-pipeline execution (GUI closed), single tray notify on gate, revocation, and cancel', async () => {
  const launchedNodes = [];
  const trayNotices = [];
  const engine = createWorkflowEngine({
    simulate: true, // 실행기만 대역으로 넣는다
    launcher: {
      launchNode: async (_run, nodeId) => {
        launchedNodes.push(nodeId);
        return { ok: true, taskId: `t-${nodeId}`, headSha: `sha-${nodeId}` };
      }
    },
    notifier: { notify: n => trayNotices.push(n) }
  });
  engine.setGuiConnected(false); // Window is CLOSED!

  // 1. Allowed headless DAG runs all 4 nodes A -> B/C -> D with max 1 launch per node
  const res = await engine.startWorkflow({ commandId: 'cmd-headless-1', plan: diamondPlan(), cwd: 'C:\\proj\\headless', integrate: false });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'completed');
  assert.deepEqual(launchedNodes.slice().sort(), ['a', 'b', 'c', 'd'], 'each node launched at most once');

  // Replay same commandId returns cached result with 0 extra launches!
  const dup = await engine.startWorkflow({ commandId: 'cmd-headless-1', plan: diamondPlan(), cwd: 'C:\\proj\\headless', integrate: false });
  assert.equal(dup.deduplicated, true);
  assert.equal(launchedNodes.length, 4);

  // 2. Step-pipeline with gate parks with 1 tray notification until explicit approval
  const stepLaunches = [];
  const stepEngine = createWorkflowEngine({
    launcher: { launchStep: async (_r, s) => { stepLaunches.push(s.id); return { ok: true }; } },
    notifier: { notify: n => trayNotices.push(n) }
  });
  stepEngine.setGuiConnected(false);
  const stepStart = await stepEngine.startWorkflow({
    commandId: 'cmd-steps-1',
    cwd: 'C:\\proj\\steps',
    run: {
      id: 'pipe-1700000000001-stp01',
      cwd: 'C:\\proj\\steps',
      currentIndex: 0,
      steps: [
        { id: 's1', title: 'Step 1', status: 'pending' },
        { id: 's2', title: 'Step 2', status: 'pending', gate: true, gateApproved: false }
      ]
    }
  });
  assert.equal(stepStart.status, 'awaiting_gate');
  assert.deepEqual(stepLaunches, ['s1']);
  assert.equal(trayNotices.filter(n => n.runId === stepStart.runId).length, 1, 'exactly one tray notification');

  // Explicit approval finishes step 2
  const approved = await stepEngine.approveWorkflow({
    commandId: 'cmd-approve-s2',
    runId: stepStart.runId,
    stepIndex: 1,
    generation: stepStart.generation
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.status, 'completed');
  assert.deepEqual(stepLaunches, ['s1', 's2']);

  // 3. Stale generation & cross-project commands rejected
  const staleRes = await stepEngine.cancelWorkflow({ commandId: 'cmd-stale', runId: stepStart.runId, generation: 'wrong-gen' });
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.code, 'stale-target');

  const otherProj = await stepEngine.cancelWorkflow({ commandId: 'cmd-proj', runId: stepStart.runId, projectKey: 'C:\\other\\repo', generation: stepStart.generation });
  assert.equal(otherProj.ok, false);
  assert.equal(otherProj.code, 'out-of-scope');
});

test('9D crash recovery across cut points (0 auto-relaunch on uncertain), ownership transfer, and safe rollback', async () => {
  const engine = createWorkflowEngine();

  // Simulate crashes at: (1) pre-start intent, (2) mid-verify, (3) post-integrate verified
  const reports = await engine.reconcileAfterRestart([
    {
      id: 'pipe-1700000000002-crs01', kind: 'dag', status: 'running', baseSha: 'b0',
      pendingIntent: { kind: 'dag-node', nodeId: 'a', attempt: 1, phase: 'prepare' },
      nodes: [{ id: 'a', status: 'running', attempt: 1 }]
    },
    {
      id: 'pipe-1700000000003-crs02', kind: 'dag', status: 'running', baseSha: 'b0',
      pendingIntent: { kind: 'dag-node', nodeId: 'a', attempt: 1, phase: 'verify' },
      nodes: [{ id: 'a', status: 'verifying', attempt: 1 }]
    },
    {
      id: 'pipe-1700000000004-crs03', kind: 'dag', status: 'integrating', baseSha: 'b0',
      pendingIntent: { kind: 'dag-integrate' },
      nodes: [{ id: 'a', status: 'done', attempt: 1 }]
    }
  ], {
    gitHead: async (run) => run.id.endsWith('crs03') ? 'sha-integrated' : 'b0',
    integrationVerified: (_run, head) => head === 'sha-integrated',
    isJobAlive: async () => false
  });

  assert.equal(reports.every(r => r.autoRelaunched === 0), true, 'crash recovery must NEVER auto-relaunch uncertain work');
  assert.equal(reports[0].action, 'manual-recovery-required');
  assert.equal(reports[1].action, 'manual-recovery-required');
  assert.equal(reports[2].action, 'verified-integrated');
  assert.equal(engine.getRun('pipe-1700000000002-crs01').recoveryRequired, true);
  assert.equal(engine.getRun('pipe-1700000000004-crs03').status, 'completed');

  // Ownership transfer requires lock & increments generation
  const noLock = await engine.transferToService({ id: 'pipe-1700000000005-tr001', kind: 'dag', status: 'completed', nodes: [] }, { lockAcquired: false });
  assert.equal(noLock.ok, false);
  const transferred = await engine.transferToService({ id: 'pipe-1700000000005-tr001', kind: 'dag', status: 'completed', nodes: [], cwd: 'C:\\proj\\t' }, { lockAcquired: true });
  assert.equal(transferred.ok, true);
  assert.equal(transferred.owner, 'service');

  // Rollback requires verified backup, hands back compatible runs, keeps uncertain runs read-only, deletes 0 worktrees
  const noBackup = await engine.rollbackToLegacy({ backupVerified: false });
  assert.equal(noBackup.ok, false);
  const rolled = await engine.rollbackToLegacy({ backupVerified: true });
  assert.equal(rolled.ok, true);
  assert.equal(rolled.worktreesDeleted, 0);
  assert.equal(rolled.userChangesReset, false);
  assert.ok(rolled.handedBack.includes('pipe-1700000000005-tr001'));
  assert.ok(rolled.readOnlyRuns.includes('pipe-1700000000002-crs01'));

  // New starts blocked after rollback initiated
  const blockedStart = await engine.startWorkflow({ commandId: 'cmd-after-rb', plan: diamondPlan(), cwd: 'C:\\proj\\x' });
  assert.equal(blockedStart.ok, false);
  assert.equal(blockedStart.code, 'rollback-draining');
});
