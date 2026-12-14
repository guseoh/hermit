// Phase 7D: Unified chronological timeline & evidence index.
// Connects session -> turn -> handoff -> repo-change -> verify -> PR -> exit -> recovery
// ONLY when explicit linking evidence exists. Supports cursor pagination (latest 100 first)
// across 10,000+ events, dedup, out-of-order insertion, deleted source & gap markers.

export const TIMELINE_KINDS = Object.freeze([
  'session-created', 'turn-start', 'turn-done', 'turn-fail',
  'handoff', 'repo-change', 'verify', 'pr-event', 'exit', 'recovery', 'gap'
]);

const DEFAULT_PAGE_LIMIT = 100;

export function normalizeTimelineEvent(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Timeline event must be an object.');
  const kind = TIMELINE_KINDS.includes(raw.kind) ? raw.kind : 'turn-done';
  const at = Number.isFinite(raw.at) ? raw.at : 0;
  const sessionId = String(raw.sessionId ?? '');
  const runId = raw.runId ? String(raw.runId) : null;
  const nodeId = raw.nodeId ? String(raw.nodeId) : null;
  const attempt = Number.isInteger(raw.attempt) ? raw.attempt : null;
  const handoffId = raw.handoffId ? String(raw.handoffId) : null;
  const causeId = raw.causeId ? String(raw.causeId) : null;
  const prNumber = Number.isInteger(raw.prNumber) ? raw.prNumber : null;
  const eventId = raw.eventId
    ? String(raw.eventId)
    : `tl:${sessionId}:${runId || '-'}:${kind}:${attempt ?? '-'}:${at}:${handoffId || causeId || ''}`;

  // Git changes observed in a shared folder are explicitly marked '저장소 변경' unless directly attributed via worktree/attempt.
  const authoredByAgent = Boolean(raw.authoredByAgent && raw.worktreePath && raw.attemptId);
  const label = kind === 'repo-change' && !authoredByAgent
    ? (raw.label || '저장소 변경')
    : (raw.label || kind);

  return Object.freeze({
    eventId,
    kind,
    at,
    seq: Number.isInteger(raw.seq) ? raw.seq : 0,
    sessionId,
    runId,
    nodeId,
    attempt,
    handoffId,
    causeId,
    prNumber,
    failed: Boolean(raw.failed || kind === 'turn-fail' || (kind === 'verify' && raw.verdict === 'failed')),
    verdict: raw.verdict || null,
    label,
    summary: String(raw.summary ?? '').slice(0, 240),
    authoredByAgent,
    sourceDeleted: Boolean(raw.sourceDeleted),
    unsupportedReason: raw.unsupportedReason ? String(raw.unsupportedReason) : null,
    gapCount: Number.isInteger(raw.gapCount) ? raw.gapCount : 0,
    targetRef: raw.targetRef && typeof raw.targetRef === 'object' ? Object.freeze({ ...raw.targetRef }) : null
  });
}

