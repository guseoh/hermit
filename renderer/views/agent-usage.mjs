// 에이전트 사용량 상태바 세그먼트 + 팝오버(renderer/views/agent-usage.mjs).
// Codex(app-server 한도·planType), Claude(OAuth 5h/7d 한도 + 세부 화면의 로컬 기록), Antigravity(소진 감지).
// 상태바 세그먼트를 누르면 그 에이전트의 탭이 열린다. '전체' 탭은 모든 에이전트를 한눈에 보여 준다.
import { agoText } from '../core/time-format.mjs';
export const prefsStorageKey = 'hermit-usage-prefs-v1';
export const cacheStorageKey = 'hermit-usage-cache-v1';

const AGY_QUOTA_PATTERN = /(?:Individual quota reached|exhausted your quota|RESOURCE_EXHAUSTED|quota exceeded|quota_exceeded)/i;
const AGY_EXHAUSTED_TTL_MS = 15 * 60 * 1000;
const CODE_OR_TEST_LINE_RE = /(?:^\s*(?:const|let|var|export|return|\/\/|\*|\+|-)\b.*\/.*\/|detect(?:AgyQuotaExhausted|QuotaLimit)\s*\(|assert\.)/;
const PROVIDER_META = {
  claude: { name: 'Claude', icon: 'claude-logo' },
  codex: { name: 'Codex', icon: 'openai-logo' },
  agy: { name: 'Antigravity', icon: 'agy-mark' }
};
const PROVIDERS = ['claude', 'codex', 'agy'];

export function tightestWindow(entry) {
  const candidates = [entry?.session, entry?.weekly].filter(w => w && Number.isFinite(w.usedPercent));
  if (!candidates.length) return null;
  return candidates.reduce((best, cur) => (cur.usedPercent > best.usedPercent ? cur : best));
}

export function displayPercent(usedPercent, mode = 'remaining') {
  if (!Number.isFinite(usedPercent)) return null;
  const clamped = Math.max(0, Math.min(100, usedPercent));
  return mode === 'used' ? Math.round(clamped) : Math.max(0, Math.round(100 - clamped));
}

// 한도 의미(Phase 4, UI-U02·U03·U06): 값의 출처와 신선도. 공식 한도 조회 값과 이 PC의 로컬 기록·소진 감지를 같은 값처럼 보이지 않게 한다.
export const limitSources = {
  codex: 'Codex app-server 한도 조회(공식 값)',
  claude: 'Claude 계정 한도 조회(OAuth, 공식 값) — 로컬 토큰 기록은 별도 참고값',
  agy: 'agy /usage 조회(모델 그룹 중 가장 빠듯한 값), 조회되지 않으면 터미널 소진 감지만'
};
export const staleAfterMs = 15 * 60 * 1000;
// 마지막 조회가 얼마 전인지와 오래됐는지. 조회한 적 없으면 null.
export function freshness(updatedAt, now = Date.now()) {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  const minutes = Math.max(0, Math.round((now - updatedAt) / 60000));
  return { stale: now - updatedAt > staleAfterMs, text: minutes < 1 ? '방금 조회' : minutes < 60 ? minutes + '분 전 조회' : Math.floor(minutes / 60) + '시간 전 조회' };
}

export function limitSeverity(usedPercent) {
  if (!Number.isFinite(usedPercent)) return 'normal';
  const remaining = Math.max(0, 100 - usedPercent);
  if (remaining < 10) return 'critical';
  if (remaining < 25) return 'warn';
  return 'normal';
}

function entrySeverity(entry) {
  if (!entry) return 'normal';
  if (entry.status === 'exhausted') return 'critical';
  const tight = entry.status === 'ok' ? tightestWindow(entry) : null;
  return tight ? limitSeverity(tight.usedPercent) : 'normal';
}

const severityRank = { normal: 0, warn: 1, critical: 2 };

// 하나만 보일 때(요약 설정, 가장 좁은 창)의 대표(순수 함수): 가장 부족한 에이전트.
// 위험한 정도(소진·10% 아래 → 25% 아래)가 같으면 지금 터미널의 에이전트를 먼저 고른다.
// 숨겨진 나머지 에이전트 중 경고/위험 상태가 있으면 otherSeverity로 알려 놓치지 않게 한다.
export function pickSummaryUsage(shown = [], entries = {}, active = null) {
  if (!Array.isArray(shown) || !shown.length) return { primary: null, othersCount: 0, otherSeverity: 'normal' };
  const worst = Math.max(...shown.map(id => severityRank[entrySeverity(entries[id])]));
  const primary = active && shown.includes(active) && severityRank[entrySeverity(entries[active])] === worst
    ? active
    : shown.slice().sort((a, b) => {
      const rankDiff = severityRank[entrySeverity(entries[b])] - severityRank[entrySeverity(entries[a])];
      if (rankDiff !== 0) return rankDiff;
      const usedA = entries[a]?.status === 'ok' ? (tightestWindow(entries[a])?.usedPercent ?? -1) : -1;
      const usedB = entries[b]?.status === 'ok' ? (tightestWindow(entries[b])?.usedPercent ?? -1) : -1;
      return usedB - usedA;
    })[0];
  let otherSeverity = 'normal';
  for (const id of shown) {
    if (id === primary) continue;
    const sev = entrySeverity(entries[id]);
    if (severityRank[sev] > severityRank[otherSeverity]) otherSeverity = sev;
  }
  return { primary, othersCount: Math.max(0, shown.length - 1), otherSeverity };
}

// 상태바 블록 게이지(순수 함수): 100% → █████, 71% → ███▓░, 18% → █░░░░.
export function formatBlockGauge(percent, width = 5) {
  if (!Number.isFinite(percent)) return '';
  const w = Math.max(1, Math.round(width));
  const clamped = Math.max(0, Math.min(100, percent));
  const exact = (clamped / 100) * w;
  let full = Math.floor(exact);
  const rem = exact - full;
  let partial = '';
  if (full < w) {
    if (rem >= 0.75) full += 1;
    else if (rem >= 0.3) partial = '▓';
  }
  const empty = Math.max(0, w - full - (partial ? 1 : 0));
  return '█'.repeat(full) + partial + '░'.repeat(empty);
}

export function formatCompactUsageWindow({
  label = '5h',
  usedPercent,
  resetsAtSec,
  mode = 'remaining',
  gaugeStyle = 'block',
  showReset = true,
  nowMs = Date.now(),
  width = 5
} = {}) {
  const pct = displayPercent(usedPercent, mode);
  if (pct === null) return `${label} —`;
  const parts = [label];
  if (gaugeStyle === 'block') parts.push(formatBlockGauge(pct, width));
  parts.push(`${pct}%`);
  if (showReset) {
    const rel = formatResetRelative(resetsAtSec, nowMs, true);
    if (rel) parts.push(`(${rel})`);
  }
  return parts.join(' ');
}

export function formatResetRelative(resetsAtSec, nowMs = Date.now(), compact = false) {
  if (!Number.isFinite(resetsAtSec) || resetsAtSec <= 0) return '';
  const diffMin = Math.max(0, Math.round((resetsAtSec * 1000 - nowMs) / 60000));
  const days = Math.floor(diffMin / 1440);
  const hours = Math.floor((diffMin % 1440) / 60);
  const mins = diffMin % 60;
  if (compact) {
    if (days > 0) return `${days}d`;
    if (hours > 0) return `${hours}h`;
    return `${mins}m`;
  }
  if (days > 0) return `${days}일 ${hours}시간 후 초기화`;
  if (hours > 0) return mins > 0 ? `${hours}시간 ${mins}분 후 초기화` : `${hours}시간 후 초기화`;
  return `${mins}분 후 초기화`;
}

// 상태바에 적는 채워지는 때: '50분 뒤' · '3시간 뒤' · '4일 뒤'.
export function formatResetShort(resetsAtSec, nowMs = Date.now()) {
  if (!Number.isFinite(resetsAtSec) || resetsAtSec <= 0) return '';
  const minutes = Math.max(0, Math.round((resetsAtSec * 1000 - nowMs) / 60000));
  if (minutes >= 1440) return Math.floor(minutes / 1440) + '일 뒤';
  if (minutes >= 60) return Math.floor(minutes / 60) + '시간 뒤';
  return minutes + '분 뒤';
}

// 초기화 시각을 "오후 3:20"(오늘) 또는 "12. 4. (목) 오후 3:20"(다른 날)로 적는다.
export function formatResetClock(resetsAtSec, nowMs = Date.now()) {
  if (!Number.isFinite(resetsAtSec) || resetsAtSec <= 0) return '';
  const at = new Date(resetsAtSec * 1000);
  const now = new Date(nowMs);
  const sameDay = at.toDateString() === now.toDateString();
  const time = at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return time;
  return at.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' }) + ' ' + time;
}

export const formatAgo = agoText;

export function detectAgyQuotaExhausted(text) {
  if (typeof text !== 'string' || !text) return null;
  const clean = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  const matchedLine = clean.split(/\r?\n/).find(line => line.trim() && !CODE_OR_TEST_LINE_RE.test(line) && AGY_QUOTA_PATTERN.test(line));
  if (!matchedLine) return null;
  const modelMatch = matchedLine.match(/(?:on\s+model|model|on)\s+([a-z0-9._-]{3,40})/i);
  return { detected: true, model: modelMatch?.[1] ?? null };
}

// 상태바와 전체 보기는 로컬 대화 기록을 쓰지 않는다. 같은 상세를 다시 열어도 한 번만 읽는다.
export function createLocalUsageReader(scan) {
  let pending;
  return (view, open) => {
    if (view !== 'claude' || !open) return null;
    pending ??= Promise.resolve().then(scan).finally(() => { pending = null; });
    return pending;
  };
}

function compactTokens(value) {
  if (value >= 1e6) return (value / 1e6).toFixed(value >= 1e7 ? 0 : 1) + 'M';
  if (value >= 1e3) return Math.round(value / 1e3) + 'k';
  return String(value ?? 0);
}
const formatUsd = value => '$' + Number(value ?? 0).toFixed(value >= 100 ? 0 : 2);

export function createInitialLimitsState() {
  return {
    codex: { provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    claude: { provider: 'claude', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    agy: { provider: 'agy', installed: false, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: 0 }
  };
}

// 자동 갱신 예약(F6): 보일 때만 every마다 한 번. 가려진 동안 때가 지났으면 다시 보일 때 한 번만 조회한다.
export function createRefreshSchedule({ every, refresh, visible, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let last = null, timer = null;
  function arm() {
    if (timer != null) clearTimer(timer);
    timer = setTimer(check, Math.max(0, last == null ? 0 : last + every - now()));
  }
  function check() {
    timer = null;
    if (!visible()) return; // 다시 보일 때 wake가 잇는다
    if (last == null || now() - last >= every) { last = now(); refresh(); }
    arm();
  }
  return { start: check, wake: check, stop: () => { if (timer != null) clearTimer(timer); timer = null; } };
}

// agy는 CLI를 통째로 띄워(약 140MB, 20~35초) 묻는다. 도는 agy가 없으면 값이 줄지 않으므로 드물게만 묻는다.
// '오래된 값'으로 바뀌는 15분보다 짧게 둔다. 단추를 눌러 직접 고르면 늘 바로 묻는다.
export const agyIdleEveryMs = 14 * 60 * 1000;
export function dueProviders(providers, { now = Date.now(), agyAskedAt = 0, agyRunning = false } = {}) {
  return providers.filter(provider => provider !== 'agy' || agyRunning || now - agyAskedAt >= agyIdleEveryMs);
}

export function mergeLimitsData(current, incoming) {
  const next = { ...current };
  if (!incoming || typeof incoming !== 'object') return next;
  for (const provider of PROVIDERS) {
    const entry = incoming[provider];
    if (!entry || typeof entry !== 'object') continue;
    const prev = next[provider];
    const incomingAt = Number(entry.updatedAt) || 0;
    const prevAt = Number(prev?.updatedAt) || 0;
    // 시작 직후 메인 프로세스의 초기 빈 상태(updatedAt=0)가 직전 캐시 값을 덮어쓰지 않게 지킨다.
    // 요청 제한·조회 실패로 새 값이 없을 때도 지난 값과 그 시각을 두고 까닭만 붙인다.
    if (incomingAt === 0 && prevAt > 0) {
      if (prev.status === 'ok' && ['rate-limited', 'failed'].includes(entry.status)) next[provider] = { ...prev, heldReason: entry.reason };
      continue;
    }
    next[provider] = entry;
  }
  return next;
}

export function readUsageCache(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const out = {};
  let found = false;
  for (const provider of PROVIDERS) {
    const entry = parsed[provider];
    if (!entry || typeof entry !== 'object') continue;
    const updatedAt = Number(entry.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue;
    out[provider] = { ...entry, provider, updatedAt };
    found = true;
  }
  return found ? out : null;
}

export function serializeUsageCache(data) {
  const out = {};
  for (const provider of PROVIDERS) {
    const entry = data?.[provider];
    if (!entry || !Number.isFinite(entry.updatedAt) || entry.updatedAt <= 0) continue;
    if (entry.status === 'ok' || entry.status === 'signed-out' || entry.status === 'stale-token' || entry.status === 'missing') {
      out[provider] = entry;
    }
  }
  return JSON.stringify(out);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const popover = document.getElementById('agent-usage-popover');

  let prefs = { mode: 'remaining' };
  try {
    const raw = JSON.parse(localStorage.getItem(prefsStorageKey) ?? '{}');
    if (raw.mode === 'used' || raw.mode === 'remaining') prefs.mode = raw.mode;
  } catch {}
  const savePrefs = () => localStorage.setItem(prefsStorageKey, JSON.stringify(prefs));

  let data = mergeLimitsData(createInitialLimitsState(), readUsageCache(localStorage.getItem(cacheStorageKey)));
  const saveCache = () => {
    try { localStorage.setItem(cacheStorageKey, serializeUsageCache(data)); } catch {}
  };
  let claudeLocal = null;
  let agyExhausted = null; // { model, at }
  const pendingProviders = new Set();
  let claudeRefreshQueued = false;
  const isLoading = (target = 'all') => (target === 'all' ? pendingProviders.size > 0 : pendingProviders.has(target));
  let view = 'all'; // 'all' | 'claude' | 'codex' | 'agy'
  let anchorSegment = null;
  let closedAt = 0;
  let closedAnchor = null;

  const modeSuffix = () => (prefs.mode === 'remaining' ? '남음' : '사용');
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function effectiveEntry(provider) {
    const base = data[provider] ?? { provider, installed: false, status: 'missing', reason: 'CLI 없음' };
    if (provider === 'agy' && agyExhausted) {
      if (Date.now() - agyExhausted.at > AGY_EXHAUSTED_TTL_MS) {
        agyExhausted = null;
        return base;
      }
      if (base.status === 'ok' && (base.updatedAt || 0) >= agyExhausted.at) {
        agyExhausted = null;
        return base;
      }
      return {
        ...base,
        installed: true,
        status: 'exhausted',
        reason: agyExhausted.model ? `한도 소진 · ${agyExhausted.model}` : '한도 소진',
        updatedAt: agyExhausted.at
      };
    }
    return base;
  }

  function availableProviders() {
    return PROVIDERS.filter(provider => effectiveEntry(provider).installed !== false);
  }

  function makeMeter(usedPercent, ariaLabel) {
    const meter = document.createElement('meter');
    meter.min = 0;
    meter.max = 100;
    meter.value = displayPercent(usedPercent, prefs.mode) ?? 0;
    meter.dataset.severity = limitSeverity(usedPercent);
    meter.setAttribute('aria-label', ariaLabel);
    return meter;
  }

  // 지금 터미널(또는 고른 작업)의 에이전트. 상태바에서 이름을 밝게 한다(다른 에이전트를 흐리게 하지는 않는다).
  function activeAgent() {
    // currentPane·panes는 renderer.js의 최상위 const라 window 속성이 아니다(모듈에서 이름으로 읽는다).
    // 포커스가 있는 터미널(스크래치 포함)을 먼저, 없으면 지금 탭의 터미널.
    const all = typeof panes !== 'undefined' ? [...panes.values()] : [];
    const pane = all.find(item => item.section?.contains(document.activeElement))
      ?? (typeof currentPane === 'function' ? currentPane() : null);
    const running = window.hermitTerminalConfig?.runningAgent(pane);
    if (PROVIDERS.includes(running)) return running;
    // 일반 셸에 초점이 있으면 다른 칸이나 직전에 고른 작업의 에이전트를 쓰지 않는다.
    if (pane && !pane.tab?.task) return null;
    const provider = window.actionTask?.()?.provider;
    return PROVIDERS.includes(provider) ? provider : null;
  }

  // 사용량 단추 하나(설계 H-5): 쓰는 에이전트 모두의 5시간·주간 막대와 남은 양, 채워지는 때.
  // 공간이 모자라면 아래 단계를 차례로 써 본다. 어느 단계에서도 가장 부족한 값은 남는다.
  //   noname 이름 · trim 저빈도 시스템 단추 · noreset 채워지는 때 · single 더 부족한 쪽만 · tight Git·키힌트 줄임 · mini 막대·라벨 · worst 가장 부족한 에이전트만
  // 에이전트별 숨김(설정의 상태바 위젯)은 단추 안의 그 에이전트 칸에만 적용한다.
  const bar = document.getElementById('agent-usage');
  const usageButton = document.getElementById('usage-button');
  const overflowing = () => bar.scrollWidth > bar.clientWidth + 1;
  const squeezeLevels = ['noname', 'noname trim', 'noname trim noreset', 'noname trim single', 'noname trim single noreset',
    'noname trim single noreset tight', 'noname trim single noreset tight mini', 'noname trim single noreset tight mini worst'];
  function fitBar() {
    if (!bar) return;
    delete bar.dataset.squeeze;
    for (const level of squeezeLevels) {
      if (!overflowing()) return;
      bar.dataset.squeeze = level;
    }
  }
  let fitFrame = 0;
  const scheduleFit = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(fitBar); };
  if (bar && typeof ResizeObserver === 'function') new ResizeObserver(scheduleFit).observe(bar);
  // 다른 모듈이 상태바 내용을 바꿔도(Git 칩 등) 다시 맞춘다. bar 자신의 data-squeeze는 보지 않는다(되먹임 방지).
  if (bar && typeof MutationObserver === 'function') new MutationObserver(scheduleFit).observe(bar, { subtree: true, childList: true, characterData: true, attributeFilter: ['hidden'] });

  // 한 창(5시간·주간)의 글자·숫자·심각도. 조회한 값이 없으면 —(확인된 0%와 다르다).
  function windowText(win) {
    if (!win || !Number.isFinite(win.usedPercent)) return { text: '—', pct: null, severity: '' };
    const pct = displayPercent(win.usedPercent, prefs.mode);
    return { text: pct + '%', pct, severity: limitSeverity(win.usedPercent) };
  }

  function miniBar(pct, severity) {
    const track = el('span', 'usage-mini-bar');
    track.setAttribute('aria-hidden', 'true');
    if (severity) track.dataset.severity = severity;
    // 조회한 값이 없으면 빈 트랙만 둔다(— 와 함께, 칸 높이가 다른 에이전트와 같게).
    if (pct === null) track.dataset.empty = 'true';
    const fill = el('span', 'usage-mini-fill');
    fill.style.width = Math.max(0, Math.min(100, pct ?? 0)) + '%';
    track.append(fill);
    return track;
  }

  function agentPart(provider, active) {
    const meta = PROVIDER_META[provider];
    const entry = effectiveEntry(provider);
    const sbCfg = window.hermitStatusbar?.getConfig?.() ?? { gaugeStyle: 'text', showReset: true };
    const part = el('span', 'usage-agent');
    part.dataset.provider = provider;
    if (provider === active) part.dataset.active = 'true';
    const mark = el('span', 'agent-mark');
    mark.dataset.provider = provider;
    mark.setAttribute('aria-hidden', 'true');
    setPanelIcon(mark, provider === 'claude' ? 'claude-logo' : provider === 'codex' ? 'openai-logo' : 'agy-mark');
    part.append(mark, el('span', 'usage-name', provider === 'agy' ? 'agy' : meta.name));
    const renderWin = (cls, label, win) => {
      const info = windowText(win);
      const node = el('span', cls);
      node.append(el('span', 'usage-label', label));
      if (info.pct !== null) {
        const block = el('span', 'usage-block-gauge', formatBlockGauge(info.pct, 5));
        block.setAttribute('aria-hidden', 'true');
        if (info.severity) block.dataset.severity = info.severity;
        node.append(block);
      }
      node.append(miniBar(info.pct, info.severity));
      node.append(el('span', 'usage-pct', info.text));
      const rel = sbCfg.showReset && win?.resetsAt ? formatResetShort(win.resetsAt) : '';
      if (rel) node.append(el('span', 'usage-reset', rel));
      if (info.severity) node.dataset.severity = info.severity;
      return { node, info, rel };
    };
    let summary;
    if (entry.status === 'ok') {
      const five = renderWin('usage-5h', '5시간', entry.session);
      const week = renderWin('usage-week', '주간', entry.weekly);
      part.append(five.node, week.node);
      const tight = tightestWindow(entry);
      // 하나만 보일 때 남길 쪽(더 부족한 쪽).
      (tight && tight === entry.weekly ? week : five).node.dataset.tightest = 'true';
      if (tight) part.dataset.severity = limitSeverity(tight.usedPercent);
      const weekReset = week.rel ? ` (${week.rel})` : '';
      summary = '5시간 ' + five.info.text + ' · 주간 ' + week.info.text + ' ' + modeSuffix() + weekReset;
      // 오래된 조회 값은 흐리게 하고 언제 값인지 알린다(지금 값처럼 보이지 않게).
      const fresh = freshness(entry.updatedAt);
      if (fresh) summary += ' · ' + fresh.text;
      if (fresh?.stale) part.dataset.stale = 'true';
    } else if (entry.status === 'exhausted') {
      const value = el('span', 'usage-pct', '소진');
      part.dataset.severity = 'critical';
      part.append(value);
      summary = entry.reason || '한도 소진';
    } else {
      part.append(el('span', 'usage-pct', '—'));
      summary = entry.reason || '사용량 미조회';
    }
    part.dataset.summary = meta.name + ' ' + summary;
    return part;
  }

  // 상태바 설정 모듈(statusbar-config.mjs)은 이 모듈보다 늦게 실행되므로, 처음 있을 때 한 번 연결한다.
  let watchingStatusbar = false;
  function renderStatusBar() {
    if (!usageButton) return;
    if (!watchingStatusbar && window.hermitStatusbar) {
      watchingStatusbar = true;
      window.hermitStatusbar.onChange(renderStatusBar);
    }
    const active = activeAgent();
    const sbCfg = window.hermitStatusbar?.getConfig?.() ?? { compactUsage: true };
    const shown = PROVIDERS.filter(provider => {
      const hiddenByUser = window.hermitStatusbar && !window.hermitStatusbar.isVisible(provider);
      return !hiddenByUser && effectiveEntry(provider).installed !== false;
    });
    const entryMap = Object.fromEntries(shown.map(provider => [provider, effectiveEntry(provider)]));
    const summaryPick = pickSummaryUsage(shown, entryMap, active);
    const allParts = shown.map(provider => {
      const part = agentPart(provider, active);
      if (provider === summaryPick.primary) part.dataset.keep = 'true';
      return part;
    });
    const compact = sbCfg.compactUsage !== false && shown.length > 0;
    let rendered;
    if (compact) {
      const primaryPart = allParts.find(part => part.dataset.provider === summaryPick.primary) ?? allParts[0];
      primaryPart.dataset.compactSummary = 'true';
      rendered = [primaryPart];
      if (summaryPick.othersCount > 0) {
        const more = el('span', 'usage-summary-more', '+' + summaryPick.othersCount);
        if (summaryPick.otherSeverity !== 'normal') more.dataset.severity = summaryPick.otherSeverity;
        rendered.push(more);
      }
    } else {
      rendered = allParts;
    }
    // 내용이 같으면 DOM을 갈아끼우지 않는다: 누르는 도중(focusin → rAF 갱신) 자식이 바뀌면 click이 사라졌다.
    const current = [...usageButton.children];
    const same = current.length === rendered.length && rendered.every((node, index) => current[index].isEqualNode(node));
    if (!same) usageButton.replaceChildren(...rendered);
    usageButton.dataset.compact = String(compact);
    usageButton.hidden = !allParts.length;
    usageButton.setAttribute('aria-expanded', String(!!popover?.matches(':popover-open')));
    const lines = allParts.map(part => part.dataset.summary + (part.dataset.active ? ' · 지금 터미널' : ''));
    usageButton.title = lines.join('\n') + '\n클릭해서 모든 에이전트 한도 자세히 보기';
    usageButton.setAttribute('aria-label', '에이전트 사용량: ' + lines.join(', '));
    scheduleFit();
  }

  // 포커스한 터미널·작업이 바뀌거나 실행이 시작·끝나면 강조할 에이전트를 다시 고른다.
  let activeFrame = 0;
  const scheduleActive = () => { cancelAnimationFrame(activeFrame); activeFrame = requestAnimationFrame(renderStatusBar); };
  document.addEventListener('focusin', scheduleActive);
  document.addEventListener('hermit-statusbar-change', () => renderStatusBar());
  api.onRunUpdate?.(scheduleActive);

  function renderPopover({ resetScroll = false } = {}) {
    if (!popover) return;
    // 처음 여는 경우 showPopover 뒤에 표시 여부를 확인한다.
    if (resetScroll && view === 'claude') queueMicrotask(readVisibleUsage);
    const prevScrollTop = resetScroll ? 0 : (popover.querySelector('.usage-pop-scroll')?.scrollTop ?? 0);
    const providers = availableProviders();
    if (view !== 'all' && !providers.includes(view) && !PROVIDERS.includes(view)) view = 'all';
    popover.replaceChildren();

    const head = el('header', 'usage-pop-header');
    const tabs = el('div', 'segmented usage-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '에이전트 선택');
    const tabKeys = ['all', ...providers];
    if (view !== 'all' && !tabKeys.includes(view)) tabKeys.push(view);
    for (const key of tabKeys) {
      const btn = el('button', 'usage-tab');
      btn.type = 'button';
      btn.dataset.view = key;
      btn.setAttribute('aria-pressed', String(view === key));
      if (key === 'all') {
        btn.textContent = '전체';
      } else {
        const mark = typeof window.agentMark === 'function' ? window.agentMark(key) : el('span');
        btn.append(mark, el('span', '', PROVIDER_META[key].name));
      }
      btn.onclick = () => {
        const changed = view !== key;
        view = key;
        renderPopover({ resetScroll: changed });
        renderStatusBar();
      };
      tabs.append(btn);
    }

    const actions = el('div', 'usage-pop-head-actions');
    const modeBtn = el('button', 'ghost usage-mode-btn', modeSuffix() + ' ⇅');
    modeBtn.type = 'button';
    modeBtn.title = '남은 비율 / 사용한 비율 전환';
    modeBtn.onclick = () => {
      prefs.mode = prefs.mode === 'remaining' ? 'used' : 'remaining';
      savePrefs();
      renderStatusBar();
      renderPopover();
    };
    const refreshBtn = el('button', 'icon-button usage-refresh-btn');
    const viewLoading = isLoading(view);
    refreshBtn.type = 'button';
    refreshBtn.title = refreshBtn.ariaLabel = view === 'all' ? '모두 다시 조회' : PROVIDER_META[view].name + ' 다시 조회';
    refreshBtn.disabled = viewLoading;
    refreshBtn.dataset.spinning = String(viewLoading);
    if (typeof window.setPanelIcon === 'function') window.setPanelIcon(refreshBtn, 'refresh');
    refreshBtn.onclick = () => refresh(view === 'all' ? { manual: true } : { providers: [view], manual: true });

    // 탭 아래 한 줄: 왼쪽은 지금 보는 대상(에이전트·플랜), 오른쪽은 조회 시각과 남음/사용·새로고침.
    const sub = el('div', 'usage-pop-subhead');
    const subTitle = el('div', 'usage-detail-title');
    if (view === 'all') {
      subTitle.append(el('strong', '', '모든 에이전트'));
    } else {
      const entry = effectiveEntry(view);
      const mark = typeof window.agentMark === 'function' ? window.agentMark(view) : el('span');
      subTitle.append(mark, el('strong', '', PROVIDER_META[view].name));
      if (entry.plan) subTitle.append(el('span', 'usage-plan-chip', entry.plan));
    }
    const latest = view === 'all'
      ? Math.max(0, ...providers.map(provider => effectiveEntry(provider).updatedAt || 0))
      : effectiveEntry(view).updatedAt;
    const ago = formatAgo(latest);
    if (viewLoading || ago) actions.append(el('span', 'usage-detail-updated', viewLoading ? '조회 중…' : ago + ' 조회'));
    actions.append(modeBtn, refreshBtn);
    sub.append(subTitle, actions);
    head.append(tabs);

    const body = view === 'all' ? buildOverview(providers) : buildProviderDetail(view);

    const foot = el('footer', 'usage-pop-footer');
    const accountBtn = el('button', 'usage-pop-link');
    accountBtn.type = 'button';
    accountBtn.innerHTML = '<span>계정 관리…</span><span aria-hidden="true">›</span>';
    accountBtn.onclick = () => {
      popover.hidePopover();
      window.openAppSettings?.();
      window.hermitSettingsHub?.selectTab('instructions', true);
    };
    foot.append(accountBtn);

    const scroll = el('div', 'usage-pop-scroll');
    scroll.append(sub, body, foot);
    scroll.addEventListener('focusin', event => {
      event.target?.scrollIntoView?.({ block: 'nearest' });
    });

    popover.append(head, scroll);
    scroll.scrollTop = prevScrollTop;
    if (popover.matches(':popover-open')) placePopover(anchorSegment);
  }

  // '전체' 탭: 에이전트마다 한 줄(이름·플랜 + 5h/주간 막대). 줄을 누르면 그 에이전트 탭으로 간다.
  function buildOverview(providers) {
    const list = el('div', 'usage-pop-list');
    for (const provider of providers) list.append(buildProviderRow(provider));
    return list;
  }

  function buildProviderRow(provider) {
    const entry = effectiveEntry(provider);
    const meta = PROVIDER_META[provider];
    const row = el('button', 'usage-row');
    row.type = 'button';
    row.dataset.provider = provider;
    row.title = meta.name + ' 자세히 보기';
    row.onclick = () => { view = provider; renderPopover({ resetScroll: true }); renderStatusBar(); };

    const top = el('div', 'usage-row-top');
    const brand = el('span', 'usage-row-brand');
    const mark = typeof window.agentMark === 'function' ? window.agentMark(provider) : el('span');
    brand.append(mark, el('strong', '', meta.name + (entry.plan ? ' · ' + entry.plan : '')));
    const tight = entry.status === 'ok' ? tightestWindow(entry) : null;
    const right = el('span', 'usage-row-meta', tight ? formatResetRelative(tight.resetsAt) : (entry.status === 'exhausted' ? '한도 소진' : ''));
    top.append(brand, right, el('span', 'usage-chev', '›'));
    row.append(top);

    const bars = el('div', 'usage-row-bars');
    if (entry.status === 'ok' && (entry.session || entry.weekly)) {
      for (const [label, win] of [['5h', entry.session], ['주간', entry.weekly]]) {
        if (!win) continue;
        const pct = displayPercent(win.usedPercent, prefs.mode);
        const unit = el('span', 'usage-bar-unit');
        const reset = formatResetRelative(win.resetsAt);
        const meter = makeMeter(win.usedPercent, `${meta.name} ${label === '5h' ? '5시간' : '주간'} 한도 ${pct}% ${modeSuffix()}${reset ? ', ' + reset : ''}`);
        const num = el('span', 'usage-bar-pct', pct + '%');
        num.dataset.severity = limitSeverity(win.usedPercent);
        unit.append(el('span', 'usage-bar-label', label), meter, num);
        bars.append(unit);
      }
    } else {
      const reason = el('span', 'usage-row-reason');
      if (entry.status === 'exhausted' || entry.status === 'stale-token') reason.dataset.severity = entry.status === 'exhausted' ? 'critical' : 'warn';
      reason.textContent = provider === 'agy' && entry.status === 'unsupported' && entry.installed ? '최근 소진 없음' : (entry.reason || '한도 정보 없음');
      bars.append(reason);
    }
    row.append(bars);
    return row;
  }

  function renderWindowCard(meta, label, win) {
    const sev = limitSeverity(win.usedPercent);
    const pct = displayPercent(win.usedPercent, prefs.mode);
    const card = el('section', 'usage-window');
    card.dataset.severity = sev;
    const line = el('div', 'usage-window-head');
    const value = el('span', 'usage-window-value');
    value.append(el('strong', 'usage-window-pct', pct + '%'), el('span', 'usage-window-suffix', modeSuffix()));
    line.append(el('span', 'usage-window-label', label), value);
    const relative = formatResetRelative(win.resetsAt);
    const meter = makeMeter(win.usedPercent, `${meta.name} ${label} ${pct}% ${modeSuffix()}${relative ? ', ' + relative : ''}`);
    const clock = formatResetClock(win.resetsAt);
    const resetText = [relative, clock].filter(Boolean).join(' · ') || (win.usedPercent === 0 ? '미사용' : '초기화 시각 정보 없음');
    const reset = el('div', 'usage-window-reset', resetText);
    card.append(line, meter, reset);
    return card;
  }

  // 에이전트 탭: 큰 숫자 + 전체 너비 막대 + 초기화 시각(상대/절대), 아래에 부가 정보.
  function buildProviderDetail(provider) {
    const entry = effectiveEntry(provider);
    const meta = PROVIDER_META[provider];
    const body = el('div', 'usage-detail-body');
    body.dataset.provider = provider;

    if (entry.status === 'ok' && Array.isArray(entry.groups) && entry.groups.length) {
      for (const group of entry.groups) {
        const groupBox = el('div', 'usage-group');
        const heading = el('div', 'usage-group-title', group.name);
        if (group.description) heading.title = group.description;
        groupBox.append(heading);
        for (const [label, win] of [['5시간 한도', group.session], ['주간 한도', group.weekly]]) {
          if (!win) continue;
          groupBox.append(renderWindowCard(meta, label, win));
        }
        body.append(groupBox);
      }
    } else if (entry.status === 'ok' && (entry.session || entry.weekly)) {
      for (const [label, win] of [['5시간 한도', entry.session], ['주간 한도', entry.weekly]]) {
        if (!win) continue;
        body.append(renderWindowCard(meta, label, win));
      }
    } else {
      const state = el('div', 'usage-detail-state');
      if (entry.status === 'exhausted') state.dataset.severity = 'critical';
      else if (entry.status === 'stale-token') state.dataset.severity = 'warn';
      state.textContent = provider === 'agy' && entry.status === 'unsupported' && entry.installed ? '최근 소진 없음' : (entry.reason || '한도 정보 없음');
      body.append(state);
    }

    const extra = el('div', 'usage-detail-extra');
    const addRow = (k, v) => {
      const row = el('div', 'usage-detail-row');
      row.append(el('span', '', k), el('span', '', v));
      extra.append(row);
    };
    if (provider === 'claude' && claudeLocal?.today) {
      const today = claudeLocal.today;
      addRow('오늘 로컬 토큰(이 PC 기록, 한도와 별개)', today.requests ? `${compactTokens(today.tokens)} · ${today.unpriced ? '비용 미확인 '+today.unpriced+'회' : formatUsd(today.costUsd)} (${today.requests}회)` : '기록 없음');
    }
    if (entry.updatedAt) {
      const fresh = freshness(entry.updatedAt);
      addRow('마지막 조회', new Date(entry.updatedAt).toLocaleTimeString('ko-KR') + (fresh?.stale ? ' · 오래된 값' : '') + (entry.heldReason ? ' · ' + entry.heldReason : ''));
    }
    addRow('표시 방향', prefs.mode === 'remaining' ? '남은 비율(모든 에이전트 같음)' : '사용한 비율(모든 에이전트 같음)');
    addRow('출처', limitSources[provider]);
    if (extra.childElementCount) body.append(extra);

    if (provider === 'agy' && entry.status === 'unsupported') {
      body.append(el('p', 'usage-detail-note', 'agy CLI에서 한도 정보를 가져오지 못해 소진 여부만 표시합니다.'));
    }
    return body;
  }

  function placePopover(trigger) {
    const anchor = trigger?.getBoundingClientRect() ?? document.getElementById('agent-usage').getBoundingClientRect();
    popover.style.maxHeight = Math.max(160, Math.floor(anchor.top - 14)) + 'px';
    const size = popover.getBoundingClientRect();
    popover.style.left = Math.max(8, Math.min(anchor.left, innerWidth - size.width - 8)) + 'px';
    popover.style.top = Math.max(8, anchor.top - size.height - 6) + 'px';
  }

  window.addEventListener('resize', () => {
    if (popover?.matches(':popover-open')) placePopover(anchorSegment);
  });

  function openPopover(trigger, nextView) {
    if (!popover) return;
    const target = nextView ?? trigger?.dataset?.statusbarWidget ?? 'all';
    const isOpen = popover.matches(':popover-open');
    // 같은 세그먼트를 다시 누르면 닫는다. 바깥 클릭(pointerdown)으로 먼저 닫힌 직후의 click도 같은 뜻으로 본다.
    if ((isOpen && anchorSegment === trigger && view === target) || (!isOpen && closedAnchor === trigger && Date.now() - closedAt < 300)) {
      if (isOpen) popover.hidePopover();
      closedAnchor = null;
      return;
    }
    anchorSegment = trigger;
    view = PROVIDERS.includes(target) ? target : 'all';
    renderPopover({ resetScroll: true });
    if (!isOpen) {
      popover.style.left = '0px';
      popover.style.top = '0px';
      popover.showPopover();
    }
    placePopover(trigger);
    renderStatusBar();
    // 아직 한 번도 조회되지 않은 상태면 팝오버를 열 때 즉시 조회를 시작한다.
    if (!testLocked && PROVIDERS.some(p => effectiveEntry(p).installed !== false && !(effectiveEntry(p).updatedAt > 0))) {
      refresh();
    }
  }

  popover?.addEventListener('toggle', event => {
    if (event.newState === 'closed') {
      closedAt = Date.now();
      closedAnchor = anchorSegment;
    }
    renderStatusBar();
  });

  const refreshClaudeLocal = createLocalUsageReader(async () => {
    try { claudeLocal = await api.claudeUsageScan(); }
    catch (error) { claudeLocal = null; console.warn('Claude 로컬 집계 실패', error); }
    if (popover?.matches(':popover-open') && view === 'claude') rerenderOpen();
  });
  function readVisibleUsage() {
    return refreshClaudeLocal(view, popover?.matches(':popover-open') && !document.hidden);
  }

  const rerenderOpen = () => {
    if (!popover?.matches(':popover-open')) return;
    renderPopover();
    placePopover(anchorSegment);
  };

  let testLocked = false;
  let agyAskedAt = 0;
  const agyRunning = () => typeof panes !== 'undefined' && [...panes.values()].some(pane => pane.running && !pane.exited && (window.hermitTerminalConfig?.runningAgent(pane) ?? pane.launcher) === 'agy');
  async function refresh(options) {
    const requested = Array.isArray(options?.providers) && options.providers.length
      ? options.providers.filter(p => PROVIDERS.includes(p))
      : PROVIDERS;
    const targets = requested.filter(p => !pendingProviders.has(p));
    if (!targets.length) return data;
    for (const p of targets) pendingProviders.add(p);
    if (targets.includes('agy')) agyAskedAt = Date.now();
    if (targets.includes('agy') && options?.manual) agyExhausted = null;
    rerenderOpen();
    try {
      const next = await api.agentLimitsRefresh({ ...(options ?? {}), providers: targets });
      if (next && !testLocked) {
        data = mergeLimitsData(data, next);
        if (next.agy?.status === 'ok') agyExhausted = null;
        saveCache();
      }
      if (targets.includes('claude')) void readVisibleUsage();
    } catch {}
    finally {
      for (const p of targets) pendingProviders.delete(p);
      if (targets.includes('claude') && claudeRefreshQueued) {
        claudeRefreshQueued = false;
        void refresh({ providers: ['claude'] });
      }
      renderStatusBar();
      rerenderOpen();
    }
    return data;
  }

  function feedAgyOutput(pane, chunk) {
    // 앱이 띄운 agy이거나 PowerShell에서 직접 친 agy.
    if ((window.hermitTerminalConfig?.runningAgent(pane) ?? pane?.launcher) !== 'agy') return;
    const hit = detectAgyQuotaExhausted(chunk);
    if (!hit) return;
    agyExhausted = { model: hit.model, at: Date.now() };
    renderStatusBar();
    rerenderOpen();
  }

  // 단추를 누르면 세 에이전트를 한 화면(전체)으로 연다. 에이전트별 상세는 그 안의 탭에서.
  // 누르기 시작(pointerdown) 시점의 열림 상태로 토글을 확정한다. 바깥 클릭 닫힘(light dismiss)이 click보다 먼저 와도,
  // 오래 눌러도(300ms 넘게) 열려 있던 것은 닫고 닫혀 있던 것은 연다.
  let pressWasOpen = false;
  let pressAt = 0;
  if (usageButton) {
    usageButton.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      pressWasOpen = !!popover?.matches(':popover-open');
      pressAt = Date.now();
    }, true);
    usageButton.onclick = () => {
      const wasOpen = pressAt && Date.now() - pressAt < 5000 ? pressWasOpen : !!popover?.matches(':popover-open');
      pressAt = 0;
      if (wasOpen) {
        if (popover?.matches(':popover-open')) popover.hidePopover();
        closedAnchor = null;
        renderStatusBar();
        return;
      }
      closedAnchor = null;
      openPopover(usageButton, 'all');
    };
  }

  api.onAgentLimitsUpdated?.(next => {
    if (next && !testLocked) {
      data = mergeLimitsData(data, next);
      saveCache();
      window.hermitCliStatus?.refresh?.();
    }
    renderStatusBar();
    rerenderOpen();
  });

  document.addEventListener('DOMContentLoaded', () => renderStatusBar(), { once: true });

  let hookTimer = 0;
  document.addEventListener('hermit-agent-hook', event => {
    if ((event.detail?.run?.agent ?? event.detail?.pane?.launcher) !== 'claude' || event.detail?.state !== 'done' || event.detail.confirmed) return;
    clearTimeout(hookTimer);
    hookTimer = setTimeout(() => {
      // 시작 시 세 CLI를 함께 조회하는 동안 끝난 턴도 한 번 더 반영한다.
      if (pendingProviders.has('claude')) claudeRefreshQueued = true;
      else void refresh({ providers: ['claude'] });
    }, 1500);
  });

  api.agentLimitsGet?.().then(initial => {
    if (initial && !testLocked) {
      data = mergeLimitsData(data, initial);
      saveCache();
    }
    renderStatusBar();
  }).catch(() => {});

  // 시작 직후 바로 조회해 상태바 사용량이 지체 없이 채워지게 한다(이전 4초 고정 지연 제거).
  // 시작 순간 창이 가려져(hidden) 건너뛴 경우에는 다시 보일 때 바로 조회한다.
  const autoRefresh = createRefreshSchedule({ every: 5 * 60 * 1000, visible: () => !document.hidden, refresh: () => { if (!testLocked) void refresh({ providers: dueProviders(PROVIDERS, { agyAskedAt, agyRunning: agyRunning() }) }); } });
  setTimeout(autoRefresh.start, 150);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    autoRefresh.wake();
    renderStatusBar();
  });
  // 남은 시간 표기("2h", "3분 전")가 낡지 않게 1분마다 다시 그린다.
  setInterval(() => { if (!document.hidden) { renderStatusBar(); rerenderOpen(); } }, 60 * 1000);

  // E4: 읽기 전용 한도 스냅샷 접근자(외형 변화 없음, T-D1 범위).
  function getQuotaSnapshot(provider) {
    const entry = data[provider];
    if (!entry) return null;
    const fiveHourPct = Number.isFinite(entry.session?.usedPercent) ? entry.session.usedPercent : null;
    const weeklyPct = Number.isFinite(entry.weekly?.usedPercent) ? entry.weekly.usedPercent : null;
    if (fiveHourPct === null && weeklyPct === null) return null;
    return { fiveHourPct, weeklyPct, at: entry.updatedAt || Date.now() };
  }

  window.hermitAgentUsage = {
    refresh,
    feedAgyOutput,
    openPopover,
    getQuotaSnapshot,
    get state() { return { data, prefs, agyExhausted, view }; },
    setDataForTest(mock) {
      // 시험 데이터를 넣은 뒤에는 실제 조회(이 PC의 CLI 기록)가 덮어쓰지 않게 한다.
      testLocked = true;
      data = { ...data, ...mock };
      renderStatusBar();
      rerenderOpen();
    }
  };

  renderStatusBar();
}
