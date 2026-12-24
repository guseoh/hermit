// Phase 4 전달 확인(OR-03·F12): 에이전트에게 보낸 것(인계·위임·결과 반환·검증 실패·PR 피드백)이
// 전달됨(붙여 넣음) → 확인됨(대상 에이전트가 그 뒤 턴을 시작) → 실행됨(그 턴이 끝남)까지 갔는지 기록한다.
// 붙여 넣기만 하는 인계는 사용자가 Enter를 쳐야 확인됨이 된다. 화면 글을 읽어 추측하지 않고 실행 기록(run-update)만 쓴다.
// 저장: hermit-deliveries-v1(최근 200건). 대상은 작업 ID(재시작 뒤에도 같다)와 터미널 ID(그 실행 동안만).
import { agoText } from '../core/time-format.mjs';
const storageKey = 'hermit-deliveries-v1';
const maxEntries = 200;

export const deliveryStates = ['pasted', 'sent', 'accepted', 'done', 'failed', 'preparing', 'uncertain'];
export const stateLabels = { preparing: '준비 중', uncertain: '전달 확인 필요', pasted: '붙여넣음 · 제출 대기', sent: '제출됨', accepted: '확인됨', done: '실행됨', failed: '실행 실패' };
export const kindLabels = { handoff: '인계', delegate: '위임', return: '결과 반환', verify: '검증 실패', feedback: 'PR 피드백', notes: '리뷰 노트', message: '메시지', reply: '답장' };

export function createDelivery({ id, kind, label = '', fromTaskId = null, toTaskId = null, toPaneId = null, agent = '', at = Date.now(), state = 'sent' }) {
  const entryId = id ?? (globalThis.crypto?.randomUUID?.() ?? String(at));
  const entryKind = kindLabels[kind] ? kind : 'handoff';
  return { id: entryId, kind: entryKind, label: String(label).slice(0, 120),
    // T04: 인계는 준비부터 완료까지 한 handoffId(= 기록 ID = 받는 작업 ID)로 묶는다. 단계마다 처음 도달한 시각을 따로 남긴다.
    ...(entryKind === 'handoff' ? { handoffId: entryId } : {}),
    fromTaskId, toTaskId, toPaneId, agent: String(agent ?? '').slice(0, 20), state, at, acceptedAt: 0, doneAt: 0, stages: { [state]: at } };
}

// 단계 시각은 처음 도달한 때만 적는다(같은 단계를 두 번 세지 않는다). 새 객체를 돌려준다.
export function stamp(delivery, state, at = Date.now(), extra = {}) {
  const stages = { ...(delivery.stages ?? {}) };
  if (!stages[state]) stages[state] = at;
  return { ...delivery, ...extra, state, stages };
}

