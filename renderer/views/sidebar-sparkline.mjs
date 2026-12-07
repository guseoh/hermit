// U2-4: 왼쪽 패널 활동 스파크라인(패인별 1분×10칸 출력량 막대, 새 IPC·타이머 없음).
import {
  sparklineSettingKey,
  createActivityCounter,
  recordActivity,
  activityBuckets,
  sparkHeights
} from '../core/sidebar-model.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const counters = new Map(); // paneId -> { buckets: Uint32Array(10), startMin }

  function isEnabled() {
    try { return localStorage.getItem(sparklineSettingKey) !== '0'; } catch { return true; }
  }

  function setEnabled(on) {
    try { localStorage.setItem(sparklineSettingKey, on ? '1' : '0'); } catch {}
    window.scheduleTerminalList?.();
  }

  function record(paneId, charCount, now = Date.now()) {
    if (!paneId || !charCount) return;
    let state = counters.get(paneId);
    if (!state) {
      state = createActivityCounter(now);
      counters.set(paneId, state);
    }
    recordActivity(state, charCount, now);
  }

  function clear(paneId) {
    if (paneId) counters.delete(paneId);
  }

  function render(paneId, paneState, now = Date.now()) {
    if (!isEnabled()) return null;
    const state = counters.get(paneId);
    const buckets = activityBuckets(state, now);
    const heights = sparkHeights(buckets);
    const active = paneState === 'working' || paneState === 'running';

    const host = document.createElement('span');
    host.className = 'terminal-sparkline';
    host.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 10; i++) {
      const bar = document.createElement('span');
      bar.className = 'spark-bar';
      bar.style.height = heights[i] + 'px';
      if (active && i >= 7) bar.dataset.hot = 'true';
      host.append(bar);
    }
    return host;
  }

  window.hermitSidebarSparkline = {
    isEnabled,
    setEnabled,
    record,
    clear,
    render
  };
}
