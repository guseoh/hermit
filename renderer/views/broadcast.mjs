// 왼쪽 목록에서 여러 작업을 골라 한꺼번에 보내기(설계 N-5).
// Ctrl+누르기로 하나씩, Shift+누르기로 이어서 고른다. 고른 것이 있을 때만 아래에 입력 칸이 뜬다.
/* global terminalItems */
import { el, icon, morphChildren } from '../ui/morph.mjs';
import { deliverAll, planBroadcast, rangeKeys } from '../core/broadcast-model.mjs';

const LABEL = '여러 작업에 보내기';
export function createBroadcast({ list, title, refresh }) {
  const picked = new Set();
  const sessions = new Map();
  let anchor = null, sending = false;
  const names = el('div', { class: 'sb-plan', role: 'status' });
  const input = el('textarea', { rows: '2', placeholder: '고른 작업에 보낼 말', 'aria-label': '고른 작업에 보낼 말' });
  const count = el('strong');
  const send = el('button', { class: 'nx-btn primary' }, '보내기');
  const box = el('section', { class: 'sb-box', hidden: true, 'aria-label': LABEL },
    el('header', {}, count, el('button', { class: 'nx-icon', title: '고르기 끝내기 (Esc)', 'aria-label': '고르기 끝내기', onclick: () => clear() }, icon('close'))), names, input, el('div', { class: 'sb-foot' }, send));

  const items = () => terminalItems().filter(item => picked.has(item.id));
  const keysOf = () => [...list.querySelectorAll('.sn-row[data-terminal-row]')].filter(node => node.offsetParent).map(node => node.dataset.terminalRow);
  function clear() { picked.clear(); sessions.clear(); anchor = null; refresh(); }
  function toggle(id) { if (picked.has(id)) picked.delete(id); else picked.add(id); anchor = id; refresh(); }
  function range(id) { for (const key of rangeKeys(keysOf(), anchor, id)) picked.add(key); anchor ??= id; refresh(); }

  function line(name, entries, text) {
    return entries.length ? el('p', { data: { kind: name } }, el('b', {}, text), entries.join(', ')) : null;
  }
  function render() {
    // 닫은 작업은 고른 목록에서 뺀다.
    const known = new Map(terminalItems().map(item => [item.id, item]));
    for (const id of sessions.keys()) if (!picked.has(id)) sessions.delete(id);
    let changed = false;
    for (const id of picked) {
      const item = known.get(id), prior = sessions.get(id);
      if (!item || (prior && (prior.pane !== item.pane || prior.runId !== item.pane?.runId))) {
        picked.delete(id);
        sessions.delete(id);
        changed = true;
      } else if (!prior) sessions.set(id, { pane: item.pane, runId: item.pane?.runId });
    }
    if (changed) window.toast?.('닫히거나 바뀐 작업을 입력 대상에서 뺐습니다. 남은 대상을 확인하세요.', { kind:'warn' });
    const show = picked.size > 0;
    if (box.hidden === show) box.hidden = !show;
    for (const node of list.querySelectorAll('.sn-row[data-terminal-row]')) {
      if (picked.has(node.dataset.terminalRow)) { node.dataset.picked = 'true'; node.querySelector('.sn-row-main')?.setAttribute('aria-selected', 'true'); }
    }
    if (!show) { send.disabled = true; return; }
    const plan = planBroadcast(items());
    count.textContent = `작업 ${picked.size}개에 보내기`;
    morphChildren(names, [line('now', plan.now.map(title), '바로 '), line('later', plan.later.map(title), '끝나면 '), line('skip', plan.skip.map(({ item, reason }) => `${title(item)}(${reason})`), '못 보냄 ')].filter(Boolean));
    const total = plan.now.length + plan.later.length;
    names.title = names.innerText;
    send.textContent = sending ? '보내는 중…' : total ? '선택한 ' + total + '곳에 보내기' : '보낼 곳 없음';
    send.disabled = sending || !total;
  }
  async function submit() {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    if (sending || send.disabled) return;
    const before = picked.size;
    render();
    if (send.disabled || picked.size !== before) return;
    const plan = planBroadcast(items());
    if (!plan.now.length && !plan.later.length) return;
    sending = true;
    render();
    try {
      const failed = await deliverAll(plan, {
        send: item => {
          const { runId } = item.pane;
          return window.ptyBridge.pasteToActiveTerminal(text, { pane: item.pane, label: LABEL, submit: true, waitForSubmit: true, focus: false, guard: () => item.pane.running && !item.pane.exited && item.pane.runId === runId });
        },
        queue: item => window.hermitAgentTurns.enqueuePrompt(item.task.id, text)
      });
      const left = [...failed, ...plan.skip.map(entry => entry.item)];
      const sent = plan.now.filter(item => !failed.includes(item)).length, queued = plan.later.filter(item => !failed.includes(item)).length;
      const done = [sent && `${sent}곳에 보냈습니다`, queued && `${queued}곳은 하던 일이 끝나면 보냅니다`].filter(Boolean).join('. ');
      if (failed.length) window.toast?.([done, `보내지 못한 곳: ${failed.map(title).join(', ')}. 고른 채로 두었습니다.`].filter(Boolean).join('. '), { kind: 'warn', timeout: 9000 });
      else window.toast?.(done + '.', { kind: 'info', timeout: 5000 });
      // 보내지 못한 곳만 고른 채로 남긴다. 다시 누르면 그곳에만 간다(이미 간 곳에 두 번 가지 않는다).
      for (const item of [...plan.now, ...plan.later, ...plan.skip.map(entry => entry.item)]) {
        if (!failed.length || !left.includes(item)) picked.delete(item.id);
      }
      if (!failed.length && input.value.trim() === text && !picked.size) input.value = '';
      if (!picked.size) anchor = null;
    } finally {
      sending = false;
      refresh();
    }
  }
  send.onclick = () => submit().catch(window.report);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit().catch(window.report); }
  });
  box.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); clear(); list.querySelector('.sn-row-main')?.focus(); } });
  // 위임보다 먼저(capture) 받아서, 고르기로 누른 것은 이동하지 않게 한다.
  list.addEventListener('click', event => {
    if (!event.ctrlKey && !event.shiftKey) return;
    const id = event.target.closest('.sn-row-main')?.closest('.sn-row[data-terminal-row]')?.dataset.terminalRow;
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) range(id); else toggle(id);
  }, true);
  list.addEventListener('keydown', event => {
    if (event.key === 'Escape' && picked.size) { event.preventDefault(); event.stopPropagation(); clear(); return; }
    if (event.key !== ' ' || !event.ctrlKey) return;
    const id = event.target.closest('.sn-row[data-terminal-row]')?.dataset.terminalRow;
    if (!id) return;
    event.preventDefault();
    toggle(id);
  });
  return { box, render, toggle, clear, picked: () => [...picked], focus: () => input.focus(),
    pickAll() { for (const item of terminalItems()) if (!planBroadcast([item]).skip.length) picked.add(item.id); refresh(); if (picked.size) input.focus(); else window.toast?.('지금 보낼 수 있는 에이전트 터미널이 없습니다.', { kind: 'info', timeout: 3500 }); } };
}