// 실행 기록 하나를 이 전달에 비춰 본다. 전달 뒤에 시작한 턴만 센다(그 전의 턴은 이 글을 받은 것이 아니다).
// run: { status, turnStartedAt, paneId }, taskId: 그 터미널의 작업. 바뀌면 새 객체, 아니면 같은 객체.
export function advance(delivery, run, taskId, now = Date.now()) {
  if (!delivery || !['pasted','sent', 'accepted'].includes(delivery.state)) return delivery;
  // 상태 신호(OSC 7501)는 화면 표시용이다. 훅이나 입력이 같은 상태를 알리면 다시 온다(change.confirmed).
  if (run.evidence === 'osc') return delivery;
  // T02: 임시 실행이 실제 실행 ID로 이어졌으면 같은 실행으로 따라간다.
  if (delivery.executionId && run.previousId && delivery.executionId === run.previousId) delivery = { ...delivery, executionId: run.id };
  if (delivery.executionId && (run.id !== delivery.executionId || run.paneId !== delivery.toPaneId ||
      (run.turnStartedAt != null && run.turnStartedAt < (delivery.acceptedAt || delivery.at)))) return delivery;
  if (delivery.executionId && delivery.toTaskId && taskId && taskId !== delivery.toTaskId) return delivery;
  if (delivery.turnId && run.turnId !== delivery.turnId) return delivery;
  const matches = (delivery.toPaneId && run.paneId === delivery.toPaneId) || (delivery.toTaskId && taskId === delivery.toTaskId);
  if (!matches) return delivery;
  if (delivery.executionId && ['sent','pasted'].includes(delivery.state) && ['ended','failed','unknown'].includes(run.status)) {
    return stamp(delivery, run.status === 'unknown' ? 'uncertain' : 'failed', now, { doneAt: now, reason: run.status === 'unknown' ? 'run-unknown' : 'run-' + (run.endReason ?? run.reason ?? run.status) });
  }
  if (run.status === 'working' || run.status === 'waiting') {
    if (delivery.state === 'accepted' || delivery.state === 'pasted') return delivery;
    // 턴 시작 시각(main/runs.cjs)이 전달 뒤여야 한다. 1초 여유는 붙여 넣기와 기록 사이의 순서 차이.
    const turnStart = Number.isFinite(run.turnStartedAt) ? run.turnStartedAt : null;
    if (turnStart === null || turnStart < delivery.at - 1000) return delivery;
    return stamp(delivery, 'accepted', turnStart, { acceptedAt: turnStart, turnId: run.turnId ?? null });
  }
  // 끝남은 확인됨(전달 뒤 시작한 턴을 본 것)에서만 센다. 끝난 실행에는 시작 시각이 남지 않는다.
  if ((run.status === 'done' || run.status === 'failed') && delivery.state === 'accepted') {
    return stamp(delivery, run.status === 'done' ? 'done' : 'failed', now, { doneAt: now, ...(run.status === 'failed' ? { reason: 'turn-failed' } : {}) });
  }
  return delivery;
}

export function describe(delivery, now = Date.now()) {
  const when = delivery.doneAt || delivery.acceptedAt || delivery.at;
  return [kindLabels[delivery.kind], delivery.label, stateLabels[delivery.state], agoText(when, now)].filter(Boolean).join(' · ');
}

// 작업과 관련된 전달(받은 것·보낸 것), 최근 것이 앞.
export function forTask(list, taskId) {
  return list.filter(item => item.toTaskId === taskId || item.fromTaskId === taskId).sort((a, b) => b.at - a.at);
}

