// 터미널 색 구성(컬러 스킴): 바탕·글자·커서·선택 영역과 ANSI 16색. xterm의 ITheme 형태 그대로다.
// hermit-dark·hermit-light는 앱의 CSS 토큰(--terminal, --text)과 같은 바탕·글자색을 쓴다. 나머지는 각 테마가 공개한 값이다.
export const ansiKeys = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
export const baseKeys = ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground'];
export const colorKeys = [...baseKeys, ...ansiKeys];

const palette = (values, extra) => Object.fromEntries([...ansiKeys.map((key, index) => [key, values[index]]), ...Object.entries(extra)]);

export const schemes = {
  'hermit-dark': { name: 'Hermit 어둡게', dark: true, colors: palette(
    ['#1e1e1e', '#f14c4c', '#23d18b', '#e5e510', '#3b8eea', '#d670d6', '#29b8db', '#cccccc',
      '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5'],
    { background: '#181818', foreground: '#f0f0f0', cursor: '#f0f0f0', cursorAccent: '#181818', selectionBackground: '#3a3a3a' }) },
  'hermit-light': { name: 'Hermit 밝게', dark: false, colors: palette(
    ['#000000', '#cd3131', '#00a000', '#8f8f00', '#0451a5', '#bc05bc', '#0598bc', '#555555',
      '#666666', '#cd3131', '#14ae14', '#a5a800', '#0451a5', '#bc05bc', '#0598bc', '#a5a5a5'],
    { background: '#fafafa', foreground: '#171717', cursor: '#171717', cursorAccent: '#fafafa', selectionBackground: '#d4d4d8' }) },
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
    { background: '#fdf6e3', foreground: '#657b83', cursor: '#586e75', cursorAccent: '#fdf6e3', selectionBackground: '#eee8d5' }) }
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
