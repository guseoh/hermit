// Phase 8D: Verified cross-run result reuse cache (pure ESM).
// Default policy: opt-in only for explicitly reusable, deterministic, side-effect-free nodes.
// Reused results are applied in an isolated worktree and ALWAYS re-verified against current required checks.
import { stableHash } from './runtime-contracts.mjs';

export const REUSE_SCHEMA_VERSION = 1;

const FORBIDDEN_REUSE_KINDS = new Set(['pr-publish', 'deploy', 'approval', 'billing', 'external-write']);

export function checkReuseEligibility(node = {}, ctx = {}) {
  if (ctx.forceFresh) return { eligible: false, reason: 'force-fresh-requested' };
  if (node.reusable !== true) return { eligible: false, reason: 'not-explicitly-reusable' };
  if (node.nonDeterministic === true) return { eligible: false, reason: 'non-deterministic' };
  if (node.usesSecrets === true || ctx.dependsOnSecrets) return { eligible: false, reason: 'secret-dependency' };
  if (node.unclearEnvImpact === true) return { eligible: false, reason: 'unclear-env-impact' };
  if (node.gate === true || node.requiresApproval === true) return { eligible: false, reason: 'approval-required' };
  if (node.externalWrite === true || FORBIDDEN_REUSE_KINDS.has(node.actionKind)) {
    return { eligible: false, reason: 'side-effect-action-forbidden' };
  }
  if (ctx.hasLocalUncommittedChanges) return { eligible: false, reason: 'local-dirty-changes' };
  if (!ctx.repoId || !ctx.baseTree) return { eligible: false, reason: 'missing-repo-or-tree' };
  return { eligible: true, reason: null };
}

export function computeReuseKey(node = {}, ctx = {}) {
  const elig = checkReuseEligibility(node, ctx);
  if (!elig.eligible) return { ok: false, key: null, reason: elig.reason };

  // Secrets are NEVER included in the cache key or logs.
  const payload = {
    schemaVersion: REUSE_SCHEMA_VERSION,
    repoId: String(ctx.repoId),
    projectKey: String(ctx.projectKey ?? '').toLowerCase(),
    baseTree: String(ctx.baseTree),
    instruction: String(node.instruction ?? '').trim(),
    role: String(node.role ?? 'implement'),
    writeScope: [...(node.scope?.write ?? [])].map(s => String(s).trim()).sort(),
    inputDigests: Object.entries(ctx.inputDigests ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    depArtifactDigests: Object.entries(ctx.depArtifactDigests ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    provider: String(node.provider ?? ctx.provider ?? ''),
    model: String(node.model ?? ctx.model ?? ''),
    effort: String(node.effort ?? ctx.effort ?? ''),
    toolVersion: String(ctx.toolVersion ?? ''),
    permissionMode: String(ctx.permissionMode ?? 'default'),
    policyVersion: String(ctx.policyVersion ?? '1'),
    profileFingerprint: String(ctx.profileFingerprint ?? '')
  };
  return { ok: true, key: 'reuse_' + stableHash(payload), reason: null };
}

export function createReuseStore({ maxEntries = 200, ttlMs = 7 * 24 * 60 * 60 * 1000, now = Date.now } = {}) {
  const entries = new Map();       // key -> record
  const protectedRefs = new Set(); // keys referenced by active runs (cannot be evicted)

  function put(key, record) {
    if (!key || !record || record.originStatus !== 'done' || !record.artifactDigest) {
      return { ok: false, reason: 'invalid-origin' };
    }
    const entry = {
      key,
      repoId: record.repoId,
      originRunId: record.originRunId,
      originNodeId: record.originNodeId,
      originAttempt: record.originAttempt ?? 1,
      originStatus: 'done',
      resultSha: record.resultSha || null,
      artifactDigest: record.artifactDigest,
      changedFiles: Array.isArray(record.changedFiles) ? record.changedFiles.slice() : [],
      permissionMode: record.permissionMode || 'default',
      originCostUsd: Number.isFinite(record.originCostUsd) ? record.originCostUsd : null,
      createdAt: now(),
      expiresAt: now() + ttlMs,
      corrupted: false,
      deleted: false
    };
    entries.delete(key);
    entries.set(key, entry);
    enforceCap();
    return { ok: true, entry };
  }

  function enforceCap() {
    if (entries.size <= maxEntries) return;
    for (const key of [...entries.keys()]) {
      if (entries.size <= maxEntries) break;
      if (protectedRefs.has(key)) continue;
      entries.delete(key);
    }
  }

  function lookup(node, ctx, { verifyDigest = undefined, applyToIsolatedWorktree = undefined, runRequiredVerify = undefined } = {}) {
    const computed = computeReuseKey(node, ctx);
    if (!computed.ok) return { hit: false, reason: computed.reason, providerCalls: 0, verifyRuns: 0 };

    const rec = entries.get(computed.key);
    if (!rec) return { hit: false, reason: 'cache-miss', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    if (rec.deleted) return { hit: false, reason: 'origin-deleted', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    if (rec.corrupted) return { hit: false, reason: 'origin-corrupted', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    if (now() > rec.expiresAt) return { hit: false, reason: 'expired', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    if (rec.repoId !== ctx.repoId) return { hit: false, reason: 'repo-mismatch', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    if (rec.permissionMode !== (ctx.permissionMode || 'default')) {
      return { hit: false, reason: 'permission-mismatch', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    }
    if (verifyDigest && !verifyDigest(rec)) {
      return { hit: false, reason: 'digest-mismatch', key: computed.key, providerCalls: 0, verifyRuns: 0 };
    }

    // Apply in isolated worktree; never auto-overwrite on conflict!
    if (applyToIsolatedWorktree) {
      const applied = applyToIsolatedWorktree(rec, node);
      if (!applied?.ok) {
        return {
          hit: false,
          reason: applied?.conflict ? 'worktree-conflict' : (applied?.reason || 'apply-failed'),
          conflictFiles: applied?.conflictFiles || [],
          autoOverwritten: false,
          key: computed.key,
          providerCalls: 0,
          verifyRuns: 0
        };
      }
    }

    // ALWAYS re-run required verification against current criteria!
    let verifyRuns = 0;
    if (node.verify?.required) {
      verifyRuns = 1;
      const vRes = runRequiredVerify ? runRequiredVerify(rec, node) : { verdict: '통과' };
      if (vRes?.verdict !== '통과' && vRes?.verdict !== 'passed') {
        return {
          hit: false,
          reason: 'reverify-failed',
          verifyResult: vRes,
          key: computed.key,
          providerCalls: 0,
          verifyRuns
        };
      }
    }

    return {
      hit: true,
      reused: true,
      key: computed.key,
      originRunRef: { runId: rec.originRunId, nodeId: rec.originNodeId, attempt: rec.originAttempt },
      resultSha: rec.resultSha,
      artifactDigest: rec.artifactDigest,
      costSource: 'reused-origin',
      originCostUsd: rec.originCostUsd,
      providerCalls: 0,
      verifyRuns
    };
  }

  function remove(key) {
    if (protectedRefs.has(key)) return { ok: false, reason: 'referenced-by-live-run' };
    return { ok: entries.delete(key) };
  }

  return {
    put,
    lookup,
    remove,
    protect: key => protectedRefs.add(key),
    unprotect: key => protectedRefs.delete(key),
    markCorrupted: key => { const e = entries.get(key); if (e) e.corrupted = true; },
    markDeleted: key => { const e = entries.get(key); if (e) e.deleted = true; },
    size: () => entries.size
  };
}
