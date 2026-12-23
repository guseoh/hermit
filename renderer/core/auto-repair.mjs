// Phase 8E: Bounded Auto-Repair & Manual Fallback engine (pure ESM).
// Reuses dag.mjs addRepair & rerunNode without duplicating graph logic.
// Strictly blocks auto-retry on permission/approval/quota/uncertain/conflict/scope failures,
// enforces persisted retry/repair/cost budgets, preserves independent sibling nodes, and halts on repeated identical failures.
import { addRepair, rerunNode, MAX_NODES } from './dag.mjs';

export const TRANSIENT_BACKOFF_MS = Object.freeze([2000, 8000]);
export const MAX_TRANSIENT_RETRIES = 2;
export const MAX_AUTO_REPAIR_NODES = 1; // 한도를 따로 주지 않았을 때

export const NON_RETRYABLE_KINDS = Object.freeze(new Set([
  'permission',
  'approval',
  'quota',
  'uncertain',
  'git-conflict',
  'scope-violation'
]));

const MANUAL_GUIDES = Object.freeze({
  permission: '권한 설정을 확인한 뒤 수동으로 재시도하세요.',
  approval: '사용자 승인이 필요합니다. 승인 후 수동으로 진행하세요.',
  quota: '공급자 사용량 한도가 복구되거나 대체 모델을 고른 뒤 재시도하세요.',
  uncertain: '이전 실행 결과가 미확인입니다. Git/터미널 상태를 직접 확인한 뒤 수동 복구하세요.',
  'git-conflict': 'worktree 충돌 파일을 직접 해결한 뒤 재개하세요.',
  'scope-violation': '허용 쓰기 범위 밖 변경을 확인하세요. 자동 수정은 금지됩니다.'
});

export function createAutoRepairState(saved = null) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    transientRetriesByNode: { ...(s.transientRetriesByNode ?? {}) },
    repairCountByNode: { ...(s.repairCountByNode ?? {}) },
    lastFailureSigByNode: { ...(s.lastFailureSigByNode ?? {}) },
    spentUsd: Number.isFinite(s.spentUsd) ? s.spentUsd : 0,
    halted: Boolean(s.halted),
    haltReason: s.haltReason ?? null,
    pendingTimers: [],
    auditTrail: Array.isArray(s.auditTrail) ? s.auditTrail.slice(-100) : []
  };
}

export const repairsUsed = state => Object.values(state?.repairCountByNode ?? {}).reduce((sum, count) => sum + count, 0);

