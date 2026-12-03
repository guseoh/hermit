// 에이전트 사용량 상태바 세그먼트 + 팝오버(renderer/views/agent-usage.mjs).
// Codex(app-server 한도·planType), Claude(OAuth 5h/7d 한도 + 세부 화면의 로컬 기록), Antigravity(소진 감지).
// 상태바 세그먼트를 누르면 그 에이전트의 탭이 열린다. '전체' 탭은 모든 에이전트를 한눈에 보여 준다.
export const prefsStorageKey = 'hermit-usage-prefs-v1';

const AGY_QUOTA_PATTERN = /(?:Individual quota reached|exhausted your quota|RESOURCE_EXHAUSTED|quota exceeded|quota_exceeded)/i;
const AGY_EXHAUSTED_TTL_MS = 15 * 60 * 1000;
const CODE_OR_TEST_LINE_RE = /(?:^\s*(?:const|let|var|export|return|\/\/|\*|\+|-)\b.*\/.*\/|detect(?:AgyQuotaExhausted|QuotaLimit)\s*\(|assert\.)/;
const PROVIDER_META = {
  claude: { name: 'Claude', icon: 'claude-logo' },
  codex: { name: 'Codex', icon: 'openai-logo' },
  agy: { name: 'Antigravity', icon: 'sparkles' }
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

export function limitSeverity(usedPercent) {
  if (!Number.isFinite(usedPercent)) return 'normal';
  const remaining = Math.max(0, 100 - usedPercent);
  if (remaining < 10) return 'critical';
  if (remaining < 25) return 'warn';
  return 'normal';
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

export function formatAgo(atMs, nowMs = Date.now()) {
  if (!Number.isFinite(atMs) || atMs <= 0) return '';
  const min = Math.floor(Math.max(0, nowMs - atMs) / 60000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const hours = Math.floor(min / 60);
  return hours < 24 ? `${hours}시간 전` : `${Math.floor(hours / 24)}일 전`;
}

export function detectAgyQuotaExhausted(text) {
  if (typeof text !== 'string' || !text) return null;
  const clean = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  const matchedLine = clean.split(/\r?\n/).find(line => line.trim() && !CODE_OR_TEST_LINE_RE.test(line) && AGY_QUOTA_PATTERN.test(line));
  if (!matchedLine) return null;
  const modelMatch = matchedLine.match(/(?:on\s+model|model|on)\s+([a-z0-9._-]{3,40})/i);
  return { detected: true, model: modelMatch?.[1] ?? null };
}

function compactTokens(value) {
  if (value >= 1e6) return (value / 1e6).toFixed(value >= 1e7 ? 0 : 1) + 'M';
  if (value >= 1e3) return Math.round(value / 1e3) + 'k';
  return String(value ?? 0);
}
const formatUsd = value => '$' + Number(value ?? 0).toFixed(value >= 100 ? 0 : 2);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const popover = document.getElementById('agent-usage-popover');

  let prefs = { mode: 'remaining' };
  try {
    const raw = JSON.parse(localStorage.getItem(prefsStorageKey) ?? '{}');
    if (raw.mode === 'used' || raw.mode === 'remaining') prefs.mode = raw.mode;
  } catch {}
  const savePrefs = () => localStorage.setItem(prefsStorageKey, JSON.stringify(prefs));

  let data = {
    codex: { provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    claude: { provider: 'claude', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '조회 대기 중', updatedAt: 0 },
    agy: { provider: 'agy', installed: false, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: 0 }
  };
  let claudeLocal = null;
  let agyExhausted = null; // { model, at }
  let loading = false;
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

  // 지금 터미널(또는 고른 작업)의 에이전트. 상태바에서 이 에이전트만 밝게 보이고, 좁을 때 마지막까지 남는다.
  function activeAgent() {
    // currentPane·panes는 renderer.js의 최상위 const라 window 속성이 아니다(모듈에서 이름으로 읽는다).
    // 포커스가 있는 터미널(스크래치 포함)을 먼저, 없으면 지금 탭의 터미널.
    const all = typeof panes !== 'undefined' ? [...panes.values()] : [];
    const pane = all.find(item => item.section?.contains(document.activeElement))
      ?? (typeof currentPane === 'function' ? currentPane() : null);
    const running = window.hermitTerminalConfig?.runningAgent(pane);
    if (PROVIDERS.includes(running)) return running;
    const provider = window.actionTask?.()?.provider;
    return PROVIDERS.includes(provider) ? provider : null;
  }

  // 공간이 모자라면 ① 이름·시간을 숨기고 ② 지금 에이전트가 아닌 것을 `에이전트 N ▾`로 묶고 ③ 시스템 라벨을 줄인다.
  // 사용자 숨김(hidden)과 별개로 data-collapsed를 쓰므로, 창이 커지면 설정한 위젯이 제자리로 돌아온다.
  const bar = document.getElementById('agent-usage');
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'usage-segment usage-more';
  more.hidden = true;
  more.setAttribute('aria-haspopup', 'dialog');
  more.onclick = () => openPopover(more, 'all');
  bar?.querySelector('.system-segments')?.before(more);
  const overflowing = () => bar.scrollWidth > bar.clientWidth + 1;
  function fitBar() {
    if (!bar) return;
    delete bar.dataset.squeeze;
    for (const seg of bar.querySelectorAll('.usage-segment[data-collapsed]')) delete seg.dataset.collapsed;
    more.hidden = true;
    if (!overflowing()) return;
    bar.dataset.squeeze = 'compact';
    const active = activeAgent();
    const shown = ['agy', 'codex', 'claude'].map(id => bar.querySelector(`.usage-segment[data-statusbar-widget="${id}"]`))
      .filter(seg => seg && !seg.hidden);
    const collapsed = [];
    for (const seg of shown) {
      if (!overflowing()) break;
      if (seg.dataset.statusbarWidget === active) continue;
      seg.dataset.collapsed = 'true';
      collapsed.push(PROVIDER_META[seg.dataset.statusbarWidget].name);
      more.hidden = false;
      more.textContent = '에이전트 ' + collapsed.length + ' ▾';
      more.title = '접힌 에이전트: ' + collapsed.join(', ') + '\n클릭해서 자세히 보기';
      more.setAttribute('aria-label', '접힌 에이전트 ' + collapsed.length + '개: ' + collapsed.join(', '));
    }
    if (overflowing()) bar.dataset.squeeze = 'tight';
  }
  let fitFrame = 0;
  const scheduleFit = () => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(fitBar); };
  if (bar && typeof ResizeObserver === 'function') new ResizeObserver(scheduleFit).observe(bar);

  function renderStatusBar() {
    const active = activeAgent();
    for (const provider of PROVIDERS) {
      const seg = document.querySelector(`#agent-usage .usage-segment[data-statusbar-widget="${provider}"]`);
      if (!seg) continue;
      const meta = PROVIDER_META[provider];
      const entry = effectiveEntry(provider);
      const hiddenByUser = window.hermitStatusbar && !window.hermitStatusbar.isVisible(provider);
      seg.hidden = hiddenByUser || entry.installed === false;
      seg.setAttribute('aria-expanded', String(popover?.matches(':popover-open') && view === provider));
      const meter = seg.querySelector('meter');
      const text = seg.querySelector('.usage-pct');
      let win = seg.querySelector('.usage-win');
      if (!win) {
        win = el('span', 'usage-win');
        seg.append(win);
      }
      let name = seg.querySelector('.usage-name');
      if (!name) {
        name = el('span', 'usage-name', provider === 'agy' ? 'agy' : meta.name);
        seg.querySelector('.agent-mark')?.after(name);
      }
      if (provider === active) seg.dataset.active = 'true';
      else delete seg.dataset.active;
      const tight = entry.status === 'ok' ? tightestWindow(entry) : null;
      if (tight && meter) {
        const pct = displayPercent(tight.usedPercent, prefs.mode);
        const sev = limitSeverity(tight.usedPercent);
        meter.hidden = false;
        meter.value = pct;
        meter.dataset.severity = sev;
        seg.dataset.severity = sev;
        text.textContent = pct + '%';
        // 어느 창이 가장 빠듯한지와 초기화까지 남은 시간을 함께 보여 준다(예: "주간 · 4d").
        const label = tight === entry.session ? '5h' : '주간';
        const reset = formatResetRelative(tight.resetsAt, Date.now(), true);
        win.textContent = reset ? `${label} · ${reset}` : label;
        win.hidden = false;
        const parts = [];
        if (entry.session) parts.push('5시간 ' + displayPercent(entry.session.usedPercent, prefs.mode) + '%');
        if (entry.weekly) parts.push('주간 ' + displayPercent(entry.weekly.usedPercent, prefs.mode) + '%');
        const resetLong = formatResetRelative(tight.resetsAt);
        const head = meta.name + (entry.plan ? ' · ' + entry.plan : '');
        seg.title = head + ' — ' + parts.join(' · ') + ' ' + modeSuffix() + (resetLong ? ' · ' + resetLong : '') + '\n클릭해서 자세히 보기';
      } else {
        if (meter) meter.hidden = true;
        win.hidden = true;
        win.textContent = '';
        if (entry.status === 'exhausted') {
          seg.dataset.severity = 'critical';
          text.textContent = '소진';
        } else {
          // 확인된 0%와 구별해, 조회하지 못한 값은 —로 둔다.
          delete seg.dataset.severity;
          text.textContent = '—';
        }
        seg.title = meta.name + (entry.reason ? ' · ' + entry.reason : ' · 사용량 미조회') + '\n클릭해서 자세히 보기';
      }
      seg.setAttribute('aria-label', meta.name + ' ' + (text.textContent === '—' ? '사용량 미조회' : text.textContent + (win.hidden ? '' : ' ' + win.textContent)) + (provider === active ? ' · 지금 터미널' : ''));
    }
    scheduleFit();
  }

  // 포커스한 터미널·작업이 바뀌거나 실행이 시작·끝나면 강조할 에이전트를 다시 고른다.
  let activeFrame = 0;
  const scheduleActive = () => { cancelAnimationFrame(activeFrame); activeFrame = requestAnimationFrame(renderStatusBar); };
  document.addEventListener('focusin', scheduleActive);
  api.onRunUpdate?.(scheduleActive);

  function renderPopover() {
    if (!popover) return;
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
      btn.onclick = () => { view = key; renderPopover(); renderStatusBar(); };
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
    refreshBtn.type = 'button';
    refreshBtn.title = refreshBtn.ariaLabel = view === 'all' ? '모두 다시 조회' : PROVIDER_META[view].name + ' 다시 조회';
    refreshBtn.disabled = loading;
    refreshBtn.dataset.spinning = String(loading);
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
    if (loading || ago) actions.append(el('span', 'usage-detail-updated', loading ? '조회 중…' : ago + ' 조회'));
    actions.append(modeBtn, refreshBtn);
    sub.append(subTitle, actions);
    head.append(tabs);

    const body = view === 'all' ? buildOverview(providers) : buildProviderDetail(view);

    const foot = el('footer', 'usage-pop-footer');
    const reportBtn = el('button', 'usage-pop-link');
    reportBtn.type = 'button';
    reportBtn.innerHTML = '<span>사용량 세부 정보 및 기록</span><span aria-hidden="true">›</span>';
    reportBtn.onclick = () => { popover.hidePopover(); window.showObservability?.(); };
    const accountBtn = el('button', 'usage-pop-link');
    accountBtn.type = 'button';
    accountBtn.innerHTML = '<span>계정 관리…</span><span aria-hidden="true">›</span>';
    accountBtn.onclick = () => {
      popover.hidePopover();
      window.openAppSettings?.();
      window.hermitSettingsHub?.selectTab('instructions', true);
    };
    foot.append(reportBtn, accountBtn);

    popover.append(head, sub, body, foot);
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
    row.onclick = () => { view = provider; renderPopover(); renderStatusBar(); };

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
      addRow('오늘 로컬 토큰', today.requests ? `${compactTokens(today.tokens)} · ${formatUsd(today.costUsd)} (${today.requests}회)` : '기록 없음');
    }
    if (entry.updatedAt) addRow('마지막 조회', new Date(entry.updatedAt).toLocaleTimeString('ko-KR'));
    if (extra.childElementCount) body.append(extra);

    if (provider === 'agy' && entry.status === 'unsupported') {
      body.append(el('p', 'usage-detail-note', 'agy CLI에서 한도 정보를 가져오지 못해 소진 여부만 표시합니다.'));
    }
    return body;
  }

  function placePopover(trigger) {
    const anchor = trigger?.getBoundingClientRect() ?? document.getElementById('agent-usage').getBoundingClientRect();
    const size = popover.getBoundingClientRect();
    popover.style.left = Math.max(8, Math.min(anchor.left, innerWidth - size.width - 8)) + 'px';
    popover.style.top = Math.max(8, anchor.top - size.height - 6) + 'px';
  }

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
    renderPopover();
    if (!isOpen) {
      popover.style.left = '0px';
      popover.style.top = '0px';
      popover.showPopover();
    }
    placePopover(trigger);
    renderStatusBar();
  }

  popover?.addEventListener('toggle', event => {
    if (event.newState === 'closed') {
      closedAt = Date.now();
      closedAnchor = anchorSegment;
    }
    renderStatusBar();
  });

  async function refreshClaudeLocal() {
    try { claudeLocal = await api.claudeUsageScan(); } catch { claudeLocal = null; }
    if (popover?.matches(':popover-open') && view === 'claude') renderPopover();
  }

  const rerenderOpen = () => {
    if (!popover?.matches(':popover-open')) return;
    renderPopover();
    placePopover(anchorSegment);
  };

  async function refresh(options) {
    if (loading) return data;
    loading = true;
    const refreshingAgy = !options?.providers || options.providers.includes('agy');
    if (refreshingAgy && options?.manual) agyExhausted = null;
    rerenderOpen();
    try {
      const next = await api.agentLimitsRefresh(options);
      if (next) {
        data = { ...data, ...next };
        if (next.agy?.status === 'ok') agyExhausted = null;
      }
      await refreshClaudeLocal();
    } catch {}
    finally {
      loading = false;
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

  for (const seg of document.querySelectorAll('#agent-usage .usage-segment')) {
    seg.onclick = () => openPopover(seg);
  }

  api.onAgentLimitsUpdated?.(next => {
    if (next) data = { ...data, ...next };
    renderStatusBar();
    rerenderOpen();
  });

  window.hermitStatusbar?.onChange(renderStatusBar);

  let hookTimer = 0;
  document.addEventListener('hermit-agent-hook', event => {
    if ((event.detail?.run?.agent ?? event.detail?.pane?.launcher) !== 'claude' || event.detail?.state !== 'done') return;
    clearTimeout(hookTimer);
    hookTimer = setTimeout(() => refresh({ providers: ['claude'] }), 1500);
  });

  api.agentLimitsGet?.().then(initial => {
    if (initial) data = { ...data, ...initial };
    renderStatusBar();
  }).catch(() => {});

  setTimeout(() => { if (!document.hidden) refresh(); }, 4000);
  setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60 * 1000);
  // 남은 시간 표기("2h", "3분 전")가 낡지 않게 1분마다 다시 그린다.
  setInterval(() => { if (!document.hidden) { renderStatusBar(); rerenderOpen(); } }, 60 * 1000);

  window.hermitAgentUsage = {
    refresh,
    feedAgyOutput,
    openPopover,
    get state() { return { data, prefs, agyExhausted, view }; },
    setDataForTest(mock) {
      data = { ...data, ...mock };
      renderStatusBar();
      rerenderOpen();
    }
  };

  renderStatusBar();
}
