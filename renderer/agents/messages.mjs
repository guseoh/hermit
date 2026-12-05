// Phase 5 에이전트 간 메시지(F23): 작업끼리 짧은 질문·요청을 주고받는다. 인계·위임처럼 새 작업을 만들지 않고
// 열려 있는 다른 작업의 에이전트 터미널에 메시지를 붙여 넣는다(실행 정책: 붙여 넣기만, 보내기는 사용자가 Enter).
// 받은 쪽이 그 메시지로 시작한 턴을 끝내면(전달 확인 deliveries.mjs의 '실행됨') 머리줄 메뉴 '받은 메시지에 답장'이
// 그 턴의 마지막 답(handoff-context)을 보낸 작업에 붙여 넣는다. 화면 글로 추측하지 않는다.
// 저장: hermit-messages-v1(최근 300건). 메시지·답장마다 전달 기록(종류 message·reply)이 따로 남는다.
const storageKey = 'hermit-messages-v1';
const maxEntries = 300;
const maxText = 4000;

export function createMessage({ id, kind = 'message', fromTaskId, toTaskId, text, expectReply = false, replyTo = null, deliveryId = null, at = Date.now() }) {
  return { id: id ?? (globalThis.crypto?.randomUUID?.() ?? String(at)), kind: kind === 'reply' ? 'reply' : 'message', fromTaskId, toTaskId,
    text: String(text ?? '').trim().slice(0, maxText), expectReply: kind === 'message' && !!expectReply, replyTo, deliveryId, at, repliedAt: 0 };
}

// 받는 에이전트에게 붙여 넣는 글. from: { name, provider }.
export function messageText(text, from = {}, { expectReply = false } = {}) {
  const head = `[Hermit 메시지 · 보낸 작업: ${from.name ?? '다른 작업'}(${from.provider ?? '에이전트'})]`;
  const tail = expectReply ? '\n(이 메시지에 대한 답을 이번 답의 끝에 적어 주세요. 이번 턴이 끝나면 Hermit이 마지막 답을 보낸 작업에 전달합니다.)' : '';
  return head + '\n' + String(text ?? '').trim().slice(0, maxText) + tail;
}

// 보낸 작업에 돌려주는 답장 글. to: 답한 작업 { name, provider }, original: 원래 메시지 글.
export function replyText(answer, to = {}, original = '') {
  const quote = String(original ?? '').trim().split(/\r?\n/, 1)[0].slice(0, 120);
  return `[Hermit 답장 · ${to.name ?? '다른 작업'}(${to.provider ?? '에이전트'})]` + (quote ? `\n> ${quote}` : '') + '\n' + String(answer ?? '').trim().slice(-maxText);
}

// 답장할 수 있는 받은 메시지: 답을 바란 것, 아직 답하지 않은 것, 그 메시지의 전달이 실행됨(받은 턴이 끝남)인 것. 최근 것이 앞.
// 전달 기록이 지워져 찾을 수 없으면 답장을 막지 않는다.
export function replyable(messages, deliveries, taskId) {
  const byId = new Map((deliveries ?? []).map(item => [item.id, item]));
  return (messages ?? []).filter(item => item.kind === 'message' && item.toTaskId === taskId && item.expectReply && !item.repliedAt)
    .filter(item => { const delivery = byId.get(item.deliveryId); return !delivery || delivery.state === 'done'; })
    .sort((a, b) => b.at - a.at);
}

export function forTask(messages, taskId) {
  return (messages ?? []).filter(item => item.toTaskId === taskId || item.fromTaskId === taskId).sort((a, b) => b.at - a.at);
}

