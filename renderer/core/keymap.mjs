// 단축키 표기·매칭·사용자 재지정(hermit-keybindings-v1). keybindings.js가 동작 목록을 넘기면 실제로 쓸 키를 정한다.
// 표기: 'Ctrl+Shift+D'처럼 수식키(Ctrl·Alt·Shift) 다음에 키 하나. 글자는 대문자, 숫자, 기호(` , = - [ ] ; ' / \ .), 이름 키(ArrowUp, Tab, F1…).
export const storageKey = 'hermit-keybindings-v1';
const modifierOrder = ['Ctrl', 'Alt', 'Shift'];
const symbolCodes = { '`': 'Backquote', ',': 'Comma', '=': 'Equal', '-': 'Minus', '[': 'BracketLeft', ']': 'BracketRight',
  ';': 'Semicolon', "'": 'Quote', '/': 'Slash', '\\': 'Backslash', '.': 'Period' };
const codeSymbols = Object.fromEntries(Object.entries(symbolCodes).map(([symbol, code]) => [code, symbol]));
const namedKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Escape', 'Space', 'Home', 'End',
  'PageUp', 'PageDown', 'Insert', 'Delete', 'Backspace', ...Array.from({ length: 12 }, (_, index) => 'F' + (index + 1))]);

function keyName(token) {
  const value = String(token ?? '').trim();
  if (/^[a-z]$/i.test(value)) return value.toUpperCase();
  if (/^\d$/.test(value) || Object.hasOwn(symbolCodes, value)) return value;
  const named = [...namedKeys].find(name => name.toLowerCase() === value.toLowerCase());
  return named ?? null;
}

// 'ctrl + shift + d' → 'Ctrl+Shift+D'. 잘못된 표기면 null. 빈 문자열은 "끔".
export function canonical(keys) {
  if (keys === '') return '';
  const tokens = String(keys ?? '').split('+').map(token => token.trim());
  // '+' 자체는 쓰지 않으므로 빈 토큰은 잘못된 표기다('Ctrl+=' 같은 기호는 따로 이름이 있다).
  if (tokens.some(token => !token)) return null;
  const key = keyName(tokens.pop());
  if (!key) return null;
  const modifiers = new Set();
  for (const token of tokens) {
    const name = modifierOrder.find(modifier => modifier.toLowerCase() === token.toLowerCase());
    if (!name) return null;
    modifiers.add(name);
  }
  return [...modifierOrder.filter(name => modifiers.has(name)), key].join('+');
}

// 키 이벤트를 표기로. 수식키만 눌렸거나 모르는 키면 null.
export function fromEvent(event) {
  const code = String(event?.code ?? '');
  let key = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (codeSymbols[code]) key = codeSymbols[code];
  else if (namedKeys.has(code)) key = code;
  if (!key) return null;
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

// 표기를 keydown 비교용 값으로.
export function toMatch(keys) {
  const value = canonical(keys);
  if (!value) return null;
  const parts = value.split('+');
  const key = parts.pop();
  const code = /^[A-Z]$/.test(key) ? 'Key' + key : /^\d$/.test(key) ? 'Digit' + key : symbolCodes[key] ?? key;
  return { ctrl: parts.includes('Ctrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift'), code };
}

// 사용자 재지정을 적용한 실제 목록. overrides[id]가 ''이면 그 단축키를 끈다. 잘못된 값은 기본 키로 둔다.
export function resolveBindings(actions, overrides = {}) {
  return actions.map(action => {
    const custom = Object.hasOwn(overrides ?? {}, action.id) ? canonical(overrides[action.id]) : null;
    const keys = custom === null ? canonical(action.keys) : custom;
    return { ...action, defaultKeys: canonical(action.keys), keys, customized: custom !== null, match: keys ? toMatch(keys) : null };
  });
}

// 같은 키를 둘 이상의 동작이 쓰면 충돌. 같은 동작의 여러 키(예: F1과 Ctrl+Shift+P)는 서로 다른 id여야 한다.
export function conflicts(bindings) {
  const byKey = new Map();
  for (const binding of bindings) {
    if (!binding.keys) continue;
    byKey.set(binding.keys, [...(byKey.get(binding.keys) ?? []), binding.id]);
  }
  return new Map([...byKey].filter(([, ids]) => ids.length > 1));
}

export function loadOverrides(storage) {
  try {
    const value = JSON.parse(storage?.getItem(storageKey) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([id, keys]) => /^[\w.-]{1,60}$/.test(id) && typeof keys === 'string' && canonical(keys) !== null));
  } catch { return {}; }
}

if (typeof window !== 'undefined') {
  window.hermitKeymap = { storageKey, canonical, fromEvent, toMatch, resolveBindings, conflicts, loadOverrides };
}
