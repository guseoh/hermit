// 에이전트 사용량 상태바 세그먼트 + Orca 스타일 팝오버(renderer/views/agent-usage.mjs).
// Codex(app-server 한도·planType), Claude(OAuth 5h/7d 한도 + 세부 화면의 로컬 기록), Antigravity(소진 감지).
export const prefsStorageKey = 'hermit-usage-prefs-v1';

const AGY_QUOTA_PATTERN = /(?:Individual quota reached|exhausted your quota|RESOURCE_EXHAUSTED|quota exceeded|quota_exceeded)/i;
const PROVIDER_META = {
  codex: { name: 'Codex', icon: 'openai-logo' },
  claude: { name: 'Claude', icon: 'claude-logo' },
  agy: { name: 'Antigravity', icon: 'sparkles' }
};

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

export function detectAgyQuotaExhausted(text) {
  if (typeof text !== 'string' || !text) return null;
  const clean = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  if (!AGY_QUOTA_PATTERN.test(clean)) return null;
  const modelMatch = clean.match(/(?:on\s+model|model|on)\s+([a-z0-9._-]{3,40})/i);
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

  let prefs = { mode: 'remaining', layout: 'detailed' };
  try {
    const raw = JSON.parse(localStorage.getItem(prefsStorageKey) ?? '{}');
    if (raw.mode === 'used' || raw.mode === 'remaining') prefs.mode = raw.mode;
    if (raw.layout === 'compact' || raw.layout === 'detailed') prefs.layout = raw.layout;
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
  let detailProvider = null;
  let anchorSegment = null;

  function effectiveEntry(provider) {
    const base = data[provider] ?? { provider, installed: false, status: 'missing', reason: 'CLI 없음' };
    if (provider === 'agy' && agyExhausted) {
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

  function makeMeter(usedPercent, ariaLabel) {
    const meter = document.createElement('meter');
    meter.min = 0;
    meter.max = 100;
    const pct = displayPercent(usedPercent, prefs.mode);
    meter.value = pct ?? 0;
    meter.dataset.severity = limitSeverity(usedPercent);
    meter.setAttribute('aria-label', ariaLabel);
    return meter;
  }

  function renderStatusBar() {
    for (const provider of ['claude', 'codex', 'agy']) {
      const seg = document.querySelector(`#agent-usage .usage-segment[data-statusbar-widget="${provider}"]`);
      if (!seg) continue;
      const entry = effectiveEntry(provider);
      const hiddenByUser = window.hermitStatusbar && !window.hermitStatusbar.isVisible(provider);
      seg.hidden = hiddenByUser || entry.installed === false;
      const meter = seg.querySelector('meter');
      const text = seg.querySelector('.usage-pct');
      const tight = entry.status === 'ok' ? tightestWindow(entry) : null;
      if (tight && meter) {
        const pct = displayPercent(tight.usedPercent, prefs.mode);
        const sev = limitSeverity(tight.usedPercent);
        meter.hidden = false;
        meter.value = pct;
        meter.dataset.severity = sev;
        seg.dataset.severity = sev;
        text.textContent = pct + '%';
        const parts = [];
        if (entry.session) parts.push('5시간 ' + displayPercent(entry.session.usedPercent, prefs.mode) + '%');
        if (entry.weekly) parts.push('주간 ' + displayPercent(entry.weekly.usedPercent, prefs.mode) + '%');
        const reset = formatResetRelative(tight.resetsAt);
        const head = PROVIDER_META[provider].name + (entry.plan ? ' · ' + entry.plan : '');
        seg.title = head + ' — ' + parts.join(' · ') + (reset ? ' · ' + reset : '') + (prefs.mode === 'remaining' ? ' 남음' : ' 사용');
      } else {
        if (meter) meter.hidden = true;
        if (entry.status === 'exhausted') {
          seg.dataset.severity = 'critical';
          text.textContent = '소진';
        } else {
          delete seg.dataset.severity;
          text.textContent = '–';
        }
        seg.title = PROVIDER_META[provider].name + (entry.reason ? ' · ' + entry.reason : '');
      }
    }
  }

  function renderPopover() {
    if (!popover) return;
    popover.replaceChildren();
    if (detailProvider) {
      renderDetailView(detailProvider);
      return;
    }

    const head = document.createElement('header');
    head.className = 'usage-pop-header';
    const title = document.createElement('strong');
    title.textContent = '사용량 · 모든 에이전트';
    const actions = document.createElement('div');
    actions.className = 'usage-pop-head-actions';

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'icon-button usage-refresh-btn';
    refreshBtn.title = refreshBtn.ariaLabel = '모두 다시 조회';
    refreshBtn.disabled = loading;
    refreshBtn.dataset.spinning = String(loading);
    if (typeof window.setPanelIcon === 'function') window.setPanelIcon(refreshBtn, 'refresh');
    refreshBtn.onclick = () => refresh();

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'ghost usage-mode-btn';
    modeBtn.textContent = prefs.mode === 'remaining' ? '남음 ⇅' : '사용 ⇅';
    modeBtn.title = '남은 비율 / 사용한 비율 전환';
    modeBtn.onclick = () => {
      prefs.mode = prefs.mode === 'remaining' ? 'used' : 'remaining';
      savePrefs();
      renderStatusBar();
      renderPopover();
    };

    actions.append(refreshBtn, modeBtn);
    head.append(title, actions);

    const segWrap = document.createElement('div');
    segWrap.className = 'segmented usage-layout-toggle';
    for (const [key, label] of [['detailed', '상세'], ['compact', '간략']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.setAttribute('aria-pressed', String(prefs.layout === key));
      btn.onclick = () => {
        prefs.layout = key;
        savePrefs();
        renderPopover();
      };
      segWrap.append(btn);
    }

    const list = document.createElement('div');
    list.className = 'usage-pop-list';
    for (const provider of ['codex', 'claude', 'agy']) {
      list.append(buildProviderRow(provider));
    }

    const foot = document.createElement('footer');
    foot.className = 'usage-pop-footer';
    const reportBtn = document.createElement('button');
    reportBtn.type = 'button';
    reportBtn.className = 'usage-pop-link';
    reportBtn.innerHTML = '<span>사용량 세부 정보 및 기록</span><span aria-hidden="true">›</span>';
    reportBtn.onclick = () => { popover.hidePopover(); window.showObservability?.(); };

    const accountBtn = document.createElement('button');
    accountBtn.type = 'button';
    accountBtn.className = 'usage-pop-link';
    accountBtn.innerHTML = '<span>계정 관리…</span><span aria-hidden="true">›</span>';
    accountBtn.onclick = () => {
      popover.hidePopover();
      window.openAppSettings?.();
      window.hermitSettingsHub?.selectTab('agents', true);
    };
    foot.append(reportBtn, accountBtn);

    popover.append(head, segWrap, list, foot);
  }

  function buildProviderRow(provider) {
    const entry = effectiveEntry(provider);
    const meta = PROVIDER_META[provider];
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'usage-row' + (prefs.layout === 'compact' ? ' is-compact' : '');
    row.dataset.provider = provider;
    row.onclick = () => { detailProvider = provider; renderPopover(); };

    const top = document.createElement('div');
    top.className = 'usage-row-top';
    const brand = document.createElement('span');
    brand.className = 'usage-row-brand';
    const mark = typeof window.agentMark === 'function' ? window.agentMark(provider) : document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = meta.name + (entry.plan ? ' · ' + entry.plan : '');
    brand.append(mark, name);

    const right = document.createElement('span');
    right.className = 'usage-row-meta';
    const tight = entry.status === 'ok' ? tightestWindow(entry) : null;

    if (prefs.layout === 'compact') {
      if (entry.status === 'ok') {
        const nums = [entry.session, entry.weekly]
          .filter(Boolean)
          .map(w => displayPercent(w.usedPercent, prefs.mode) + '%')
          .join(' · ');
        const reset = tight ? formatResetRelative(tight.resetsAt, Date.now(), true) : '';
        right.textContent = [nums, reset].filter(Boolean).join('  ');
      } else {
        right.textContent = entry.reason || '한도 정보 없음';
      }
      const chev = document.createElement('span');
      chev.className = 'usage-chev';
      chev.textContent = '›';
      top.append(brand, right, chev);
      row.append(top);
      return row;
    }

    right.textContent = tight ? formatResetRelative(tight.resetsAt) : (entry.status === 'exhausted' ? '한도 소진' : '');
    const chev = document.createElement('span');
    chev.className = 'usage-chev';
    chev.textContent = '›';
    top.append(brand, right, chev);
    row.append(top);

    const bars = document.createElement('div');
    bars.className = 'usage-row-bars';
    if (entry.status === 'ok' && (entry.session || entry.weekly)) {
      for (const [label, win] of [['5h', entry.session], ['주간', entry.weekly]]) {
        if (!win) continue;
        const pct = displayPercent(win.usedPercent, prefs.mode);
        const unit = document.createElement('span');
        unit.className = 'usage-bar-unit';
        const cap = document.createElement('span');
        cap.className = 'usage-bar-label';
        cap.textContent = label;
        const suffix = prefs.mode === 'remaining' ? '남음' : '사용';
        const reset = formatResetRelative(win.resetsAt);
        const meter = makeMeter(win.usedPercent, `${meta.name} ${label === '5h' ? '5시간' : '주간'} 한도 ${pct}% ${suffix}${reset ? ', ' + reset : ''}`);
        const num = document.createElement('span');
        num.className = 'usage-bar-pct';
        num.dataset.severity = limitSeverity(win.usedPercent);
        num.textContent = pct + '%';
        unit.append(cap, meter, num);
        bars.append(unit);
      }
    } else {
      const reason = document.createElement('span');
      reason.className = 'usage-row-reason';
      if (entry.status === 'exhausted' || entry.status === 'stale-token') reason.dataset.severity = entry.status === 'exhausted' ? 'critical' : 'warn';
      reason.textContent = provider === 'agy' && entry.status !== 'exhausted' && entry.installed ? '최근 소진 없음' : (entry.reason || '한도 정보 없음');
      bars.append(reason);
    }
    row.append(bars);
    return row;
  }

  function renderDetailView(provider) {
    const entry = effectiveEntry(provider);
    const meta = PROVIDER_META[provider];
    const head = document.createElement('header');
    head.className = 'usage-pop-header';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ghost usage-back-btn';
    back.textContent = '‹ ' + meta.name + (entry.plan ? ' · ' + entry.plan : '');
    back.onclick = () => { detailProvider = null; renderPopover(); };
    head.append(back);

    const body = document.createElement('div');
    body.className = 'usage-detail-body';
    const addRow = (k, v) => {
      const dl = document.createElement('div');
      dl.className = 'usage-detail-row';
      const dt = document.createElement('span');
      dt.textContent = k;
      const dd = document.createElement('span');
      dd.textContent = v;
      dl.append(dt, dd);
      body.append(dl);
    };

    if (entry.status === 'ok') {
      const modeLabel = prefs.mode === 'remaining' ? '남음' : '사용';
      if (entry.session) {
        addRow('5시간 한도', `${displayPercent(entry.session.usedPercent, prefs.mode)}% ${modeLabel}`);
        if (entry.session.resetsAt) addRow('5시간 초기화', new Date(entry.session.resetsAt * 1000).toLocaleString('ko-KR'));
      }
      if (entry.weekly) {
        addRow('주간 한도', `${displayPercent(entry.weekly.usedPercent, prefs.mode)}% ${modeLabel}`);
        if (entry.weekly.resetsAt) addRow('주간 초기화', new Date(entry.weekly.resetsAt * 1000).toLocaleString('ko-KR'));
      }
    } else {
      addRow('상태', entry.reason || '한도 정보 없음');
    }

    if (entry.updatedAt) {
      addRow('마지막 조회', new Date(entry.updatedAt).toLocaleTimeString('ko-KR'));
    }

    if (provider === 'claude' && claudeLocal?.today) {
      const today = claudeLocal.today;
      addRow('오늘 로컬 토큰', today.requests ? `${compactTokens(today.tokens)} · ${formatUsd(today.costUsd)} (${today.requests}회)` : '기록 없음');
    }

    if (provider === 'agy') {
      const note = document.createElement('p');
      note.className = 'usage-detail-note';
      note.textContent = 'agy는 한도 조회 수단을 공개하지 않아 소진 여부만 표시합니다.';
      body.append(note);
    }

    popover.append(head, body);
  }

  function openPopover(trigger) {
    if (!popover) return;
    if (popover.matches(':popover-open') && anchorSegment === trigger) {
      popover.hidePopover();
      return;
    }
    anchorSegment = trigger;
    detailProvider = null;
    renderPopover();
    popover.style.left = '0px';
    popover.style.top = '0px';
    popover.showPopover();
    const anchor = trigger?.getBoundingClientRect() ?? document.getElementById('agent-usage').getBoundingClientRect();
    const size = popover.getBoundingClientRect();
    popover.style.left = Math.max(8, Math.min(anchor.left, innerWidth - size.width - 8)) + 'px';
    popover.style.top = Math.max(8, anchor.top - size.height - 6) + 'px';
  }

  async function refreshClaudeLocal() {
    try { claudeLocal = await api.claudeUsageScan(); } catch { claudeLocal = null; }
    if (popover?.matches(':popover-open') && detailProvider === 'claude') renderPopover();
  }

  async function refresh(options) {
    if (loading) return data;
    loading = true;
    if (popover?.matches(':popover-open')) renderPopover();
    try {
      const next = await api.agentLimitsRefresh(options);
      if (next) data = { ...data, ...next };
      await refreshClaudeLocal();
    } catch {}
    finally {
      loading = false;
      renderStatusBar();
      if (popover?.matches(':popover-open')) renderPopover();
    }
    return data;
  }

  function feedAgyOutput(pane, chunk) {
    if (pane?.launcher !== 'agy') return;
    const hit = detectAgyQuotaExhausted(chunk);
    if (!hit) return;
    agyExhausted = { model: hit.model, at: Date.now() };
    renderStatusBar();
    if (popover?.matches(':popover-open')) renderPopover();
  }

  for (const seg of document.querySelectorAll('#agent-usage .usage-segment')) {
    seg.onclick = () => openPopover(seg);
  }

  api.onAgentLimitsUpdated?.(next => {
    if (next) data = { ...data, ...next };
    renderStatusBar();
    if (popover?.matches(':popover-open')) renderPopover();
  });

  window.hermitStatusbar?.onChange(renderStatusBar);

  let hookTimer = 0;
  document.addEventListener('hermit-agent-hook', event => {
    if (event.detail?.pane?.launcher !== 'claude' || event.detail?.state !== 'done') return;
    clearTimeout(hookTimer);
    hookTimer = setTimeout(() => refresh({ providers: ['claude'] }), 1500);
  });

  api.agentLimitsGet?.().then(initial => {
    if (initial) data = { ...data, ...initial };
    renderStatusBar();
  }).catch(() => {});

  setTimeout(() => { if (!document.hidden) refresh(); }, 4000);
  setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60 * 1000);

  window.hermitAgentUsage = {
    refresh,
    feedAgyOutput,
    openPopover,
    get state() { return { data, prefs, agyExhausted }; },
    setDataForTest(mock) {
      data = { ...data, ...mock };
      renderStatusBar();
      if (popover?.matches(':popover-open')) renderPopover();
    }
  };

  renderStatusBar();
}
