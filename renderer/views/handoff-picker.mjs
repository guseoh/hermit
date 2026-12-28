// 이어받을 에이전트와 모델을 고르는 줄. 이어받기 창(renderer/workspace/handoff.js)이 쓴다.
import { el, icon } from '../ui/morph.mjs';
import { remainingInfo } from '../core/start-model.mjs';
import { modelFields } from './model-fields.mjs';

/**
 * 줄을 host에 그리고 고른 값을 돌려주는 손잡이를 만든다.
 * rows: [{ id, name, detail }] · targets: 에이전트마다 지난번 고른 값 · choice: 처음 고른 에이전트
 */
export function mountHandoffPicker(host, { rows, targets = {}, choice, usage = {}, onChange = () => {} }) {
  let chosen = rows.some(row => row.id === choice) ? choice : rows[0].id;
  const fields = modelFields({ onChange });
  const nameOf = id => rows.find(row => row.id === id)?.name ?? id;

  function applyLast() {
    const last = targets[chosen];
    fields.set(chosen, last, { from: last ? 'last' : 'user', hint: `지난번 ${nameOf(chosen)}로 이어받을 때 고른 값입니다.` });
    // 지난번 모델이 사라졌는지 확인해야 하므로 이때만 목록을 바로 읽는다.
    if (last?.model) fields.load();
  }
  function rowNode(row) {
    const on = row.id === chosen;
    const quota = remainingInfo(usage.data?.[row.id], row.id === 'agy' ? usage.agyExhausted : null);
    const tone = quota.left === null ? null : quota.left < 10 ? 'failed' : quota.left < 25 ? 'waiting' : null;
    return el('button', { class: 'handoff-agent', role: 'radio', 'aria-checked': String(on), tabindex: on ? '0' : '-1', data: { id: row.id } },
      el('span', { class: 'handoff-agent-mark' }, window.hermitGlyphs?.agentTile(row.id, { size: 16, tile: false }) ?? ''),
      el('span', { class: 'handoff-agent-name' }, row.name), row.detail ? el('span', { class: 'handoff-agent-detail' }, row.detail) : null,
      el('span', { class: 'handoff-agent-quota', data: { tone }, title: [quota.detail, quota.stale ? '15분 넘게 갱신되지 않은 값입니다' : ''].filter(Boolean).join(' · ') || null }, quota.text),
      el('span', { class: 'handoff-agent-pick' }, on ? icon('check') : null));
  }
  function render(focus = false) {
    host.replaceChildren(...rows.flatMap(row => [rowNode(row), row.id === chosen ? fields.node : null]).filter(Boolean));
    if (focus) host.querySelector('[role=radio][aria-checked=true]')?.focus();
  }
  function choose(id, focus) {
    if (id === chosen) return;
    chosen = id;
    applyLast();
    render(focus);
    onChange();
  }
  host.onclick = event => {
    const row = event.target.closest('[role=radio]');
    if (row) choose(row.dataset.id, true);
  };
  host.onkeydown = event => {
    if (!event.target.matches('[role=radio]')) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    choose(rows[(rows.findIndex(row => row.id === chosen) + step + rows.length) % rows.length].id, true);
  };
  applyLast();
  render();
  return { valid: () => fields.valid(), value: () => fields.value(), name: () => nameOf(chosen) };
}
window.hermitHandoffPicker = { mount: mountHandoffPicker };
