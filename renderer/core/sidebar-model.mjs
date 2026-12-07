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

// U2-4: 활동 스파크라인(패인당 1분 단위 10칸 출력 글자 수 계수기, 타이머 없이 읽을 때 칸 넘김).
export const sparklineSettingKey = 'hermit-sidebar-sparkline';

export function createActivityCounter(now = Date.now()) {
  return {
    buckets: new Uint32Array(10),
    startMin: Math.floor(now / 60000) - 9
  };
}

export function recordActivity(state, charCount, now = Date.now()) {
  if (!state || !(state.buckets instanceof Uint32Array) || state.buckets.length !== 10) return state;
  const nowMin = Math.floor(now / 60000);
  const lastMin = state.startMin + 9;
  const shift = nowMin - lastMin;
  if (shift > 0) {
    if (shift >= 10) {
      state.buckets.fill(0);
    } else {
      state.buckets.copyWithin(0, shift);
      state.buckets.fill(0, 10 - shift);
    }
    state.startMin = nowMin - 9;
  }
  const add = Number.isFinite(charCount) && charCount > 0 ? Math.floor(charCount) : 0;
  if (add > 0) state.buckets[9] = Math.min(0xffffffff, state.buckets[9] + add);
  return state;
}

export function activityBuckets(state, now = Date.now()) {
  const out = new Array(10).fill(0);
  if (!state || !(state.buckets instanceof Uint32Array) || state.buckets.length !== 10) return out;
  const nowMin = Math.floor(now / 60000);
  const lastMin = state.startMin + 9;
  const shift = nowMin - lastMin;
  if (shift >= 10) return out;
  if (shift <= 0) {
    for (let i = 0; i < 10; i++) out[i] = state.buckets[i];
    return out;
  }
  for (let i = 0; i < 10 - shift; i++) out[i] = state.buckets[i + shift];
  return out;
}

// 로그 척도 높이(2-12px), 해당 패인의 최댓값 기준.
export function sparkHeights(buckets) {
  const list = Array.isArray(buckets) ? buckets.slice(0, 10) : [];
  while (list.length < 10) list.push(0);
  let max = 0;
  for (const v of list) if (Number.isFinite(v) && v > max) max = v;
  if (max <= 0) return list.map(() => 2);
  const denom = Math.log1p(max);
  return list.map(v => {
    const n = Number.isFinite(v) && v > 0 ? v : 0;
    if (n <= 0) return 2;
    return Math.max(2, Math.min(12, 2 + Math.round((Math.log1p(n) / denom) * 10)));
  });
}

// U2-5: 최근 활동 메모리 링(최대 20개, 같은 패인+같은 상태 5초 합치기).
export const activityOpenKey = 'hermit-sidebar-activity-open';

export function createActivityFeed({ limit = 20, dedupeMs = 5000 } = {}) {
  const entries = []; // 최신이 앞(index 0)

  function push({ paneId, state, project = '', text = '', at = Date.now() } = {}) {
    if (!paneId || !state) return null;
    const existingIdx = entries.findIndex(e => e.paneId === paneId && e.state === state && Math.abs(at - e.at) <= dedupeMs);
    if (existingIdx >= 0) {
      const updated = { ...entries[existingIdx], project: project || entries[existingIdx].project, text: text || entries[existingIdx].text, at };
      entries.splice(existingIdx, 1);
      entries.unshift(updated);
      return updated;
    }
    const entry = { paneId, state, project, text, at };
    entries.unshift(entry);
    if (entries.length > limit) entries.length = limit;
    return entry;
  }

  function list(max = limit) {
    return entries.slice(0, Math.max(0, max));
  }

  function clear() {
    entries.length = 0;
  }

  return { push, list, clear, size: () => entries.length };
}

if (typeof window !== 'undefined') {
  window.hermitSidebarModel = {
    stateChipDefs,
    stateChipCounts,
    formatProjectSyncText,
    createProjectSummaryScheduler,
    sparklineSettingKey,
    createActivityCounter,
    recordActivity,
    activityBuckets,
    sparkHeights,
    activityOpenKey,
    createActivityFeed
  };
}
