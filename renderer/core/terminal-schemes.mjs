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
    { background: '#111113', foreground: '#ececef', cursor: '#d4d4d8', cursorAccent: '#111113', selectionBackground: '#27272a' }) },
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
