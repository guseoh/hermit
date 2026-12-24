// M2/U0: 글로벌 원클릭 승인 바 (Zero-Switch Approval Dock).
// 백그라운드/분할 에이전트가 권한 요청(waiting) 상태가 되면 현재 탭을 떠나지 않고 1클릭으로 허용·거절·이동한다.
// 알림 종류(waitKind)와 세대(waitSeq)를 클릭 순간에 다시 확인해 끝난 요청에 키가 새는 일을 막는다.
import { approvalActions } from '../core/approval-rules.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const mainEl = document.querySelector('main');
  if (mainEl) {
    const dock = document.createElement('section');
    dock.id = 'approval-dock';
    dock.className = 'approval-dock';
    dock.setAttribute('aria-label', '에이전트 승인 대기');
    dock.hidden = true;
    // 터미널 아래에 둔다. 맨 위에 두면 상단 줄(브랜드·창 단추)이 단추를 덮어 누를 수 없었다(F-02).
    const tree = document.getElementById('panel-tree');
    if (tree) tree.after(dock);
    else mainEl.append(dock);
    // 오른쪽 아래 알림이 단추를 덮지 않게, 바가 보이는 동안 알림을 그 위로 올린다.
    const clearNotices = () => document.documentElement.style.setProperty('--approval-dock-clear',
      (dock.hidden ? 0 : Math.max(0, Math.round(mainEl.getBoundingClientRect().bottom - dock.getBoundingClientRect().top))) + 'px');
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(clearNotices);
      observer.observe(dock);
      observer.observe(mainEl);
    }

    const { dismissed, currentRunFor, dismissKey, sendDecision, directApprovalAllowed } = window.hermitApprovals;
    document.addEventListener('hermit-approval-sent', () => sync());

    function isSidebarAttentionVisible() {
      // 새 화면은 패널 머리·왼쪽 상자·하단 "승인 대기 N"이 대신한다(D2). 위쪽 바를 다시 띄우지 않는다.
      if (window.hermitUi?.isNext()) return true;
      const panel = document.getElementById('workspaces-panel');
      if (!panel) return false;
      if (panel.dataset.collapsed === 'true') return false;
      if (document.body.classList.contains('compact-workspaces-panel')) return false;
      if (document.body.classList.contains('panel-maximized')) return false;
      const historyPanel = document.getElementById('history-panel');
      if (historyPanel && !historyPanel.hidden) return false;
      return true;
    }

    function sync() {
      if (typeof terminalItems !== 'function') return;
      const items = terminalItems();
      const waitingNow = items.filter(item => item.state === 'waiting' && item.pane?.running);
      const activeKeys = new Set(waitingNow.map(item => dismissKey(item.id, currentRunFor(item.pane)?.waitSeq)));
      for (const key of [...dismissed]) {
        if (!activeKeys.has(key)) dismissed.delete(key);
      }
      const visible = waitingNow.filter(item => !dismissed.has(dismissKey(item.id, currentRunFor(item.pane)?.waitSeq)));
      // Stage 2: 왼쪽 사이드바의 통합 "확인이 필요한 작업" 블록이 보이면 상단 approval-dock 중복 노출을 생략하고,
      // 사이드바가 접혔거나 축약 레일/집중 모드일 때만 백업으로 노출한다.
      if (!visible.length || isSidebarAttentionVisible()) {
        dock.hidden = true;
        dock.replaceChildren();
        return;
      }
      dock.hidden = false;
      const rows = visible.slice(0, 3).map(item => {
        const run = currentRunFor(item.pane);
        const waitSeq = run?.waitSeq ?? 0;
        const waitKind = run?.waitKind ?? null;
        const waitDetail = run?.waitDetail ?? null;
        const keys = window.hermitAgents?.approvalKeys?.(item.agent) ?? null;

        const row = document.createElement('div');
        row.className = 'approval-dock-row';
        row.dataset.paneId = item.id;
        row.dataset.waitSeq = String(waitSeq);
        if (waitKind) row.dataset.waitKind = waitKind;

        const pulse = document.createElement('span');
        pulse.className = 'approval-dock-dot';
        pulse.setAttribute('aria-hidden', 'true');

        const title = document.createElement('span');
        title.className = 'approval-dock-title';
        const model = window.hermitTerminalModel;
        const ag = model?.agentLabel ? model.agentLabel(item.agent) : (item.agent || '에이전트');
        const who = [item.project, item.name].filter(Boolean).join(' · ') || ag;
        const summary = waitDetail || item.pane?.detectedSummary || '권한 승인 또는 입력을 기다립니다';
        const strong = document.createElement('strong');
        strong.textContent = `${ag} · ${who}`;
        const desc = document.createElement('span');
        desc.className = 'approval-dock-desc';
        desc.textContent = summary;
        title.append(strong, desc);

        const actionsEl = document.createElement('div');
        actionsEl.className = 'approval-dock-actions';
        const allowDirect = directApprovalAllowed(item, run, keys);
        const specs = approvalActions({ agent: item.agent, waitKind: allowDirect ? waitKind : null, keys: allowDirect ? keys : null });
        for (const spec of specs) {
          if (spec.id === 'allow' || spec.id === 'deny') {
            const btn = button(spec.label, () => sendDecision(item, spec.seq, spec.label, waitSeq, keys, btn));
            btn.className = spec.primary ? 'approval-btn primary' : 'approval-btn';
            btn.title = spec.title;
            actionsEl.append(btn);
          } else if (spec.id === 'go') {
            const goBtn = button(spec.label, () => {
              if (typeof goToTerminal === 'function') goToTerminal(item);
            });
            goBtn.className = 'approval-btn ghost';
            actionsEl.append(goBtn);
          } else if (spec.id === 'close') {
            const closeBtn = button(spec.label, () => {
              dismissed.add(dismissKey(item.id, waitSeq));
              sync();
            });
            closeBtn.className = 'approval-btn close';
            closeBtn.title = spec.title;
            closeBtn.setAttribute('aria-label', '승인 알림 숨기기');
            actionsEl.append(closeBtn);
          }
        }

        row.append(pulse, title, actionsEl);
        return row;
      });
      if (visible.length > 3) {
        const more = document.createElement('div');
        more.className = 'approval-dock-more';
        more.textContent = `외 ${visible.length - 3}건의 에이전트가 승인 대기 중`;
        rows.push(more);
      }
      dock.replaceChildren(...rows);
    }

    document.addEventListener('hermit-agent-hook', () => sync());
    const wsPanel = document.getElementById('workspaces-panel');
    if (wsPanel && typeof MutationObserver === 'function') {
      new MutationObserver(() => sync()).observe(wsPanel, { attributes: true, attributeFilter: ['data-collapsed'] });
      new MutationObserver(() => sync()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    window.hermitApprovalDock = { sync };
  }
}
