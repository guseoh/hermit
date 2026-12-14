// Phase 0B tests: common execution identity, ordered events, payload redaction,
// authoritative source protection, idempotent commands, legacy roundtrip, and future version read-only.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'runtime-contracts.mjs')).href);

test('0B execution identity: composite key required, bare terminalId rejected', async () => {
  const { makeExecutionKey, normalizeExecutionIdentity, sameExecution } = await load();
  assert.throws(() => normalizeExecutionIdentity({ terminalId: 'term-1' }), /projectKey/);
  assert.throws(() => normalizeExecutionIdentity({ projectKey: 'p1', runId: 'r1' }), /attemptId/);

  const a = { projectKey: 'proj/a', runId: 'run-1', nodeId: 'n1', attemptId: 'att-1', generation: 'gen-1' };
  const b = { projectKey: 'proj/a', runId: 'run-1', nodeId: 'n1', attemptId: 'att-1', generation: 'gen-1' };
  const c = { projectKey: 'proj/a', runId: 'run-1', nodeId: 'n1', attemptId: 'att-1', generation: 'gen-2' };
  assert.equal(makeExecutionKey(a), makeExecutionKey(b));
  assert.equal(sameExecution(a, b), true);
  assert.equal(sameExecution(a, c), false);
});

test('0B events: deterministic eventId on replay, secret/raw-output redaction, duplicate/out-of-order/cross-project rejected', async () => {
  const { normalizeEvent, createEventLedger } = await load();
  const execution = { projectKey: 'proj/a', runId: 'run-1', nodeId: 'n1', attemptId: 'att-1', generation: 'gen-1' };
  const raw = {
    kind: 'turn-start',
    occurredAt: 1700000000000,
    source: 'service',
    execution,
    revision: 1,
    payload: {
      summary: 'Running tests',
      rawTerminal: 'secret terminal dump',
      env: { SECRET: '1' },
      authToken: 'ghp_123456789012345678901234',
      prompt: 'private user prompt',
      note: 'token sk-abcdefghijklmnop1234 hidden'
    }
  };
  const ev1 = normalizeEvent(raw);
  const ev2 = normalizeEvent(raw);
  assert.equal(ev1.eventId, ev2.eventId, 'eventId must stay identical across replay');
  assert.equal('rawTerminal' in ev1.payload, false);
  assert.equal('env' in ev1.payload, false);
  assert.equal('authToken' in ev1.payload, false);
  assert.equal('prompt' in ev1.payload, false);
  assert.equal(ev1.payload.note, 'token [redacted] hidden');

  const ledger = createEventLedger({ projectKey: 'proj/a' });
  assert.equal(ledger.ingest(ev1).ok, true);
  assert.equal(ledger.ingest(ev2).reason, 'duplicate');

  // Out-of-order revision rejected
  const oldRev = normalizeEvent({ ...raw, revision: 0, kind: 'turn-init' });
  assert.equal(ledger.ingest(oldRev).reason, 'out-of-order');

  // Renderer observation at same revision cannot overwrite service verdict
  const screenEv = normalizeEvent({ ...raw, source: 'screen', kind: 'screen-idle' });
  assert.equal(ledger.ingest(screenEv).reason, 'lower-authority');

  // Cross-project event rejected
  const otherProj = normalizeEvent({
    ...raw,
    revision: 2,
    execution: { ...execution, projectKey: 'proj/b' }
  });
  assert.equal(ledger.ingest(otherProj).reason, 'project-mismatch');
});

test('0B command gate: idempotent commandId, revision conflict, stale generation', async () => {
  const { createCommandGate } = await load();
  const gate = createCommandGate();
  let calls = 0;

  const first = gate.execute(
    { commandId: 'cmd-1', action: 'approve', expectedRevision: 3, generation: 'gen-1', requestId: 'req-7' },
    { revision: 3, generation: 'gen-1', requestId: 'req-7' },
    () => ({ ok: true, applied: ++calls })
  );
  assert.equal(first.ok, true);
  assert.equal(calls, 1);

  // Replay returns prior result without re-running handler
  const replay = gate.execute(
    { commandId: 'cmd-1', action: 'approve', expectedRevision: 3, generation: 'gen-1', requestId: 'req-7' },
    { revision: 4, generation: 'gen-1', requestId: 'req-7' },
    () => ({ ok: true, applied: ++calls })
  );
  assert.equal(replay.deduplicated, true);
  assert.equal(replay.applied, 1);
  assert.equal(calls, 1);

  // Revision conflict
  const conflict = gate.execute(
    { commandId: 'cmd-2', action: 'approve', expectedRevision: 3, generation: 'gen-1' },
    { revision: 5, generation: 'gen-1' },
    () => ({ ok: true })
  );
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'revision-conflict');
  assert.equal(conflict.latestRevision, 5);

  // Stale generation
  const stale = gate.execute(
    { commandId: 'cmd-3', action: 'approve', expectedRevision: 5, generation: 'gen-old' },
    { revision: 5, generation: 'gen-new' },
    () => ({ ok: true })
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale-generation');
});

test('0B versioned state: legacy v1 read->save->reopen keeps missing values as unknown; future version is read-only', async () => {
  const { readVersionedState, serializeVersionedState, CONTRACT_SCHEMA_VERSION } = await load();
  const legacyV1 = {
    version: 1,
    sessions: {
      's-legacy': { lifecycle: 'running', displayTitle: 'Legacy task' }
    },
    runs: {
      'r-legacy': { id: 'r-legacy', status: 'done' }
    }
  };
  const loaded = readVersionedState(legacyV1);
  assert.equal(loaded.readOnly, false);
  assert.equal(loaded.migratedFrom, 1);
  assert.equal(loaded.version, CONTRACT_SCHEMA_VERSION);
  assert.equal(loaded.sessions['s-legacy'].activity, 'unknown');
  assert.equal(loaded.sessions['s-legacy'].attention, 'unknown');
  assert.equal(loaded.sessions['s-legacy'].currentModel.source, 'unknown');
  assert.equal(loaded.runs['r-legacy'].outcome.verifyVerdict, 'unknown');
  assert.equal(loaded.runs['r-legacy'].outcome.costSource, 'unknown');

  // Save and reopen roundtrip
  const saved = serializeVersionedState(loaded);
  const reopened = readVersionedState(JSON.parse(saved));
  assert.equal(reopened.migratedFrom, null);
  assert.deepEqual(reopened.sessions['s-legacy'], loaded.sessions['s-legacy']);

  // Unknown future version is read-only and refuses overwrite
  const future = readVersionedState({ version: 99, sessions: {}, runs: {} });
  assert.equal(future.readOnly, true);
  assert.equal(future.unknownVersion, true);
  assert.throws(() => serializeVersionedState(future), /read-only/);
});