export function trim(list, limit = maxEntries) {
  return list.length > limit ? list.slice(list.length - limit) : list;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(storageKey)) ?? []; } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  // 터미널 ID는 그 실행 동안만 뜻이 있다. 재시작 뒤에는 작업 ID로만 맞춘다.
  list = list.map(item => {
    const restart = item.state === 'preparing' || (item.executionId && ['pasted','sent'].includes(item.state));
    return restart ? stamp({ ...item, toPaneId: null }, 'uncertain', Date.now(), { reason: 'app-restart' }) : { ...item, toPaneId: null };
  });
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(list)); } catch { /* 저장 공간 부족: 기록만 잃는다 */ } };
  const changed = () => {
    save();
    document.dispatchEvent(new CustomEvent('hermit-deliveries-change'));
    window.hermitReviewHeader?.schedule?.();
  };

  const replace = (item, next) => { list = list.map(entry => entry === item ? next : entry); return next; };
  function holdForReview(item, reason = 'input-mismatch') {
    replace(item, stamp(item, 'uncertain', Date.now(), { reason }));
    if (item.kind === 'handoff') window.hermitAgentTurns?.finishTransfer(item.toTaskId, null);
  }

  function observe(run) {
    if (!run?.paneId) return;
    const pane = typeof panes !== 'undefined' ? panes.get(run.paneId) : null;
    const taskId = pane?.tab?.task?.id ?? null;
    let dirty = false;
    list = list.map(item => {
      const next = advance(item, run, taskId);
      if (next !== item) {
        dirty = true;
        if (['pasted','sent'].includes(item.state) && next.kind === 'handoff') {
          const saved = window.hermitAgentTurns?.finishTransfer(next.toTaskId, next.state === 'uncertain' ? null : next.state === 'accepted');
          if (saved === false) return stamp(next, 'uncertain', Date.now(), { reason: 'queue-save-failed' });
        }
      }
      return next;
    });
    if (dirty) changed();
  }
  api.onRunUpdate?.(observe);

  window.hermitDeliveries = {
    canSubmit(id) {
      return list.some(item => item.id === id && ['preparing','pasted'].includes(item.state));
    },
    detach(paneId) {
      let dirty = false;
      for (const item of [...list]) {
        if (item.toPaneId !== paneId || !item.executionId || !['pasted','sent','accepted'].includes(item.state)) continue;
        holdForReview(item, 'pane-detached');
        dirty = true;
      }
      if (dirty) changed();
    },
    // deliveryId: 자동 Enter가 속한 붙여넣기의 전달 ID(pty-bridge). 다른 전달의 자동 Enter면 이 기록을 제출로 세지 않는다.
    input(pane, data, automated, deliveryId = null) {
      if (!data || data === '\x1b[I' || data === '\x1b[O') return;
      const item = list.findLast(d => d.toPaneId === pane.id && d.state === 'pasted' && d.executionId);
      if (!item) return;
      let next;
      if (item.executionId !== pane.runId || item.toTaskId !== pane.tab?.task?.id || data !== '\r') {
        holdForReview(item, data !== '\r' ? 'input-before-submit' : 'target-changed');
      } else if (automated && deliveryId && deliveryId !== item.id) {
        holdForReview(item, 'other-submit');
      } else {
        const at = Date.now();
        next = replace(item, stamp(item, 'sent', at, { submittedAt: at, submission: automated ? 'auto' : 'manual' }));
      }
      changed();
      if (next && typeof liveRuns !== 'undefined') observe(liveRuns.get(pane.runId));
    },
    release(id) {
      const item = list.find(d => d.id === id && ['pasted','uncertain','sent'].includes(d.state));
      if (!item || item.kind !== 'handoff') return false;
      if (window.hermitAgentTurns?.finishTransfer(item.toTaskId, null) === false) return false;
      const at = Date.now();
      replace(item, stamp(item, 'uncertain', at, { reviewedAt: at, reason: item.reason ?? 'released' }));
      changed();
      return true;
    },
    // pane: 붙여 넣은 터미널(있으면), task: 받는 작업, from: 보낸 작업.
    // 준비 중 → 붙여넣음·수신 불명·실패. at은 붙여 넣은 시각(그 뒤에 시작한 턴만 수락으로 센다), 준비 시각은 stages에 남는다.
    update(id, state, executionId, reason = null) {
      const entry = list.find(item => item.id === id);
      if (!entry || !['preparing','sent'].includes(entry.state)) return false;
      const at = Date.now();
      replace(entry, stamp(entry, state, at, { executionId, at, ...(reason ? { reason } : {}) }));
      changed();
      return true;
    },
    // 채팅으로 받은 인계(기록 ID = 채팅 ID). 터미널 실행 기록이 없으므로 채팅이 턴의 시작과 끝을 직접 알린다.
    chatTurn(chatId, state) {
      const entry = list.find(item => item.id === chatId && item.kind === 'handoff');
      if (!entry || entry.state !== (state === 'accepted' ? 'pasted' : 'accepted')) return false;
      const at = Date.now();
      replace(entry, stamp(entry, state, at, state === 'accepted' ? { acceptedAt: at } : { doneAt: at, ...(state === 'failed' ? { reason: 'turn-failed' } : {}) }));
      changed();
      return true;
    },
    // 인계 탭이 열려 받는 터미널이 정해지면 붙인다(기록은 탭을 열기 전, 준비 단계에서 먼저 만든다).
    attach(id, pane) {
      const entry = list.find(item => item.id === id);
      if (!entry || entry.state !== 'preparing' || !pane?.id) return false;
      replace(entry, { ...entry, toPaneId: pane.id });
      changed();
      return true;
    },
    record({ id, kind, label, pane, task, from, agent, preparing } = {}) {
      const entry = createDelivery({ id, kind, label, toTaskId: task?.id ?? pane?.tab?.task?.id ?? null, toPaneId: pane?.id ?? null,
        fromTaskId: from?.id ?? null, agent: agent ?? task?.provider ?? pane?.launcher ?? '', state: preparing ? 'preparing' : 'sent' });
      list = trim([...list, entry]);
      changed();
      return entry;
    },
    get: id => list.find(item => item.id === id) ?? null,
    list: () => list.slice(),
    forTask: taskId => forTask(list, taskId),
    describe
  };
}
