

// 세션 누계는 재시도마다 다시 더하지 않는다. 세션 변경·카운터 역행은 미확인이다.
export function attemptUsage(current, baseline = null) {
  const delta = key => {
    const end = current?.[key], start = baseline ? baseline[key] : 0;
    if (!Number.isFinite(end) || !Number.isFinite(start) || start < 0 || end < start ||
      (baseline?.sessionId && baseline.sessionId !== current?.sessionId)) return null;
    return end - start;
  };
  const usd = delta('estimatedCostUsd');
  const out = {
    input: delta('input'),
    output: delta('output'),
    usd,
    costStatus: usd === null ? 'unknown' : (current?.costSource === 'billed' ? 'billed' : current?.costSource === 'reused-origin' ? 'reused-origin' : 'estimated')
  };
  if (current?.usageId) out.usageId = current.usageId;
  if (current?.costSource) out.costSource = current.costSource;
  return out;
}

export function bindAttempt(entry, pane, prompt, prior = null) {
  if (!entry || !pane) return;
  pane.workflowAttemptId = entry.attemptId;
  entry.promptChars = prompt.length;
  entry.usage = attemptUsage(null);
  if (prior) entry.baseline = { sessionId: prior.sessionId, input: prior.input, output: prior.output, estimatedCostUsd: prior.estimatedCostUsd };
}

export function captureAttempt(entry, taskId) {
  if (!entry) return;
  const pane = window.taskSessionInfo?.(taskId)?.pane;
  if (!pane || pane.workflowAttemptId !== entry.attemptId) return;
  entry.usage = attemptUsage(window.hermitSessions?.get?.(pane.id), entry.baseline);
  const sample = pane.resourceObservation;
  if (sample?.attemptId === entry.attemptId) entry.resources = { at: sample.at, cpuMs: sample.cpuMs, bytes: sample.bytes, outputBytes: sample.outputBytes };
  entry.promptMs = pane.promptLatencyMs ?? null;
}

// Phase 8B: Deduplicates usageId, sums retry attempts, separates billed / api-estimated / reused-origin / unknown.
// Reused origin cost is NEVER added to new run cost (knownUsd).
export function summarizeRunCost(history = []) {
  const list = Array.isArray(history) ? history : [];
  const seenUsageIds = new Set();
  let billedUsd = 0;
  let estimatedUsd = 0;
  let reusedOriginUsd = 0;
  let unknown = 0;
  let duplicatesIgnored = 0;
  let counted = 0;

  for (const item of list) {
    const usage = item?.usage;
    const usageId = usage?.usageId ?? item?.usageId ?? null;
    if (usageId) {
      if (seenUsageIds.has(usageId)) {
        duplicatesIgnored++;
        continue;
      }
      seenUsageIds.add(usageId);
    }
    const source = usage?.costSource
      ?? item?.costSource
      ?? (usage?.costStatus === 'billed' ? 'billed' : usage?.costStatus === 'reused-origin' ? 'reused-origin' : (Number.isFinite(usage?.usd) ? 'api-estimated' : 'unknown'));

    if (source === 'reused-origin') {
      if (Number.isFinite(usage?.usd) && usage.usd >= 0) reusedOriginUsd += usage.usd;
      counted++;
      continue; // Reused origin cost is NEVER mixed into new run cost!
    }
    if (Number.isFinite(usage?.usd) && usage.usd >= 0) {
      if (source === 'billed') billedUsd += usage.usd;
      else estimatedUsd += usage.usd;
      counted++;
    } else {
      unknown++;
    }
  }

  const knownUsd = billedUsd + estimatedUsd;
  return {
    knownUsd,
    billedUsd,
    estimatedUsd,
    reusedOriginUsd,
    unknown,
    duplicatesIgnored,
    totalUsd: unknown || (!counted && !list.length) ? null : knownUsd
  };
}

export function attemptTotals(history) {
  const s = summarizeRunCost(history);
  return {
    knownUsd: s.knownUsd,
    unknown: s.unknown,
    totalUsd: s.unknown || !(history?.length) ? null : s.knownUsd
  };
}
