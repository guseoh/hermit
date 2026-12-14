// Current attempt only. Missing end times are not estimated.
export function executionPath(nodes) {
  const rows = new Map(nodes.map(n => [n.id, n]));
  const memo = new Map(), visiting = new Set();
  const empty = { ids: [], ms: 0 };
  function visit(id) {
    if (memo.has(id)) return memo.get(id);
    if (!rows.has(id) || visiting.has(id)) return empty;
    visiting.add(id);
    const n = rows.get(id);
    const h = n.history?.findLast(v => v.attempt === n.attempt);
    const duration = Number.isFinite(h?.endedAt) && Number.isFinite(h.startedAt) ? Math.max(0,h.endedAt-h.startedAt) : 0;
    const before = (n.dependsOn || []).map(visit).reduce((a,b) => b.ms > a.ms ? b : a, empty);
    const path = { ids: [...before.ids,id], ms: before.ms+duration };
    visiting.delete(id);
    memo.set(id,path);
    return path;
  }
  return nodes.map(n => visit(n.id)).reduce((a,b) => b.ms > a.ms ? b : a, empty);
}
