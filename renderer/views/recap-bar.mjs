// Ricing v2 Phase 3 + Stage 3: 패인 상단 통합 접이식 진행 요약 리본(.pane-recap-bar).
// - 일반 에이전트 턴(working / waiting / failed / unreadDone)을 패인 상단 28px 리본으로 구조화해 표시하고,
//   실측된 도구 호출·변경 파일·검증 상태만 노출하며(미관측 CLI는 가짜 0을 표시하지 않음) 우측 Diff 버튼으로 변경 탭에 바로 이동한다.
// - DAG / 파이프라인 배너(.pane-pipeline-banner)가 활성화된 패인에서는 자동으로 양보해 상단 배너 중복을 막는다.
// - 순수 로직(summarizeRecentActivities, recapBarState, progressRibbonState)은 node --test로 직접 검증한다.

import { STATE_NAMES, stateName } from '../core/state-names.mjs';
import { toolActivity } from '../core/review-progress.mjs';
import { durationText } from '../core/time-format.mjs';

export function summarizeRecentActivities(activities = []) {
  if (!Array.isArray(activities) || !activities.length) return '';
  const counts = new Map();
  let testStatus = '';
  for (const raw of activities) {
    const entry = typeof raw === 'string' ? { tool: raw } : (raw && typeof raw === 'object' ? raw : null);
    if (!entry) continue;
    const tool = String(entry.tool ?? entry.name ?? entry.kind ?? '').trim();
    if (!tool) continue;
    if (/^test$/i.test(tool) || /node --test|pytest|vitest|jest/i.test(String(entry.command ?? ''))) {
      if (entry.ok === true) testStatus = 'Test pass';
      else if (entry.ok === false) testStatus = 'Test fail';
      else counts.set('Test', (counts.get('Test') ?? 0) + 1);
      continue;
    }
    const label = /^read|view|cat/i.test(tool) ? 'Read'
      : /^edit|patch|replace/i.test(tool) ? 'Edit'
      : /^write|create/i.test(tool) ? 'Write'
      : /^grep|search|glob|find/i.test(tool) ? 'Search'
      : /^bash|shell|run|exec|command/i.test(tool) ? 'Run'
      : tool.slice(0, 16);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = [];
  for (const [label, n] of counts.entries()) parts.push(`${label} ${n}`);
  if (testStatus) parts.push(testStatus);
  return parts.slice(0, 5).join(' · ');
}

export function recapBarState({
  mode = 'auto',
  state = 'idle',
  unreadDone = false,
  activities = [],
  inboxItems = [],
  dismissed = false
} = {}) {
  if (mode === 'off' || dismissed) return { visible: false, kind: 'none', level: '', title: '', detail: '' };
  const unresolvedApproval = inboxItems.find(i => i?.category === 'approval' && !i.resolved);
  const unresolvedFailure = inboxItems.find(i => i?.category === 'failure' && !i.resolved);
  // 보일지는 지금 상태만으로 정한다. 확인함의 기록은 문구로만 쓴다(답한 뒤에도 띠가 남던 것).
  if (state === 'waiting' || state === 'approval') {
    return {
      visible: true,
      kind: 'action',
      level: 'waiting',
      title: 'Action Required',
      detail: unresolvedApproval?.summary || '승인 또는 입력 대기 중입니다.'
    };
  }
  if (state === 'failed' || state === 'error') {
    return {
      visible: true,
      kind: 'action',
      level: 'failed',
      title: 'Action Required',
      detail: unresolvedFailure?.summary || '실행이 실패했습니다. 최근 출력을 확인하세요.'
    };
  }
  const summary = summarizeRecentActivities(activities);
  if (mode === 'always' && summary) {
    return { visible: true, kind: 'recap', level: 'done', title: 'Recap', detail: summary };
  }
  if (unreadDone) {
    return { visible: true, kind: 'recap', level: 'done', title: 'Recap', detail: summary || '작업 턴이 완료되었습니다.' };
  }
  return { visible: false, kind: 'none', level: '', title: '', detail: '' };
}

function formatRibbonElapsed(since, now = Date.now()) {
  if (!Number.isFinite(since) || since <= 0) return '';
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

// Stage 3: 패인 상단 구조화 진행 요약 리본 순수 모델.
// 실측된 값만 조합해 표시하고, 도구 호출이 관측되지 않은 CLI(예: agy)에서 가짜 "0회"를 만들지 않는다.
export function progressRibbonState({
  mode = 'auto',
  state = 'idle',
  waitKind = '',
  isAgent = false,
  unreadDone = false,
  since = null,
  now = Date.now(),
  toolCalls = 0,
  changedFiles = 0,
  verification = '',
  summary = '',
  activities = [],
  inboxItems = [],
  dismissed = false,
  hasWorkflowBanner = false
} = {}) {
  if (mode === 'off' || dismissed || hasWorkflowBanner) {
    return { visible: false, kind: 'none', level: '', badge: '', detail: '', metrics: [], showDiff: false, dismissible: false };
  }
  const unresolvedApproval = inboxItems.find(i => i?.category === 'approval' && !i.resolved);
  const unresolvedFailure = inboxItems.find(i => i?.category === 'failure' && !i.resolved);
  const observedTools = Number.isFinite(toolCalls) && toolCalls > 0 ? Math.round(toolCalls) : 0;
  const observedFiles = Number.isFinite(changedFiles) && changedFiles > 0 ? Math.round(changedFiles) : 0;
  const actSummary = summarizeRecentActivities(activities);
  const cleanSummary = String(summary ?? '').trim();

  const buildMetrics = () => {
    const out = [];
    if (observedTools > 0) out.push(`도구 ${observedTools}회`);
    if (observedFiles > 0) out.push(`변경 ${observedFiles}파일`);
    if (verification === 'pass') out.push('검증 통과');
    else if (verification === 'fail') out.push('검증 실패');
    else if (verification === 'pending') out.push('검증 대기');
    if (!out.length && actSummary) out.push(actSummary);
    return out;
  };

  // 보일지는 지금 상태만으로 정한다. 확인함의 기록은 문구로만 쓴다.
  if (state === 'waiting' || state === 'approval') {
    return {
      visible: true,
      kind: 'action',
      level: 'waiting',
      badge: stateName(waitKind || state),
      detail: unresolvedApproval?.summary || cleanSummary || '승인 또는 입력 대기 중입니다.',
      metrics: buildMetrics(),
      showDiff: observedFiles > 0,
      dismissible: false
    };
  }
  if (state === 'failed' || state === 'error') {
    return {
      visible: true,
      kind: 'action',
      level: 'failed',
      badge: '실패',
      detail: unresolvedFailure?.summary || cleanSummary || '실행이 실패했습니다. 최근 출력을 확인하세요.',
      metrics: buildMetrics(),
      showDiff: observedFiles > 0,
      dismissible: true
    };
  }
  if (isAgent && (state === 'working' || state === 'running')) {
    const elapsed = formatRibbonElapsed(since, now);
    const metrics = buildMetrics();
    const detail = metrics.length ? metrics.join(' · ') : (cleanSummary || '에이전트 작업 진행 중');
    return {
      visible: true,
      kind: 'working',
      level: 'working',
      badge: elapsed ? `${STATE_NAMES.working} ${elapsed}` : STATE_NAMES.working,
      detail,
      metrics,
      showDiff: observedFiles > 0 || observedTools > 0,
      dismissible: false
    };
  }
  if (unreadDone || (mode === 'always' && (actSummary || observedFiles > 0))) {
    const metrics = buildMetrics();
    return {
      visible: true,
      kind: 'recap',
      level: 'done',
      badge: '완료',
      detail: metrics.length ? metrics.join(' · ') : '작업 턴이 완료되었습니다.',
      metrics,
      showDiff: observedFiles > 0 || observedTools > 0 || activities.length > 0,
      dismissible: true
    };
  }
  return { visible: false, kind: 'none', level: '', badge: '', detail: '', metrics: [], showDiff: false, dismissible: false };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const controllers = new Map();

  function setIcon(el, name) {
    if (typeof window.setPanelIconSvg === 'function') window.setPanelIconSvg(el, name);
  }

  function attach(pane) {
    if (!pane?.section || controllers.has(pane.id)) return controllers.get(pane?.id) ?? null;
    pane.recentActivities ??= [];
    let dismissedKey = '';
    let expanded = false;
    let tickTimer = 0;

    const bar = document.createElement('div');
    bar.className = 'pane-recap-bar pane-progress-ribbon';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.tabIndex = -1;
    bar.hidden = true;

    const headRow = document.createElement('div');
    headRow.className = 'pane-ribbon-head';

    const pill = document.createElement('span');
    pill.className = 'pane-ribbon-pill';
    const icon = document.createElement('span');
    icon.className = 'pane-recap-icon';
    icon.setAttribute('aria-hidden', 'true');
    const title = document.createElement('strong');
    title.className = 'pane-recap-title';
    pill.append(icon, title);

    const detail = document.createElement('span');
    detail.className = 'pane-recap-detail';

    const actions = document.createElement('div');
    actions.className = 'pane-ribbon-actions';

    const diffBtn = document.createElement('button');
    diffBtn.type = 'button';
    diffBtn.className = 'pane-ribbon-btn pane-ribbon-diff';
    diffBtn.title = '이 패인의 변경사항(Diff) 열기';
    const diffIco = document.createElement('span');
    diffIco.className = 'pane-ribbon-btn-ico';
    diffIco.setAttribute('aria-hidden', 'true');
    setIcon(diffIco, 'files');
    const diffTxt = document.createElement('span');
    diffTxt.textContent = 'Diff';
    diffBtn.append(diffIco, diffTxt);
    diffBtn.hidden = true;
    diffBtn.onclick = event => {
      event.stopPropagation();
      window.hermitReviewPin?.selectPaneScope?.(pane);
      window.openReview?.('changes');
    };

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'icon-button pane-ribbon-expand';
    expandBtn.title = '도구 활동 상세 펼치기 · 접기';
    expandBtn.setAttribute('aria-label', '도구 활동 상세 펼치기');
    expandBtn.setAttribute('aria-expanded', 'false');
    setIcon(expandBtn, 'chevron');
    expandBtn.hidden = true;
    expandBtn.onclick = event => {
      event.stopPropagation();
      expanded = !expanded;
      sync();
    };

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'icon-button pane-recap-close';
    dismissBtn.title = '닫기 (Esc)';
    dismissBtn.setAttribute('aria-label', '요약 바 닫기');
    setIcon(dismissBtn, 'close');

    actions.append(diffBtn, expandBtn, dismissBtn);
    headRow.append(pill, detail, actions);

    const drawer = document.createElement('div');
    drawer.className = 'pane-ribbon-drawer';
    drawer.hidden = true;

    bar.append(headRow, drawer);

    function mountPosition() {
      // Stage 3: 패인 상단(.pane-screen 위)에 두되, 워크플로우 배너(.pane-pipeline-banner)가 있으면 그 앞에 두어
      // pane.host.previousElementSibling(DAG 스레드 배너) 위치를 보존한다.
      const wfBanner = pane.section.querySelector(':scope > .pane-pipeline-banner');
      const anchor = wfBanner ?? (pane.host?.parentElement === pane.section ? pane.host : null);
      if (anchor) {
        if (bar.nextElementSibling !== anchor) pane.section.insertBefore(bar, anchor);
      } else {
        pane.section.prepend(bar);
      }
    }
    mountPosition();

    function stopTicker() {
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = 0;
      }
    }

    function currentInboxItems() {
      const store = window.hermitInbox?.store;
      if (!store) return [];
      const sorted = store.sortedItems();
      return [...sorted.approval, ...sorted.failure].filter(item => item.sessionId === pane.id && !item.resolved);
    }

    function observedActivities() {
      const run = pane.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
      const runTools = Array.isArray(run?.tools) ? run.tools : [];
      const combined = [];
      for (const t of runTools) combined.push(toolActivity(t));
      if (!combined.length && pane.recentActivities.length) {
        for (const a of pane.recentActivities) combined.push(a);
      }
      return combined;
    }

    function observedChangedFiles(activities) {
      const files = new Set();
      for (const a of activities) {
        const t = String(a?.tool ?? '');
        if (/^(?:edit|write|patch|create|delete|replace|multi_edit|file_edit)/i.test(t) && a?.target) {
          files.add(a.target);
        }
      }
      if (files.size > 0) return files.size;
      const dirty = pane.cwd && typeof gitHeadFor === 'function' ? gitHeadFor(pane.cwd)?.dirtyCount : 0;
      return Number.isFinite(dirty) && dirty > 0 ? dirty : 0;
    }

    function observedVerification(activities) {
      let status = '';
      for (const a of activities) {
        const t = String(a?.tool ?? '');
        const cmd = String(a?.command ?? a?.target ?? '');
        if (/^test$/i.test(t) || /node --test|npm test|pytest|vitest|jest/i.test(cmd)) {
          if (a?.ok === true) status = 'pass';
          else if (a?.ok === false) status = 'fail';
          else status = 'pending';
        }
      }
      return status;
    }

    function renderDrawer(activities) {
      if (!expanded || !activities.length) {
        drawer.hidden = true;
        drawer.replaceChildren();
        return;
      }
      drawer.hidden = false;
      const list = document.createElement('div');
      list.className = 'pane-ribbon-drawer-list';
      for (const act of activities.slice(-5).reverse()) {
        const row = document.createElement('div');
        row.className = 'pane-ribbon-drawer-row';
        if (act.status) row.dataset.status = act.status;
        const toolEl = document.createElement('span');
        toolEl.className = 'pane-ribbon-drawer-tool';
        toolEl.textContent = act.tool || '도구';
        const tgtEl = document.createElement('span');
        tgtEl.className = 'pane-ribbon-drawer-target';
        tgtEl.textContent = act.target || act.command || '';
        const metaEl = document.createElement('span');
        metaEl.className = 'pane-ribbon-drawer-meta';
        metaEl.textContent = Number.isFinite(act.durationMs)
          ? durationText(act.durationMs, { precise: true })
          : (act.ok === true ? '통과' : act.ok === false ? '실패' : '');
        row.append(toolEl, tgtEl, metaEl);
        list.append(row);
      }
      const openAll = document.createElement('button');
      openAll.type = 'button';
      openAll.className = 'pane-ribbon-drawer-more';
      openAll.textContent = '활동 타임라인 전체 보기 →';
      openAll.onclick = event => {
        event.stopPropagation();
        window.hermitReviewPin?.selectPaneScope?.(pane);
        window.openReview?.('activity');
      };
      drawer.replaceChildren(list, openAll);
    }

    function sync() {
      const mode = window.hermitRicing?.get?.()?.recapBar ?? 'auto';
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      const task = pane.tab?.task;
      const unreadDone = Boolean(
        item?.unreadDone ||
        (task && typeof runtimes !== 'undefined' && runtimes.has(task.id) && runtime(task).unreadDone)
      );
      const state = item?.state || pane.hookState || 'idle';
      const provider = window.hermitTerminalConfig?.runningAgent?.(pane) ?? item?.agent ?? pane.launcher;
      const isAgent = Boolean(provider && provider !== 'shell' && window.hermitAgents?.isAgent?.(provider));
      const inboxItems = currentInboxItems();
      const activities = observedActivities();
      const hasWorkflowBanner = Boolean(pane.section.querySelector(':scope > .pane-pipeline-banner'));
      const fingerprint = `${state}|${unreadDone}|${inboxItems.length}|${activities.length}`;
      const model = progressRibbonState({
        mode,
        state,
        waitKind: item?.waitKind,
        isAgent,
        unreadDone,
        since: item?.since ?? null,
        now: Date.now(),
        toolCalls: activities.length,
        changedFiles: observedChangedFiles(activities),
        verification: observedVerification(activities),
        summary: item?.detectedSummary || '',
        activities,
        inboxItems,
        dismissed: dismissedKey === fingerprint,
        hasWorkflowBanner
      });
      if (!model.visible) {
        stopTicker();
        expanded = false;
        if (!bar.hidden) {
          bar.hidden = true;
          drawer.hidden = true;
          window.scheduleFit?.();
        }
        return;
      }
      const wasHidden = bar.hidden;
      mountPosition();
      bar.dataset.kind = model.kind;
      bar.dataset.level = model.level;
      bar.dataset.expanded = String(expanded && activities.length > 0);
      setIcon(icon, model.level === 'working' ? 'loader' : model.level === 'done' ? 'check' : 'alert');
      title.textContent = model.badge;
      detail.textContent = model.detail;
      diffBtn.hidden = !model.showDiff;
      expandBtn.hidden = activities.length === 0;
      expandBtn.setAttribute('aria-expanded', String(expanded && activities.length > 0));
      dismissBtn.hidden = !model.dismissible;
      renderDrawer(activities);
      bar.dataset.fingerprint = fingerprint;
      bar.hidden = false;
      if (model.level === 'working' && item?.since) {
        if (!tickTimer) {
          tickTimer = setInterval(() => {
            if (bar.hidden || !bar.isConnected) { stopTicker(); return; }
            const elapsed = formatRibbonElapsed(item.since, Date.now());
            title.textContent = elapsed ? `작업 중 ${elapsed}` : '작업 중';
          }, 1000);
        }
      } else {
        stopTicker();
      }
      if (wasHidden) window.scheduleFit?.();
    }

    function toggleDrawer() {
      expanded = !expanded;
      sync();
      window.scheduleFit?.();
    }

    function dismiss() {
      dismissedKey = bar.dataset.fingerprint || '';
      expanded = false;
      stopTicker();
      bar.hidden = true;
      drawer.hidden = true;
      window.scheduleFit?.();
      pane.terminal?.focus?.();
    }

    dismissBtn.addEventListener('click', event => {
      event.stopPropagation();
      dismiss();
    });
    bar.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    });

    function recordActivity(entry) {
      if (!entry) return;
      pane.recentActivities.push(entry);
      if (pane.recentActivities.length > 40) pane.recentActivities.splice(0, pane.recentActivities.length - 40);
      sync();
    }

    function destroy() {
      stopTicker();
      bar.remove();
      controllers.delete(pane.id);
    }

    const ctl = { el: bar, sync, toggleDrawer, dismiss, recordActivity, destroy };
    controllers.set(pane.id, ctl);
    sync();
    return ctl;
  }

  document.addEventListener('hermit-agent-hook', event => {
    const pane = event.detail?.pane;
    if (!pane) return;
    const ctl = controllers.get(pane.id);
    if (!ctl) return;
    const tool = event.detail?.tool || event.detail?.raw?.tool_name;
    if (tool) {
      ctl.recordActivity({
        tool,
        target: event.detail?.raw?.tool_input?.file_path || event.detail?.raw?.tool_input?.path || '',
        command: event.detail?.raw?.tool_input?.command || '',
        ok: typeof event.detail?.ok === 'boolean' ? event.detail.ok : undefined
      });
    } else {
      ctl.sync();
    }
  });
  document.addEventListener('hermit-session-update', event => {
    const key = event.detail?.key;
    if (!key) return;
    controllers.get(key)?.sync();
  });
  document.addEventListener('hermit-dag-change', () => {
    for (const ctl of controllers.values()) ctl.sync();
  });
  document.addEventListener('hermit-ricing-change', () => {
    for (const ctl of controllers.values()) ctl.sync();
  });

  window.hermitRecapBar = {
    attach,
    detach: pane => { if (pane) controllers.get(pane.id)?.destroy(); },
    syncPane: pane => { if (pane) controllers.get(pane.id)?.sync(); },
    toggleDrawer: pane => { if (pane) controllers.get(pane.id)?.toggleDrawer(); },
    summarizeRecentActivities,
    recapBarState,
    progressRibbonState
  };
}
