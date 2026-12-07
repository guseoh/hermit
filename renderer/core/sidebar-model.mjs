// U2: 왼쪽 패널 순수 로직(상태 칩 4개 개수, 프로젝트 요약 스케줄러, 활동 스파크라인, 최근 활동 링).
// DOM 없이 node --test로 검증한다.

export const stateChipDefs = Object.freeze([
  Object.freeze({ id: 'working', icon: 'working', label: '작업 중', states: Object.freeze(['working', 'running', 'progress']) }),
  Object.freeze({ id: 'waiting', icon: 'waiting', label: '입력 대기', states: Object.freeze(['waiting']) }),
  Object.freeze({ id: 'failed', icon: 'failed', label: '실패', states: Object.freeze(['failed']) }),
  Object.freeze({ id: 'done', icon: 'done', label: '완료', states: Object.freeze(['done']) })
]);

// 상태 칩 4개(작업 중·입력 대기·실패·완료) 개수를 센다.
export function stateChipCounts(items) {
  const counts = { working: 0, waiting: 0, failed: 0, done: 0 };
  for (const item of items ?? []) {
    const st = item?.state;
    if (st === 'working' || st === 'running' || st === 'progress') counts.working++;
    else if (st === 'waiting') counts.waiting++;
    else if (st === 'failed') counts.failed++;
    else if (st === 'done') counts.done++;
  }
  return counts;
}

export function formatProjectSyncText(summary) {
  if (!summary) return '—';
  if (!summary.hasUpstream) return '원격 없음';
  const parts = [];
  if (summary.ahead > 0) parts.push(`↑${summary.ahead}`);
  if (summary.behind > 0) parts.push(`↓${summary.behind}`);
  return parts.length ? parts.join(' ') : '동기화됨';
}

// 프로젝트 요약 스케줄러: 접힌 프로젝트는 읽지 않고, 프로젝트마다 30초에 1회까지, 동시 2개까지만 실행한다.
export function createProjectSummaryScheduler({
  fetchSummary,
  now = Date.now,
  minIntervalMs = 30000,
  maxConcurrent = 2,
  onUpdate = () => {}
} = {}) {
  const cache = new Map();     // key -> { data, fetchedAt }
  const inflight = new Set();  // key
  const queuedKeys = new Set();// key
  const queue = [];            // { key, folder }

  const keyOf = folder => String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

  function get(folder) {
    const k = keyOf(folder);
    return k && cache.has(k) ? cache.get(k).data : undefined;
  }

  function pump() {
    while (inflight.size < maxConcurrent && queue.length > 0) {
      const task = queue.shift();
      queuedKeys.delete(task.key);
      inflight.add(task.key);
      Promise.resolve()
        .then(() => fetchSummary(task.folder))
        .then(result => {
          const prev = cache.get(task.key);
          cache.set(task.key, { data: result, fetchedAt: now() });
          if (JSON.stringify(prev?.data) !== JSON.stringify(result)) onUpdate(task.folder, result);
        })
        .catch(() => {
          // 실패하면 이전 값을 유지하되, 즉시 재시도 폭주를 막기 위해 시각만 기록한다.
          const prev = cache.get(task.key);
          cache.set(task.key, { data: prev?.data, fetchedAt: now() });
        })
        .finally(() => {
          inflight.delete(task.key);
          pump();
        });
    }
  }

  function request(folder, { expanded = true } = {}) {
    if (!folder || !expanded || typeof fetchSummary !== 'function') return false;
    const key = keyOf(folder);
    if (!key || inflight.has(key) || queuedKeys.has(key)) return false;
    const entry = cache.get(key);
    if (entry && entry.fetchedAt && (now() - entry.fetchedAt) < minIntervalMs) return false;
    queuedKeys.add(key);
    queue.push({ key, folder });
    pump();
    return true;
  }

  return {
    get,
    request,
    inflightCount: () => inflight.size,
    queuedCount: () => queue.length
  };
}

if (typeof window !== 'undefined') {
  window.hermitSidebarModel = {
    stateChipDefs,
    stateChipCounts,
    formatProjectSyncText,
    createProjectSummaryScheduler
  };
}
