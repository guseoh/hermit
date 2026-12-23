// Phases 9A-9D: Headless service workflow scheduler (DAG + step-pipeline adapters).
// Reuses renderer/core/dag.mjs directly (zero logic duplication) with injected adapters for
// clock, idGen, policy, capacity, git, launcher, verifier, store, and notifier.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');

let dagModulePromise = null;
function loadDagCore() {
  if (!dagModulePromise) {
    const file = path.join(__dirname, '..', '..', 'renderer', 'core', 'dag.mjs');
    dagModulePromise = import(pathToFileURL(file).href);
  }
  return dagModulePromise;
}

// 에이전트가 맡은 일이 끝났는지는 창의 두 엔진과 같은 함수로 판정한다.
let stepEndPromise = null;
function loadStepEnd() {
  stepEndPromise ??= import(pathToFileURL(path.join(__dirname, '..', '..', 'renderer', 'core', 'step-end.mjs')).href);
  return stepEndPromise;
}
// 실행기가 던진 오류도 실패 결과다(실행이 '진행 중'에 머물지 않는다).
/** @param {() => any} call @returns {Promise<any>} */
const launched = call => Promise.resolve().then(call).catch(error => ({ ok: false, error: String(error?.message || error) }));

const ACTIVE_NODE = new Set(['running', 'verifying']);
const FINISHED_RUN = new Set(['completed', 'failed', 'aborted']);

