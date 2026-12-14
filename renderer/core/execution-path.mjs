// Phase 8B: Critical path (current attempt confirmed work) + observed timing & bottleneck breakdown.
// Pure ESM — zero DOM dependencies.

// Legacy / confirmed current-attempt work critical path (kept 100% compatible).
export function executionPath(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  const rows = new Map(list.map(n => [n.id, n]));
  const memo = new Map(), visiting = new Set();
  const empty = { ids: [], ms: 0 };
  function visit(id) {
    if (memo.has(id)) return memo.get(id);
    if (!rows.has(id) || visiting.has(id)) return empty;
    visiting.add(id);
    const n = rows.get(id);
    const h = n.history?.findLast(v => v.attempt === n.attempt);
    const duration = Number.isFinite(h?.endedAt) && Number.isFinite(h.startedAt) ? Math.max(0, h.endedAt - h.startedAt) : 0;
    const before = (n.dependsOn || []).map(visit).reduce((a, b) => (b.ms > a.ms ? b : a), empty);
    const path = { ids: [...before.ids, id], ms: before.ms + duration };
    visiting.delete(id);
    memo.set(id, path);
    return path;
  }
  return list.map(n => visit(n.id)).reduce((a, b) => (b.ms > a.ms ? b : a), empty);
}

const BOTTLENECK_ACTIONS = Object.freeze({
  'slot-wait': '병렬 슬롯 상한(최대 4) 또는 쓰기 범위 충돌 확인',
  'verify-wait': '검증 프로필 실행 시간 확인',
  'gate-wait': '게이트 승인 처리',
  'conflict-block': 'Git 충돌 해소 후 재개',
  'scope-block': '쓰기 범위 위반 검토',
  'quota-wait': '공급자 한도 회복 또는 대체 모델 확인'
});

function attemptOf(node) {
  return node.history?.findLast(v => v.attempt === node.attempt) ?? null;
}

