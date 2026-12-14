// Phase 8A-8C unit tests: execution map layout (1/4/12/>12/cycle/broken),
// 8B fixed-answer critical path (8s work, 11s total, 10s observed with 2s slot wait),
// 8B cost dedup & source separation, and 8C goal verification & required check enforcement.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const loadCore = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', file)).href);
const loadView = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', file)).href);
const loadAgent = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', file)).href);

test('8B fixed answer: A(2s) -> B(3s) & C(5s) -> D(1s) => work 8s (A->C->D), total 11s; +2s slot wait on C => observed 10s', async () => {
  const { executionPath, analyzeExecutionTiming } = await loadCore('execution-path.mjs');

  const baseNodes = [
    { id: 'A', title: 'A', dependsOn: [], attempt: 1, history: [{ attempt: 1, readyAt: 0, startedAt: 0, endedAt: 2000, status: 'done' }] },
    { id: 'B', title: 'B', dependsOn: ['A'], attempt: 1, history: [{ attempt: 1, readyAt: 2000, startedAt: 2000, endedAt: 5000, status: 'done' }] },
    { id: 'C', title: 'C', dependsOn: ['A'], attempt: 1, history: [{ attempt: 1, readyAt: 2000, startedAt: 2000, endedAt: 7000, status: 'done' }] },
    { id: 'D', title: 'D', dependsOn: ['B', 'C'], attempt: 1, history: [{ attempt: 1, readyAt: 7000, startedAt: 7000, endedAt: 8000, status: 'done' }] }
  ];

  const legacy = executionPath(baseNodes);
  assert.deepEqual(legacy, { ids: ['A', 'C', 'D'], ms: 8000 });

  const t1 = analyzeExecutionTiming(baseNodes, { planOrder: ['A', 'B', 'C', 'D'] });
  assert.deepEqual(t1.workPath.ids, ['A', 'C', 'D']);
  assert.equal(t1.workPath.ms, 8000);
  assert.equal(t1.totalWorkMs, 11000);
  assert.equal(t1.wallClockMs, 8000);
  assert.equal(t1.bottlenecks.length, 0);

  // Now C waits 2s for a parallel slot after A finishes (readyAt 2000 -> startedAt 4000 -> endedAt 9000), D runs 9000..10000
  const waitNodes = [
    baseNodes[0],
    baseNodes[1],
    {
      id: 'C', title: 'C', dependsOn: ['A'], attempt: 2,
      history: [
        { attempt: 1, readyAt: 2000, startedAt: 2000, endedAt: 3500, status: 'failed' }, // prior failed attempt
        { attempt: 2, readyAt: 2000, startedAt: 4000, endedAt: 9000, status: 'done' }
      ]
    },
    { id: 'D', title: 'D', dependsOn: ['B', 'C'], attempt: 1, history: [{ attempt: 1, readyAt: 9000, startedAt: 9000, endedAt: 10000, status: 'done' }] }
  ];
  const t2 = analyzeExecutionTiming(waitNodes, { planOrder: ['A', 'B', 'C', 'D'] });
  assert.equal(t2.workPath.ms, 8000, 'pure work path stays 8s');
  assert.equal(t2.observedPath.ms, 10000, 'observed path reflects 2s slot wait -> 10s');
  assert.equal(t2.wallClockMs, 10000);
  assert.equal(t2.priorFailedAttempts, 1);
  assert.equal(t2.bottlenecks.length, 1);
  assert.equal(t2.bottlenecks[0].nodeId, 'C');
  assert.equal(t2.bottlenecks[0].cause, 'slot-wait');
  assert.equal(t2.bottlenecks[0].waitMs, 2000);

  // Add an unfinished attempt and a tie path
  const tieAndInProgress = [
    { id: 'X', title: 'X', dependsOn: [], attempt: 1, history: [{ attempt: 1, startedAt: 0, endedAt: 3000 }] },
    { id: 'Y', title: 'Y', dependsOn: [], attempt: 1, history: [{ attempt: 1, startedAt: 0, endedAt: 3000 }] },
    { id: 'Z', title: 'Z', dependsOn: ['X'], attempt: 1, history: [{ attempt: 1, startedAt: 3000 }] } // missing endedAt
  ];
  const t3 = analyzeExecutionTiming(tieAndInProgress, { planOrder: ['X', 'Y', 'Z'] });
  assert.equal(t3.workPath.hasTie, true);
  assert.deepEqual(t3.workPath.ids, ['X', 'Z']); // planOrder breaks tie deterministically
  assert.equal(t3.inProgressCount, 1);
  assert.equal(t3.unknownCount, 1);
});

