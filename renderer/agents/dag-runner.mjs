import { claim, restoreCommands, externalWrite, actionCommand, reconcileMerge } from './run-command.mjs';
import {bindAttempt,captureAttempt} from '../core/workflow-cost.mjs';
// U5-D: DAG 실행기(window.hermitDag).
// 결정은 renderer/core/dag.mjs가 하고, 여기서는 그 동작(prepare·launch·check·verify·report·schedule)을
// main/dag-git.cjs IPC, 터미널 작업 세션(createPipelineTaskSession), 실행 프로필 검증으로 옮긴다.
// 단계형 파이프라인(orchestrator.mjs)과 기록·화면을 섞지 않는다: 그쪽 getRuns()·runForTask()는 run.steps를 가정한다.
import {
  createDagRun, nextRunnable, onceOf, setPaused, applyNodeEvent, rerunNode, dependencyBranches, integrationBranches, dagProgress,
  normalizeNode, NODE_STATUSES, BLOCKED_REASONS, MAX_PARALLEL, addCliNode, addRepair
} from '../core/dag.mjs';
import { createAutoRepairState, normalizeRepairLimit, repairAfterFailure, repairStopText } from '../core/auto-repair.mjs';
import { blockedInfo } from '../core/blocked-reasons.mjs';
import { canDismiss, pruneDismissed, runDismissKey } from '../core/run-attention.mjs';
import { outOfScope } from '../core/scope-glob.mjs';
import { goalsAllowMerge, goalsOf, normalizeGoalEvidence, normalizeGoals } from '../core/goal-verification.mjs';
import { attemptId } from '../core/ids.mjs';
import { agentOutcome, nodeEndEvent } from '../core/step-end.mjs';
import { buildContract, formatContract, contractRequest } from './handoff-contract.mjs';
import { commands, ownerOf } from '../core/run-contract.mjs';
import { resolveAssignment, assignmentLabel, blockedLabel, loadPolicy, noteExhaustedModel } from '../core/agent-policy.mjs';
import { providerRemainingPercent } from './quota-watch.mjs';
import { isValidPrUrl, defaultRunPrDraft } from '../core/issue-rules.mjs';
import { noteLateResult, normalizeLateResults } from './verify-result.mjs';
import { CHECK_REASONS, countText } from '../core/check-report.mjs';

const FINISHED_RUN = ['completed', 'failed', 'aborted'];
const RUN_STATUSES = ['running', 'blocked', 'integrating', 'completed', 'failed', 'aborted', 'interrupted'];
const shaPattern = /^[0-9a-f]{40,64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value, max) => String(value ?? '').slice(0, max);
const tail = (value, max) => { const s = String(value ?? ''); return s.length > max ? '…' + s.slice(-max) : s; };

// 노드 터미널의 첫 프롬프트. deps: [{ node, receipt }] (앞 노드와 그 마지막 결과).
export function buildNodePrompt(run, node, deps = []) {
  const index = (run.order ?? []).indexOf(node.id);
  const scope = node.scope?.write ?? [];
  const reads = node.role === 'review' && !scope.length; // 고치지 않는 리뷰. 바꾼 파일이 있으면 범위 밖으로 막힌다
  const depParts = deps.filter(dep => dep?.node).map(({ node: dep, receipt }) => {
    const fields = receipt?.contract?.fields;
    const body = fields && Object.keys(fields).length ? formatContract(fields, { heading: '####', limit: 1500 })
      : receipt?.contract?.summary ? tail(receipt.contract.summary, 1500) : '(결과 요약 없음)';
    return `### ${dep.title} (${dep.id})\n${body}`;
  });
  return [
    `[DAG 실행 · 노드 ${index + 1}/${run.nodes.length}: ${node.title}] (${node.role})`,
    `작업 폴더: 이 노드 전용 worktree${node.worktreePath ? ` (${node.worktreePath})` : ''}${node.branch ? ` · 브랜치 ${node.branch}` : ''}`,
    run.goal && `## 전체 목표\n${run.goal.slice(0, 2000)}`,
    `## 이번 노드 지시\n${node.instruction}`,
    node.kind === 'cli' && '이 노드는 리드가 CLI로 더한 임시 노드입니다. 다른 노드의 일과 겹치지 않게 지시한 일만 하세요.',
    scope.length
      ? `## 쓰기 범위\n이 범위 안의 파일만 고치세요. 밖의 파일을 바꾸면 사용자가 다시 확인해야 합니다.\n${scope.map(glob => '- ' + glob).join('\n')}`
      : reads ? '## 쓰기 범위\n읽기만 하세요. 파일을 바꾸면 사용자가 다시 확인해야 합니다.'
      : '## 쓰기 범위\n제한이 없습니다. 이 노드 지시에 필요한 파일만 고치세요.',
    depParts.length && `## 앞 노드 결과(이 worktree에 이미 합쳐져 있습니다)\n${depParts.join('\n\n')}`,
    reads ? '## 끝내기 전에\n커밋할 것은 없습니다. 찾은 결함은 아래 양식의 "남은 일"에 파일과 줄, 까닭을 붙여 하나씩 적으세요. 다음 단계에는 이 양식만 전해집니다. 결함이 없으면 "찾은 결함 없음"이라고 적으세요.'
      : '## 끝내기 전에\n이 worktree에서 변경을 커밋하세요. 커밋하지 않은 변경은 결과로 치지 않습니다. 다른 브랜치로 옮기거나 push하지 마세요.',
    contractRequest()
  ].filter(Boolean).join('\n\n');
}

// 노드 시도 하나의 결과 기록(main/pipelines.cjs addReceipt).
export function buildReceipt(run, node, { contract = null, startedAt = null, endedAt = Date.now() } = {}) {
  const result = node.status === 'done' ? 'ok' : node.error === '중단됨' ? 'aborted' : 'failed';
  const fields = contract?.fields && typeof contract.fields === 'object' ? Object.fromEntries(Object.entries(contract.fields).map(([key, value]) => [key, text(value, 2500)])) : {};
  return {
    runId: run.id,
    nodeId: node.id,
    attempt: node.attempt,
    attemptId: attemptId(run.id, node.id, node.attempt),
    inputAttempts: {...node.inputAttempts},
    provider: node.assignment?.provider ?? node.provider ?? null,
    model: node.assignment?.model ?? node.model ?? null,
    // U6: 담당을 정한 사유(대체였다면 어디서 왜).
    // D4: 담당자 변경(CLI 대체: from·reason fallback:*)과 대체 실행(같은 CLI에서 모델만: substitution)을 따로 남긴다.
    assignment: node.assignment ? { reason: node.assignment.reason ?? null, from: node.assignment.from ?? null, fromRemaining: node.assignment.fromRemaining ?? null, pinned: Boolean(node.assignment.pinned), permission: node.assignment.permission ?? null,
      ...(node.assignment.substitution ? { substitution: { from: node.assignment.substitution.from, to: node.assignment.substitution.to, reason: node.assignment.substitution.reason } } : {}),
      label: assignmentLabel(node.assignment) } : null,
    startedAt,
    endedAt,
    result,
    startSha: node.startSha || '',
    headSha: node.headSha || '',
    changedFiles: (node.changed ?? []).slice(0, 200),
    diffstat: node.diffstat ?? null,
    scopeViolations: (node.scopeViolations ?? []).slice(0, 50),
    verify: node.verifyResult ?? null,
    error: text(node.error, 1000),
    contract: { fields, structured: Boolean(contract?.structured), summary: tail(contract?.summary ?? '', 3000) },
    summaryLine: nodeSummaryLine(node)
  };
}