export function createUnifiedTimeline({ maxEvents = 25000 } = {}) {
  const byId = new Map();
  const bySession = new Map(); // sessionId -> Set<eventId>
  const byHandoff = new Map(); // handoffId -> Set<eventId>
  let sortedCache = null;

  function indexEvent(ev) {
    if (ev.sessionId) {
      if (!bySession.has(ev.sessionId)) bySession.set(ev.sessionId, new Set());
      bySession.get(ev.sessionId).add(ev.eventId);
    }
    if (ev.handoffId) {
      if (!byHandoff.has(ev.handoffId)) byHandoff.set(ev.handoffId, new Set());
      byHandoff.get(ev.handoffId).add(ev.eventId);
    }
  }

  function add(raw) {
    const ev = normalizeTimelineEvent(raw);
    if (byId.has(ev.eventId)) return { ok: false, duplicate: true, event: byId.get(ev.eventId) };
    byId.set(ev.eventId, ev);
    indexEvent(ev);
    if (byId.size > maxEvents) {
      // Evict oldest key in insertion order
      const oldestKey = byId.keys().next().value;
      const old = byId.get(oldestKey);
      byId.delete(oldestKey);
      if (old?.sessionId) bySession.get(old.sessionId)?.delete(oldestKey);
      if (old?.handoffId) byHandoff.get(old.handoffId)?.delete(oldestKey);
    }
    sortedCache = null;
    return { ok: true, duplicate: false, event: ev };
  }

  function addMany(list) {
    let added = 0;
    for (const raw of list ?? []) {
      if (add(raw).ok) added++;
    }
    return added;
  }

  function getSortedDesc() {
    if (!sortedCache) {
      sortedCache = [...byId.values()].sort((a, b) => b.at - a.at || b.seq - a.seq || b.eventId.localeCompare(a.eventId));
    }
    return sortedCache;
  }

  // Cursor-based pagination: returns newest events first (default limit 100), cursor is the last returned eventId.
  function queryPage({
    cursor = null,
    limit = DEFAULT_PAGE_LIMIT,
    sessionId = null,
    runId = null,
    kinds = null,
    attempt = null,
    onlyFailed = false
  } = {}) {
    const cap = Math.max(1, Math.min(500, Number(limit) || DEFAULT_PAGE_LIMIT));
    const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null;
    const all = getSortedDesc();
    let startIdx = 0;
    if (cursor) {
      const idx = all.findIndex(e => e.eventId === cursor);
      startIdx = idx >= 0 ? idx + 1 : all.length;
    }
    const items = [];
    let nextCursor = null;
    for (let i = startIdx; i < all.length; i++) {
      const ev = all[i];
      if (sessionId && ev.sessionId !== sessionId) continue;
      if (runId && ev.runId !== runId) continue;
      if (kindSet && !kindSet.has(ev.kind)) continue;
      if (Number.isInteger(attempt) && ev.attempt !== attempt) continue;
      if (onlyFailed && !ev.failed) continue;
      items.push(ev);
      if (items.length === cap) {
        // Peek if there is any matching item after i
        for (let j = i + 1; j < all.length; j++) {
          const cand = all[j];
          if (sessionId && cand.sessionId !== sessionId) continue;
          if (runId && cand.runId !== runId) continue;
          if (kindSet && !kindSet.has(cand.kind)) continue;
          if (Number.isInteger(attempt) && cand.attempt !== attempt) continue;
          if (onlyFailed && !cand.failed) continue;
          nextCursor = ev.eventId;
          break;
        }
        break;
      }
    }
    return { items, nextCursor, hasMore: Boolean(nextCursor), totalStored: byId.size };
  }

  // Explicit evidence linkage: find failures on downstream session B linked via handoffId/causeId from session A in <= 2 hops.
  function findLinkedFailures(sessionId) {
    const ownIds = bySession.get(sessionId);
    if (!ownIds) return [];
    const handoffIds = new Set();
    for (const eid of ownIds) {
      const ev = byId.get(eid);
      if (ev?.handoffId) handoffIds.add(ev.handoffId);
    }
    const results = [];
    for (const hid of handoffIds) {
      const linked = byHandoff.get(hid);
      if (!linked) continue;
      for (const eid of linked) {
        const ev = byId.get(eid);
        if (ev && ev.failed) {
          results.push({
            handoffId: hid,
            fromSessionId: sessionId,
            targetSessionId: ev.sessionId,
            failureEvent: ev,
            hops: ev.sessionId === sessionId ? 1 : 2
          });
        }
      }
    }
    return results.sort((a, b) => b.failureEvent.at - a.failureEvent.at);
  }

  function markSourceDeleted(sessionId) {
    const ids = bySession.get(sessionId);
    if (!ids) return 0;
    let updated = 0;
    for (const eid of ids) {
      const ev = byId.get(eid);
      if (ev && !ev.sourceDeleted) {
        byId.set(eid, Object.freeze({ ...ev, sourceDeleted: true }));
        updated++;
      }
    }
    if (updated) sortedCache = null;
    return updated;
  }

  function removeSession(sessionId) {
    const ids = bySession.get(sessionId);
    if (!ids) return 0;
    let removed = 0;
    for (const eid of ids) {
      const ev = byId.get(eid);
      if (ev?.handoffId) {
        const hs = byHandoff.get(ev.handoffId);
        hs?.delete(eid);
        if (hs && hs.size === 0) byHandoff.delete(ev.handoffId);
      }
      if (byId.delete(eid)) removed++;
    }
    bySession.delete(sessionId);
    if (removed) sortedCache = null;
    return removed;
  }

  return {
    add,
    addMany,
    queryPage,
    findLinkedFailures,
    markSourceDeleted,
    removeSession,
    size: () => byId.size,
    hasSessionIndex: sid => bySession.has(sid)
  };
}

if (typeof window !== 'undefined') {
  window.hermitTimeline = createUnifiedTimeline();
  window.createUnifiedTimeline = createUnifiedTimeline;
}