test('8B workflow-cost: deduplicates usageId, sums retries, isolates reused-origin and unknown', async () => {
  const { summarizeRunCost } = await loadCore('workflow-cost.mjs');
  const history = [
    { attempt: 1, usage: { usageId: 'u1', usd: 0.12, costSource: 'api-estimated' } },
    { attempt: 1, usage: { usageId: 'u1', usd: 0.12, costSource: 'api-estimated' } }, // duplicate ignored
    { attempt: 2, usage: { usageId: 'u2', usd: 0.25, costSource: 'billed' } },
    { attempt: 3, usage: { usageId: 'u3', usd: 0.50, costSource: 'reused-origin' } }, // must NOT add to knownUsd
    { attempt: 4, usage: { usd: null, costSource: 'unknown' } }
  ];
  const s = summarizeRunCost(history);
  assert.equal(s.duplicatesIgnored, 1);
  assert.ok(Math.abs(s.billedUsd - 0.25) < 1e-9);
  assert.ok(Math.abs(s.estimatedUsd - 0.12) < 1e-9);
  assert.ok(Math.abs(s.knownUsd - 0.37) < 1e-9, 'reused-origin cost must not be added to new run cost');
  assert.ok(Math.abs(s.reusedOriginUsd - 0.50) < 1e-9);
  assert.equal(s.unknown, 1);
  assert.equal(s.totalUsd, null, 'totalUsd is null when any attempt is unknown');
});

test('8A execution-map model: 1/4/12 nodes, >12 rejected without truncation, cycle & broken history safe', async () => {
  const { buildExecutionMapModel } = await loadView('execution-map.mjs');

  const mk = count => ({
    kind: 'dag',
    goal: '대형 한글 실행 지도 테스트',
    order: Array.from({ length: count }, (_, i) => `n${i + 1}`),
    nodes: Array.from({ length: count }, (_, i) => ({
      id: `n${i + 1}`,
      title: `매우 긴 한글 단계 이름 ${i + 1} · 검증 및 병합 확인`,
      status: i === 0 ? 'done' : 'pending',
      dependsOn: i === 0 ? [] : [`n${Math.max(1, Math.floor(i / 2))}`],
      attempt: 1,
      history: i === 0 ? [{ attempt: 1, startedAt: 1000, endedAt: 4000 }] : [{ attempt: 1 }] // broken/incomplete history
    }))
  });

  for (const count of [1, 4, 12]) {
    const m = buildExecutionMapModel(mk(count));
    assert.equal(m.ok, true);
    assert.equal(m.totalCount, count);
    assert.equal(m.cycleDetected, false);
  }

  // >12 nodes rejected before execution without silently truncating
  const over = buildExecutionMapModel(mk(13));
  assert.equal(over.ok, false);
  assert.match(over.error, /12개/);

  // Cycle input handled safely without infinite recursion
  const cyclic = buildExecutionMapModel({
    kind: 'dag',
    nodes: [
      { id: 'a', title: 'A', status: 'blocked', dependsOn: ['b'], attempt: 1, history: [] },
      { id: 'b', title: 'B', status: 'blocked', dependsOn: ['a'], attempt: 1, history: [] }
    ]
  });
  assert.equal(cyclic.ok, true);
  assert.equal(cyclic.cycleDetected, true);
});

