// Phase 9E: Variable-height virtual list windowing, hidden terminal output buffering,
// and shared coalesced timer ticker (pure ESM, usable in Node tests & Electron renderer).

export const VIRTUAL_THRESHOLD = 80;
export const DEFAULT_ROW_HEIGHT = 44;
export const DEFAULT_OVERSCAN = 6;

// Computes visible index range [start, end) + top/bottom spacer heights for variable-height rows.
// Always includes pinnedKey (e.g. focused or dragged row) so keyboard focus and drag are never dropped.
export function computeVirtualWindow({
  items = [],
  scrollTop = 0,
  viewportHeight = 600,
  getKey = (item, i) => item?.id ?? String(i),
  getHeight = () => DEFAULT_ROW_HEIGHT,
  overscan = DEFAULT_OVERSCAN,
  threshold = VIRTUAL_THRESHOLD,
  pinnedKey = null
} = {}) {
  const total = items.length;
  if (total <= threshold) {
    return {
      virtualized: false,
      start: 0,
      end: total,
      totalHeight: 0,
      topSpacer: 0,
      bottomSpacer: 0,
      visibleIndices: Array.from({ length: total }, (_, i) => i)
    };
  }

  const heights = new Float64Array(total);
  const offsets = new Float64Array(total + 1);
  for (let i = 0; i < total; i++) {
    const h = Math.max(16, Number(getHeight(items[i], i)) || DEFAULT_ROW_HEIGHT);
    heights[i] = h;
    offsets[i + 1] = offsets[i] + h;
  }
  const totalHeight = offsets[total];
  const clampedScroll = Math.max(0, Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight)));
  const viewBottom = clampedScroll + Math.max(1, viewportHeight);

  // Binary search first index whose bottom > clampedScroll
  let lo = 0, hi = total - 1, first = total;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] > clampedScroll) {
      first = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  const start = Math.max(0, Math.min(total, first) - overscan);

  let last = start;
  while (last < total && offsets[last] < viewBottom) last++;
  const end = Math.min(total, last + overscan);

  const visibleIndices = [];
  for (let i = start; i < end; i++) visibleIndices.push(i);

  if (pinnedKey != null) {
    const pinIdx = items.findIndex((it, i) => getKey(it, i) === pinnedKey);
    if (pinIdx >= 0 && (pinIdx < start || pinIdx >= end)) {
      if (pinIdx < start) visibleIndices.unshift(pinIdx);
      else visibleIndices.push(pinIdx);
    }
  }

  return {
    virtualized: true,
    start,
    end,
    totalHeight,
    topSpacer: offsets[start],
    bottomSpacer: Math.max(0, totalHeight - offsets[end]),
    visibleIndices
  };
}

// Preserves scroll anchor when rows above the current anchor change height or fold/unfold.
export function adjustScrollForAnchor({
  prevOffset = 0,
  nextOffset = 0,
  scrollTop = 0
} = {}) {
  const delta = nextOffset - prevOffset;
  return Math.max(0, scrollTop + delta);
}

// Separates hidden terminal rendering from PTY data ingestion without closing the PTY.
// Preserves Korean, Emoji, and ANSI escape sequences losslessly across hide/reveal cycles.
export function createHiddenTerminalBuffer({ maxBytes = 2 * 1024 * 1024 } = {}) {
  const panes = new Map(); // paneId -> { hidden, chunks: string[], bytes, totalDroppedBytes }

  function ensure(paneId) {
    let st = panes.get(paneId);
    if (!st) {
      st = { hidden: false, chunks: [], bytes: 0, totalDroppedBytes: 0 };
      panes.set(paneId, st);
    }
    return st;
  }

  function setHidden(paneId, hidden, flushFn = null) {
    const st = ensure(paneId);
    st.hidden = Boolean(hidden);
    if (!st.hidden && st.chunks.length > 0) {
      const merged = st.chunks.join('');
      st.chunks = [];
      st.bytes = 0;
      if (typeof flushFn === 'function') flushFn(merged);
      return merged;
    }
    return '';
  }

  function ingest(paneId, chunk, writeNowFn = null) {
    if (typeof chunk !== 'string' || !chunk.length) return { buffered: false };
    const st = ensure(paneId);
    if (!st.hidden) {
      if (typeof writeNowFn === 'function') writeNowFn(chunk);
      return { buffered: false };
    }
    st.chunks.push(chunk);
    st.bytes += chunk.length * 2; // UTF-16 byte estimate
    while (st.bytes > maxBytes && st.chunks.length > 1) {
      const dropped = st.chunks.shift();
      st.bytes -= dropped.length * 2;
      st.totalDroppedBytes += dropped.length * 2;
    }
    return { buffered: true, bufferedBytes: st.bytes };
  }

  function dispose(paneId) {
    return panes.delete(paneId);
  }

  return {
    setHidden,
    ingest,
    dispose,
    isHidden: paneId => Boolean(panes.get(paneId)?.hidden),
    bufferedBytes: paneId => panes.get(paneId)?.bytes ?? 0,
    activePaneCount: () => panes.size
  };
}

// Shared coalesced timer for sparklines, elapsed seconds, and periodic UI refreshes.
export function createSharedTicker({ intervalMs = 1000, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
  const listeners = new Set();
  let timer = null;
  let paused = false;

  function startIfNeeded() {
    if (timer || paused || listeners.size === 0) return;
    timer = setIntervalFn(() => {
      if (paused) return;
      const ts = Date.now();
      for (const fn of [...listeners]) {
        try { fn(ts); } catch {}
      }
    }, intervalMs);
  }

  function stopIfIdle() {
    if (timer && (paused || listeners.size === 0)) {
      clearIntervalFn(timer);
      timer = null;
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    startIfNeeded();
    return () => {
      listeners.delete(fn);
      stopIfIdle();
    };
  }

  function setPaused(value) {
    paused = Boolean(value);
    if (paused) stopIfIdle();
    else startIfNeeded();
  }

  return {
    subscribe,
    setPaused,
    subscriberCount: () => listeners.size,
    isRunning: () => timer !== null
  };
}

if (typeof window !== 'undefined') {
  window.hermitVirtualList = {
    VIRTUAL_THRESHOLD,
    DEFAULT_ROW_HEIGHT,
    DEFAULT_OVERSCAN,
    computeVirtualWindow,
    adjustScrollForAnchor,
    createHiddenTerminalBuffer,
    createSharedTicker
  };
  window.hermitSharedTicker = createSharedTicker({ intervalMs: 1000 });
}