export function decideAutoRecovery({
  run,
  nodeId,
  failureKind,
  failureSignature = '',
  repairState,
  policy = {},
  now = Date.now()
} = {}) {
  const st = repairState || createAutoRepairState();
  const node = run?.nodes?.find(n => n.id === nodeId);
  const record = (decision) => {
    st.auditTrail.push({ at: now, nodeId, failureKind, failureSignature, ...decision });
    return decision;
  };

  if (!run || !node) return record({ action: 'halt', reason: 'unknown-node', manualFallback: true });
  if (run.status === 'aborted' || policy.cancelled) {
    st.halted = true;
    st.haltReason = 'cancelled';
    st.pendingTimers = [];
    return record({ action: 'halt', reason: 'cancelled', timersCleared: true, manualFallback: true });
  }
  if (st.halted) {
    return record({ action: 'halt', reason: st.haltReason || 'already-halted', manualFallback: true });
  }

  // Never auto-retry non-retryable categories
  if (NON_RETRYABLE_KINDS.has(failureKind)) {
    return record({
      action: 'manual-only',
      reason: failureKind,
      guide: MANUAL_GUIDES[failureKind] || '수동으로 원인을 확인하세요.',
      manualFallback: true
    });
  }

  // Repeated identical failure -> halt immediately (counter persists across restart!)
  if (failureSignature && st.lastFailureSigByNode[nodeId] === failureSignature) {
    st.halted = true;
    st.haltReason = 'repeated-same-failure';
    st.pendingTimers = [];
    return record({ action: 'halt', reason: 'repeated-same-failure', timersCleared: true, manualFallback: true });
  }
  // 지문은 정말 다시 시도하거나 고침 단계를 더했을 때만 남긴다. 미루거나 거절한 것까지 남기면 다음 시도가 '같은 실패'로 멈춘다(F4).
  const noteTried = () => { if (failureSignature) st.lastFailureSigByNode[nodeId] = failureSignature; };

  // Cost / time budget cap check: if cap is required but cost cannot be estimated, NEVER make automatic paid calls!
  if (policy.budgetCapUsd != null) {
    if (!Number.isFinite(policy.estimatedCallUsd)) {
      return record({
        action: 'halt',
        reason: 'budget-inestimable-no-auto-paid-call',
        manualFallback: true
      });
    }
    if (st.spentUsd + policy.estimatedCallUsd > policy.budgetCapUsd) {
      st.halted = true;
      st.haltReason = 'budget-exhausted';
      st.pendingTimers = [];
      return record({ action: 'halt', reason: 'budget-exhausted', timersCleared: true, manualFallback: true });
    }
  }

  // 1. Pre-launch confirmed transient failure -> exponential backoff retry (max 2: 2s, 8s)
  if (failureKind === 'pre-launch-transient') {
    if (!policy.allowTransientRetry) {
      return record({ action: 'manual-only', reason: 'transient-retry-not-authorized', manualFallback: true });
    }
    const used = st.transientRetriesByNode[nodeId] ?? 0;
    const maxRetries = Math.min(MAX_TRANSIENT_RETRIES, Number.isInteger(policy.maxTransientRetries) ? policy.maxTransientRetries : MAX_TRANSIENT_RETRIES);
    if (used >= maxRetries) {
      st.halted = true;
      st.haltReason = 'retry-budget-exhausted';
      st.pendingTimers = [];
      return record({ action: 'halt', reason: 'retry-budget-exhausted', timersCleared: true, manualFallback: true });
    }
    const delayMs = TRANSIENT_BACKOFF_MS[used] ?? TRANSIENT_BACKOFF_MS.at(-1);
    st.transientRetriesByNode[nodeId] = used + 1;
    noteTried();
    st.pendingTimers.push({ nodeId, delayMs, scheduledAt: now });
    return record({
      action: 'retry-backoff',
      retryNumber: used + 1,
      delayMs,
      manualFallback: false
    });
  }

  // 2. Reproducible test failure -> bounded repair nodes within write scope if pre-authorized.
  // policy.maxRepairs는 실행 전체가 함께 쓰는 한도다. 주지 않으면 단계마다 한 번이다.
  if (failureKind === 'reproducible-test-failure') {
    if (!policy.autoRepairAuthorized) {
      return record({ action: 'manual-only', reason: 'auto-repair-not-authorized', manualFallback: true });
    }
    const usedRepairs = st.repairCountByNode[nodeId] ?? 0;
    const shared = Number.isInteger(policy.maxRepairs);
    if (shared ? repairsUsed(st) >= policy.maxRepairs : usedRepairs >= MAX_AUTO_REPAIR_NODES) {
      st.halted = true;
      st.haltReason = 'repair-budget-exhausted';
      return record({ action: 'halt', reason: 'repair-budget-exhausted', manualFallback: true });
    }
    // Defer if any sibling node is currently running/verifying
    const siblingActive = run.nodes.some(n => n.id !== nodeId && (n.status === 'running' || n.status === 'verifying'));
    if (siblingActive) {
      return record({ action: 'defer', reason: 'sibling-active', manualFallback: false });
    }
    if (run.nodes.length >= MAX_NODES) {
      return record({ action: 'manual-only', reason: 'max-nodes-reached', manualFallback: true });
    }
    if (!node.scope?.write?.length) {
      return record({ action: 'manual-only', reason: 'missing-write-scope', manualFallback: true });
    }

    const instruction = String(policy.repairInstruction || `실패한 검사(${node.verify?.profile || 'test'}) 수정`).slice(0, 3000);
    const added = addRepair(run, nodeId, instruction);
    if (!added) {
      return record({ action: 'manual-only', reason: 'add-repair-rejected', manualFallback: true });
    }
    const repairNode = run.nodes.at(-1);
    st.repairCountByNode[nodeId] = usedRepairs + 1;
    noteTried();
    if (Number.isFinite(policy.estimatedCallUsd)) st.spentUsd += policy.estimatedCallUsd;
    return record({
      action: 'repair-node-added',
      repairNodeId: repairNode?.id ?? null,
      writeScope: [...(repairNode?.scope?.write ?? [])],
      reverifyRequired: true,
      manualFallback: false
    });
  }

  return record({ action: 'manual-only', reason: 'unsupported-failure-kind', manualFallback: true });
}

