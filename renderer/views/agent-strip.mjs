// E1: 에이전트 실행 줄(패인 아래 24px 상시 표시, 셸 패인에는 숨김, 설정에서 끄기 가능 T-D10).
// 타이머 없이 hermit-session-update·훅·포커스 이벤트에만 반응하며, 숨은 패인은 다시 보일 때 한 번 그린다.
import { formatShortTokens, permissionShortLabel } from '../core/composer-rules.mjs';
import { STATE_NAMES, waitName } from '../core/state-names.mjs';
import { toolActivity } from '../core/review-progress.mjs';
import {
  ensureCapabilities,
  ensureCliConfig,
  makeContextRingSvg,
  modelDisplayLabel,
  isModelMismatch,
  effortShortLabel,
  createModelPopoverController,
  openPermissionMenu
} from './composer-bar.mjs';

export const AGENT_STRIP_KEY = 'hermit-agent-strip-v1';
export const AGENT_STRIP_COMPACT_KEY = 'hermit-agent-strip-compact-v1';
export const NARROW_STRIP_PX = 440;
export const COMPACT_STRIP_PX = 640;

export const NOISE_LABELS = new Set(['추론 미확인', '세션 기록 미지원', '활동 미확인']);
export function isNoiseLabel(text) {
  return NOISE_LABELS.has(String(text ?? '').trim());
}

