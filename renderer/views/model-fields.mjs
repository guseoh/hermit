// 모델과 추론 수준을 고르는 두 칸. 새 작업 창과 이어받기 창이 함께 쓴다.
// 모델 목록은 CLI를 부를 수 있어, 사용자가 모델 칸에 들어가거나 load()를 부를 때 처음 한 번만 읽는다.
/* global hermitAgents */
import { el } from '../ui/morph.mjs';
import efforts from '../core/efforts.cjs';
import { checkTarget } from '../core/handoff-target.mjs';

const field = (name, control) => el('label', { class: 'sd-field' }, el('span', {}, name), control);

export function modelFields({ onChange = () => {} } = {}) {
  let provider = null, catalog = null, ticket = 0, hint = '', status = '', changed = '', locked = '';
  let value = { model: null, effort: null, from: 'user' };
  const model = el('select', { 'aria-label': '모델' }), effort = el('select', { 'aria-label': '추론 수준' });
  const note = el('p', { class: 'sd-model-note', role: 'status', hidden: true });
  const node = el('div', { class: 'sd-model' }, el('div', { class: 'sd-pair' }, field('모델', model), field('추론 수준', effort)), note);

  const entries = () => (provider ? hermitAgents.visibleModels(provider, catalog?.models?.length ? catalog.models : undefined) ?? [] : []).filter(entry => !entry.removed);
  function renderModels() {
    const list = entries();
    model.replaceChildren(new Option('CLI 기본값', ''), ...list.map(entry => new Option(entry.label ?? entry.id, entry.id)));
    if (value.model && !list.some(entry => entry.id === value.model)) model.append(new Option(value.model, value.model));
    model.value = value.model ?? '';
  }
  function renderEfforts() {
    const levels = provider ? efforts.effortChoices(provider, entries().find(entry => entry.id === value.model)?.efforts) : [];
    effort.replaceChildren(new Option('CLI 기본값', ''), ...levels.map(level => new Option(efforts.effortLabel(level), level)));
    if (value.effort && !levels.includes(value.effort)) effort.append(new Option(efforts.effortLabel(value.effort), value.effort));
    effort.value = value.effort ?? '';
    effort.disabled = Boolean(locked) || effort.options.length < 2;
  }
  function renderNote() {
    note.textContent = locked || [changed, status || (value.from === 'last' && (value.model || value.effort) ? hint : '')].filter(Boolean).join(' ');
    note.hidden = !note.textContent;
  }
  // 고른 값을 목록에 맞춘다. 바꾼 것이 있으면 까닭을 적는다.
  function fit() {
    const checked = checkTarget({ provider, model: value.model, effort: value.effort, catalog });
    const invalidModel = value.model && checked.model !== value.model;
    const invalidEffort = value.effort && checked.effort !== value.effort;
    changed = invalidModel ? '선택한 모델이 목록에 없습니다. 모델이나 CLI 기본값을 직접 선택하세요.'
      : invalidEffort ? '이 모델이 지원하는 추론 수준을 직접 선택하세요.' : '';
    model.setCustomValidity(invalidModel ? changed : '');
    effort.setCustomValidity(invalidEffort ? changed : '');
  }
  model.onchange = () => { value = { ...value, model: model.value || null, from: 'user' }; fit(); renderEfforts(); renderNote(); onChange(); };
  effort.onchange = () => { value = { ...value, effort: effort.value || null, from: 'user' }; fit(); renderNote(); onChange(); };
  model.onfocus = () => load();

  async function load() {
    if (!provider || catalog || status || locked) return;
    const mine = ticket;
    status = '모델 목록을 확인하는 중입니다.';
    renderNote();
    const result = await Promise.resolve(window.workbench.modelCatalog?.(provider, false)).catch(() => null);
    if (mine !== ticket) return; // 그사이 에이전트를 바꿨거나 창을 다시 열었다.
    catalog = result?.models?.length ? result : { source: 'fallback', models: [] };
    status = catalog.source === 'fallback' ? catalog.models.length ? '모델 목록을 새로 읽지 못해 지난번 목록을 보입니다.'
      : '모델 목록을 읽지 못했습니다. CLI 기본값이나 지난번에 고른 값만 쓸 수 있습니다.' : '';
    fit();
    // 펼쳐 둔 선택 상자를 닫지 않게 없는 항목만 더한다.
    const known = new Set([...model.options].map(option => option.value));
    for (const entry of entries()) if (!known.has(entry.id)) model.append(new Option(entry.label ?? entry.id, entry.id));
    model.value = value.model ?? '';
    renderEfforts();
    renderNote();
    onChange();
  }

  return {
    node, load,
    get provider() { return provider; },
    value: () => (locked ? { provider, model: null, effort: null, from: 'user' } : { provider, ...value }),
    /** 이 방식이 모델을 넘기지 못하면 까닭을 적고 CLI 기본값으로 잠근다. 풀면 고른 값이 돌아온다. */
    lock(text) {
      if (locked === text) return;
      locked = text;
      model.disabled = Boolean(text);
      model.value = text ? '' : value.model ?? '';
      renderEfforts();
      if (text) effort.value = '';
      renderNote();
    },
    focus: () => model.focus(),
    valid: () => {
      if (locked) return true;
      if (status && !catalog) { model.focus(); return false; }
      return model.reportValidity() && effort.reportValidity();
    },
    // from: 'last'면 지난번 값이다. 사용자가 바꾸면 'user'가 된다.
    set(nextProvider, next = {}, { from = 'user', hint: text = '' } = {}) {
      ticket++;
      provider = nextProvider ?? null;
      catalog = null;
      status = changed = '';
      model.setCustomValidity('');
      effort.setCustomValidity('');
      hint = text;
      value = { model: next.model ?? null, effort: next.effort ?? null, from };
      renderModels();
      renderEfforts();
      renderNote();
    }
  };
}
