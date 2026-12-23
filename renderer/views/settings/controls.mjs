// 설정 허브 공용 DOM·입력 컨트롤 헬퍼(renderer/views/settings/controls.mjs).

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function activeWorkspaceCwd() {
  return (typeof reviewCwd === 'function' && reviewCwd()) || '';
}

export function section(id, title, description, ...actions) {
  const pane = el('section', 'settings-hub-pane');
  pane.dataset.settingsPane = id;
  const header = el('div', 'settings-hub-section-head');
  const titleWrap = el('div');
  titleWrap.append(el('h3', '', title));
  if (description) titleWrap.append(el('p', 'settings-hub-muted', description));
  header.append(titleWrap, ...actions);
  pane.append(header);
  return pane;
}

// 새 화면에서 이 카드가 나올 설정 화면(core/settings-pages.mjs). 이전 화면에는 영향이 없다.
export function onPage(page, node) { if (node) node.dataset.settingsPage = page; return node; }

export function card(title, ...children) {
  const box = el('div', 'settings-hub-card');
  if (title) {
    const head = el('div', 'settings-hub-card-head');
    head.append(typeof title === 'string' ? el('strong', '', title) : title);
    box.append(head);
  }
  box.append(...children);
  return box;
}

// 가끔 바꾸는 항목은 카드 아래 '고급'에 접어 둔다. 설정 검색은 접힌 항목도 찾아 펼친다(applySettingsSearch).
export function advanced(...rows) {
  const box = el('details', 'settings-hub-advanced');
  box.append(el('summary', '', '고급 설정 ' + rows.length + '개'), ...rows);
  return box;
}

// 이름·설명 + 오른쪽 조절기 한 줄.
export function row(label, hint, control) {
  const line = el('label', 'settings-hub-row settings-hub-field');
  const text = el('span');
  text.append(el('strong', '', label));
  if (hint) text.append(el('small', '', hint));
  line.append(text, control);
  return line;
}

export function segmented(name, options, value, onChange) {
  const group = el('div', 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', name);
  const sync = current => { for (const item of group.children) item.setAttribute('aria-pressed', String(item.dataset.value === current)); };
  for (const [optionValue, label] of options) {
    const item = el('button', '', label);
    item.type = 'button';
    item.dataset.value = optionValue;
    item.onclick = () => { sync(optionValue); onChange(optionValue); };
    group.append(item);
  }
  sync(value);
  group.sync = sync;
  return group;
}

export function toggle(checked, onChange, label) {
  const input = el('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = checked;
  if (label) input.setAttribute('aria-label', label);
  input.onchange = () => onChange(input.checked);
  return input;
}

export function numberInput(value, { min, max, step }, onChange, label) {
  const input = el('input', 'settings-hub-number');
  input.type = 'number';
  Object.assign(input, { min, max, step, value });
  input.setAttribute('aria-label', label);
  input.onchange = () => { onChange(Number(input.value)); input.value = window.hermitTerminalConfig.get()[input.dataset.key] ?? input.value; };
  return input;
}

export function select(options, value, onChange, label) {
  const input = el('select');
  for (const [optionValue, text] of options) input.append(new Option(text, optionValue));
  input.value = value;
  input.setAttribute('aria-label', label);
  input.onchange = () => onChange(input.value);
  return input;
}
