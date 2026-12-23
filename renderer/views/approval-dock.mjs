// M2/U0: 글로벌 원클릭 승인 바 (Zero-Switch Approval Dock).
// 백그라운드/분할 에이전트가 권한 요청(waiting) 상태가 되면 현재 탭을 떠나지 않고 1클릭으로 허용·거절·이동한다.
// 알림 종류(waitKind)와 세대(waitSeq)를 클릭 순간에 다시 확인해 끝난 요청에 키가 새는 일을 막는다.
import { openApprovalDetail, requestOf } from './approval-detail.mjs';
import { approvalActions, canSendApproval, createApprovalGuard } from '../core/approval-rules.mjs';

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

    // 같은 waiting 세대에서 사용자가 ×로 숨긴 기록(paneId:waitSeq). 다음 세대가 오면 다시 보인다.
    const dismissed = new Set();
    const approvalGuard = createApprovalGuard();

    function currentRunFor(pane) {
      if (!pane?.runId || typeof liveRuns === 'undefined') return null;
      return liveRuns.get(pane.runId) ?? null;
    }

    function dismissKey(paneId, waitSeq) {
      return `${paneId}:${waitSeq ?? 0}`;
    }

    async function sendDecision(item, seq, label, expectedWaitSeq, keys, btnEl = null) {
      const pane = item?.pane;
      if (!pane?.running) return false;
      const latestRun = currentRunFor(pane);
      const originalText = btnEl?.textContent;
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = '처리 결과 확인 중…';
      }
      const outcome = await approvalGuard.dispatch({
        paneId: pane.id,
        runId: pane.runId,
        waitSeq: expectedWaitSeq,
        run: latestRun,
        expectedWaitSeq,
        expectedProjectKey: item.projectFolder || null,
        expectedGeneration: latestRun?.generation || null,
        expectedRequestId: latestRun?.requestId || null,
        confidence: item.confidence || null,
        source: item.evidenceSource || null,
        keys
      }, () => api.input(pane.id, seq));
      if (!outcome.ok) {
        if (btnEl && outcome.reason === 'response-lost') {
          btnEl.textContent = '처리 결과 확인 중';
        } else if (btnEl && originalText) {
          btnEl.textContent = originalText;
        }
        if (outcome.reason === 'response-lost' || outcome.reason === 'send-error') {
          toast('응답 확인이 유실되었습니다. 중복 전송하지 않으니 터미널을 직접 확인하세요.', { kind: 'warn', timeout: 4500 });
        } else if (!outcome.duplicate) {
          toast('이미 바뀐 요청이라 보내지 않았습니다.', { kind: 'warn', timeout: 2400 });
        }
        sync();
        return false;
      }
      dismissed.add(dismissKey(pane.id, expectedWaitSeq));
      window.hermitInbox?.store?.resolve?.(`${pane.runId}:${expectedWaitSeq}`, 'accepted');
      sync();
      // 새 화면은 누른 자리에서 단추가 사라지고 작업 중으로 바뀌어 따로 알리지 않는다.
      if (!window.hermitUi?.isNext()) toast(`${item.name || item.project || '에이전트'}에 ${label} 응답을 보냈습니다.`, { kind: 'info', timeout: 2000 });
      return true;
    }

    function directApprovalAllowed(item, run, keys) {
      if (!item?.pane?.running || !run) return false;
      return canSendApproval({
        run,
        expectedWaitSeq: run.waitSeq ?? 0,
        expectedProjectKey: item.projectFolder || null,
        expectedGeneration: run.generation || null,
        expectedRequestId: run.requestId || null,
        confidence: item.confidence || null,
        source: item.evidenceSource || null,
        keys
      }).ok;
    }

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

    // C2 Peek이 카드 안에 같은 허용·거절 단추를 둔다(유효한 hook/service 권한 요청일 때만). 화면 추정 전용이면 비운다.
    // onSent: 보냈을 때. onSettled: 보냈거나, 이미 바뀐 요청이라 거른 때(엿보기 카드는 둘 다 닫는다).
    // shown: 요청 전체를 그대로 보여 주고 있는 요소(누르는 순간에 찾는다). 없거나 잘려 있으면 상세 창에서 확인하고 답한다.
    const fullyShown = (node, text) => Boolean(node?.getClientRects().length && node.textContent.includes(text) && node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1);
    function detailFor(item) {
      const run = currentRunFor(item?.pane), keys = window.hermitAgents?.approvalKeys?.(item?.agent) ?? null;
      if (!item?.pane?.running || !directApprovalAllowed(item, run, keys)) return false;
      const waitSeq = run.waitSeq ?? 0;
      openApprovalDetail(item, { waitSeq, send: async id => {
        const spec = approvalActions({ agent: item.agent, waitKind: run.waitKind, keys }).find(action => action.id === id);
        const ok = await sendDecision(item, spec.seq, spec.label, waitSeq, keys);
        window.scheduleTerminalList?.();
        return ok;
      } });
      return true;
    }
    function nextButtons(buttons, item, shown) {
      const review = requestOf(item).review;
      const allow = buttons.find(btn => btn.dataset.decision === 'allow');
      if (!allow) return buttons;
      const send = allow.onclick;
      allow.onclick = event => {
        const request = requestOf(item);
        if (!request.review && fullyShown(shown?.(allow), request.text)) return send.call(allow, event);
        detailFor(item);
      };
      if (!review) return buttons;
      // 확인이 먼저인 요청은 거절을 앞에 두고, 허용은 상세 창 안에서만 한다.
      allow.textContent = '내용 확인';
      allow.dataset.decision = 'review';
      allow.classList.remove('primary');
      allow.title = '전체 내용과 폴더를 보고 답합니다';
      return [...buttons.filter(btn => btn !== allow), allow];
    }

    function decisionButtons(item, { onSent, onSettled, shown } = {}) {
      if (!item?.pane?.running) return [];
      const run = currentRunFor(item.pane);
      const keys = window.hermitAgents?.approvalKeys?.(item.agent) ?? null;
      if (!directApprovalAllowed(item, run, keys)) return [];
      const waitSeq = run?.waitSeq ?? 0;
      const buttons = approvalActions({ agent: item.agent, waitKind: run?.waitKind ?? null, keys })
        .filter(spec => spec.id === 'allow' || spec.id === 'deny')
        .map(spec => {
          const btn = button(spec.label, async () => {
            const ok = await sendDecision(item, spec.seq, spec.label, waitSeq, keys, btn);
            if (ok) onSent?.(spec.id);
            if (ok || btn.textContent !== '처리 결과 확인 중') onSettled?.(spec.id, ok);
          });
          btn.className = spec.primary ? 'approval-btn primary' : 'approval-btn';
          btn.title = spec.title;
          btn.dataset.decision = spec.id;
          return btn;
        });
      return window.hermitUi?.isNext() ? nextButtons(buttons, item, shown) : buttons;
    }

    document.addEventListener('hermit-agent-hook', () => sync());
    const wsPanel = document.getElementById('workspaces-panel');
    if (wsPanel && typeof MutationObserver === 'function') {
      new MutationObserver(() => sync()).observe(wsPanel, { attributes: true, attributeFilter: ['data-collapsed'] });
      new MutationObserver(() => sync()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    window.hermitApprovalDock = { sync, decisionButtons, detailFor };
  }
}