export function trim(list, limit = maxEntries) {
  return list.length > limit ? list.slice(list.length - limit) : list;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(storageKey)) ?? []; } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  const save = () => {
    try { localStorage.setItem(storageKey, JSON.stringify(list)); } catch { /* 저장 공간 부족: 기록만 잃는다 */ }
    window.hermitReviewHeader?.schedule?.();
  };
  const deliveries = () => window.hermitDeliveries?.list() ?? [];
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };

  async function send(from, to, text, { expectReply = true } = {}) {
    if (!from || !to || from.id === to.id) throw new Error('메시지를 받을 다른 작업을 고르세요.');
    if (!String(text ?? '').trim()) throw new Error('메시지를 적으세요.');
    const tab = await openTaskSession(to, { activate: false });
    const pane = tab?.activePane;
    if (!pane) { toast('받을 작업의 터미널을 열지 못했습니다.', { kind: 'warn' }); return null; }
    const delivered = await window.ptyBridge.pasteToActiveTerminal(messageText(text, { name: from.name, provider: agentName(from) }, { expectReply }),
      { pane, label: '메시지 · ' + from.name, focus: false });
    if (!delivered) return null;
    const delivery = window.hermitDeliveries?.record({ kind: 'message', label: String(text).trim().split(/\r?\n/, 1)[0].slice(0, 60), pane, task: to, from });
    const message = createMessage({ fromTaskId: from.id, toTaskId: to.id, text, expectReply, deliveryId: delivery?.id ?? null });
    list = trim([...list, message]);
    save();
    return message;
  }

  // 받은 메시지에 답장: 받은 턴의 마지막 답을 보낸 작업 터미널에 붙여 넣는다. messageId가 없으면 가장 최근 것.
  async function reply(task, messageId) {
    const candidates = replyable(list, deliveries(), task?.id);
    const message = messageId ? candidates.find(item => item.id === messageId) : candidates[0];
    if (!message) { toast('답장할 메시지가 없습니다. 받은 턴이 끝난 뒤(전달 기록 실행됨) 답장할 수 있습니다.', { kind: 'warn' }); return false; }
    const source = window.findTaskById(message.fromTaskId);
    if (!source) { toast('메시지를 보낸 작업을 찾지 못했습니다(닫혔거나 지워짐).', { kind: 'warn' }); return false; }
    const context = await api.handoffContext({ cwd: task.cwd, provider: task.provider, sessionId: task.sessionId ?? '', threadId: task.threadId ?? '' }).catch(() => null);
    const answer = String(context?.lastAssistantSummary ?? '').trim();
    if (!answer) { toast('답한 에이전트의 마지막 답을 읽지 못했습니다. 턴이 끝난 뒤 다시 시도하세요.', { kind: 'warn' }); return false; }
    const tab = await openTaskSession(source, { activate: true });
    const pane = tab?.activePane;
    if (!pane) { toast('보낸 작업의 터미널을 열지 못했습니다.', { kind: 'warn' }); return false; }
    const delivered = await window.ptyBridge.pasteToActiveTerminal(replyText(answer, { name: task.name, provider: agentName(task) }, message.text),
      { pane, label: '답장 · ' + task.name });
    if (!delivered) return false;
    const delivery = window.hermitDeliveries?.record({ kind: 'reply', label: task.name, pane, task: source, from: task });
    list = trim([...list.map(item => item.id === message.id ? { ...item, repliedAt: Date.now() } : item),
      createMessage({ kind: 'reply', fromTaskId: task.id, toTaskId: source.id, text: answer, replyTo: message.id, deliveryId: delivery?.id ?? null })]);
    save();
    return true;
  }

  // 보내기 대화상자: 받을 작업(열려 있는 다른 작업)과 메시지, 답을 받을지.
  function open(task) {
    if (!task) { toast('메시지를 보낼 작업을 먼저 고르세요.', { kind: 'warn' }); return; }
    const targets = tasks.filter(item => item.id !== task.id && !closedTasks.has(item.id) && hermitAgents.isAgent(item.provider));
    const content = toolDialog('다른 작업에 메시지 · ' + task.name);
    content.classList.add('message-form');
    if (!targets.length) { content.append(el('p', 'tool-muted', '메시지를 받을 다른 에이전트 작업이 없습니다.')); return; }
    const form = el('form');
    const target = el('select');
    target.setAttribute('aria-label', '받을 작업');
    for (const item of targets) target.append(new Option(`${item.name} · ${agentName(item)}`, item.id));
    const targetLabel = el('label', '', '받을 작업');
    targetLabel.append(target);
    const area = el('textarea');
    area.rows = 5;
    area.required = true;
    area.placeholder = '예: 지금 고치는 API의 응답 형식이 바뀌었나요? 바뀌었으면 필드 이름을 알려 주세요.';
    const areaLabel = el('label', '', '메시지');
    areaLabel.append(area);
    const expect = el('input');
    expect.type = 'checkbox';
    expect.checked = true;
    const expectLabel = el('label', 'message-expect');
    expectLabel.append(expect, document.createTextNode(' 답을 받아 이 작업에 돌려주기'));
    const submit = el('button', 'primary', '붙여 넣기');
    submit.type = 'submit';
    form.append(targetLabel, areaLabel, expectLabel,
      el('p', 'tool-muted', '받을 작업의 에이전트 터미널에 붙여 넣기만 합니다. 그 터미널에서 Enter를 눌러 보내세요. 답을 받기로 했으면, 받은 턴이 끝난 뒤 그 작업 머리줄 메뉴의 "받은 메시지에 답장"이 마지막 답을 여기로 돌려줍니다.'), submit);
    form.onsubmit = event => {
      event.preventDefault();
      const to = window.findTaskById(target.value);
      byId('workbench-tools-dialog').close();
      send(task, to, area.value, { expectReply: expect.checked }).catch(report);
    };
    content.append(form);
    area.focus();
  }

  // 메시지 기록: 이 작업이 받거나 보낸 메시지·답장과 전달 단계.
  function show(task) {
    const content = toolDialog('메시지 기록 · ' + task.name);
    const states = new Map(deliveries().map(item => [item.id, item]));
    const waiting = new Set(replyable(list, deliveries(), task.id).map(item => item.id));
    const listEl = el('ol', 'message-list');
    for (const item of forTask(list, task.id)) {
      const outgoing = item.fromTaskId === task.id;
      const other = window.findTaskById(outgoing ? item.toTaskId : item.fromTaskId);
      const delivery = states.get(item.deliveryId);
      const row = el('li', 'message-row');
      row.dataset.kind = item.kind;
      row.dataset.direction = outgoing ? 'out' : 'in';
      const head = (outgoing ? '보냄 → ' : '받음 ← ') + (other?.name ?? '닫힌 작업') + ' · ' + (item.kind === 'reply' ? '답장' : '메시지') +
        (delivery ? ' · ' + window.hermitDeliveries.describe(delivery).split(' · ').slice(-2).join(' · ') : '') +
        (item.expectReply ? (item.repliedAt ? ' · 답장함' : ' · 답 기다림') : '');
      row.append(el('strong', '', head), el('pre', 'message-text', item.text));
      if (waiting.has(item.id)) row.append(button('이 메시지에 답장', () => { byId('workbench-tools-dialog').close(); reply(task, item.id).catch(report); }));
      listEl.append(row);
    }
    content.append(el('p', 'tool-muted', '답장은 받은 턴이 끝난 뒤(실행됨) 그 턴의 마지막 답으로 보냅니다.'), listEl);
  }

  window.hermitMessages = {
    open, send, reply, show,
    list: () => list.slice(),
    forTask: taskId => forTask(list, taskId),
    replyable: taskId => replyable(list, deliveries(), taskId),
    messageText, replyText
  };
}