export function analyzeExecutionTiming(nodes = [], { planOrder = null } = {}) {
  const list = Array.isArray(nodes) ? nodes : [];
  const orderIndex = new Map();
  const orderList = Array.isArray(planOrder) && planOrder.length ? planOrder : list.map(n => n.id);
  orderList.forEach((id, idx) => orderIndex.set(id, idx));
  list.forEach((n, idx) => { if (!orderIndex.has(n.id)) orderIndex.set(n.id, orderIndex.size + idx); });

  const byId = new Map(list.map(n => [n.id, n]));

  // Kahn topological order (deterministic by planOrder)
  const indeg = new Map(list.map(n => [n.id, (n.dependsOn || []).filter(d => byId.has(d)).length]));
  const topo = [];
  const seen = new Set();
  while (topo.length < list.length) {
    const ready = list
      .filter(n => !seen.has(n.id) && indeg.get(n.id) === 0)
      .sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
    if (!ready.length) break; // cycle safety
    const pick = ready[0];
    topo.push(pick.id);
    seen.add(pick.id);
    for (const n of list) {
      if ((n.dependsOn || []).includes(pick.id)) indeg.set(n.id, indeg.get(n.id) - 1);
    }
  }

  let totalWorkMs = 0;
  let unknownCount = 0;
  let inProgressCount = 0;
  let priorFailedAttempts = 0;
  let minStart = Infinity;
  let maxEnd = -Infinity;

  const nodeMetrics = new Map();
  const bottlenecks = [];

  for (const n of list) {
    const history = Array.isArray(n.history) ? n.history : [];
    for (const h of history) {
      if (h.attempt !== n.attempt && h.status === 'failed') priorFailedAttempts++;
    }
    const cur = attemptOf(n);
    const hasStart = Number.isFinite(cur?.startedAt);
    const hasEnd = Number.isFinite(cur?.endedAt);
    const confirmed = hasStart && hasEnd;
    if (hasStart && !hasEnd) inProgressCount++;
    if (!confirmed) unknownCount++;

    const workMs = confirmed
      ? (Number.isFinite(cur.workMs) ? Math.max(0, cur.workMs) : Math.max(0, cur.endedAt - cur.startedAt))
      : 0;

    if (confirmed) {
      totalWorkMs += workMs;
      if (cur.startedAt < minStart) minStart = cur.startedAt;
      if (cur.endedAt > maxEnd) maxEnd = cur.endedAt;
    }

    // Separate post-ready resource wait (NOT dependency wait!)
    const readyAt = Number.isFinite(cur?.readyAt) ? cur.readyAt : (Number.isFinite(n.readyAt) ? n.readyAt : null);
    const slotWaitMs = Number.isFinite(cur?.slotWaitMs)
      ? Math.max(0, cur.slotWaitMs)
      : (readyAt !== null && hasStart && cur.startedAt > readyAt ? cur.startedAt - readyAt : 0);
    const verifyMs = Number.isFinite(cur?.verifyMs) ? Math.max(0, cur.verifyMs) : 0;
    const gateWaitMs = Number.isFinite(cur?.gateWaitMs) ? Math.max(0, cur.gateWaitMs) : 0;
    const blockWaitMs = Number.isFinite(cur?.blockWaitMs) ? Math.max(0, cur.blockWaitMs) : 0;
    const quotaWaitMs = Number.isFinite(cur?.quotaWaitMs) ? Math.max(0, cur.quotaWaitMs) : 0;

    if (slotWaitMs > 0) bottlenecks.push({ nodeId: n.id, title: n.title || n.id, cause: 'slot-wait', waitMs: slotWaitMs, action: BOTTLENECK_ACTIONS['slot-wait'] });
    if (verifyMs > 0) bottlenecks.push({ nodeId: n.id, title: n.title || n.id, cause: 'verify-wait', waitMs: verifyMs, action: BOTTLENECK_ACTIONS['verify-wait'] });
    if (gateWaitMs > 0) bottlenecks.push({ nodeId: n.id, title: n.title || n.id, cause: 'gate-wait', waitMs: gateWaitMs, action: BOTTLENECK_ACTIONS['gate-wait'] });
    if (blockWaitMs > 0) {
      const cause = n.blockedReason === 'scope' ? 'scope-block' : 'conflict-block';
      bottlenecks.push({ nodeId: n.id, title: n.title || n.id, cause, waitMs: blockWaitMs, action: BOTTLENECK_ACTIONS[cause] });
    }
    if (quotaWaitMs > 0) bottlenecks.push({ nodeId: n.id, title: n.title || n.id, cause: 'quota-wait', waitMs: quotaWaitMs, action: BOTTLENECK_ACTIONS['quota-wait'] });

    nodeMetrics.set(n.id, {
      workMs,
      observedMs: workMs + slotWaitMs + gateWaitMs + blockWaitMs + quotaWaitMs,
      slotWaitMs,
      verifyMs,
      gateWaitMs,
      blockWaitMs,
      quotaWaitMs,
      confirmed,
      inProgress: hasStart && !hasEnd
    });
  }

  function runDp(weightKey) {
    const best = new Map(); // id -> { ms, paths: [string[]] }
    for (const id of topo) {
      const n = byId.get(id);
      const w = nodeMetrics.get(id)?.[weightKey] ?? 0;
      const deps = (n.dependsOn || []).filter(d => best.has(d));
      if (!deps.length) {
        best.set(id, { ms: w, paths: [[id]] });
        continue;
      }
      let maxPrev = -1;
      let prevPaths = [];
      for (const d of deps) {
        const cand = best.get(d);
        if (cand.ms > maxPrev) {
          maxPrev = cand.ms;
          prevPaths = cand.paths.slice();
        } else if (cand.ms === maxPrev) {
          prevPaths.push(...cand.paths);
        }
      }
      best.set(id, {
        ms: maxPrev + w,
        paths: prevPaths.map(p => [...p, id])
      });
    }
    let overallMs = 0;
    let winningPaths = [];
    for (const id of topo) {
      const cand = best.get(id);
      if (!cand) continue;
      if (cand.ms > overallMs) {
        overallMs = cand.ms;
        winningPaths = cand.paths.slice();
      } else if (cand.ms === overallMs && overallMs > 0) {
        winningPaths.push(...cand.paths);
      }
    }
    // Sort tied paths deterministically by planOrder of nodes (preferring full path over strict prefix)
    winningPaths.sort((a, b) => {
      const len = Math.min(a.length, b.length);
      for (let i = 0; i < len; i++) {
        const diff = (orderIndex.get(a[i]) ?? 0) - (orderIndex.get(b[i]) ?? 0);
        if (diff !== 0) return diff;
      }
      return b.length - a.length;
    });
    return {
      ids: winningPaths[0] ?? [],
      ms: overallMs,
      hasTie: winningPaths.length > 1,
      tiedPaths: winningPaths
    };
  }

  const workPath = runDp('workMs');
  const observedPath = runDp('observedMs');
  const wallClockMs = Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd >= minStart
    ? maxEnd - minStart
    : observedPath.ms;

  bottlenecks.sort((a, b) => b.waitMs - a.waitMs);

  return {
    label: '완료 시도 기준',
    workPath,
    observedPath,
    totalWorkMs,
    wallClockMs,
    unknownCount,
    inProgressCount,
    priorFailedAttempts,
    bottlenecks,
    nodeMetrics: Object.fromEntries(nodeMetrics.entries())
  };
}