export function formatMiniGauge(pct, width = 5) {
  if (!Number.isFinite(pct)) return '';
  const w = Math.max(1, Math.round(width));
  const clamped = Math.max(0, Math.min(100, pct));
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

export function formatElapsedShort(since, now = Date.now()) {
  if (!Number.isFinite(since) || since <= 0) return '';
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m${String(sec % 60).padStart(2, '0')}s`;
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}m`;
}

export function effortTone(effort) {
  const key = String(effort ?? '').trim().toLowerCase();
  return ['high', 'xhigh', 'max'].includes(key) ? 'high' : 'active';
}

export function stripDensityForWidth(width) {
  if (!Number.isFinite(width) || width <= 0) return 'full';
  if (width < NARROW_STRIP_PX) return 'narrow';
  if (width < COMPACT_STRIP_PX) return 'compact';
  return 'full';
}

// V03·C01: 구조화된 활동 이벤트에서 최근 3건을 요약한다.
// - 같은 도구의 연속 호출은 1건으로 묶고 count를 기록한다.
// - 질문/승인 요청은 활동 목록에는 포함하되 toolCallCount에는 합산하지 않는다.
// - 일반 셸 명령 텍스트를 도구 호출로 임의 변환하지 않는다.
export function summarizeRecentActivities(events = [], { maxItems = 3 } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : [];
  let toolCallCount = 0;
  let questionCount = 0;
  const grouped = [];
  for (const ev of list) {
    const kind = ev.kind || (ev.isQuestion || ev.isApproval ? 'request' : 'tool');
    if (kind === 'shell') continue;
    const isRequest = kind === 'request' || kind === 'question' || kind === 'approval';
    if (isRequest) questionCount++;
    else toolCallCount++;
    const tool = String(ev.tool || ev.name || (isRequest ? STATE_NAMES.input : '도구'));
    const target = String(ev.file || ev.target || ev.detail || '');
    const status = ev.status || (isRequest ? 'waiting' : 'done');
    const prev = grouped.at(-1);
    if (!isRequest && prev && !prev.isRequest && prev.tool === tool && prev.status === status) {
      prev.count += 1;
      if (target && !prev.targets.includes(target)) prev.targets.push(target);
      if (Number.isFinite(ev.durationMs)) prev.durationMs = (prev.durationMs ?? 0) + ev.durationMs;
      prev.at = Math.max(prev.at ?? 0, ev.at ?? 0);
    } else {
      grouped.push({
        id: ev.id || null,
        tool,
        isRequest,
        targets: target ? [target] : [],
        status,
        count: 1,
        durationMs: Number.isFinite(ev.durationMs) ? ev.durationMs : null,
        at: Number.isFinite(ev.at) ? ev.at : null,
        paneNum: ev.paneNum ?? null
      });
    }
  }
  const recent = grouped.slice(-maxItems);
  return {
    totalActivities: toolCallCount + questionCount,
    toolCallCount,
    questionCount,
    groupedTotal: grouped.length,
    recent,
    hasMore: grouped.length > maxItems
  };
}

export function formatShellStripStatus(readiness) {
  if (!readiness) return { primary: '', primaryKind: 'idle', exitText: '', showResults: false };
  let primary = '';
  let primaryKind = 'idle';
  if (readiness.phase === 'exited') { primary = '종료됨'; primaryKind = 'exited'; }
  else if (readiness.phase === 'running') { primary = '명령 실행 중'; primaryKind = 'running'; }
  else if (readiness.phase === 'delayed') { primary = `첫 프롬프트 대기 ${(readiness.elapsedMs / 1000).toFixed(1)}초`; primaryKind = 'waiting'; }
  else if (readiness.phase === 'starting') { primary = '시작 중'; primaryKind = 'starting'; }
  else if (readiness.inputReady) { primary = '입력 가능'; primaryKind = 'ready'; }
  else { primary = '준비 확인 중'; primaryKind = 'unknown'; }

  const exitText = Number.isInteger(readiness.lastExitCode)
    ? (readiness.lastFailed ? `직전 종료 ${readiness.lastExitCode}` : `직전 종료 0`)
    : '';
  return { primary, primaryKind, exitText, lastFailed: Boolean(readiness.lastFailed), showResults: readiness.lastExitCode !== null };
}

const SOURCE_LABELS = {
  service: '서비스 판정',
  hook: '훅 신호',
  osc: 'OSC 관측',
  screen: '화면 추정',
  process: '프로세스',
  none: '근거 없음'
};

export function formatHudDetail({ provider = '', item = null, session = null, connected = true, now = Date.now() } = {}) {
  const parts = [];
  const src = item?.evidenceSource || (session?.modelSource === 'screen' ? 'screen' : 'none');
  parts.push('근거: ' + (SOURCE_LABELS[src] || src));
  const sigAt = item?.signalAt || item?.lastActivityAt || null;
  if (Number.isFinite(sigAt) && sigAt > 0) {
    const sec = Math.max(0, Math.floor((now - sigAt) / 1000));
    parts.push('최근 신호: ' + (sec < 60 ? `${sec}초 전` : `${Math.floor(sec / 60)}분 전`));
  } else {
    parts.push('최근 신호: 없음');
  }
  if (item?.since && Number.isFinite(item.since) && ['working', 'running', 'waiting'].includes(item.state)) {
    const elapsedSec = Math.max(0, Math.floor((now - item.since) / 1000));
    parts.push('경과: ' + (elapsedSec < 60 ? `${elapsedSec}초` : `${Math.floor(elapsedSec / 60)}분 ${elapsedSec % 60}초`));
  }
  parts.push('연결: ' + (connected ? '연결됨' : '연결 끊김'));
  if (!session?.effort) parts.push('추론 미확인');
  if (provider === 'agy') parts.push('세션 기록 미지원(터미널 CLI 전용)');
  return parts.join(' · ');
}

export function formatStripUsd(usd) {
  if (!Number.isFinite(usd) || usd < 0) return '';
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  return '$' + usd.toFixed(2);
}

export function formatStripContext(session) {
  if (!session || !Number.isFinite(session.contextTokens)) return null;
  const tokens = Math.max(0, Math.round(session.contextTokens));
  const win = Number.isFinite(session.contextWindow) && session.contextWindow > 0 ? Math.round(session.contextWindow) : null;
  const pct = win ? Math.min(100, Math.round((tokens / win) * 100)) : null;
  const level = pct != null ? (pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : 'ok') : 'ok';
  const shortLabel = pct != null ? `${pct}%` : formatShortTokens(tokens);
  const detailLabel = win ? `${formatShortTokens(tokens)}/${formatShortTokens(win)}` : '';
  const title = win
    ? `컨텍스트 ${pct}% (${tokens.toLocaleString()} / ${win.toLocaleString()}) · 클릭해 세션 정보 보기`
    : `컨텍스트 ${tokens.toLocaleString()} 토큰 · 클릭해 세션 정보 보기`;
  return { pct, gauge: formatMiniGauge(pct, 5), shortLabel, detailLabel, level, title };
}

export function formatStripUsage(provider, session) {
  if (provider === 'agy') {
    return {
      text: '세션 기록 미지원',
      muted: true,
      hidden: true,
      tooltip: 'agy는 로컬 세션 기록을 제공하지 않습니다'
    };
  }
  if (!session || session.modelSource === 'screen') {
    return { text: '', muted: true, tooltip: '' };
  }
  const parts = [];
  if (Number.isFinite(session.turns) && session.turns >= 0) parts.push(`${Math.round(session.turns)}턴`);
  if (Number.isFinite(session.input) && session.input >= 0) parts.push(`입력 ${formatShortTokens(session.input)}`);
  if (Number.isFinite(session.output) && session.output >= 0) parts.push(`출력 ${formatShortTokens(session.output)}`);
  const usd = formatStripUsd(session.estimatedCostUsd);
  if (usd) parts.push(`≈${usd} 어림값`);
  return {
    text: parts.join(' · '),
    muted: false,
    tooltip: '구독 요금제와 무관 · 클릭해 세션 정보 보기'
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const controllers = new Map(); // paneId -> controller
  const dirtyPanes = new Set();

  function isEnabled() {
    try { return localStorage.getItem(AGENT_STRIP_KEY) === '1'; } catch { return false; }
  }

  function setEnabled(on) {
    try { localStorage.setItem(AGENT_STRIP_KEY, on ? '1' : '0'); } catch {}
    syncAll();
    window.scheduleFit?.();
  }

  function isCompactMode() {
    try { return localStorage.getItem(AGENT_STRIP_COMPACT_KEY) === '1'; } catch { return false; }
  }

  function setCompactMode(on) {
    try { localStorage.setItem(AGENT_STRIP_COMPACT_KEY, on ? '1' : '0'); } catch {}
    syncAll();
    window.scheduleFit?.();
  }

  document.addEventListener('hermit-ui-change', () => { syncAll(); window.scheduleFit?.(); });

  function resolveProvider(pane) {
    if (!pane) return '';
    const running = window.hermitTerminalConfig?.runningAgent?.(pane);
    if (running) return running;
    if (pane.agentState === 'returned' || pane.agentState === 'missing') return '';
    if (pane.tab?.task?.provider && window.hermitAgents?.isAgent?.(pane.tab.task.provider)) return pane.tab.task.provider;
    if (window.hermitAgents?.isAgent?.(pane.launcher)) return pane.launcher;
    return '';
  }

  function applyConfigPatch(pane, patch) {
    if (!pane || !patch) return;
    const dock = window.hermitComposerDock;
    if (window.hermitModelSwitch?.applyTerminalConfig && dock) {
      window.hermitModelSwitch.applyTerminalConfig(pane, patch, {
        sendToPane: dock.sendToPane,
        queue: dock.queue,
        sync: () => { syncPane(pane); dock.sync?.(); }
      });
      return;
    }
    const task = pane.tab?.task ?? null;
    if (patch.model !== undefined) {
      if (task) { task.model = patch.model; typeof persist === 'function' && persist(); }
      else pane.nextModel = patch.model;
    }
    if (patch.effort !== undefined) {
      if (task) { task.effort = patch.effort; typeof persist === 'function' && persist(); }
      else pane.nextEffort = patch.effort;
    }
    if (patch.permission !== undefined) {
      if (task) { task.permission = patch.permission; typeof persist === 'function' && persist(); }
      else pane.nextPermission = patch.permission;
    }
    syncPane(pane);
    dock?.sync?.();
  }

  function buildContext(pane) {
    const provider = resolveProvider(pane);
    const task = pane?.tab?.task ?? null;
    const item = typeof paneItem === 'function' ? paneItem(pane) : null;
    const session = pane ? (window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null) : null;
    return {
      provider,
      cwd: pane?.promptDirectory || pane?.cwd || '',
      branch: item?.branch || '',
      worktree: Boolean(task?.worktree),
      model: task?.model ?? pane?.nextModel ?? null,
      effort: task?.effort ?? pane?.nextEffort ?? null,
      permission: task?.permission ?? pane?.nextPermission ?? pane?.launchPermission ?? 'default',
      session,
      pane,
      item,
      switchStatus: pane ? window.hermitModelSwitch?.statusOf?.(pane.id) ?? null : null
    };
  }

  function openSessionPopoverFor(pane, anchor) {
    const ctx = buildContext(pane);
    window.hermitSessionPopover?.open?.({
      anchor,
      mode: 'terminal',
      provider: ctx.provider || 'claude',
      session: ctx.session,
      sessionId: ctx.session?.sessionId || pane.session?.id || pane.tab?.task?.sessionId || null
    });
  }

  function attach(pane) {
    if (!pane?.section || controllers.has(pane.id)) return controllers.get(pane?.id) ?? null;

    const strip = document.createElement('div');
    strip.className = 'agent-strip';
    strip.dataset.paneId = pane.id;
    strip.setAttribute('role', 'region');
    strip.setAttribute('aria-label', '에이전트 실행 줄');
    strip.hidden = true;

    const modelPopover = document.createElement('div');
    modelPopover.className = 'composer-model-popover agent-strip-popover';
    modelPopover.setAttribute('role', 'dialog');
    modelPopover.setAttribute('aria-label', '모델 및 추론 수준 선택');
    modelPopover.hidden = true;

    const leftGroup = document.createElement('div');
    leftGroup.className = 'agent-strip-group agent-strip-left';

    const stateHost = document.createElement('span');
    stateHost.className = 'agent-strip-state';
    stateHost.setAttribute('aria-hidden', 'true');
    stateHost.style.cursor = 'pointer';
    stateHost.onclick = e => {
      e.stopPropagation();
      openSessionPopoverFor(pane, stateHost);
    };

    const brandHost = document.createElement('span');
    brandHost.className = 'agent-strip-brand';
    brandHost.setAttribute('aria-hidden', 'true');

    const modelBtn = document.createElement('button');
    modelBtn.type = 'button';
    modelBtn.className = 'agent-strip-chip agent-strip-model';
    modelBtn.setAttribute('aria-haspopup', 'dialog');
    modelBtn.setAttribute('aria-expanded', 'false');
    const modelText = document.createElement('span');
    modelText.className = 'agent-strip-label';
    const modelNameEl = document.createElement('span');
    modelNameEl.className = 'cmp-model-name';
    const effortChipEl = document.createElement('span');
    effortChipEl.className = 'cmp-model-level agent-strip-effort';
    effortChipEl.hidden = true;
    modelText.append(modelNameEl, effortChipEl);
    const modelCaret = document.createElement('span');
    modelCaret.className = 'agent-strip-caret';
    modelCaret.setAttribute('aria-hidden', 'true');
    if (typeof window.setPanelIconSvg === 'function') window.setPanelIconSvg(modelCaret, 'chevron-down');
    else modelCaret.textContent = '▾';
    modelBtn.append(modelText, modelCaret);

    const branchChip = document.createElement('span');
    branchChip.className = 'agent-strip-branch';
    branchChip.hidden = true;
    const branchIcon = document.createElement('span');
    branchIcon.className = 'agent-strip-ico';
    window.setPanelIconSvg?.(branchIcon, 'branch');
    const branchText = document.createElement('span');
    branchText.className = 'agent-strip-branch-label';
    branchChip.append(branchIcon, branchText);

    const permBtn = document.createElement('button');
    permBtn.type = 'button';
    permBtn.className = 'agent-strip-chip agent-strip-perm';
    permBtn.setAttribute('aria-haspopup', 'menu');
    const permIcon = document.createElement('span');
    permIcon.className = 'agent-strip-ico';
    window.setPanelIconSvg?.(permIcon, 'shield');
    const permText = document.createElement('span');
    permText.className = 'agent-strip-label';
    const permCaret = document.createElement('span');
    permCaret.className = 'agent-strip-caret';
    permCaret.setAttribute('aria-hidden', 'true');
    if (typeof window.setPanelIconSvg === 'function') window.setPanelIconSvg(permCaret, 'chevron-down');
    else permCaret.textContent = '▾';
    permBtn.append(permIcon, permText, permCaret);

    const statusBadge = document.createElement('span');
    statusBadge.className = 'agent-strip-switch-status';
    statusBadge.hidden = true;

    leftGroup.append(stateHost, brandHost, modelBtn, branchChip, permBtn, statusBadge);

    const sepCtx = document.createElement('span');
    sepCtx.className = 'agent-strip-sep agent-strip-sep-ctx';
    sepCtx.setAttribute('aria-hidden', 'true');

    const ctxBtn = document.createElement('button');
    ctxBtn.type = 'button';
    ctxBtn.className = 'agent-strip-chip agent-strip-ctx';
    ctxBtn.setAttribute('aria-haspopup', 'dialog');
    ctxBtn.hidden = true;
    const ctxRingHost = document.createElement('span');
    ctxRingHost.className = 'agent-strip-ring-host';
    const ctxGaugeEl = document.createElement('span');
    ctxGaugeEl.className = 'agent-strip-ctx-gauge';
    ctxGaugeEl.setAttribute('aria-hidden', 'true');
    const ctxPctEl = document.createElement('span');
    ctxPctEl.className = 'agent-strip-ctx-pct';
    const ctxDetailEl = document.createElement('span');
    ctxDetailEl.className = 'agent-strip-ctx-detail';
    ctxBtn.append(ctxRingHost, ctxGaugeEl, ctxPctEl, ctxDetailEl);

    const elapsedEl = document.createElement('span');
    elapsedEl.className = 'agent-strip-elapsed';
    elapsedEl.hidden = true;

    const sepUsage = document.createElement('span');
    sepUsage.className = 'agent-strip-sep agent-strip-sep-usage';
    sepUsage.setAttribute('aria-hidden', 'true');

    const usageBtn = document.createElement('button');
    usageBtn.type = 'button';
    usageBtn.className = 'agent-strip-chip agent-strip-usage';
    usageBtn.setAttribute('aria-haspopup', 'dialog');
    usageBtn.hidden = true;

    // V03·C01: 구조화된 활동 3건 펼치기 토글 및 결과 바로가기(일반 셸용)
    const activityBtn = document.createElement('button');
    activityBtn.type = 'button';
    activityBtn.className = 'agent-strip-chip agent-strip-activity-btn';
    activityBtn.setAttribute('aria-expanded', 'false');
    activityBtn.hidden = true;

    const shellStatusEl = document.createElement('span');
    shellStatusEl.className = 'shell-strip-status';
    shellStatusEl.hidden = true;

    const shellExitBtn = document.createElement('button');
    shellExitBtn.type = 'button';
    shellExitBtn.className = 'agent-strip-chip shell-strip-exit';
    shellExitBtn.hidden = true;
    shellExitBtn.onclick = e => {
      e.stopPropagation();
      window.openReview?.('results');
    };

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'agent-strip-more';
    moreBtn.title = '에이전트 동작 메뉴';
    moreBtn.setAttribute('aria-label', '에이전트 동작 메뉴');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    window.setPanelIconSvg?.(moreBtn, 'more');

    const drawer = document.createElement('div');
    drawer.className = 'agent-strip-drawer';
    drawer.setAttribute('role', 'region');
    drawer.setAttribute('aria-label', '최근 도구 활동');
    drawer.hidden = true;
    let drawerExpanded = false;
    let altScreenActive = false;

    activityBtn.onclick = e => {
      e.stopPropagation();
      if (altScreenActive) return;
      // Stage 3: 상단 진행 요약 리본이 활성화된 경우 중복 하단 서랍 대신 상단 리본의 활동 상세를 토글한다.
      const ribbon = pane.section.querySelector(':scope > .pane-progress-ribbon:not([hidden])');
      if (ribbon && window.hermitRecapBar?.toggleDrawer) {
        window.hermitRecapBar.toggleDrawer(pane);
        return;
      }
      drawerExpanded = !drawerExpanded;
      activityBtn.setAttribute('aria-expanded', String(drawerExpanded));
      renderDrawer();
      window.scheduleFit?.();
    };

    strip.append(modelPopover, leftGroup, shellStatusEl, sepCtx, ctxBtn, elapsedEl, sepUsage, usageBtn, activityBtn, shellExitBtn, moreBtn);
    pane.section.append(drawer, strip);

    const altBufferDisp = pane.terminal?.buffer?.onBufferChange?.(buf => {
      const nextAlt = buf?.type === 'alternate';
      if (nextAlt === altScreenActive) return;
      altScreenActive = nextAlt;
      strip.dataset.altScreen = String(altScreenActive);
      renderDrawer();
      window.scheduleFit?.();
    });

    function collectPaneActivities() {
      const run = pane.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
      const evs = [];
      for (const t of run?.tools ?? []) {
        const act = toolActivity(t);
        evs.push({ ...act, kind: 'tool', file: act.target });
      }
      const ctx = buildContext(pane);
      if (ctx.item?.state === 'waiting') {
        const pNum = window.hermitReviewPin?.paneIndexOf?.(pane) || 0;
        evs.push({ kind: 'request', tool: waitName(ctx.item.waitKind), detail: ctx.item.detectedSummary || '응답 필요', status: 'waiting', at: ctx.item.waitingSince || Date.now(), paneNum: pNum || null });
      }
      return evs;
    }

    function renderDrawer() {
      const provider = resolveProvider(pane);
      if (!provider || !drawerExpanded || altScreenActive || strip.hidden) {
        drawer.hidden = true;
        return;
      }
      const summary = summarizeRecentActivities(collectPaneActivities(), { maxItems: 3 });
      drawer.hidden = false;
      const head = document.createElement('div');
      head.className = 'agent-strip-drawer-head';
      const title = document.createElement('strong');
      title.textContent = summary.totalActivities > 0
        ? `활동 ${summary.totalActivities}건 (도구 ${summary.toolCallCount}건)`
        : '활동 미확인';
      const openAll = document.createElement('button');
      openAll.type = 'button';
      openAll.className = 'agent-strip-drawer-link';
      openAll.textContent = '활동 보기 →';
      openAll.onclick = e => { e.stopPropagation(); window.openReview?.('activity'); };
      head.append(title, openAll);
      const list = document.createElement('div');
      list.className = 'agent-strip-drawer-list';
      if (!summary.recent.length) {
        const empty = document.createElement('p');
        empty.className = 'agent-strip-drawer-empty';
        empty.textContent = '활성 CLI에서 확인된 구조화 활동이 없습니다.';
        list.append(empty);
      } else {
        for (const item of summary.recent) {
          const row = document.createElement('div');
          row.className = 'agent-strip-drawer-row';
          row.dataset.status = item.status;
          const label = document.createElement('span');
          label.className = 'agent-strip-drawer-tool';
          label.textContent = item.tool + (item.count > 1 ? ` ×${item.count}` : '') + (item.paneNum ? ` #${item.paneNum}` : '');
          const tgt = document.createElement('span');
          tgt.className = 'agent-strip-drawer-target';
          tgt.textContent = item.targets.join(', ');
          const meta = document.createElement('span');
          meta.className = 'agent-strip-drawer-meta';
          meta.textContent = Number.isFinite(item.durationMs) ? `${(item.durationMs / 1000).toFixed(1)}초` : (item.isRequest ? '답을 기다림' : '');
          row.append(label, tgt, meta);
          list.append(row);
        }
      }
      drawer.replaceChildren(head, list);
    }

    const modelPopCtl = createModelPopoverController({
      popoverEl: modelPopover,
      triggerEl: modelBtn,
      mode: 'terminal',
      getContext: () => buildContext(pane),
      onConfigChange: patch => applyConfigPatch(pane, patch),
      onSync: () => sync()
    });

    modelBtn.onclick = e => {
      e.stopPropagation();
      if (modelBtn.disabled) return;
      modelPopCtl.toggle();
    };

    const triggerPermissionMenu = anchor => {
      const visibleAnchor = anchor?.offsetParent ? anchor : moreBtn;
      openPermissionMenu({
        anchorEl: visibleAnchor,
        mode: 'terminal',
        getContext: () => buildContext(pane),
        onConfigChange: patch => applyConfigPatch(pane, patch),
        onSync: () => sync()
      });
    };

    permBtn.onclick = e => {
      e.stopPropagation();
      triggerPermissionMenu(permBtn);
    };

    ctxBtn.onclick = e => {
      e.stopPropagation();
      openSessionPopoverFor(pane, ctxBtn);
    };

    usageBtn.onclick = e => {
      e.stopPropagation();
      openSessionPopoverFor(pane, usageBtn);
    };

    moreBtn.onclick = e => {
      e.stopPropagation();
      const ctx = buildContext(pane);
      const rect = moreBtn.getBoundingClientRect();
      const customItems = window.hermitAgentActions?.menuItemsForPane?.(pane, {
        openModel: () => { if (!modelBtn.disabled) modelPopCtl.open(); },
        openPermission: () => triggerPermissionMenu(moreBtn),
        openSession: () => openSessionPopoverFor(pane, moreBtn)
      });
      const entries = Array.isArray(customItems) && customItems.length
        ? customItems
        : [
          ['모델·추론 바꾸기…', () => { if (!modelBtn.disabled) modelPopCtl.open(); }, { disabled: modelBtn.disabled }],
          ['권한 모드…', () => triggerPermissionMenu(moreBtn)],
          ['세션 사용량 보기', () => openSessionPopoverFor(pane, moreBtn)],
          null,
          [window.hermitComposerDock?.isOpen?.() ? '스마트 컴포저 닫기' : '스마트 컴포저 열기', () => window.hermitComposerDock?.toggle?.()]
        ];
      // D3: 이 패인(에이전트 실행)의 세션 기준점 이후 변경을 검토 패널에서 본다(터미널 줄 메뉴와 같은 동작).
      const detail = strip.dataset.hudDetail || '';
      const compactOption = [isCompactMode() ? '기본 실행 줄 (24px)' : '간결 모드 (22px)', () => setCompactMode(!isCompactMode())];
      const withRun = window.hermitReviewScope?.showRun
        ? [...entries, null, compactOption, ['이 실행의 변경 보기', () => window.hermitReviewScope.showRun(pane, pane.tab?.task ?? null)]]
        : [...entries, null, compactOption];
      const shown = detail
        ? [...withRun, ['상태 상세 보기', () => window.toast?.(detail, { kind: 'info', timeout: 5000 })]]
        : withRun;
      window.showContextMenu?.(
        shown,
        Math.max(8, rect.right - 210),
        Math.max(12, rect.top - shown.length * 30 - 16),
        window.hermitAgents?.name?.(ctx.provider) || '에이전트'
      );
    };

    let lastProviderRendered = '';
    let lastDisplayState = '';

    let resizeRaf = 0;
    let lastWidth = -1;
    function updateNarrow() {
      const width = Math.round(pane.section.getBoundingClientRect().width);
      if (width <= 0 || width === lastWidth) return;
      lastWidth = width;
      strip.dataset.narrow = String(width < 400);
      strip.dataset.density = width < 600 ? 'compact' : width < 800 ? 'medium' : 'full';
      strip.dataset.hudTier = stripDensityForWidth(width);
    }

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        updateNarrow();
      });
    }) : null;
    ro?.observe(pane.section);

    function sync() {
      dirtyPanes.delete(pane.id);
      const provider = resolveProvider(pane);
      const activePane = typeof currentPane === 'function' ? currentPane() : null;
      const composerMerged = Boolean(window.hermitComposerDock?.isOpen?.() && activePane === pane);
      const isPlainShell = !provider && (pane.launcher === 'shell' || pane.launcher === 'pwsh');
      // 새 화면에서는 패널 머리가 같은 정보를 보인다(D1). 켜 둔 설정은 남기고 그리지만 않는다: 띠가 뜨면 터미널이 한 줄 준다.
      const shouldShow = Boolean(isEnabled() && !window.hermitUi?.isNext() && (provider || isPlainShell) && !composerMerged);
      const wasHidden = strip.hidden;

      if (!shouldShow) {
        strip.hidden = true;
        drawer.hidden = true;
        if (modelPopCtl.isOpen()) modelPopCtl.close();
        if (!wasHidden) window.scheduleFit?.();
        return;
      }

      strip.hidden = false;
      strip.dataset.tuiFused = 'true';
      strip.dataset.compact = String(isCompactMode() || altScreenActive);
      strip.dataset.altScreen = String(altScreenActive);
      strip.dataset.mode = provider ? 'agent' : 'shell';
      strip.dataset.provider = provider || 'shell';
      updateNarrow();

      // 일반 셸: 준비 상태와 직전 종료 코드를 분리해 PTY 밖에 표시(도구 호출로 집계하지 않음)
      if (!provider) {
        leftGroup.hidden = true;
        sepCtx.hidden = true;
        ctxBtn.hidden = true;
        sepUsage.hidden = true;
        usageBtn.hidden = true;
        activityBtn.hidden = true;
        moreBtn.hidden = true;
        drawer.hidden = true;
        const readiness = window.hermitTerminalModel?.shellReadiness?.({
          exited: Boolean(pane.exited),
          commandRunning: pane.commandRunning ?? null,
          shellReady: Boolean(pane.shellReady),
          shellStartPending: Boolean(pane.shellStartPending && !pane.shellReady),
          shellStartElapsedMs: pane.shellStartElapsedMs ?? 0,
          atPrompt: Boolean(pane.atPrompt),
          lastResult: pane.lastResult ?? null,
          noProfile: Boolean(pane.noProfile)
        });
        const fmt = formatShellStripStatus(readiness);
        shellStatusEl.hidden = false;
        shellStatusEl.dataset.phase = fmt.primaryKind;
        shellStatusEl.textContent = altScreenActive ? '대체 화면 · 원본 키 입력' : fmt.primary;
        if (fmt.showResults && !altScreenActive) {
          shellExitBtn.hidden = false;
          shellExitBtn.dataset.failed = String(fmt.lastFailed);
          shellExitBtn.textContent = fmt.exitText + ' · 결과 보기';
        } else {
          shellExitBtn.hidden = true;
        }
        if (wasHidden) window.scheduleFit?.();
        return;
      }

      leftGroup.hidden = false;
      moreBtn.hidden = false;
      shellStatusEl.hidden = true;
      shellExitBtn.hidden = true;
      const actSummary = summarizeRecentActivities(collectPaneActivities(), { maxItems: 3 });
      activityBtn.hidden = altScreenActive || actSummary.totalActivities === 0;
      activityBtn.textContent = actSummary.totalActivities > 0 ? `활동 ${actSummary.totalActivities}` : '';
      activityBtn.setAttribute('aria-expanded', String(drawerExpanded && !altScreenActive && actSummary.totalActivities > 0));
      renderDrawer();

      const ctx = buildContext(pane);
      const glyphs = window.hermitGlyphs;
      const displayState = ctx.item?.state === 'running' ? 'running' :
        glyphs ? glyphs.glyphState(ctx.item) : (ctx.item?.state || 'idle');

      // 상태 아이콘(B1 공용 세트)
      if (displayState !== lastDisplayState) {
        lastDisplayState = displayState;
        stateHost.dataset.state = displayState;
        if (displayState !== 'idle' && glyphs?.stateIconSvg) {
          stateHost.replaceChildren(glyphs.stateIconSvg(displayState, { size: 13 }));
          stateHost.title = glyphs.stateDisplayLabel?.(displayState) || '';
          stateHost.hidden = false;
        } else {
          stateHost.replaceChildren();
          stateHost.hidden = true;
        }
      }

      // 에이전트 마크
      if (provider !== lastProviderRendered) {
        lastProviderRendered = provider;
        if (glyphs?.agentTile) {
          brandHost.replaceChildren(glyphs.agentTile(provider, { size: 14, tile: false }));
        } else {
          brandHost.textContent = provider;
        }
      }

      const caps = ensureCapabilities(provider, () => sync());
      const cliConfig = ensureCliConfig(provider, () => sync());
      const modelUnsupported = caps?.model?.supported === false;
      const effectiveEffort = ctx.session?.effort || ctx.effort;
      const effPart = ctx.session?.effort ? effortShortLabel(effectiveEffort) : ctx.effort ? '설정 ' + effortShortLabel(ctx.effort) : '';
      const rawLabel = modelDisplayLabel(provider, modelUnsupported ? null : ctx.model, ctx.session, cliConfig);
      const mLabel = rawLabel.replace(/^기본 · (?=.+)/, '');
      modelNameEl.textContent = mLabel;
      modelText.dataset.model = mLabel;
      modelText.dataset.level = effPart;
      if (effPart && !isNoiseLabel(effPart)) {
        effortChipEl.textContent = effPart;
        effortChipEl.dataset.effortTone = effortTone(effectiveEffort);
        effortChipEl.hidden = false;
      } else {
        effortChipEl.textContent = '';
        delete effortChipEl.dataset.effortTone;
        effortChipEl.hidden = true;
      }
      // 브랜치는 최하단 상태바(및 분할 시 패인 헤더)에 단일화하므로 실행 줄에서는 중복 노출하지 않는다.
      branchText.textContent = '';
      branchChip.hidden = true;
      const isReadOnlyModel = modelUnsupported;
      modelCaret.hidden = isReadOnlyModel;
      modelBtn.dataset.readonly = String(isReadOnlyModel);
      modelBtn.disabled = false;
      const rawModelId = ctx.session?.model || ctx.model || cliConfig?.model || '';
      modelBtn.title = rawModelId
        ? rawModelId + (ctx.session?.modelSource === 'screen' ? ' · 화면 기준' : '')
        : (modelUnsupported ? `${provider}는 모델 선택 인수를 지원하지 않습니다` : '모델 및 추론 수준 변경');

      const permUnsupported = provider === 'agy' || caps?.permission?.supported === false;
      permBtn.hidden = permUnsupported;
      permText.textContent = permUnsupported ? '' : permissionShortLabel(provider, ctx.permission || 'default', caps, 'terminal');
      permBtn.title = '권한 모드 (다음 시작 때 적용)';

      const hudDetail = formatHudDetail({ provider, item: ctx.item, session: ctx.session, connected: !pane.exited && pane.agentState !== 'missing' });
      strip.dataset.hudDetail = hudDetail;
      stateHost.title = [glyphs?.stateDisplayLabel?.(displayState), hudDetail].filter(Boolean).join(' · ');
      const stateText = pane.exited ? STATE_NAMES.exited : glyphs?.stateDisplayLabel?.(displayState) || '';
      const visibleState = stateText && !isNoiseLabel(stateText) ? stateText : '';
      stateHost.dataset.label = visibleState;
      stateHost.hidden = !visibleState;
      stateHost.setAttribute('aria-label', visibleState);
      stateHost.removeAttribute('aria-hidden');

      const owner = pane.tab?.task ?? pane;
      const resObj = owner?.modelReservation?.provider === provider && (owner !== pane || owner.modelReservation.runId === pane.runId)
        ? owner.modelReservation
        : null;
      const hasReservation = Boolean(resObj && (resObj.model || resObj.effort));
      const resSummary = hasReservation
        ? [
          resObj.model ? (window.hermitAgents?.displayModel?.(provider, resObj.model) || resObj.model) : '',
          resObj.effort ? effortShortLabel(resObj.effort) : ''
        ].filter(Boolean).join(' · ')
        : '';
      const mismatchNextStart = hasReservation
        ? { text: resSummary ? `예약 · ${resSummary}` : '다음 시작 때 적용', kind: 'info', openModel: true }
        : isModelMismatch(provider, ctx.model, ctx.session?.model)
          ? { text: '다음 시작 때 적용', kind: 'info', openModel: true }
          : null;
      const sw = ctx.switchStatus ?? mismatchNextStart;
      if (sw?.text) {
        statusBadge.textContent = sw.text;
        statusBadge.title = sw.openModel ? `${sw.text} · 클릭해서 예약 확인/새 탭 실행` : sw.text;
        statusBadge.dataset.kind = sw.kind || 'info';
        statusBadge.hidden = false;
        statusBadge.style.cursor = (sw.openSession || sw.openModel) ? 'pointer' : '';
        statusBadge.onclick = sw.openSession
          ? e => { e.stopPropagation(); openSessionPopoverFor(pane, statusBadge); }
          : sw.openModel
            ? e => { e.stopPropagation(); if (!modelBtn.disabled) modelPopCtl.open(); }
            : null;
        modelBtn.title = [modelBtn.title, sw.text].filter(Boolean).join(' · ');
      } else {
        statusBadge.textContent = '';
        statusBadge.title = '';
        statusBadge.hidden = true;
        statusBadge.onclick = null;
      }

      // 가운데: 컨텍스트 게이지 + 사용 토큰/창 크기 + 경과 시간
      const ctxFmt = provider === 'agy' ? null : formatStripContext(ctx.session);
      if (ctxFmt) {
        ctxBtn.hidden = false;
        sepCtx.hidden = false;
        ctxBtn.dataset.level = ctxFmt.level;
        ctxBtn.title = ctxFmt.title;
        ctxRingHost.replaceChildren(makeContextRingSvg(ctxFmt.pct));
        ctxGaugeEl.textContent = ctxFmt.gauge || '';
        ctxGaugeEl.hidden = !ctxFmt.gauge;
        ctxPctEl.textContent = ctxFmt.shortLabel;
        ctxDetailEl.textContent = ctxFmt.detailLabel;
        ctxDetailEl.hidden = !ctxFmt.detailLabel;
      } else {
        ctxBtn.hidden = true;
        sepCtx.hidden = true;
      }

      const elapsed = ['working', 'running', 'waiting'].includes(displayState)
        ? formatElapsedShort(ctx.item?.since)
        : '';
      elapsedEl.textContent = elapsed;
      elapsedEl.hidden = !elapsed;

      // 오른쪽: 세션 턴·입출력·어림값 (미확인/미지원 문구는 본문에서 숨기고 ··· 상세에서만 확인)
      const usageFmt = formatStripUsage(provider, ctx.session);
      const showUsage = Boolean(usageFmt.text && !usageFmt.hidden && !isNoiseLabel(usageFmt.text));
      if (showUsage) {
        usageBtn.hidden = false;
        sepUsage.hidden = false;
        const [numbers, estimate] = usageFmt.text.split(' 어림값');
        usageBtn.textContent = numbers;
        if (estimate !== undefined) {
          const suffix = document.createElement('span');
          suffix.className = 'agent-strip-estimate';
          suffix.textContent = ' 어림값';
          usageBtn.append(suffix);
        }
        usageBtn.dataset.muted = String(Boolean(usageFmt.muted));
        usageBtn.title = [usageFmt.text, usageFmt.tooltip].filter(Boolean).join(' · ');
      } else {
        usageBtn.hidden = true;
        sepUsage.hidden = true;
      }

      if (modelPopCtl.isOpen()) modelPopCtl.render();
      if (wasHidden) window.scheduleFit?.();
    }

    function destroy() {
      altBufferDisp?.dispose?.();
      ro?.disconnect();
      modelPopCtl.destroy();
      drawer.remove();
      strip.remove();
      controllers.delete(pane.id);
      dirtyPanes.delete(pane.id);
    }

    function tickElapsed() {
      if (strip.hidden || !pane.section?.offsetParent) return;
      if (!['working', 'running', 'waiting'].includes(lastDisplayState)) return;
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      const next = formatElapsedShort(item?.since);
      if (elapsedEl.textContent !== next) elapsedEl.textContent = next;
      elapsedEl.hidden = !next;
    }

    const ctl = { el: strip, sync, destroy, tickElapsed, openModelPopover: () => modelPopCtl.open(), closeModelPopover: () => modelPopCtl.close() };
    controllers.set(pane.id, ctl);
    sync();
    return ctl;
  }

  function detach(pane) {
    if (!pane) return;
    controllers.get(pane.id)?.destroy();
  }

  function syncPane(pane, { onlyIfVisible = false } = {}) {
    if (!pane) return;
    const ctl = controllers.get(pane.id);
    if (!ctl) return;
    if (onlyIfVisible && !pane.section?.offsetParent) {
      dirtyPanes.add(pane.id);
      return;
    }
    ctl.sync();
  }

  function syncAll({ onlyIfVisible = false } = {}) {
    if (typeof panes === 'undefined') return;
    for (const pane of panes.values()) {
      syncPane(pane, { onlyIfVisible });
    }
  }

  // 이벤트 기반 갱신(타이머 없음)
  document.addEventListener('hermit-session-update', event => {
    const key = event.detail?.key;
    if (!key || typeof panes === 'undefined') return;
    const pane = panes.get(key);
    if (pane) syncPane(pane, { onlyIfVisible: true });
  });
  document.addEventListener('hermit-agent-hook', event => {
    const pane = event.detail?.pane;
    if (pane) syncPane(pane, { onlyIfVisible: true });
  });
  document.addEventListener('workbench-agent-returned', event => {
    const paneId = event.detail;
    if (paneId && typeof panes !== 'undefined') {
      const pane = panes.get(paneId);
      if (pane) syncPane(pane);
    }
  });
  document.addEventListener('hermit-model-switch-change', () => syncAll({ onlyIfVisible: true }));
  document.addEventListener('hermit-composer-open-change', () => syncAll());
  // 보이는 실행 중 패인의 경과 시간(elapsedEl)만 5초마다 조용히 갱신한다(DOM 재구성 없음).
  setInterval(() => {
    if (document.hidden) return;
    for (const ctl of controllers.values()) ctl.tickElapsed?.();
  }, 5000);
  window.hermitAgentStrip = {
    AGENT_STRIP_KEY,
    AGENT_STRIP_COMPACT_KEY,
    NARROW_STRIP_PX,
    COMPACT_STRIP_PX,
    attach,
    detach,
    syncPane,
    syncAll,
    isEnabled,
    setEnabled,
    isCompactMode,
    setCompactMode,
    formatStripContext,
    buildContext,
    applyConfigPatch,
    openSession: openSessionPopoverFor,
    openPermission: (pane, anchor, onSync) => openPermissionMenu({ anchorEl: anchor, mode: 'terminal', getContext: () => buildContext(pane), onConfigChange: patch => applyConfigPatch(pane, patch), onSync }),
    formatStripUsage,
    formatMiniGauge,
    formatElapsedShort,
    isNoiseLabel,
    effortTone,
    summarizeRecentActivities,
    formatShellStripStatus,
    getController: paneId => controllers.get(paneId) ?? null
  };
}