function normProject(p) {
  return String(p ?? '').trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function createWorkflowEngine({
  epoch = randomUUID(),
  store = null,
  git = null,
  launcher = null,
  verifier = null,
  policy = null,
  notifier = null,
  now = Date.now,
  idGen = randomUUID,
  maxEventBuffer = 1024
} = {}) {
  const runs = new Map();           // runId -> run state (service-owned single writer)
  const commandCache = new Map();   // commandId -> cached response
  const subscribers = new Set();    // fn(event)
  const eventLog = [];              // [{ seq, epoch, runId, kind, revision, data }]
  const notifiedOnce = new Set();   // dedup tray notifications per run+request
  const inflightWrites = new Set();
  let seq = 0;
  let acceptNewStarts = true;
  let guiConnected = false;

  function emit(runId, kind, data = {}) {
    const run = runs.get(runId);
    const ev = {
      seq: ++seq,
      epoch,
      runId,
      kind,
      revision: run?.revision ?? 0,
      at: now(),
      data
    };
    eventLog.push(ev);
    if (eventLog.length > maxEventBuffer) eventLog.shift();
    for (const sub of subscribers) {
      try { sub(ev); } catch {}
    }
    return ev;
  }

  function notifyTrayOnce(dedupKey, payload) {
    if (notifiedOnce.has(dedupKey)) return false;
    notifiedOnce.add(dedupKey);
    notifier?.notify?.(payload);
    return true;
  }

  async function persistRun(run) {
    if (!store?.save) return true;
    inflightWrites.add(run.id);
    try {
      await store.save(run);
      run.saveError = null;
      return true;
    } catch (error) {
      run.saveError = String(error?.message || error || 'save-failed');
      run.haltedOnSaveError = true;
      emit(run.id, 'workflow-save-error', { error: run.saveError });
      notifyTrayOnce(`save-err:${run.id}:${run.revision}`, {
        kind: 'error',
        runId: run.id,
        title: '실행 상태 저장 실패',
        body: '다음 단계를 멈추었습니다: ' + run.saveError
      });
      return false;
    } finally {
      inflightWrites.delete(run.id);
    }
  }

  function checkCommandGuard(run, cmd) {
    if (cmd.commandId && commandCache.has(cmd.commandId)) {
      return { cached: { ...commandCache.get(cmd.commandId), deduplicated: true } };
    }
    if (!run) return { error: { ok: false, code: 'unknown-target' } };
    if (run.owner && run.owner !== 'service') {
      return { error: { ok: false, code: 'not-owner', owner: run.owner } };
    }
    if (cmd.projectKey && run.projectKey && normProject(cmd.projectKey) !== normProject(run.projectKey)) {
      return { error: { ok: false, code: 'out-of-scope' } };
    }
    if (cmd.generation && run.generation && cmd.generation !== run.generation) {
      return { error: { ok: false, code: 'stale-target', currentGeneration: run.generation } };
    }
    if (Number.isInteger(cmd.expectedRevision) && cmd.expectedRevision !== run.revision) {
      return { error: { ok: false, code: 'revision-conflict', latestRevision: run.revision } };
    }
    return { ok: true };
  }

  function cacheResult(commandId, result) {
    if (!commandId) return result;
    commandCache.set(commandId, result);
    if (commandCache.size > 1024) commandCache.delete(commandCache.keys().next().value);
    return result;
  }

  // Phase 9A: Pure dry-run equivalence replay (returns planned command list, ZERO side effects!)
  async function replayDryRun(initialRun, events = []) {
    const dag = await loadDagCore();
    const run = structuredClone(initialRun);
    const commands = [];
    const initialStart = dag.nextRunnable(run);
    for (const nodeId of initialStart) {
      const res = dag.applyNodeEvent(run, { nodeId, type: 'start', at: run.createdAt });
      if (res.ok) commands.push(...res.actions.map(a => ({ nodeId, attempt: res.attempt, action: a })));
    }
    for (const ev of events) {
      if (ev.type === 'rerun') {
        const rr = dag.rerunNode(run, ev.nodeId, { withDependents: Boolean(ev.withDependents) });
        if (rr.ok) {
          commands.push({ nodeId: ev.nodeId, action: 'rerun' });
          for (const nextId of dag.nextRunnable(run)) {
            const s = dag.applyNodeEvent(run, { nodeId: nextId, type: 'start', at: ev.at ?? now() });
            if (s.ok) commands.push(...s.actions.map(a => ({ nodeId: nextId, attempt: s.attempt, action: a })));
          }
        }
        continue;
      }
      if (ev.type === 'repair') {
        const rep = dag.addRepair(run, ev.nodeId, ev.instruction || 'fix');
        if (rep.ok) commands.push({ nodeId: rep.node.id, action: 'add-repair' });
        continue;
      }
      const res = dag.applyNodeEvent(run, ev);
      if (res.ok) {
        for (const a of res.actions) {
          if (a === 'schedule') {
            for (const nextId of dag.nextRunnable(run)) {
              const s = dag.applyNodeEvent(run, { nodeId: nextId, type: 'start', at: ev.at ?? now() });
              if (s.ok) commands.push(...s.actions.map(act => ({ nodeId: nextId, attempt: s.attempt, action: act })));
            }
          } else {
            commands.push({ nodeId: ev.nodeId, attempt: res.attempt, action: a });
          }
        }
      }
    }
    return { run, commands };
  }

  // Step-pipeline adapter (preserves run.steps[] schema)
  async function advanceStepPipeline(run) {
    if (!run || !Array.isArray(run.steps) || FINISHED_RUN.has(run.status) || run.paused || run.haltedOnSaveError) {
      return { advanced: 0 };
    }
    if (policy?.isRevoked?.(run)) {
      run.status = 'blocked';
      run.blockedReason = 'permission-revoked';
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-blocked', { reason: 'permission-revoked' });
      return { advanced: 0, reason: 'permission-revoked' };
    }
    const idx = Number.isInteger(run.currentIndex) ? run.currentIndex : 0;
    const step = run.steps[idx];
    if (!step) {
      run.status = 'completed';
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-completed', {});
      return { advanced: 0 };
    }
    if (step.status === 'running') return { advanced: 0 };
    if (step.requiresGui && !guiConnected) {
      run.status = 'blocked';
      run.blockedReason = 'gui-required';
      step.status = 'blocked';
      run.revision += 1;
      await persistRun(run);
      notifyTrayOnce(`gui:${run.id}:${idx}`, { kind: 'approval', runId: run.id, title: 'GUI 확인 필요', body: step.title || '단계 승인 대기' });
      emit(run.id, 'workflow-waiting', { stepIndex: idx, reason: 'gui-required' });
      return { advanced: 0, reason: 'gui-required' };
    }
    if (step.gate && !step.gateApproved) {
      run.status = 'awaiting_gate';
      step.status = 'blocked';
      run.revision += 1;
      await persistRun(run);
      notifyTrayOnce(`gate:${run.id}:${idx}`, { kind: 'approval', runId: run.id, title: '단계 승인 필요', body: step.title || '다음 단계 진행 승인' });
      emit(run.id, 'workflow-waiting', { stepIndex: idx, reason: 'gate' });
      return { advanced: 0, reason: 'gate' };
    }
    // Persist intent BEFORE side effects
    step.attempt = (step.attempt || 0) + 1;
    run.pendingIntent = { kind: 'step-launch', stepIndex: idx, attempt: step.attempt, at: now() };
    step.status = 'running';
    run.status = 'running';
    run.revision += 1;
    if (!(await persistRun(run))) return { advanced: 0, reason: 'save-failed' };

    const res = launcher?.launchStep ? await launched(() => launcher.launchStep(run, step)) : { ok: true };
    const outcome = (await loadStepEnd()).agentOutcome({ kind: 'result', result: res });
    if (run.status === 'aborted') {
      run.lateResults = [...(run.lateResults || []), { stepIndex: idx, attempt: step.attempt, result: res, at: now() }].slice(-20);
      run.pendingIntent = null;
      await persistRun(run);
      return { advanced: 0, reason: 'aborted' };
    }
    run.pendingIntent = null;
    if (!outcome.ok) {
      step.status = 'failed';
      step.error = outcome.error;
      run.status = 'failed';
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-step-failed', { stepIndex: idx, error: step.error });
      return { advanced: 1 };
    }
    step.status = 'completed';
    run.currentIndex = idx + 1;
    run.revision += 1;
    if (!(await persistRun(run))) return { advanced: 1, reason: 'save-failed' };
    emit(run.id, 'workflow-step-done', { stepIndex: idx });
    const next = await advanceStepPipeline(run);
    return { advanced: 1 + next.advanced };
  }

  // Headless DAG scheduling loop (prepare -> launch -> observe -> verify -> schedule next)
  async function scheduleDag(run) {
    if (!run || run.kind !== 'dag' || FINISHED_RUN.has(run.status) || run.paused || run.haltedOnSaveError) {
      return { started: [] };
    }
    if (policy?.isRevoked?.(run)) {
      run.status = 'blocked';
      run.blockedReason = 'permission-revoked';
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-blocked', { reason: 'permission-revoked' });
      return { started: [], reason: 'permission-revoked' };
    }
    if (policy?.isQuotaBlocked?.(run)) {
      run.status = 'blocked';
      run.blockedReason = 'quota-stale-or-exceeded';
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-blocked', { reason: 'quota-stale-or-exceeded' });
      return { started: [], reason: 'quota-stale-or-exceeded' };
    }

    const dag = await loadDagCore();
    const runnable = dag.nextRunnable(run);

    // Notify once for any gated/waiting nodes
    for (const n of run.nodes) {
      if (n.status === 'blocked' && n.blockedReason === 'gate') {
        notifyTrayOnce(`gate:${run.id}:${n.id}:${n.attempt + 1}`, {
          kind: 'approval',
          runId: run.id,
          nodeId: n.id,
          title: '노드 승인 대기',
          body: `${n.title || n.id} 단계 진행 승인이 필요합니다.`
        });
      }
    }

    const started = [];
    for (const nodeId of runnable) {
      const node = run.nodes.find(n => n.id === nodeId);
      if (!node) continue;
      if (node.requiresGui && !guiConnected) {
        node.status = 'blocked';
        node.blockedReason = 'gui-required';
        run.revision += 1;
        await persistRun(run);
        notifyTrayOnce(`gui:${run.id}:${node.id}`, { kind: 'approval', runId: run.id, nodeId: node.id, title: 'GUI 필요', body: `${node.title} 실행에 창이 필요합니다.` });
        continue;
      }

      const startRes = dag.applyNodeEvent(run, { nodeId, type: 'start', at: now() });
      if (!startRes.ok) continue;

      // Persist intent BEFORE side effects!
      run.pendingIntent = { kind: 'dag-node', nodeId, attempt: startRes.attempt, phase: 'prepare', at: now() };
      run.revision += 1;
      if (!(await persistRun(run))) break;
      started.push({ nodeId, attempt: startRes.attempt });
      emit(run.id, 'workflow-node-started', { nodeId, attempt: startRes.attempt });

      // Execute node asynchronously or inline via injected adapters
      await executeDagNode(run, nodeId, startRes.attempt);
      if (run.haltedOnSaveError || run.status === 'aborted' || run.paused) break;
    }

    if (run.status === 'integrating' && git?.integrate && !run.haltedOnSaveError && !run.paused) {
      run.pendingIntent = { kind: 'dag-integrate', at: now() };
      run.revision += 1;
      if (await persistRun(run)) {
        const intRes = await git.integrate(run);
        if (run.status !== 'aborted') {
          run.pendingIntent = null;
          run.integration = intRes;
          run.status = intRes?.ok === false ? 'failed' : 'completed';
          run.revision += 1;
          await persistRun(run);
          emit(run.id, run.status === 'completed' ? 'workflow-completed' : 'workflow-failed', { integration: intRes });
        }
      }
    }
    return { started };
  }

  async function executeDagNode(run, nodeId, attempt) {
    const dag = await loadDagCore();
    const recordLate = (kind, detail) => {
      const node = run.nodes.find(n => n.id === nodeId);
      if (!node) return;
      node.lateResults = [...(node.lateResults || []), { attempt, kind, detail, at: now() }].slice(-10);
    };

    // 1. Prepare worktree
    const prep = git?.prepare ? await git.prepare(run, nodeId, attempt) : { ok: true, branch: `agent/${nodeId}`, worktreePath: run.cwd, startSha: run.baseSha };
    if (run.status === 'aborted') { recordLate('prepared', prep); return; }
    const prepEv = dag.applyNodeEvent(run, { nodeId, attempt, type: 'prepared', at: now(), ...prep });
    if (!prepEv.ok) { recordLate('prepared', prep); return; }
    run.pendingIntent = { kind: 'dag-node', nodeId, attempt, phase: 'launch', at: now() };
    run.revision += 1;
    if (!(await persistRun(run))) return;
    if (!prepEv.actions.includes('launch:' + nodeId)) return;

    // 2. Launch agent / work
    const launchRes = launcher?.launchNode ? await launched(() => launcher.launchNode(run, nodeId, attempt, prep)) : { ok: true, taskId: `task-${nodeId}-${attempt}` };
    if (run.status === 'aborted') { recordLate('launched', launchRes); return; }
    if (launchRes?.taskId) dag.applyNodeEvent(run, { nodeId, attempt, type: 'launched', taskId: launchRes.taskId, at: now() });
    const { agentOutcome, nodeEndEvent } = await loadStepEnd();
    const outcome = agentOutcome({ kind: 'result', result: launchRes });
    if (!outcome.ok) {
      dag.applyNodeEvent(run, { ...nodeEndEvent(outcome, { id: nodeId, attempt }), at: now() });
      run.pendingIntent = null;
      run.revision += 1;
      await persistRun(run);
      emit(run.id, 'workflow-node-failed', { nodeId, attempt, error: outcome.error });
      return;
    }

    // Wait for completion if launcher returns async result or signals immediate done
    dag.applyNodeEvent(run, { ...nodeEndEvent(outcome, { id: nodeId, attempt }), at: now() });
    run.pendingIntent = { kind: 'dag-node', nodeId, attempt, phase: 'check', at: now() };
    run.revision += 1;
    if (!(await persistRun(run))) return;

    // 3. Check git changes & write scope
    const chk = git?.check ? await git.check(run, nodeId, attempt) : { headSha: launchRes?.headSha || `sha-${nodeId}-${attempt}`, changed: [], dirty: false, violations: [] };
    if (run.status === 'aborted') { recordLate('checked', chk); return; }
    const chkEv = dag.applyNodeEvent(run, { nodeId, attempt, type: 'checked', at: now(), ...chk });
    run.revision += 1;
    if (!(await persistRun(run))) return;

    // 4. Verify if required/configured
    if (chkEv.actions.includes('verify:' + nodeId)) {
      const node = run.nodes.find(n => n.id === nodeId);
      run.pendingIntent = { kind: 'dag-node', nodeId, attempt, phase: 'verify', at: now() };
      run.revision += 1;
      if (!(await persistRun(run))) return;
      const ver = verifier?.verify ? await verifier.verify(run, node, attempt) : { verdict: '통과', headSha: chk.headSha };
      if (run.status === 'aborted') { recordLate('verify', ver); return; }
      dag.applyNodeEvent(run, { nodeId, attempt, type: 'verify-result', at: now(), profile: node.verify?.profile, headSha: chk.headSha, ...ver });
    }

    run.pendingIntent = null;
    run.revision += 1;
    if (!(await persistRun(run))) return;
    emit(run.id, 'workflow-node-settled', { nodeId, attempt, status: run.nodes.find(n => n.id === nodeId)?.status });

    // Schedule next ready nodes
    await scheduleDag(run);
  }

  // Public commands
  async function startWorkflow(cmd = {}) {
    if (cmd.commandId && commandCache.has(cmd.commandId)) {
      return { ...commandCache.get(cmd.commandId), deduplicated: true };
    }
    if (!acceptNewStarts) {
      return { ok: false, code: 'rollback-draining', message: '롤백 진행 중이라 새 실행을 시작할 수 없습니다.' };
    }
    let run;
    if (cmd.run && Array.isArray(cmd.run.steps)) {
      run = structuredClone(cmd.run);
      run.id = run.id || `pipe-${now()}-${idGen().slice(0, 6)}`;
      run.owner = 'service';
      run.generation = idGen();
      run.revision = Number.isInteger(run.revision) ? run.revision + 1 : 1;
      run.projectKey = normProject(cmd.projectKey || run.cwd);
      run.paused = false;
      run.status = 'running';
    } else {
      const dag = await loadDagCore();
      run = dag.createDagRun({
        plan: cmd.plan,
        cwd: cmd.cwd || cmd.projectKey || '',
        baseSha: cmd.baseSha || '',
        baseBranch: cmd.baseBranch || 'main',
        maxParallel: cmd.maxParallel,
        autoAdvance: cmd.autoAdvance,
        integrate: cmd.integrate,
        ctx: cmd.ctx || {},
        now: now()
      });
      run.owner = 'service';
      run.generation = idGen();
      run.revision = 1;
      run.projectKey = normProject(cmd.projectKey || run.cwd);
      run.paused = false;
    }
    runs.set(run.id, run);
    if (!(await persistRun(run))) {
      return cacheResult(cmd.commandId, { ok: false, code: 'save-failed', runId: run.id, error: run.saveError });
    }
    emit(run.id, 'workflow-started', { owner: 'service', generation: run.generation });

    if (run.kind === 'dag') await scheduleDag(run);
    else await advanceStepPipeline(run);

    return cacheResult(cmd.commandId, { ok: true, runId: run.id, generation: run.generation, revision: run.revision, status: run.status });
  }

  async function pauseWorkflow(cmd = {}) {
    const run = runs.get(cmd.runId);
    const guard = checkCommandGuard(run, cmd);
    if (guard.cached) return guard.cached;
    if (guard.error) return guard.error;
    run.paused = true;
    run.revision += 1;
    await persistRun(run);
    emit(run.id, 'workflow-paused', {});
    return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, paused: true });
  }

  async function resumeWorkflow(cmd = {}) {
    const run = runs.get(cmd.runId);
    const guard = checkCommandGuard(run, cmd);
    if (guard.cached) return guard.cached;
    if (guard.error) return guard.error;
    run.paused = false;
    run.haltedOnSaveError = false;
    run.revision += 1;
    await persistRun(run);
    emit(run.id, 'workflow-resumed', {});
    if (run.kind === 'dag') await scheduleDag(run);
    else await advanceStepPipeline(run);
    return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, status: run.status });
  }

  async function approveWorkflow(cmd = {}) {
    const run = runs.get(cmd.runId);
    const guard = checkCommandGuard(run, cmd);
    if (guard.cached) return guard.cached;
    if (guard.error) return guard.error;
    if (run.kind === 'dag') {
      const dag = await loadDagCore();
      const res = dag.applyNodeEvent(run, { nodeId: cmd.nodeId, type: 'approve-gate', attemptId: cmd.attemptId, at: now() });
      if (!res.ok) return { ok: false, code: 'not-ready' };
      run.revision += 1;
      await persistRun(run);
      await scheduleDag(run);
      return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, status: run.status });
    }
    const step = run.steps?.[cmd.stepIndex ?? run.currentIndex];
    if (!step) return { ok: false, code: 'unknown-target' };
    step.gateApproved = true;
    step.status = 'pending';
    run.status = 'running';
    run.revision += 1;
    await persistRun(run);
    await advanceStepPipeline(run);
    return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, status: run.status });
  }

  async function retryWorkflow(cmd = {}) {
    const run = runs.get(cmd.runId);
    const guard = checkCommandGuard(run, cmd);
    if (guard.cached) return guard.cached;
    if (guard.error) return guard.error;
    if (run.kind !== 'dag') return { ok: false, code: 'unsupported' };
    const dag = await loadDagCore();
    const res = dag.rerunNode(run, cmd.nodeId, { withDependents: Boolean(cmd.withDependents) });
    if (!res.ok) return { ok: false, code: res.needsConfirm ? 'needs-confirm' : 'not-ready', ...res };
    run.revision += 1;
    await persistRun(run);
    await scheduleDag(run);
    return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, status: run.status });
  }

  async function cancelWorkflow(cmd = {}) {
    const run = runs.get(cmd.runId);
    const guard = checkCommandGuard(run, cmd);
    if (guard.cached) return guard.cached;
    if (guard.error) return guard.error;
    run.status = 'aborted';
    run.paused = false;
    run.pendingIntent = null;
    if (run.kind === 'dag') {
      for (const n of run.nodes) {
        if (ACTIVE_NODE.has(n.status) || n.status === 'ready') {
          try { await launcher?.cancelNode?.(run, n.id, n.attempt); } catch {}
          n.status = 'failed';
          n.error = '취소됨';
        }
      }
    } else if (Array.isArray(run.steps)) {
      for (const s of run.steps) {
        if (s.status === 'running') {
          try { await launcher?.cancelStep?.(run, s); } catch {}
          s.status = 'aborted';
        }
      }
    }
    run.revision += 1;
    await persistRun(run);
    emit(run.id, 'workflow-cancelled', {});
    return cacheResult(cmd.commandId, { ok: true, runId: run.id, revision: run.revision, status: 'aborted' });
  }

  // Phase 9C: Reconcile saved runs after service restart / crash (ZERO automatic re-executions on uncertain state!)
  async function reconcileAfterRestart(savedRuns = [], probes = {}) {
    const reports = [];
    for (const raw of savedRuns) {
      const run = structuredClone(raw);
      if (FINISHED_RUN.has(run.status)) {
        runs.set(run.id, run);
        reports.push({ runId: run.id, action: 'kept-finished', autoRelaunched: 0 });
        continue;
      }
      if (run.pendingIntent) {
        const intent = run.pendingIntent;
        const gitHead = probes.gitHead ? await probes.gitHead(run, intent) : null;
        const jobAlive = probes.isJobAlive ? await probes.isJobAlive(run, intent) : false;
        if (intent.kind === 'dag-integrate' && gitHead && run.baseSha && gitHead !== run.baseSha && probes.integrationVerified?.(run, gitHead)) {
          run.status = 'completed';
          run.pendingIntent = null;
          run.integration = { ok: true, headSha: gitHead, recovered: true };
          reports.push({ runId: run.id, action: 'verified-integrated', autoRelaunched: 0 });
        } else if (jobAlive) {
          // Live external process found -> reattach without relaunching
          reports.push({ runId: run.id, action: 'reattached-live', autoRelaunched: 0 });
        } else {
          // Uncertain outcome -> mark manual recovery, NEVER auto-relaunch!
          run.status = 'blocked';
          run.blockedReason = 'uncertain-after-restart';
          run.recoveryRequired = true;
          if (intent.nodeId && Array.isArray(run.nodes)) {
            const node = run.nodes.find(n => n.id === intent.nodeId);
            if (node && ACTIVE_NODE.has(node.status)) {
              node.status = 'blocked';
              node.blockedReason = 'uncertain-after-restart';
            }
          }
          run.pendingIntent = null;
          reports.push({ runId: run.id, action: 'manual-recovery-required', autoRelaunched: 0 });
        }
        run.revision = (run.revision || 0) + 1;
        await persistRun(run);
      }
      runs.set(run.id, run);
    }
    return reports;
  }

  // Phase 9B: Snapshot + buffered subscription with epoch/gap full resync and non-destructive chat replay
  function snapshot({ afterSeq = null, clientEpoch = null, projectKey = null } = {}) {
    const needsResync = Boolean(
      (clientEpoch && clientEpoch !== epoch) ||
      (Number.isInteger(afterSeq) && eventLog.length > 0 && afterSeq < eventLog[0].seq - 1)
    );
    const list = [...runs.values()]
      .filter(r => !projectKey || normProject(r.projectKey || r.cwd) === normProject(projectKey))
      .map(r => structuredClone(r));
    const events = (!needsResync && Number.isInteger(afterSeq))
      ? eventLog.filter(e => e.seq > afterSeq)
      : [];
    return {
      epoch,
      snapshotSeq: seq,
      needsResync,
      preserveLiveChat: true, // Empty replay MUST NEVER clear live chat!
      runs: list,
      events
    };
  }

  // Phase 9D: Explicit ownership transfer (GUI -> Service) and safe rollback (Service -> Legacy GUI)
  async function transferToService(legacyRun, { lockAcquired = true } = {}) {
    if (!lockAcquired) return { ok: false, code: 'lock-required' };
    if (!legacyRun || !legacyRun.id) return { ok: false, code: 'invalid' };
    const existing = runs.get(legacyRun.id);
    if (existing && existing.owner === 'service') {
      return { ok: false, code: 'already-owned', generation: existing.generation };
    }
    const copy = structuredClone(legacyRun);
    copy.owner = 'service';
    copy.generation = idGen();
    copy.revision = (copy.revision || 0) + 1;
    copy.projectKey = normProject(copy.projectKey || copy.cwd);
    copy.transferredAt = now();
    runs.set(copy.id, copy);
    if (!(await persistRun(copy))) return { ok: false, code: 'save-failed' };
    emit(copy.id, 'workflow-ownership-transferred', { owner: 'service', generation: copy.generation });
    return { ok: true, runId: copy.id, owner: 'service', generation: copy.generation, revision: copy.revision };
  }

  async function rollbackToLegacy({ backupVerified = false } = {}) {
    acceptNewStarts = false;
    if (!backupVerified) {
      return { ok: false, code: 'backup-unverified', message: '복구 가능한 백업 확인 전에는 롤백할 수 없습니다.' };
    }
    const active = [...runs.values()].filter(r => !FINISHED_RUN.has(r.status) && !r.paused && r.status !== 'blocked');
    if (active.length > 0) {
      return { ok: false, code: 'active-runs-remaining', activeRunIds: active.map(r => r.id) };
    }
    const handedBack = [];
    const readOnlyRuns = [];
    for (const run of runs.values()) {
      const compatible = (run.version ?? 3) <= 3 && !run.recoveryRequired;
      if (compatible) {
        run.owner = 'gui';
        run.revision = (run.revision || 0) + 1;
        await persistRun(run);
        handedBack.push(run.id);
      } else {
        run.readOnly = true;
        readOnlyRuns.push(run.id);
      }
    }
    // Never delete or reset user changes or worktrees!
    return { ok: true, handedBack, readOnlyRuns, worktreesDeleted: 0, userChangesReset: false };
  }

  function hasActive() {
    if (inflightWrites.size > 0) return true;
    for (const r of runs.values()) {
      if (!FINISHED_RUN.has(r.status) && !r.paused && r.status !== 'blocked') return true;
    }
    return false;
  }

  function canQuitOrUpdate() {
    const activeIds = [...runs.values()]
      .filter(r => !FINISHED_RUN.has(r.status) && !r.paused && r.status !== 'blocked')
      .map(r => r.id);
    const saving = inflightWrites.size > 0;
    return {
      allowed: activeIds.length === 0 && !saving,
      activeRunIds: activeIds,
      saving
    };
  }

  return {
    epoch,
    setGuiConnected: v => { guiConnected = Boolean(v); },
    isGuiConnected: () => guiConnected,
    subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); },
    getRun: id => runs.get(id) ?? null,
    snapshot,
    replayDryRun,
    startWorkflow,
    pauseWorkflow,
    resumeWorkflow,
    approveWorkflow,
    retryWorkflow,
    cancelWorkflow,
    reconcileAfterRestart,
    transferToService,
    rollbackToLegacy,
    hasActive,
    canQuitOrUpdate
  };
}

module.exports = { createWorkflowEngine };