const blockedText = node => blockedInfo(node).label;
// 검증 결과는 무엇을 검사했는지(커밋·트리)까지 남겨야 다시 켠 뒤에도 낡은 통과를 가려낸다.
const shaText = value => (shaPattern.test(value ?? '') ? value : null);
const savedVerifyResult = raw => (raw && typeof raw === 'object' ? {
  profile: text(raw.profile, 80), verdict: text(raw.verdict, 20), ...(Object.hasOwn(CHECK_REASONS, raw.reason ?? '') ? { reason: raw.reason } : {}), durationMs: Number(raw.durationMs) || null,
  headSha: shaText(raw.headSha), treeHash: shaText(raw.treeHash), at: Number(raw.at) || null, stale: raw.stale === true, ...(Array.isArray(raw.concerns) && raw.concerns.length ? { concerns: raw.concerns.slice(0, 20).map(item => ({ kind: text(item?.kind, 20), file: text(item?.file, 500), text: text(item?.text, 200) })) } : {}), ...(raw.simulated === true ? { simulated: true } : {})
} : null);

// 왼쪽 줄·리드 보고의 한 줄.
export function nodeSummaryLine(node) {
  const stat = node.diffstat ? ` · +${node.diffstat.add} −${node.diffstat.del} · 파일 ${node.diffstat.files}` : '';
  switch (node.status) {
    case 'done': return `완료${stat}${node.verifyResult ? ` · 검증 ${node.verifyResult.verdict}${node.verifyResult.concerns?.length ? ` · 확인할 것 ${node.verifyResult.concerns.length}` : ''}` : ''}${node.scopeViolations?.length ? ` · 범위 밖 ${node.scopeViolations.length}개 받아들임` : ''}`;
    case 'failed': return `실패 · ${text(node.error, 120) || '원인 모름'}`;
    case 'blocked': return blockedText(node);
    case 'skipped': return '건너뜀';
    case 'running': return node.taskId ? '작업 중' : '준비 중';
    case 'verifying': return node.verify ? '검사·검증 중' : '끝 검사 중';
    case 'ready': return '시작 대기';
    default: return '앞 노드 대기';
  }
}

// 저장했던 DAG 실행을 다시 읽는다(모양이 틀리면 null).
export function normalizeSavedDagRun(raw) {
  if (!raw || typeof raw !== 'object' || raw.kind !== 'dag' || typeof raw.id !== 'string' || !/^pipe-/.test(raw.id)) return null;
  if (!Array.isArray(raw.nodes) || !raw.nodes.length || raw.nodes.length > 12) return null;
  const nodes = raw.nodes.map(item => {
    const base = normalizeNode(item);
    const files = list => (Array.isArray(list) ? list.slice(0, 500).map(String) : []);
    return {
      ...base,
      status: NODE_STATUSES.includes(item.status) ? item.status : 'pending',
      blockedReason: BLOCKED_REASONS.includes(item.blockedReason) ? item.blockedReason : null,
      gateApproved: item.gateApproved === true,
      acceptScope: item.acceptScope === true,
      history:Array.isArray(item.history) ? item.history.filter(h=>Number.isSafeInteger(h?.attempt)).slice(-32) : [],
      attemptId: attemptId(raw.id, base.id, item.attempt),
      inputAttempts: Object.fromEntries(base.dependsOn.filter(id=>Number.isSafeInteger(item.inputAttempts?.[id])).map(id=>[id,item.inputAttempts[id]])),
      attempt: Number.isInteger(item.attempt) && item.attempt >= 0 ? item.attempt : 0,
      taskId: typeof item.taskId === 'string' ? item.taskId : null,
      worktreeId: typeof item.worktreeId === 'string' && uuidPattern.test(item.worktreeId) ? item.worktreeId : null,
      worktreeRoot: text(item.worktreeRoot, 400),
      worktreeBase: text(item.worktreeBase, 250),
      branch: text(item.branch, 120),
      worktreePath: text(item.worktreePath, 400),
      startSha: shaPattern.test(item.startSha ?? '') ? item.startSha : '',
      headSha: shaPattern.test(item.headSha ?? '') ? item.headSha : '',
      startedAt: Number(item.startedAt) || null,
      changed: files(item.changed),
      diffstat: item.diffstat && typeof item.diffstat === 'object' ? { add: item.diffstat.add | 0, del: item.diffstat.del | 0, files: item.diffstat.files | 0 } : null,
      conflictFiles: files(item.conflictFiles),
      scopeViolations: files(item.scopeViolations),
      verifyResult: savedVerifyResult(item.verifyResult),
      assignment: item.assignment && typeof item.assignment === 'object' ? { ...item.assignment } : null,
      ...(onceOf(item.once) ? { once: onceOf(item.once) } : {}),
      failedProviders: Array.isArray(item.failedProviders) ? item.failedProviders.filter(id => ['claude', 'codex', 'agy'].includes(id)).slice(0, 3) : [],
      error: text(item.error, 1000),
      summaryLine: text(item.summaryLine, 200),
      ...(Array.isArray(item.lateResults) && item.lateResults.length ? { lateResults: normalizeLateResults(item.lateResults) } : {})
    };
  });
  const ids = new Set(nodes.map(node => node.id));
  const order = Array.isArray(raw.order) && raw.order.every(id => ids.has(id)) && raw.order.length === nodes.length ? raw.order : nodes.map(node => node.id);
  return {
    version: 3,
    kind: 'dag',
    id: raw.id,
    owner: ownerOf(raw),
    commandVersion:Number.isSafeInteger(raw.commandVersion)?raw.commandVersion:0,
    commands: restoreCommands(raw.commands),
    goal: text(raw.goal, 2000),
    cwd: text(raw.cwd, 400),
    baseSha: shaPattern.test(raw.baseSha ?? '') ? raw.baseSha : '',
    baseBranch: text(raw.baseBranch, 250),
    parentConversationId: typeof raw.parentConversationId === 'string' ? raw.parentConversationId : null,
    planHash: text(raw.planHash, 32),
    maxParallel: Math.max(1, Math.min(MAX_PARALLEL, Number.isInteger(raw.maxParallel) ? raw.maxParallel : 2)),
    autoAdvance: raw.autoAdvance !== false,
    integrate: raw.integrate !== false,
    ...(raw.paused ? { paused: { at: Number(raw.paused.at) || Date.now() } } : {}),
    ...(normalizeRepairLimit(raw.repairLimit) ? { repairLimit: normalizeRepairLimit(raw.repairLimit), repairState: createAutoRepairState(raw.repairState) } : {}),
    // 목표를 잃으면 '목표 미설정'이 되어 병합이 열린다. 저장본의 목표와 그 근거를 그대로 이어 읽는다.
    ...(normalizeGoals(raw.goals).goals.length ? { goals: normalizeGoals(raw.goals).goals } : {}),
    ...(normalizeGoalEvidence(raw.goalEvidence) ? { goalEvidence: normalizeGoalEvidence(raw.goalEvidence) } : {}),
    order,
    levels: Array.isArray(raw.levels) ? raw.levels.map(level => (Array.isArray(level) ? level.filter(id => ids.has(id)) : [])) : [order],
    exclusive: Array.isArray(raw.exclusive) ? raw.exclusive.filter(pair => Array.isArray(pair) && pair.length === 2 && pair.every(id => ids.has(id))) : [],
    status: RUN_STATUSES.includes(raw.status) ? raw.status : 'interrupted',
    ...(typeof raw.dismissed === 'string' ? { dismissed: raw.dismissed.slice(0, 120) } : {}),
    integration: raw.integration && typeof raw.integration === 'object' ? {
      status: ['ready', 'conflict', 'merged', 'kept', 'pr'].includes(raw.integration.status) ? raw.integration.status : 'ready',
      worktreeId: typeof raw.integration.worktreeId === 'string' ? raw.integration.worktreeId : null,
      path: text(raw.integration.path, 400), branch: text(raw.integration.branch, 120),
      headSha: shaPattern.test(raw.integration.headSha ?? '') ? raw.integration.headSha : '',
      files: Array.isArray(raw.integration.files) ? raw.integration.files.slice(0, 200).map(String) : [],
      conflictNode: typeof raw.integration.conflictNode === 'string' ? raw.integration.conflictNode : null,
      prUrl: isValidPrUrl(raw.integration.prUrl) ? text(raw.integration.prUrl, 300) : ''
    } : null,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    events: Array.isArray(raw.events) ? raw.events.slice(-80) : [],
    exhaustedModels: Array.isArray(raw.exhaustedModels) ? raw.exhaustedModels.filter(item => typeof item === 'string' && /^(?:claude|codex|agy):[A-Za-z0-9._:*[\]-]{1,80}$/.test(item)).slice(-20) : [],
    nodes
  };
}