test('8C goals & required checks: reject shell strings, enforce required profile, invalidate on SHA change, preserve legacy', async () => {
  const { normalizeGoals, evaluateRunGoals } = await loadCore('goal-verification.mjs');
  const { validatePlan, createDagRun, applyNodeEvent } = await loadCore('dag.mjs');
  const { nodeCheck } = await loadAgent('verify-result.mjs');

  // Arbitrary shell strings rejected
  const badShell = normalizeGoals([{ id: 'hack', type: 'shell', command: 'rm -rf /', required: true }]);
  assert.equal(badShell.ok, false);

  const badField = normalizeGoals([{ id: 'g1', type: 'profilePassed', profile: 'unit', command: 'npm test' }]);
  assert.equal(badField.ok, false);

  // Valid goals preserved through validatePlan -> createDagRun
  const plan = {
    goal: 'Goal test',
    goals: [
      { id: 'tests', type: 'profilePassed', profile: 'unit', required: true },
      { id: 'scope', type: 'withinWriteScope', required: true },
      { id: 'lint', type: 'profilePassed', profile: 'lint', required: false }
    ],
    nodes: [
      { id: 'a', title: 'A', instruction: 'do A', scope: { write: ['src/**'] }, verify: { profile: 'unit', required: true } }
    ]
  };
  const checked = validatePlan(plan, { profiles: ['unit', 'lint'] });
  assert.equal(checked.ok, true);
  assert.equal(checked.goals.length, 3);
  const run = createDagRun({ plan, ctx: { profiles: ['unit', 'lint'] } });
  // Cannot bypass verify.required via skip!
  assert.equal(applyNodeEvent(run, { nodeId: 'a', type: 'skip' }).ok, false);

  // Missing/deleted required profile -> blocked
  run.nodes[0].headSha = 'sha-1';
  run.nodes[0].verifyResult = { profile: 'unit', verdict: '통과', headSha: 'sha-1' };
  const deletedProfile = evaluateRunGoals(run, {
    headSha: 'sha-1',
    registeredProfiles: ['lint'], // 'unit' deleted!
    profileResults: { unit: { verdict: '통과', headSha: 'sha-1' }, lint: { verdict: '통과', headSha: 'sha-1' } }
  });
  assert.equal(deletedProfile.verdict, 'blocked');

  // SHA changed after verification -> invalidated (stale)
  const shaChanged = evaluateRunGoals(run, {
    headSha: 'sha-2',
    registeredProfiles: ['unit', 'lint'],
    profileResults: { unit: { verdict: '통과', headSha: 'sha-1' }, lint: { verdict: '실패', headSha: 'sha-2' } }
  });
  assert.equal(shaChanged.verdict, 'blocked');

  // nodeCheck detects stale SHA change (R03)
  assert.equal(nodeCheck({ id: 'a', headSha: 'sha-2', verify: { profile: 'unit', required: true }, verifyResult: { verdict: '통과', headSha: 'sha-1' } }).stale, true);

  // Optional check failed while all required goals match -> satisfied with optionalWarnings
  const optFail = evaluateRunGoals(run, {
    headSha: 'sha-1',
    registeredProfiles: ['unit', 'lint'],
    profileResults: { unit: { verdict: '통과', headSha: 'sha-1' }, lint: { verdict: '실패', headSha: 'sha-1' } }
  });
  assert.equal(optFail.verdict, 'satisfied');
  assert.equal(optFail.optionalWarnings.length, 1);
  assert.equal(optFail.autoMerge, false);
  assert.equal(optFail.autoRelease, false);

  // Scope violation -> failed + autoFixForbidden
  const scopeBad = evaluateRunGoals(run, {
    headSha: 'sha-1',
    registeredProfiles: ['unit', 'lint'],
    profileResults: { unit: { verdict: '통과', headSha: 'sha-1' } },
    scopeViolations: [{ nodeId: 'a', file: 'outside.txt' }]
  });
  assert.equal(scopeBad.verdict, 'failed');
  assert.equal(scopeBad.autoFixForbidden, true);

  // Manual review pending -> awaiting-review
  const reviewRun = { nodes: [], goals: [{ id: 'rev', type: 'manualReview', required: true }] };
  assert.equal(evaluateRunGoals(reviewRun).verdict, 'awaiting-review');
  assert.equal(evaluateRunGoals(reviewRun, { manualReviews: { rev: { approved: true } } }).verdict, 'satisfied');

  // Legacy plan with no goals -> legacy-complete
  const legacyEval = evaluateRunGoals({ nodes: [{ id: 'x', status: 'done' }] });
  assert.equal(legacyEval.verdict, 'legacy-complete');
  assert.equal(legacyEval.goalsConfigured, false);
});
