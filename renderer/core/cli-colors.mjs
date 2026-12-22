// 색상 토큰과 매핑은 파일과 화면에서 같은 문법을 쓴다. 임의의 제어 문자는 출력하지 않는다.
const hex = /^#[\da-f]{6}$/i;
const token = /^\$[a-z_][\w-]{0,31}$/i;
const index = /^(0|[1-9]\d{0,2})$/;
const isIndex = value => index.test(value) && Number(value) < 256;

function entries(text, validKey, resolve, label) {
  if (typeof text !== 'string' || text.length > 8192) throw new Error(label + ' 입력은 8192자까지 가능합니다.');
  const map = new Map();
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    const [key, value, ...extra] = line.split('=').map(part => part.trim().toLowerCase());
    if (extra.length || !validKey(key) || !value || map.has(key)) throw new Error(label + ' ' + (i+1) + '행의 형식이나 중복을 확인하세요.');
    map.set(key, resolve(value));
  }
  return map;
}

export function compileColors(tokens, mapping, fields = {}) {
  const palette = entries(tokens, k => token.test(k), v => {
    if (!hex.test(v)) throw new Error('토큰 값은 #RRGGBB로 입력하세요.');
    return v;
  }, '토큰');
  const resolve = v => {
    if (typeof v === 'string' && hex.test(v)) return v;
    if (typeof v === 'string' && palette.has(v.toLowerCase())) return palette.get(v.toLowerCase());
    throw new Error('색상은 #RRGGBB 또는 등록한 $토큰으로 입력하세요.');
  };
  const rules = entries(mapping, k => isIndex(k) || hex.test(k), resolve, 'ANSI 매핑');
  const colors = Object.fromEntries(Object.entries(fields).map(([k,v]) => [k, resolve(v)]));
  return { colors, rules };
}

export function parseCliPreset(value, provider, keys) {
  if (value?.format !== 'hermit-cli-theme' || value.version !== 1 || value.provider !== provider ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 48 ||
      !value.fields || typeof value.fields !== 'object') throw new Error('선택한 CLI의 테마 프리셋을 확인하세요.');
  const fields = Object.fromEntries(keys.map(k => [k, value.fields[k]]));
  const { tokens, mapping } = value;
  compileColors(tokens, mapping, fields);
  return { format: 'hermit-cli-theme', version: 1, provider, name: value.name.trim(), fields, tokens, mapping };
}

export function rgbParts(value) {
  return value.slice(1).match(/../g).map(s => parseInt(s, 16)).join(';');
}

// SGR의 색상 인자만 바꾼다. 38/48/58의 RGB 성분은 별도 스타일 코드로 해석하지 않는다.
function remap(params, rules) {
  const parts = params.split(';');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const start = i;
    const colon = parts[i].includes(':');
    const sub = parts[i].split(':');
    const code = Number(sub[0]);
    let key, channel;
    if (code === 38 || code === 48 || code === 58) {
      channel = code;
      const mode = Number(colon ? sub[1] : parts[++i]);
      const size = mode === 5 ? 1 : mode === 2 ? 3 : 0;
      if (!size) return params;
      const values = colon ? sub.slice(-size) : parts.slice(i+1, i+1+size);
      if (!colon) i += size;
      if (values.length !== size || !values.every(isIndex) || (colon && sub.length < size+2)) return params;
      key = size === 1 ? values[0] : '#' + values.map(v => Number(v).toString(16).padStart(2,'0')).join('');
    } else if (!colon && ((code >= 30 && code <= 37) || (code >= 40 && code <= 47) ||
                          (code >= 90 && code <= 97) || (code >= 100 && code <= 107))) {
      channel = (code >= 100 || (code >= 40 && code < 90)) ? 48 : 38;
      key = String(code % 10 + (code >= 90 ? 8 : 0));
    }
    const target = rules.get(key);
    out.push(target ? channel + ';2;' + rgbParts(target) : parts.slice(start, i+1).join(';'));
  }
  return out.join(';');
}

// PTY 청크가 CSI 중간에서 잘릴 수 있다. OSC/DCS 등 문자열 제어 구간은 그대로 전달한다.
export function createColorStream() {
  let pending = '', inString = false;
  return (chunk, rules) => {
    const data = pending + chunk;
    pending = '';
    let output = '', pos = 0;
    while (pos < data.length) {
      if (inString) {
        const end = data.slice(pos).search(/[\x07\x18\x1a\x1b]/);
        if (end < 0) return output + data.slice(pos);
        const at = pos + end;
        if (data[at] === '\x1b' && at+1 === data.length) {
          pending = '\x1b';
          return output + data.slice(pos, at);
        }
        inString = data[at] === '\x1b' && data[at+1] !== '\\';
        output += data.slice(pos, at+1);
        pos = at+1;
        continue;
      }
      const esc = data.indexOf('\x1b', pos);
      if (esc < 0) return output + data.slice(pos);
      output += data.slice(pos, esc);
      if (esc+1 === data.length) { pending = '\x1b'; break; }
      const kind = data[esc+1];
      pos = esc+2;
      if (kind !== '[') {
        inString = ']PX^_'.includes(kind);
        output += data.slice(esc,pos);
        continue;
      }
      while (pos < data.length && pos-esc < 512 && /[0-9;:]/.test(data[pos])) pos++;
      if (pos === data.length && pos-esc < 512) { pending = data.slice(esc); break; }
      if (data[pos] === 'm' && rules?.size) {
        output += '\x1b[' + remap(data.slice(esc+2,pos),rules) + 'm';
        pos++;
      } else output += data.slice(esc,pos);
    }
    return output;
  };
}

const streams = new WeakMap();
const active = new Map();
export const activeKey = provider => 'hermit-cli-colors-v1-' + provider;
export function activateColors(provider, preset) {
  const { rules } = compileColors(preset.tokens, preset.mapping);
  localStorage.setItem(activeKey(provider), JSON.stringify(preset));
  active.set(provider, rules);
}

export function mapTerminalOutput(pane, data) {
  const provider = window.hermitTerminalConfig?.runningAgent?.(pane);
  if (provider && !active.has(provider)) {
    let rules;
    try {
      const saved = JSON.parse(localStorage.getItem(activeKey(provider)));
      if (saved) rules = compileColors(saved.tokens, saved.mapping).rules;
    } catch { /* 손상된 설정은 원본 출력으로 대체 */ }
    active.set(provider, rules);
  }
  const rules = active.get(provider);
  if (!streams.has(pane)) {
    if (!rules?.size) return data;
    streams.set(pane, createColorStream());
  }
  return streams.get(pane)(data, rules);
}