// 앱을 다시 켰을 때: 열려 있는 터미널에 붙은 노드는 이어 가고, 끝 검사 중이던 노드는 다시 검사하고,
// 그 밖에 돌던 노드는 끊긴 것으로 실패 처리한다(다시 실행할 수 있다). 반환: 다시 할 동작.
export function reconcileRestoredRun(run, isTaskOpen = () => false) {
  const actions = [];
  if (FINISHED_RUN.includes(run.status)) return actions;
  for (const node of run.nodes) {
    if (node.status === 'running' && node.taskId && isTaskOpen(node.taskId)) continue;
    if (node.status === 'verifying' && node.worktreePath && node.startSha) { actions.push('check:' + node.id); continue; }
    if (node.status === 'running' || node.status === 'verifying') {
      node.status = 'failed';
      node.error = '앱을 다시 켜며 끊겼습니다. 다시 실행하세요.';
    }
  }
  if (run.status === 'interrupted') run.status = 'running';
  actions.push('schedule');
  return actions;
}

// 노드 담당(U6 역할 정책, renderer/core/agent-policy.mjs). usage: 상태 바 사용량({ data, agyExhausted }).
// exhaustedModels: 이 실행에서 한도가 소진된 모델(D4). 새로 위임하는 노드만 다음 모델로 간다(이미 도는 노드의 담당은 그대로).
export function assignNode(node, { policy, projectKey = '', usage = null, available = null, exhaustedModels = [] } = {}) {
  return resolveAssignment(node, {
    policy,
    projectKey,
    available,
    exhaustedModels,
    failed: node.failedProviders ?? [],
    remaining: id => providerRemainingPercent(id, usage?.data ?? null, usage?.agyExhausted ?? null)
  });
}

// 이 시도의 담당이 실패했다: 다음 시도에서 (고정이 아니면) 피한다.
export function noteFailedProvider(node) {
  const id = node.assignment?.provider;
  if (!id) return;
  node.failedProviders = [...new Set([...(node.failedProviders ?? []), id])].slice(-3);
}

