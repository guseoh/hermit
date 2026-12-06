// M2: 글로벌 원클릭 승인 바 (Zero-Switch Approval Dock).
// 백그라운드/분할 에이전트가 권한 요청(waiting) 상태가 되면 현재 탭을 떠나지 않고 1클릭으로 허용·거절·중단·이동한다.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const mainEl = document.querySelector('main');
  if (mainEl) {
    const dock = document.createElement('section');
    dock.id = 'approval-dock';
    dock.className = 'approval-dock';
    dock.setAttribute('aria-label', '에이전트 승인 대기');
    dock.hidden = true;
    mainEl.prepend(dock);

    // 같은 waiting 사이클에서 사용자가 ×로 숨긴 패인 기록(waiting을 벗어나면 자동 초기화).
    const dismissed = new Set();

    function sendDecision(item, seq, label) {
      const pane = item?.pane;
      if (!pane?.running) return;
      api.input(pane.id, seq).catch(report);
      dismissed.add(pane.id);
      sync();
      toast(`${item.name || item.project || '에이전트'}에 ${label} 응답을 보냈습니다.`, { kind: 'info', timeout: 2000 });
    }

    function sync() {
      if (typeof terminalItems !== 'function') return;
      const items = terminalItems();
      const waitingNow = items.filter(item => item.state === 'waiting' && item.pane?.running);
      const waitingIds = new Set(waitingNow.map(item => item.id));
      for (const id of [...dismissed]) {
        if (!waitingIds.has(id)) dismissed.delete(id);
      }
      const visible = waitingNow.filter(item => !dismissed.has(item.id));
      if (!visible.length) {
        dock.hidden = true;
        dock.replaceChildren();
        return;
      }
      dock.hidden = false;
      const rows = visible.slice(0, 3).map(item => {
        const row = document.createElement('div');
        row.className = 'approval-dock-row';
        row.dataset.paneId = item.id;

        const pulse = document.createElement('span');
        pulse.className = 'approval-dock-dot';
        pulse.setAttribute('aria-hidden', 'true');

        const title = document.createElement('span');
        title.className = 'approval-dock-title';
        const model = window.hermitTerminalModel;
        const ag = model?.agentLabel ? model.agentLabel(item.agent) : (item.agent || '에이전트');
        const who = [item.project, item.name].filter(Boolean).join(' · ') || ag;
        const summary = item.pane?.detectedSummary || '권한 승인 또는 입력을 기다립니다';
        const strong = document.createElement('strong');
        strong.textContent = `${ag} · ${who}`;
        const desc = document.createElement('span');
        desc.className = 'approval-dock-desc';
        desc.textContent = summary;
        title.append(strong, desc);

        const actions = document.createElement('div');
        actions.className = 'approval-dock-actions';
        const preferEnter = /enter to confirm|press enter/i.test(summary);
        const allowBtn = button('허용', () => sendDecision(item, preferEnter ? '\r' : 'y\r', '허용'));
        allowBtn.className = 'approval-btn primary';
        allowBtn.title = preferEnter ? 'Enter 전송' : 'y + Enter 전송';

        const denyBtn = button('거절', () => sendDecision(item, 'n\r', '거절'));
        denyBtn.className = 'approval-btn';
        denyBtn.title = 'n + Enter 전송';

        const escBtn = button('Esc', () => sendDecision(item, '\x1b', '중단(Esc)'));
        escBtn.className = 'approval-btn';
        escBtn.title = 'Esc 전송';

        const goBtn = button('이동', () => {
          if (typeof goToTerminal === 'function') goToTerminal(item);
        });
        goBtn.className = 'approval-btn ghost';

        const closeBtn = button('×', () => {
          dismissed.add(item.id);
          sync();
        });
        closeBtn.className = 'approval-btn close';
        closeBtn.title = '이 알림 숨기기';
        closeBtn.setAttribute('aria-label', '승인 알림 숨기기');

        actions.append(allowBtn, denyBtn, escBtn, goBtn, closeBtn);
        row.append(pulse, title, actions);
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
    window.hermitApprovalDock = { sync };
  }
}