// Re-run only failed node B and invalidate downstream dependent D, leaving completed independent sibling C untouched!
export function recoverBranchPreservingSiblings(run, failedNodeId) {
  const res = rerunNode(run, failedNodeId, { withDependents: true });
  return res;
}

export function cancelAutoRecovery(repairState, reason = 'cancelled') {
  if (!repairState) return;
  repairState.halted = true;
  repairState.haltReason = reason;
  repairState.pendingTimers = [];
}

// ── DAG 실행에 잇기(설계 N-8) ─────────────────────────────────────────
// 계획을 승인할 때 고른 횟수(run.repairLimit, 0이면 끔. 모든 단계가 함께 쓴다)만큼만, 검증이 '실패'로 끝난 노드에 고침 단계를 더한다.
// 더한 단계와 원래 노드는 모두 시작 승인을 기다리므로 사용자가 누르기 전에는 한도를 쓰지 않는다. 상태는 run.repairState에 저장한다.
export const REPAIR_LIMITS = Object.freeze([0, 1, 3]);
export const normalizeRepairLimit = value => (REPAIR_LIMITS.includes(Number(value)) ? Number(value) : 0);
export function failureSignature(node) {
  return (String(node.verifyResult?.profile ?? '') + '|' + String(node.error ?? '')).replace(/\d+/g, '#').replace(/\s+/g, ' ').slice(-400);
}
export function repairAfterFailure(run, now = Date.now()) {
  const limit = normalizeRepairLimit(run?.repairLimit);
  if (!limit || run.status !== 'blocked') return null;
  const state = run.repairState = createAutoRepairState(run.repairState);
  if (state.halted) return null;
  for (const node of run.nodes) {
    if (node.status !== 'failed' || node.verifyResult?.verdict !== '실패') continue;
    const mark = node.id + ':' + node.attempt;
    if (state.auditTrail.some(entry => entry.mark === mark)) continue;
    const decision = decideAutoRecovery({
      run, nodeId: node.id, failureKind: 'reproducible-test-failure', failureSignature: failureSignature(node), repairState: state, now,
      policy: { autoRepairAuthorized: true, maxRepairs: limit, repairInstruction: `'${node.title}'의 검증(${node.verifyResult.profile || '실행 프로필'})이 실패했습니다. 원인을 찾아 고치고 같은 검증을 다시 돌려 확인하세요. 검증을 지우거나 약하게 만들지 마세요.\n\n검증 결과:\n${String(node.error ?? '').slice(-1800)}` }
    });
    state.auditTrail.at(-1).mark = mark;
    state.pendingTimers = [];
    if (decision.action === 'defer') { state.auditTrail.pop(); continue; }
    return { ...decision, nodeId: node.id, title: node.title };
  }
  return null;
}

/** 더 고치지 않은 까닭을 사람 말로. 까닭을 모르면 모른다고 한다. */
export function repairStopText({ reason, title = '단계' } = {}, limit = 0) {
  const why = {
    'repeated-same-failure': '검증이 같은 까닭으로 또 실패해 더 고치지 않고 멈췄습니다.',
    'repair-budget-exhausted': `검증이 실패했지만 이 실행의 고침 단계 ${limit}번을 모두 써서 멈췄습니다.`,
    'missing-write-scope': '검증이 실패했지만 수정 범위가 정해져 있지 않아 고침 단계를 더하지 못했습니다.',
    'max-nodes-reached': '검증이 실패했지만 단계 수가 상한이라 고침 단계를 더하지 못했습니다.',
    'add-repair-rejected': '검증이 실패했지만 뒤 단계가 이미 시작돼 고침 단계를 더하지 못했습니다.'
  }[reason] ?? `검증이 실패했고 고침 단계를 더하지 못했습니다(${reason || '까닭을 알 수 없음'}).`;
  return `'${title}' ${why} 직접 확인하세요.`;
}