// U7-C: startDagRun 시작점·통합 옵션 분기(순수 함수, 단위 시험 대상).
export function resolveStartOptions({ baseSha = null, baseBranch = '', integrate = true } = {}) {
  if (baseSha !== null && baseSha !== undefined && baseSha !== '') {
    if (typeof baseSha !== 'string' || !shaPattern.test(baseSha)) {
      throw new Error('기준 커밋이 올바르지 않습니다.');
    }
    return {
      useExplicitBase: true,
      baseSha,
      baseBranch: String(baseBranch ?? ''),
      integrate: integrate !== false
    };
  }
  return {
    useExplicitBase: false,
    baseSha: '',
    baseBranch: String(baseBranch ?? ''),
    integrate: integrate !== false
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const records = new Map(); // runId -> { run, area, inflight: Set<string>, receipts: Map<nodeId, receipt> }
  const taskToNode = new Map(); // taskId -> { runId, nodeId }
  const shortGoal = run => run.goal.split(/\r?\n/, 1)[0].slice(0, 28) || 'DAG 실행';
  const nodeOf = (run, id) => run.nodes.find(node => node.id === id) ?? null;

  function notify(record, { save = true } = {}) {
    record.run.updatedAt = Date.now();
    pruneDismissed(record.run);
    // 같은 실행의 저장은 차례로 한다(run.json.tmp 이름 바꾸기가 겹치면 ENOENT). 지운 실행은 더 저장하지 않는다.
    if (save && api.pipelineSave && !record.removed) {
      const snapshot = structuredClone(record.run);
      record.saveChain = (record.saveChain ?? Promise.resolve()).then(() => record.removed ? undefined : api.pipelineSave(snapshot).then(() => { record.saveFailed = false; }, error => {
        if (record.saveFailed || record.removed) return;
        record.saveFailed = true;
        window.toast?.(`'${shortGoal(record.run)}' 실행 상태를 저장하지 못했습니다: ${window.ipcMessage?.(error) ?? error?.message ?? error}`, { kind: 'error', timeout: 9000 });
      }));
    }
    document.dispatchEvent(new CustomEvent('hermit-dag-change', { detail: { runId: record.run.id } }));
  }

  // 이벤트를 적용하고 그 결과 동작을 실행한다.
  function dispatch(record, event) {
    const result = applyNodeEvent(record.run, { at: Date.now(), ...event });
    if (!result.ok) return result;
    notify(record);
    perform(record, result.actions);
    return result;
  }

  function perform(record, actions) {
    for (const action of actions ?? []) {
      const [kind, nodeId] = action.split(':');
      if (kind === 'schedule') { schedule(record); continue; }
      const node = nodeOf(record.run, nodeId);
      if (!node) continue;
      const key = `${kind}:${nodeId}:${node.attempt}`;
      if (record.inflight.has(key)) continue;
      record.inflight.add(key);
      const work = { prepare: prepareNode, launch: launchNode, check: checkNode, verify: verifyNode, report: reportNode }[kind];
      const attempt = node.attempt;
      const done = Promise.resolve(record.saveChain).then(() => {
        if (record.removed || node.attempt !== attempt || FINISHED_RUN.includes(record.run.status) && kind !== 'report') return;
        if (record.saveFailed) throw new Error('상태 저장 실패로 실행을 중단했습니다.');
        return work?.(record, node, attempt);
      })
        .catch(error => failNode(record, node, attempt, error))
        .finally(() => { record.inflight.delete(key); if (!record.inflight.size) autoRepair(record); });
      if (kind === 'report') record.reports.set(nodeId, done);
    }
  }

  // 검증이 실패한 노드에 고침 단계를 더한다(계획을 승인할 때 고른 횟수까지). 시작은 사용자가 승인한다.
  function autoRepair(record) {
    if (record.removed || record.saveFailed || !record.run.repairLimit || !commands(record.run)) return;
    // 함께 실패한 단계도 한도 안에서 차례로 본다. 한 번 본 실패는 표시해 두므로 되풀이하지 않는다.
    const results = [];
    for (let done; (done = repairAfterFailure(record.run));) results.push(done);
    if (!results.length) return;
    notify(record);
    if (results.some(done => done.action === 'repair-node-added')) schedule(record);
    for (const done of results) {
      if (done.action !== 'repair-node-added') { window.toast?.(repairStopText(done, record.run.repairLimit), { kind: 'warn', timeout: 8000 }); continue; }
      window.notifyEvent?.({ title: `'${done.title}' 검증 실패, 고침 단계를 더했습니다`, body: '시작하려면 승인하세요.', kind: 'warn', eventKey: `repair:${record.run.id}:${done.repairNodeId}`,
        action: { label: '보기', run: () => window.hermitDagView?.show?.(record.run.id) } });
    }
  }

  function failNode(record, node, attempt, error) {
    if (node.attempt !== attempt) return;
    const message = window.ipcMessage?.(error) ?? String(error?.message ?? error);
    if (node.status === 'running' || node.status === 'verifying') {
      if (node.taskId) noteFailedProvider(node);
      dispatch(record, { type: 'agent-failed', nodeId: node.id, attempt, error: message });
    }
    else window.report?.(error);
  }

  function schedule(record) {
    if (record.removed || record.saveFailed || !commands(record.run)) return; // 남이 지휘하는 실행의 단계는 시작하지 않는다
    const { run } = record;
    if (FINISHED_RUN.includes(run.status)) return;
    for (const id of nextRunnable(run)) {
      const node = nodeOf(run, id);
      node.startedAt = Date.now();
      dispatch(record, { type: 'start', nodeId: id });
    }
    if (run.status === 'integrating' && run.integrate === false) run.status = 'completed';
    else if (run.status === 'integrating' && !run.paused && !run.integration && !record.integrating) integrateRun(record).catch(window.report);
    notify(record);
  }

  const currentPolicy = () => loadPolicy(localStorage, { seedOrder: window.hermitQuotaWatch?.getPrefs?.()?.fallbackOrder ?? null });
  // renderer/workspace projectKey와 같은 키(설정의 프로젝트별 덮어쓰기).
  const projectKeyOf = cwd => String(cwd ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  async function prepareNode(record, node, attempt) {
    const { run } = record;
    // 담당을 먼저 정한다. 쓸 수 없으면 worktree를 만들지 않고 막는다.
    const assignment = assignNode(node, { policy: currentPolicy(), projectKey: projectKeyOf(run.cwd), usage: window.hermitAgentUsage?.state ?? null, exhaustedModels: run.exhaustedModels ?? [] });
    node.assignment = assignment;
    delete node.once; // 다음 시도는 다시 계획의 담당이다
    if (assignment.reason === 'once') noteRunEvent(run, 'once', node, `${node.title}: ${assignmentLabel(assignment)}`);
    if (assignment.substitution) noteRunEvent(run, 'substitution', node, `${node.title}: ${assignment.substitution.from} 한도 소진 → ${assignment.substitution.to}로 대체 실행`);
    else if (String(assignment.reason).startsWith('fallback:')) noteRunEvent(run, 'reassign', node, `${node.title}: 담당자 변경 ${assignmentLabel(assignment)}`);
    if (assignment.blocked) {
      dispatch(record, { type: 'provider-unavailable', nodeId: node.id, attempt, error: blockedLabel(assignment) });
      return;
    }
    if (String(assignment.reason).startsWith('fallback:') || assignment.substitution) window.toast?.(`'${node.title}' 노드를 ${assignmentLabel(assignment)}로 시작합니다.`, { kind: 'warn', timeout: 7000 });
    const prepared = await api.dagNodePrepare({ cwd: run.cwd, runId: run.id, nodeId: node.id, attempt, baseSha: run.baseSha, deps: dependencyBranches(run, node.id) });
    if (node.attempt!==attempt || run.status==='aborted' || record.removed) return;
    node.worktreeId = prepared.worktreeId;
    node.worktreeRoot = prepared.root;
    node.worktreeBase = prepared.base;
    dispatch(record, { type: 'prepared', nodeId: node.id, attempt, branch: prepared.branch, worktreePath: prepared.path, startSha: prepared.startSha, conflict: prepared.conflict, files: prepared.files });
    if (prepared.conflict) window.toast?.(`'${node.title}' 노드: 앞 노드 결과를 합치다 충돌했습니다(${prepared.files.slice(0, 3).join(', ')}). 직접 해결하거나 건너뛰세요.`, { kind: 'warn', timeout: 9000 });
  }

  async function receiptsFor(record) {
    if (!record.receiptsLoaded) {
      const list = await api.pipelineReceipts?.(record.run.id).catch(() => []) ?? [];
      for (const receipt of list) {
        const prev = record.receipts.get(receipt.nodeId);
        if (!prev || prev.attempt < receipt.attempt) record.receipts.set(receipt.nodeId, receipt);
      }
      record.receiptsLoaded = true;
    }
    return record.receipts;
  }

  async function launchNode(record, node, attempt) {
    const { run } = record;
    // 앞 단계의 결과를 아직 읽는 중이면 기다린다. 기다리지 않으면 결과 없이 시작한다.
    await Promise.all(node.dependsOn.map(id => record.reports.get(id)));
    const receipts = await receiptsFor(record);
    const deps = node.dependsOn.map(id => ({ node: nodeOf(run, id), receipt: receipts.get(id) ?? null })).filter(dep => dep.node?.status === 'done');
    node.assignment ??= assignNode(node, { policy: currentPolicy(), projectKey: projectKeyOf(run.cwd), usage: window.hermitAgentUsage?.state ?? null, exhaustedModels: run.exhaustedModels ?? [] });
    if (node.attempt!==attempt || run.status==='aborted' || record.removed) return;
    const prompt = buildNodePrompt(run, node, deps);
    const launched = await window.createPipelineTaskSession?.({
      name: `${shortGoal(run)} · ${node.title}`,
      provider: node.assignment.provider,
      cwd: node.worktreePath,
      handoffGroup: run.id,
      pipelineId: run.id,
      area: record.area,
      prompt,
      taskId: node.worktreeId ?? undefined,
      worktreeInfo: { root: node.worktreeRoot, path: node.worktreePath, branch: node.branch, base: node.worktreeBase, head: node.startSha },
      model: node.assignment.model,
      effort: node.assignment.effort,
      permission: node.assignment.permission ?? null,
      activate: false
    });
    if (!launched?.task) throw new Error('노드 터미널을 열지 못했습니다.');
    if (node.attempt!==attempt || run.status==='aborted' || record.removed) return;
    taskToNode.set(launched.task.id, { runId: run.id, nodeId: node.id });
    // U6-C: 이 스레드 패인을 리드의 능력 토큰 범위에 넣는다(리드가 CLI 제어를 켰을 때만 토큰이 있다).
    bindAttempt(node.history?.at(-1),launched.tab?.activePane,prompt);
    const paneId = launched.tab?.activePane?.id;
    if (run.parentConversationId && paneId) api.capPaneAdd?.(run.parentConversationId, paneId, run.id, node.id).catch(() => {});
    dispatch(record, { type: 'launched', nodeId: node.id, attempt, taskId: launched.task.id });
  }

  async function checkNode(record, node, attempt) {
    const facts = await api.dagNodeCheck({ path: node.worktreePath, startSha: node.startSha });
    if (node.attempt!==attempt || record.run.status==='aborted' || record.removed) return;
    // U6-D: 리드 CLI의 임시 노드는 범위 제한이 없다(카드에 경고로만 보인다).
    // U7-C: 리뷰 노드(role: 'review')가 빈 쓰기 범위로 파일을 고치면 모두 범위 밖으로 잡아 blocked: scope로 드러낸다.
    const violations = node.kind === 'cli'
      ? []
      : (node.role === 'review' && !node.scope.write.length ? (facts.changed ?? []) : outOfScope(facts.changed, node.scope.write));
    dispatch(record, { type: 'checked', nodeId: node.id, attempt, ...facts, violations });
  }

  function profileCommand(cwd, name) {
    try {
      /* global loadToolSettings, terminalFolderKey */
      const profiles = loadToolSettings('workbench-run-profiles-v1')[terminalFolderKey(cwd)] ?? [];
      return profiles.find(profile => profile?.name === name && profile.command)?.command ?? null;
    } catch { return null; }
  }

  async function verifyNode(record, node, attempt) {
    const command = profileCommand(record.run.cwd, node.verify.profile);
    if (!command) {
      if (node.verify.required) {
        node.verifyResult = { profile: node.verify.profile, verdict: '판정 불가', durationMs: null };
        dispatch(record, { type:'verify-result', nodeId:node.id, attempt, verdict:'판정 불가', error:'필수 검증 프로필 누락 · ' + node.verify.profile });
        return;
      }
      dispatch(record, { type: 'verify-result', nodeId: node.id, attempt, verdict: '건너뜀' });
      return;
    }
    let result;
    try { result = await api.verifyProfile(node.worktreePath, command, undefined, { needs: window.runProfileNeeds?.(record.run.cwd, command) }); }
    catch (error) { result = { result: '판정 불가', output: window.ipcMessage?.(error) ?? String(error?.message ?? error) }; }
    // 통과한 단계가 시험을 약하게 만들었는지. 읽지 못하면 말하지 않는다(판정은 그대로다).
    const concerns = result.result === '통과' && node.startSha ? (await api.testConcerns?.(node.worktreePath, { before: node.startSha, after: result.treeAfter ?? result.headAfter }).catch(() => null))?.items : undefined;
    // D2: 그 사이 다시 실행한 노드면 지금 시도의 결과를 바꾸지 않고 이력에만 붙인다.
    if (node.attempt !== attempt || node.status!=='verifying' || record.run.status==='aborted') { noteLateResult(node, { attempt, attemptId: attemptId(record.run.id, node.id, attempt), verdict: result.result, at: Date.now() }); notify(record); return; }
    dispatch(record, { type: 'verify-result', nodeId: node.id, attempt, verdict: result.result, reason: result.reason, concerns, headSha: result.headAfter ?? undefined, treeHash: result.treeAfter ?? undefined, durationMs: result.duration, counts: result.counts,
      error: result.result === '통과' ? '' : `${node.verify.profile}: ${[result.result, CHECK_REASONS[result.reason], countText(result.counts)].filter(Boolean).join(' · ')}\n${tail(result.output, 600)}` });
  }

  async function reportNode(record, node, attempt) {
    const { run } = record;
    node.summaryLine = nodeSummaryLine(node);
    let receipt = null;
    if ((node.status === 'done' || node.status === 'failed') && attempt > 0) {
      const task = node.taskId ? window.findTaskById?.(node.taskId) : null;
      const context = node.worktreePath ? await api.handoffContext?.({ cwd: node.worktreePath, provider: node.assignment?.provider ?? '', sessionId: task?.sessionId ?? '', threadId: task?.threadId ?? '' }).catch(() => null) : null;
      if (node.attempt!==attempt || run.status==='aborted' || record.removed) return;
      const contract = buildContract({ answer: context?.lastAssistantSummary ?? '', files: node.changed ?? [] });
      const entry=node.history?.at(-1);
      captureAttempt(entry,node.taskId);
      receipt = buildReceipt(run, node, { contract, startedAt: node.startedAt ?? null });
      receipt.usage=entry?.usage ?? null;
      if (node.status === 'done') record.receipts.set(node.id, receipt);
      await api.pipelineReceiptAdd?.(receipt).catch(window.report);
    }
    notify(record);
    document.dispatchEvent(new CustomEvent('hermit-dag-report', { detail: { run, node, receipt } }));
    if (node.status === 'blocked' && node.blockedReason !== 'gate') {
      window.toast?.(`'${node.title}' 노드가 멈췄습니다: ${node.summaryLine}`, { kind: 'warn', timeout: 8000 });
    }
  }

  async function integrateRun(record) {
    const { run } = record;
    const branches = integrationBranches(run);
    if (!branches.length) { run.status = 'completed'; notify(record); return; }
    record.integrating = true;
    try {
      const result = await externalWrite(record, 'integrate', notify, () => api.dagIntegrate({ cwd: run.cwd, runId: run.id, baseSha: run.baseSha, branches }));
      if (result.reason==='late') {notify(record);return;}
      run.integration = { status: result.conflict ? 'conflict' : 'ready', worktreeId: result.worktreeId, path: result.path, branch: result.branch, headSha: result.headSha, files: result.files ?? [], conflictNode: result.conflictNode ?? null, prUrl: '' };
      notify(record);
      document.dispatchEvent(new CustomEvent('hermit-dag-report', { detail: { run, node: null, receipt: null, integration: run.integration } }));
      window.toast?.(result.conflict
        ? `'${shortGoal(run)}' 통합 중 '${result.conflictNode}' 결과에서 충돌했습니다. 통합 worktree에서 직접 해결하세요.`
        : `'${shortGoal(run)}' 노드를 모두 합쳤습니다(${result.branch}). 기준 브랜치에 병합하거나 PR을 만드세요.`, { kind: result.conflict ? 'warn' : 'info', timeout: 9000 });
    } finally { record.integrating = false; }
    if (run.integration?.status === 'ready') await checkGoals(run.id);
  }

  // 계획에 적은 목표를 통합 결과에서 확인한다(설계 5.1). 등록한 프로필만 돌리고, 근거는 그때의 커밋에 묶는다.
  async function checkGoals(runId) {
    const record = recordOf(runId);
    const { run } = record ?? {};
    if (!run?.goals?.length || run.integration?.status !== 'ready' || record.checkingGoals) return null;
    record.checkingGoals = true;
    notify(record, { save: false });
    try {
      const { path: cwd, headSha } = run.integration;
      const evidence = normalizeGoalEvidence(run.goalEvidence) ?? { at: 0, profileResults: {}, artifacts: {}, artifactsHead: null, manualReviews: {} };
      for (const name of new Set(run.goals.filter(goal => goal.type === 'profilePassed').map(goal => goal.profile))) {
        const command = profileCommand(run.cwd, name);
        if (!command) { delete evidence.profileResults[name]; continue; }
        let result;
        try { result = await api.verifyProfile(cwd, command, undefined, { needs: window.runProfileNeeds?.(run.cwd, command) }); }
        catch (error) { window.report?.(error); result = { result: '판정 불가', reason: 'not-run' }; }
        evidence.profileResults[name] = { verdict: result.result, reason: result.reason ?? '', headSha: result.headAfter ?? null, treeHash: result.treeAfter ?? null, at: Date.now() };
      }
      const paths = run.goals.filter(goal => goal.type === 'artifactExists').map(goal => goal.path);
      evidence.artifacts = paths.length ? await api.dagGoalArtifacts({ cwd, paths }) : {};
      // 그 사이 다시 합쳤으면 이 근거는 지난 결과의 것이다.
      if (record.removed || run.integration?.headSha !== headSha) return null;
      run.goalEvidence = { ...evidence, artifactsHead: headSha, at: Date.now() };
    } finally { record.checkingGoals = false; notify(record); }
    const goals = goalsOf(run);
    window.toast?.(`'${shortGoal(run)}' ${goals.label}`, { kind: goals.verdict === 'satisfied' ? 'info' : 'warn', timeout: 7000 });
    return goals;
  }
  // 사람이 볼 목표: 지금 통합 결과를 보고 승인했다는 것까지 남긴다.
  function approveGoal(runId, goalId) {
    const record = recordOf(runId);
    const { run } = record ?? {};
    if (!run?.integration?.headSha || !run.goals?.some(goal => goal.id === goalId && goal.type === 'manualReview')) return false;
    const evidence = normalizeGoalEvidence(run.goalEvidence) ?? normalizeGoalEvidence({});
    evidence.manualReviews[goalId] = { approved: true, headSha: run.integration.headSha, at: Date.now() };
    run.goalEvidence = evidence;
    notify(record);
    return true;
  }

  function newRecord(run, area) {
    const record = { run, area: area ?? window.workAreaFor?.(), inflight: new Set(), receipts: new Map(), reports: new Map(), receiptsLoaded: false, integrating: false };
    records.set(run.id, record);
    for (const node of run.nodes) if (node.taskId) taskToNode.set(node.taskId, { runId: run.id, nodeId: node.id });
    return record;
  }

  async function startDagRun({ plan, hash = '', cwd, parentConversationId = null, area, maxParallel, autoAdvance = true, baseSha = null, baseBranch = '', integrate = true, repairLimit = 0, ctx = {} } = {}) {
    if (hash) {
      const same = [...records.values()].find(r => r.run.planHash === hash && !FINISHED_RUN.includes(r.run.status));
      if (same) { window.toast?.('이 계획으로 진행 중인 실행이 있습니다.', { kind: 'info', timeout: 5000 }); return same.run; }
    }
    const opts = resolveStartOptions({ baseSha, baseBranch, integrate });
    const start = opts.useExplicitBase
      ? { baseSha: opts.baseSha, baseBranch: opts.baseBranch, dirty: false, dirtyCount: 0 }
      : await api.dagRunStart(cwd);
    const run = createDagRun({ plan, hash, cwd, baseSha: start.baseSha, baseBranch: start.baseBranch, parentConversationId, maxParallel, autoAdvance, integrate: opts.integrate, ctx });
    if (start.dirty) window.toast?.(`커밋하지 않은 변경 ${start.dirtyCount}개는 노드에 들어가지 않습니다(기준 ${start.baseSha.slice(0, 7)}).`, { kind: 'warn', timeout: 8000 });
    if (normalizeRepairLimit(repairLimit)) run.repairLimit = normalizeRepairLimit(repairLimit);
    const record = newRecord(run, area);
    notify(record);
    schedule(record);
    return run;
  }

  const recordOf = runId => records.get(runId) ?? null;
  const userEvent = (runId, nodeId, type, extra = {}) => {
    const record = recordOf(runId);
    const node = record && nodeOf(record.run, nodeId);
    if (!node) return { ok: false };
    const command=actionCommand(record.run,type,nodeId+'/'+(extra.attempt??node.attempt),extra);
    const receipt=claim(record.run,command,nodeId+'/'+node.attempt);
    if(!receipt)return {ok:false};
    receipt.attemptId=attemptId(runId,nodeId,node.attempt+(type==='approve-gate'?1:0));
    receipt.state='accepted';
    const result=dispatch(record, { type, nodeId, attempt: node.attempt, ...extra });
    if(!result.ok) receipt.state='rejected';
    return result;
  };

  // 충돌을 직접 해결했다: merge가 끝났는지 확인하고 새 시작 커밋으로 에이전트를 띄운다.
  async function resolveConflict(runId, nodeId) {
    const record = recordOf(runId);
    const node = record && nodeOf(record.run, nodeId);
    if (!node || node.blockedReason !== 'conflict') return false;
    const attempt=node.attempt;
    const state = await api.dagNodeResume({ path: node.worktreePath });
    if (!state.ready) {
      window.toast?.(state.merging ? '아직 merge가 끝나지 않았습니다. 충돌을 해결하고 커밋하세요.' : `해결하지 않은 파일이 있습니다: ${state.files.slice(0, 3).join(', ')}`, { kind: 'warn', timeout: 7000 });
      return false;
    }
    return userEvent(runId, nodeId, 'resolved-conflict', { attempt,startSha: state.startSha }).ok;
  }

  // [Hermit이 커밋]: 사용자가 눌렀을 때만.
  async function commitNode(runId, nodeId) {
    const record = recordOf(runId);
    const node = record && nodeOf(record.run, nodeId);
    if (!node || node.blockedReason !== 'uncommitted') return false;
    const attempt=node.attempt;
    await api.dagNodeCommit({ path: node.worktreePath, message: `hermit: ${node.title}` });
    return userEvent(runId, nodeId, 'committed',{attempt}).ok;
  }

  // [에이전트에게 커밋 요청]: 그 터미널에 붙여 넣기만 한다(보내기는 사용자가).
  function askCommit(runId, nodeId) {
    const record = recordOf(runId);
    const node = record && nodeOf(record.run, nodeId);
    const info = node?.taskId ? window.taskSessionInfo?.(node.taskId) : null;
    if (!info?.pane) { window.toast?.('노드 터미널이 열려 있지 않습니다.', { kind: 'warn' }); return false; }
    window.activateWorkAreaTab?.(info.tab);
    window.ptyBridge?.pasteToActiveTerminal?.('이 worktree의 변경을 알맞은 메시지로 커밋해 주세요. 다른 브랜치로 옮기거나 push하지 마세요.', { pane: info.pane, submit: false, label: '커밋 요청' })
      .catch(window.report);
    return true;
  }

  function rerun(runId, nodeId, options = {}) {
    const record = recordOf(runId);
    if (!record) return { ok: false };
    if (record.run.commands?.some(c=>['pending','unknown'].includes(c.state))) return {ok:false,error:'확정되지 않은 작업을 먼저 확인하세요.'};
    const target=nodeOf(record.run,nodeId);
    if (!target || record.run.status==='aborted') return {ok:false};
    const cmd=actionCommand(record.run,'retry',nodeId+'/'+(options.attempt??target.attempt),options);
    const receipt=claim(record.run,cmd,nodeId+'/'+target.attempt);
    if (!receipt) return {ok:false,error:'stale-command'};
    const result = rerunNode(record.run, nodeId, options);
    receipt.state=result.ok?'accepted':'rejected';
    if (result.ok) {
      if (record.run.integration) record.run.integration = null;
      record.run.commands = (record.run.commands ?? []).map(c=>
        ['integrate','merge'].includes(c.op) && c.state==='done' ? {...c,state:'superseded'} : c);
      notify(record);
      schedule(record);
    }
    return result;
  }

  // U6-D: 리드 CLI(`hermit spawn -Parent`)가 자기 실행에 임시 노드를 더한다. 그 리드가 띄운 실행에만.
  function addCliNodeTo(runId, { conversationId, provider, title, instruction } = {}) {
    const record = recordOf(runId);
    if (!record || !conversationId || record.run.parentConversationId !== conversationId) return { ok: false, error: 'unknown-run' };
    const result = addCliNode(record.run, { provider, title, instruction });
    if (!result.ok) return result;
    notify(record);
    perform(record, result.actions);
    window.toast?.(`리드 CLI가 '${shortGoal(record.run)}'에 노드 '${result.node.title}'를 더했습니다(쓰기 범위 제한 없음).`, { kind: 'info', timeout: 6000 });
    return { ok: true, nodeId: result.node.id };
  }

  // 새 단계 시작 멈추기·이어서. 도는 단계는 끝까지 가고, 앱을 다시 켜도 멈춘 채로 있다.
  function pauseRun(runId, on) {
    const record = recordOf(runId);
    if (!record || !commands(record.run) || !setPaused(record.run, on)) return false;
    notify(record);
    if (!on) schedule(record);
    return true;
  }
  // 도는 단계 하나를 멈춘다: 그 터미널에 중단 신호를 보내고 지금 시도를 닫는다. 다시 실행은 새 worktree에서 하므로 늦게 끝나도 새 시도를 덮지 않는다.
  async function stopNode(runId, nodeId) {
    const record = recordOf(runId), node = record && nodeOf(record.run, nodeId);
    if (!node || node.status !== 'running' || !node.taskId) return false;
    const pane = window.taskSessionInfo?.(node.taskId)?.pane, title = node.title;
    if (!dispatch(record, { type: 'aborted', nodeId, attempt: node.attempt }).ok) return false;
    noteRunEvent(record.run, 'stop', node, `${title}: 사용자가 ${node.attempt}차 시도를 멈춤`);
    notify(record);
    const sent = pane ? await api.input(pane.id, '\x1b').then(() => true, () => false) : false;
    window.toast?.(sent ? `'${title}' 터미널에 중단 신호를 보냈습니다. 정말 멈췄는지는 터미널에서 확인하세요.` : `'${title}' 터미널에 중단 신호를 보내지 못했습니다. 실행 기록만 멈춤으로 바꿨습니다.`, { kind: sent ? 'info' : 'warn', timeout: 7000 });
    return true;
  }

  function abortRun(runId) {
    const record = recordOf(runId);
    if (!record || FINISHED_RUN.includes(record.run.status)) return false;
    const receipt=claim(record.run,actionCommand(record.run,'abort',record.run.status),record.run.status);
    if (!receipt) return false;
    receipt.state='accepted';
    for (const node of record.run.nodes) {
      if (node.status === 'running' || node.status === 'verifying') applyNodeEvent(record.run, { type: 'aborted', nodeId: node.id, attempt: node.attempt });
    }
    record.run.status = 'aborted';
    notify(record);
    window.toast?.('DAG 실행을 중단했습니다. 노드 터미널은 그대로 두었습니다(에이전트 작업은 각 터미널에서 멈추세요).', { kind: 'info', timeout: 7000 });
    return true;
  }

  // [기준 브랜치에 병합]: 기준 브랜치가 움직였으면 확인을 받아 merge --no-ff.
  async function mergeIntoBase(runId, { allowMerge = false } = {}) {
    const record = recordOf(runId);
    const { run } = record ?? {};
    if (!run?.integration || run.integration.status !== 'ready') return { ok: false, reason: 'not-ready' };
    // 목표가 남았거나, 확인한 뒤 통합 결과가 바뀌었으면 병합하지 않는다.
    if (!goalsAllowMerge(run)) return { ok: false, reason: 'goals', label: goalsOf(run).label };
    if (run.goals?.length) {
      const now = await api.workEvidence(run.integration.path).catch(() => null);
      if (now?.head !== run.integration.headSha) return { ok: false, reason: 'goals-stale' };
    }
    const recover=()=>reconcileMerge(record,notify,spec=>api.dagInspectMerge(spec));
    if (run.commands?.some(c=>c.op==='merge' && c.state==='unknown'))
      return await recover() ?? {ok:false,reason:'unknown'};
    let result;
    try {
      result=await externalWrite(record,'merge',notify,()=>api.dagMergeBase({cwd:run.cwd,baseBranch:run.baseBranch,baseSha:run.baseSha,branch:run.integration.branch,allowMerge}));
    } catch(error) {
      const recovered=await recover();
      if (recovered) return recovered;
      throw error;
    }
    if (result.ok) {
      run.integration.status = 'merged';
      run.status = 'completed';
    }
    notify(record);
    return result;
  }

  function keepBranch(runId) {
    const record = recordOf(runId);
    if (!record?.run.integration) return false;
    record.run.integration.status = 'kept';
    record.run.status = 'completed';
    notify(record);
    return true;
  }

  // U7-C: 통합 브랜치 [PR 만들기](D14 세 번째 선택지).
  // 1) 통합 worktree에서 git push → 2) githubPrCreate → 3) integration.prUrl 기록(status는 ready 유지, run은 completed) → 4) 리드 시스템 턴.
  async function createRunPullRequest(runId, { title, body, base, draft = false } = {}) {
    const record = recordOf(runId);
    const { run } = record ?? {};
    if (!run?.integration || run.integration.status !== 'ready' || !run.integration.path) {
      return { ok: false, error: '통합 브랜치가 아직 준비되지 않았습니다.' };
    }
    try {
      await api.gitPush(run.integration.path);
    } catch (error) {
      const message = window.ipcMessage?.(error) ?? String(error?.message ?? error);
      window.toast?.('통합 브랜치를 푸시하지 못했습니다: ' + message, { kind: 'error', timeout: 8000 });
      return { ok: false, step: 'push', error: message };
    }
    const fallback = defaultRunPrDraft(run, nodeSummaryLine);
    const req = {
      title: String(title ?? fallback.title).trim().slice(0, 256),
      body: String(body ?? fallback.body).slice(0, 60000),
      base: String(base ?? run.baseBranch ?? '').trim(),
      draft: Boolean(draft)
    };
    let created;
    try {
      created = await api.githubPrCreate(run.integration.path, req);
    } catch (error) {
      const message = window.ipcMessage?.(error) ?? String(error?.message ?? error);
      window.toast?.('PR을 만들지 못했습니다: ' + message, { kind: 'error', timeout: 8000 });
      return { ok: false, step: 'create', error: message };
    }
    const url = isValidPrUrl(created?.url) ? created.url : '';
    const number = Number.isSafeInteger(created?.number) ? created.number : null;
    run.integration.prUrl = url;
    run.status = 'completed';
    notify(record);
    document.dispatchEvent(new CustomEvent('hermit-dag-report', {
      detail: { run, node: null, receipt: null, integration: run.integration, pr: { number, url } }
    }));
    window.toast?.(number ? `PR #${number}을 만들었습니다.` : 'PR을 만들었습니다.', { kind: 'info', timeout: 6000 });
    return { ok: true, url, number, repository: created?.repository ?? null };
  }

  function removeRun(runId) {
    const record = recordOf(runId);
    if (!record || !FINISHED_RUN.includes(record.run.status)) return false;
    records.delete(runId);
    for (const [taskId, ref] of taskToNode) if (ref.runId === runId) taskToNode.delete(taskId);
    record.removed = true;
    Promise.resolve(record.saveChain).finally(() => api.pipelineRemove?.(runId).catch(() => {}));
    document.dispatchEvent(new CustomEvent('hermit-dag-change', { detail: { runId } }));
    return true;
  }

  async function restore() {
    let saved = [];
    try { saved = await api.pipelineList?.() ?? []; } catch { return; }
    for (const raw of saved) {
      const run = normalizeSavedDagRun(raw);
      if (!run || records.has(run.id)) continue;
      const record = newRecord(run);
      await reconcileMerge(record,notify,spec=>api.dagInspectMerge(spec)).catch(window.report);
      const actions = reconcileRestoredRun(run, taskId => !!window.taskSessionInfo?.(taskId)?.open);
      if (run.parentConversationId) {
        for (const node of run.nodes) {
          const paneId = node.taskId ? window.taskSessionInfo?.(node.taskId)?.pane?.id : null;
          if (paneId) api.capPaneAdd?.(run.parentConversationId, paneId, run.id, node.id).catch(() => {});
        }
      }
      notify(record, { save: !FINISHED_RUN.includes(run.status) });
      if (!FINISHED_RUN.includes(run.status)) perform(record, actions);
    }
  }
  if (window.hermitLayoutRestored) restore().catch(window.report);
  else document.addEventListener('hermit-layout-restored', () => restore().catch(window.report), { once: true });

  // 노드 터미널의 에이전트가 턴을 마치면(Stop 훅) 끝 검사로 간다.
  document.addEventListener('hermit-agent-hook', event => {
    if (event.detail?.evidence === 'osc') return; // 상태 신호만으로는 다음으로 넘기지 않는다. 훅이 확인하면 다시 온다.
    const { task, state, event: hookEvent } = event.detail ?? {};
    const ref = task?.id ? taskToNode.get(task.id) : null;
    const record = ref && recordOf(ref.runId);
    const node = record && nodeOf(record.run, ref.nodeId);
    if (!node || node.taskId !== task.id || node.status !== 'running') return;
    const outcome = agentOutcome({ kind: 'hook', state, event: hookEvent });
    if (!outcome) return;
    if (outcome.reason === 'quota') markExhausted(record, node);
    if (!outcome.ok) noteFailedProvider(node);
    dispatch(record, nodeEndEvent(outcome, node));
  });

  // 완료 신호 없이 CLI가 끝나거나 노드 터미널이 닫혔다(F-19): '진행 중'에 머물지 않고 실패로 바꿔 다시 실행할 수 있게 한다.
  document.addEventListener('hermit-agent-gone', event => {
    const { task, reason, exitCode } = event.detail ?? {};
    const ref = task?.id ? taskToNode.get(task.id) : null;
    const record = ref && recordOf(ref.runId);
    const node = record && nodeOf(record.run, ref.nodeId);
    if (!node || node.taskId !== task.id || node.status !== 'running') return;
    dispatch(record, nodeEndEvent(agentOutcome({ kind: 'gone', reason, exitCode }), node));
  });

  // D4: 실행 기록 한 줄(대체 실행·담당자 변경·한도 소진을 따로).
  function noteRunEvent(run, kind, node, line) {
    run.events = [...(Array.isArray(run.events) ? run.events : []), { at: Date.now(), kind, node: node?.id ?? null, text: String(line).slice(0, 300) }].slice(-80);
  }
  // D4: 노드의 담당 모델이 한도에 닿았다. 이 노드는 그대로 두고(지금 도는 자식은 자기 모델 유지), 새로 위임하는 노드부터 다음 모델로 보낸다.
  function markExhausted(record, node, providerId = node.assignment?.provider) {
    if (!providerId) return false;
    const model = node.assignment?.provider === providerId ? node.assignment?.model ?? null : null;
    const before = record.run.exhaustedModels ?? [];
    record.run.exhaustedModels = noteExhaustedModel(before, providerId, model);
    if (record.run.exhaustedModels.length === before.length) return false;
    noteRunEvent(record.run, 'exhausted', node, `${providerId}${model ? ' · ' + model : ''} 한도 소진 · 새로 위임하는 노드부터 다음 모델로`);
    notify(record);
    return true;
  }
  // quota-watch가 노드 터미널에서 한도 메시지를 보면 부른다. 배너는 그대로 보이게 false를 돌려준다.
  function onQuotaHit(task, hit) {
    const ref = task?.id ? taskToNode.get(task.id) : null;
    const record = ref && recordOf(ref.runId);
    const node = record && nodeOf(record.run, ref.nodeId);
    if (!node || node.taskId !== task.id) return false;
    markExhausted(record, node, hit?.provider ?? node.assignment?.provider);
    return false;
  }

  // 담당 CLI를 직접 고른다(고정). 못 쓴 노드·실패한 노드를 다른 CLI로 다시 돌릴 때.
  function reassign(runId, nodeId, provider) {
    const record = recordOf(runId);
    const node = record && nodeOf(record.run, nodeId);
    if (!node || !['claude', 'codex', 'agy'].includes(provider) || !['blocked', 'failed'].includes(node.status)) return { ok: false };
    node.provider = provider;
    node.model = null;
    node.effort = null;
    node.pinned = true;
    node.assignment = null;
    return rerun(runId, nodeId);
  }

  window.hermitDag = {
    startDagRun,
    getRuns: () => [...records.values()].map(r => r.run).sort((a, b) => b.updatedAt - a.updatedAt),
    getRun: runId => recordOf(runId)?.run ?? null,
    nodeForTask: taskId => { const ref = taskToNode.get(taskId); const run = ref && recordOf(ref.runId)?.run; return run ? { run, node: nodeOf(run, ref.nodeId) } : null; },
    progress: dagProgress,
    summaryLine: nodeSummaryLine,
    approveGate: (runId,nodeId,attempt,command) => userEvent(runId,nodeId,'approve-gate',{...command,...(attempt==null?{}:{attempt})}).ok,
    skipNode: (runId, nodeId) => userEvent(runId, nodeId, 'skip').ok,
    acceptScope: (runId, nodeId) => userEvent(runId, nodeId, 'accept-scope').ok,
    resolveConflict,
    commitNode,
    askCommit,
    rerun,
    repair(runId,id,attempt,command,instruction) {
      const record=recordOf(runId);
      if (!record || record.removed || record.saveFailed || record.inflight.size ||
          record.run.commands?.some(c=>['pending','unknown'].includes(c.state))) return false;
      const run=record.run;
      const node=nodeOf(run,id);
      if (!node || node.attempt!==attempt || node.status!=='failed') return false;
      const key=id+'/'+attempt;
      const receipt=claim(run,actionCommand(run,'repair',key,command),key);
      if (!receipt) return false;
      const ok=addRepair(run,id,instruction);
      receipt.state=ok?'accepted':'rejected';
      if(ok) schedule(record);
      else notify(record);
      return ok;
    },
    reassign,
    assignmentLabel,
    abortRun,
    pauseRun,
    stopNode,
    dismiss: runId => { const record = recordOf(runId); if (!record || !canDismiss(record.run)) return false; record.run.dismissed = runDismissKey(record.run); notify(record); return true; },
    addCliNode: addCliNodeTo,
    mergeIntoBase,
    checkGoals,
    approveGoal,
    checkingGoals: runId => Boolean(recordOf(runId)?.checkingGoals),
    createRunPullRequest,
    keepBranch,
    removeRun,
    receipts: runId => api.pipelineReceipts?.(runId) ?? Promise.resolve([]),
    onQuotaHit,
    markExhausted: (runId, nodeId, providerId) => { const record = recordOf(runId); const node = record && nodeOf(record.run, nodeId); return node ? markExhausted(record, node, providerId) : false; },
    restore
  };
}
