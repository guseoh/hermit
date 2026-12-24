// 권한 요청에 답하는 단추 하나. 패널 머리·왼쪽 상자·관제·엿보기·실행 탭·이전 화면의 승인 바가 함께 쓴다.
// 알림 종류(waitKind)와 세대(waitSeq)를 누르는 순간에 다시 확인해, 끝난 요청에 키가 새지 않게 한다.
import { openApprovalDetail, requestOf } from './approval-detail.mjs';
import { approvalActions, canSendApproval, createApprovalGuard } from '../core/approval-rules.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const settled = () => document.dispatchEvent(new CustomEvent('hermit-approval-sent'));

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
      settled();
      return false;
    }
    dismissed.add(dismissKey(pane.id, expectedWaitSeq));
    window.hermitInbox?.store?.resolve?.(`${pane.runId}:${expectedWaitSeq}`, 'accepted');
    settled();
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

  window.hermitApprovals = { dismissed, currentRunFor, dismissKey, sendDecision, directApprovalAllowed, decisionButtons, detailFor };
}
