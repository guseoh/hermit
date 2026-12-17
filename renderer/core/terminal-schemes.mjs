// 터미널 색 구성(컬러 스킴): 바탕·글자·커서·선택 영역과 ANSI 16색. xterm의 ITheme 형태 그대로다.
// hermit-dark·hermit-light는 앱의 CSS 토큰(--terminal, --text)과 같은 바탕·글자색을 쓴다. 나머지는 각 테마가 공개한 값이다.
export const ansiKeys = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
export const baseKeys = ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground'];
export const colorKeys = [...baseKeys, ...ansiKeys];

const palette = (values, extra) => Object.fromEntries([...ansiKeys.map((key, index) => [key, values[index]]), ...Object.entries(extra)]);

export const schemes = {
  'hermit-dark': { name: 'Hermit 어둡게', dark: true, colors: palette(
    ['#18181b', '#f87171', '#4ade80', '#facc15', '#60a5fa', '#c084fc', '#22d3ee', '#d4d4d8',
      '#52525b', '#fca5a5', '#86efac', '#fde047', '#93c5fd', '#d8b4fe', '#67e8f9', '#fafafa'],
    { background: '#101011', foreground: '#ececef', cursor: '#d4d4d8', cursorAccent: '#101011', selectionBackground: '#27272a' }) },
  'hermit-light': { name: 'Hermit 밝게', dark: false, colors: palette(
    ['#000000', '#cd3131', '#00a000', '#8f8f00', '#0451a5', '#bc05bc', '#0598bc', '#555555',
      '#666666', '#cd3131', '#14ae14', '#a5a800', '#0451a5', '#bc05bc', '#0598bc', '#a5a5a5'],
    { background: '#fafafa', foreground: '#171717', cursor: '#171717', cursorAccent: '#fafafa', selectionBackground: '#d4d4d8' }) },
  vesper: { name: 'Vesper', dark: true, colors: palette(
    ['#101010', '#f5a191', '#90b99f', '#e6b99d', '#aca1cf', '#e29eca', '#ea83a5', '#a0a0a0',
      '#505050', '#ff8080', '#99ffe4', '#ffc799', '#b9aeda', '#ecaad6', '#f591b2', '#ffffff'],
    { background: '#101010', foreground: '#ffffff', cursor: '#ffc799', cursorAccent: '#101010', selectionBackground: '#2b2b2b' }) },
  'tokyo-night': { name: 'Tokyo Night', dark: true, colors: palette(
    ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6',
      '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5'],
    { background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26', selectionBackground: '#33467c' }) },
  'catppuccin-mocha': { name: 'Catppuccin Mocha', dark: true, colors: palette(
    ['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de',
      '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8'],
    { background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e', selectionBackground: '#585b70' }) },
  'catppuccin-latte': { name: 'Catppuccin Latte', dark: false, colors: palette(
    ['#5c5f77', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#acb0be',
      '#6c6f85', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#bcc0cc'],
    { background: '#eff1f5', foreground: '#4c4f69', cursor: '#dc8a78', cursorAccent: '#eff1f5', selectionBackground: '#acb0be' }) },
  'rose-pine': { name: 'Rosé Pine', dark: true, colors: palette(
    ['#26233a', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4',
      '#6e6a86', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4'],
    { background: '#191724', foreground: '#e0def4', cursor: '#ebbcba', cursorAccent: '#191724', selectionBackground: '#403d52' }) },
  'rose-pine-moon': { name: 'Rosé Pine Moon', dark: true, colors: palette(
    ['#393552', '#eb6f92', '#3e8fb0', '#f6c177', '#9ccfd8', '#c4a7e7', '#ea9a97', '#e0def4',
      '#6e6a86', '#eb6f92', '#3e8fb0', '#f6c177', '#9ccfd8', '#c4a7e7', '#ea9a97', '#e0def4'],
    { background: '#232136', foreground: '#e0def4', cursor: '#ea9a97', cursorAccent: '#232136', selectionBackground: '#44415a' }) },
  'kanagawa-wave': { name: 'Kanagawa Wave', dark: true, colors: palette(
    ['#090618', '#c34043', '#76946a', '#c0a36e', '#7e9cd8', '#957fb8', '#6a9589', '#c8c093',
      '#727169', '#e82424', '#98bb6c', '#e6c384', '#7fb4ca', '#938aa9', '#7aa89f', '#dcd7ba'],
    { background: '#1f1f28', foreground: '#dcd7ba', cursor: '#c8c093', cursorAccent: '#1f1f28', selectionBackground: '#2d4f67' }) },
  'everforest-dark': { name: 'Everforest Dark', dark: true, colors: palette(
    ['#475258', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa',
      '#475258', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa'],
    { background: '#2d353b', foreground: '#d3c6aa', cursor: '#a7c080', cursorAccent: '#2d353b', selectionBackground: '#543a48' }) },
  nord: { name: 'Nord', dark: true, colors: palette(
    ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0',
      '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4'],
    { background: '#2e3440', foreground: '#d8dee9', cursor: '#88c0d0', cursorAccent: '#2e3440', selectionBackground: '#434c5e' }) },
  'ayu-mirage': { name: 'Ayu Mirage', dark: true, colors: palette(
    ['#191e2a', '#ed8274', '#a6cc70', '#fad07b', '#6dcbfa', '#cfbafa', '#90e1c6', '#c7c7c7',
      '#686868', '#f28779', '#bae67e', '#ffd580', '#73d0ff', '#d4bfff', '#95e6cb', '#ffffff'],
    { background: '#1f2430', foreground: '#cbccc6', cursor: '#ffcc66', cursorAccent: '#1f2430', selectionBackground: '#33415e' }) },
  poimandres: { name: 'Poimandres', dark: true, colors: palette(
    ['#1b1e28', '#d0679d', '#5de4c7', '#fffac2', '#89ddff', '#fcc5e9', '#add7ff', '#ffffff',
      '#a6accd', '#d0679d', '#5de4c7', '#fffac2', '#89ddff', '#fcc5e9', '#add7ff', '#ffffff'],
    { background: '#1b1e28', foreground: '#a6accd', cursor: '#5de4c7', cursorAccent: '#1b1e28', selectionBackground: '#303340' }) },
  dracula: { name: 'Dracula', dark: true, colors: palette(
    ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2',
      '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff'],
    { background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#282a36', selectionBackground: '#44475a' }) },
  'one-dark': { name: 'One Dark', dark: true, colors: palette(
    ['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf',
      '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff'],
    { background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', cursorAccent: '#282c34', selectionBackground: '#3e4451' }) },
  'gruvbox-dark': { name: 'Gruvbox Dark', dark: true, colors: palette(
    ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984',
      '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'],
    { background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', cursorAccent: '#282828', selectionBackground: '#504945' }) },
  'solarized-dark': { name: 'Solarized Dark', dark: true, colors: palette(
    ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5',
      '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'],
    { background: '#002b36', foreground: '#839496', cursor: '#93a1a1', cursorAccent: '#002b36', selectionBackground: '#073642' }) },
  'solarized-light': { name: 'Solarized Light', dark: false, colors: palette(
    ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5',
      '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'],
    { background: '#fdf6e3', foreground: '#657b83', cursor: '#586e75', cursorAccent: '#fdf6e3', selectionBackground: '#eee8d5' }) },
  'phosphor-green': { name: 'Phosphor Green CRT', dark: true, colors: palette(
    ['#07120a', '#ef4444', '#4ade80', '#bef264', '#22d3ee', '#34d399', '#2dd4bf', '#bbf7d0',
      '#1e4628', '#f87171', '#86efac', '#d9f99d', '#67e8f9', '#6ee7b7', '#5eead4', '#ecfdf5'],
    { background: '#08110a', foreground: '#86efac', cursor: '#4ade80', cursorAccent: '#08110a', selectionBackground: '#173820' }) },
  'amber-crt': { name: 'Amber CRT', dark: true, colors: palette(
    ['#150e05', '#f87171', '#a3e635', '#fbbf24', '#fb923c', '#f59e0b', '#fcd34d', '#fde68a',
      '#5c3b12', '#fca5a5', '#bef264', '#fde047', '#fdba74', '#fbbf24', '#fef08a', '#fffbeb'],
    { background: '#140d05', foreground: '#fcd34d', cursor: '#fbbf24', cursorAccent: '#140d05', selectionBackground: '#3d280c' }) }
};

export const colorPattern = /^#[0-9a-f]{6}$/i;

// ── 사용자 스킴(꾸미기 분석 C7) ─────────────────────────────────────────
// 내장 스킴 ID는 처음 그대로 두고, 사용자 스킴은 'custom-'으로 시작하는 ID로 같은 schemes 표에 더한다.
// 그래서 스킴을 고르는 화면·프로필·크롬 동기화가 따로 고치지 않아도 사용자 스킴을 본다.
export const builtinSchemeIds = Object.freeze(Object.keys(schemes));
const builtinIds = new Set(builtinSchemeIds);
export const customSchemeLimit = 30;
export const customSchemePattern = /^custom-[a-z0-9-]{1,48}$/;
export const isCustomSchemeId = id => typeof id === 'string' && customSchemePattern.test(id) && !builtinIds.has(id);

function hexColor(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  return short ? '#' + short[1] + short[1] + short[2] + short[2] + short[3] + short[3] : null;
}
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, ratio) => '#' + channels(a).map((v, i) => Math.round(v + (channels(b)[i] - v) * ratio).toString(16).padStart(2, '0')).join('');
// 상대 휘도(WCAG). 바탕이 0.4보다 어두우면 어두운 스킴으로 본다.
const luminance = hex => {
  const [r, g, b] = channels(hex).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// 사용자 스킴 하나를 검사한다. 이름과 바탕·글자·ANSI 16색은 꼭 있어야 하고, 커서·선택 색은 없으면 만든다.
export function normalizeCustomScheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
  const input = raw.colors && typeof raw.colors === 'object' ? raw.colors : {};
  const colors = {};
  for (const key of ['background', 'foreground', ...ansiKeys]) {
    const value = hexColor(input[key]);
    if (!value) return null;
    colors[key] = value;
  }
  colors.cursor = hexColor(input.cursor) ?? colors.foreground;
  colors.cursorAccent = hexColor(input.cursorAccent) ?? colors.background;
  colors.selectionBackground = hexColor(input.selectionBackground) ?? mix(colors.background, colors.foreground, 0.25);
  if (!name) return null;
  return { name, dark: luminance(colors.background) < 0.4, custom: true, colors };
}

export function normalizeCustomSchemes(raw) {
  const out = {};
  for (const [id, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!isCustomSchemeId(id)) continue;
    const scheme = normalizeCustomScheme(value);
    if (scheme) out[id] = scheme;
  }
  return Object.fromEntries(Object.entries(out).slice(-customSchemeLimit));
}

// 지금 가진 사용자 스킴에 새 스킴을 더한다. 같은 ID는 새것으로 바꾸고, 한도를 넘으면 오래된 것부터 뺀다.
export function mergeCustomSchemes(current, incoming) {
  const add = normalizeCustomSchemes(incoming);
  const kept = Object.entries(normalizeCustomSchemes(current)).filter(([id]) => !Object.hasOwn(add, id));
  return Object.fromEntries([...kept, ...Object.entries(add)].slice(-customSchemeLimit));
}

// 터미널 설정을 불러오거나 바꿀 때 부른다. 이전 사용자 스킴은 지우고 받은 것으로 채운다.
export function setCustomSchemes(map) {
  for (const id of Object.keys(schemes)) if (!builtinIds.has(id)) delete schemes[id];
  Object.assign(schemes, normalizeCustomSchemes(map));
}

// 이름으로 ID를 만든다. 영문·숫자만 남기고, 비면(한글 이름 등) 해시를 쓴다. taken과 겹치면 뒤에 숫자를 붙인다.
export function customSchemeId(name, taken = {}) {
  let slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!slug) {
    let hash = 0;
    for (const ch of String(name ?? '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    slug = 'scheme-' + hash.toString(36);
  }
  let id = 'custom-' + slug;
  for (let n = 2; Object.hasOwn(taken, id) || builtinIds.has(id); n++) id = 'custom-' + slug + '-' + n;
  return id;
}

// Windows Terminal 스킴 JSON을 읽는다. 스킴 하나, 스킴 배열, settings.json 전체({ "schemes": [...] }) 모두 받는다.
// Windows Terminal은 magenta를 purple로 부르고 커서 색을 cursorColor라 한다. Hermit 스킴 형식({ name, colors })도 받는다.
const wtNames = { magenta: 'purple', brightMagenta: 'brightPurple' };
export function parseWindowsTerminalSchemes(text, taken = {}) {
  let data;
  // settings.json에는 // 주석이 있을 수 있다. 문자열 안이 아닌 줄 주석만 뺀다.
  const stripped = String(text ?? '').replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*/g, (m, str) => str ?? '');
  try { data = JSON.parse(stripped); } catch { throw new Error('JSON을 읽지 못했습니다. Windows Terminal의 스킴 JSON을 그대로 붙여 넣으세요.'); }
  const list = Array.isArray(data) ? data : Array.isArray(data?.schemes) ? data.schemes : [data];
  const out = {};
  const used = { ...taken };
  for (const item of list.slice(0, customSchemeLimit)) {
    if (!item || typeof item !== 'object') continue;
    const source = item.colors && typeof item.colors === 'object' ? item.colors : item;
    const colors = { background: source.background, foreground: source.foreground,
      cursor: source.cursor ?? source.cursorColor, cursorAccent: source.cursorAccent, selectionBackground: source.selectionBackground };
    for (const key of ansiKeys) colors[key] = source[key] ?? source[wtNames[key]];
    const scheme = normalizeCustomScheme({ name: item.name, colors });
    if (!scheme) continue;
    const id = customSchemeId(scheme.name, used);
    used[id] = true;
    out[id] = scheme;
  }
  if (!Object.keys(out).length) throw new Error('스킴을 찾지 못했습니다. name, background, foreground와 16색(black~brightWhite)이 있어야 합니다.');
  return out;
}

// 스킴 이름이 'auto'면 앱 테마(어둡게·밝게)를 따른다. 덮어쓴 색(overrides)은 올바른 #rrggbb만 받는다.
export function resolveScheme(id, appTheme = 'dark') {
  const key = id === 'auto' || !schemes[id] ? (appTheme === 'light' ? 'hermit-light' : 'hermit-dark') : id;
  return { id: key, ...schemes[key] };
}

export function schemeTheme(id, appTheme = 'dark', overrides = {}) {
  const colors = { ...resolveScheme(id, appTheme).colors };
  for (const key of colorKeys) {
    const value = overrides?.[key];
    if (typeof value === 'string' && colorPattern.test(value)) colors[key] = value.toLowerCase();
  }
  return colors;
}
