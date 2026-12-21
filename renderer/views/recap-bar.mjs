// Ricing v2 Phase 3: 접이식 패인 미니 Recap / Action Required 바.
// - 데이터 소스: 최근 도구 활동 요약(summarizeRecentActivities) + attention-inbox(window.hermitInbox).
// - 위치: .pane-screen 하단(.agent-strip 바로 위), Esc 또는 닫기 버튼으로 접힘.
// - 순수 로직(summarizeRecentActivities, recapBarState)은 node --test로 직접 검증한다.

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
  if (state === 'waiting' || state === 'approval' || unresolvedApproval) {
    return {
      visible: true,
      kind: 'action',
      level: 'waiting',
      title: 'Action Required',
      detail: unresolvedApproval?.summary || '승인 또는 입력 대기 중입니다.'
    };
  }
  if (state === 'failed' || state === 'error' || unresolvedFailure) {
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

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const controllers = new Map();

  function setIcon(el, name) {
    if (typeof window.setPanelIconSvg === 'function') window.setPanelIconSvg(el, name);
  }

  function attach(pane) {
    if (!pane?.section || controllers.has(pane.id)) return controllers.get(pane?.id) ?? null;
    pane.recentActivities ??= [];
    let dismissedKey = '';

    const bar = document.createElement('div');
    bar.className = 'pane-recap-bar';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.tabIndex = -1;
    bar.hidden = true;

    const icon = document.createElement('span');
    icon.className = 'pane-recap-icon';
    icon.setAttribute('aria-hidden', 'true');
    const title = document.createElement('strong');
    title.className = 'pane-recap-title';
    const detail = document.createElement('span');
    detail.className = 'pane-recap-detail';
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'icon-button pane-recap-close';
    dismissBtn.title = '닫기 (Esc)';
    dismissBtn.setAttribute('aria-label', '요약 바 닫기');
    setIcon(dismissBtn, 'close');

    bar.append(icon, title, detail, dismissBtn);

    function mountPosition() {
      const strip = pane.section.querySelector(':scope > .agent-strip');
      if (strip) pane.section.insertBefore(bar, strip);
      else pane.section.append(bar);
    }
    mountPosition();

    function currentInboxItems() {
      const store = window.hermitInbox?.store;
      if (!store) return [];
      const sorted = store.sortedItems();
      return [...sorted.approval, ...sorted.failure].filter(item => item.sessionId === pane.id && !item.resolved);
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
      const inboxItems = currentInboxItems();
      const fingerprint = `${state}|${unreadDone}|${inboxItems.length}|${pane.recentActivities.length}`;
      const model = recapBarState({
        mode,
        state,
        unreadDone,
        activities: pane.recentActivities,
        inboxItems,
        dismissed: dismissedKey === fingerprint
      });
      if (!model.visible) {
        if (!bar.hidden) {
          bar.hidden = true;
          window.scheduleFit?.();
        }
        return;
      }
      const wasHidden = bar.hidden;
      mountPosition();
      bar.dataset.kind = model.kind;
      bar.dataset.level = model.level;
      setIcon(icon, model.level === 'waiting' ? 'alert' : model.level === 'failed' ? 'alert' : 'check');
      title.textContent = model.title;
      detail.textContent = model.detail;
      bar.dataset.fingerprint = fingerprint;
      bar.hidden = false;
      if (wasHidden) window.scheduleFit?.();
    }

    function dismiss() {
      dismissedKey = bar.dataset.fingerprint || '';
      bar.hidden = true;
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
      bar.remove();
      controllers.delete(pane.id);
    }

    const ctl = { el: bar, sync, dismiss, recordActivity, destroy };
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
  document.addEventListener('hermit-ricing-change', () => {
    for (const ctl of controllers.values()) ctl.sync();
  });

  window.hermitRecapBar = {
    attach,
    detach: pane => { if (pane) controllers.get(pane.id)?.destroy(); },
    syncPane: pane => { if (pane) controllers.get(pane.id)?.sync(); },
    summarizeRecentActivities,
    recapBarState
  };
}
