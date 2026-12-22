// 멀티 아이콘 팩: 샤프 직선 SVG(기본, 깨짐 없음) · Nerd Font 글리프 · 순수 ASCII 전환 + 셸·에이전트·파일 확장자 Devicon.
// 순수 로직은 DOM 없이 node --test로 검증한다.
export const iconPacks = ['sharp-svg', 'nerd', 'ascii'];

export const nerdIcons = {
  project: '\ueb9e',
  'panel-right': '\ueb9f',
  agents: '\uf0e8',
  branch: '\ue725',
  'pull-request': '\ue726',
  terminal: '\uf489',
  split: '\ueb56',
  down: '\ueb57',
  'panel-bottom': '\ueb9d',
  float: '\uf2d2',
  plus: '\uf44d',
  close: '\uf467',
  download: '\uf019',
  expand: '\uf065',
  minus: '\uf45b',
  rename: '\uf040',
  pin: '\uf08d',
  chevron: '\uf460',
  'chevron-down': '\uf47c',
  'chevron-up': '\uf47b',
  note: '\uf4a5',
  web: '\uf0ac',
  more: '\uf141',
  copy: '\uf0c5',
  check: '\uf00c',
  refresh: '\uf021',
  power: '\uf011',
  resource: '\uf201',
  settings: '\uf013',
  search: '\uf002',
  list: '\uf03a',
  'folder-plus': '\uf65e',
  'folder-open': '\uf07c',
  folder: '\uf07b',
  bell: '\uf0f3',
  palette: '\uf1fc',
  files: '\uf15b',
  loader: '\uf110',
  question: '\uf128',
  alert: '\uf071',
  home: '\uf015',
  sparkles: '\uf005',
  external: '\uf08e',
  commit: '\uf417',
  'arrow-up': '\uf062',
  'arrow-down': '\uf063',
  'arrow-up-down': '\uf0ec',
  history: '\uf1da',
  layers: '\uf5fd',
  activity: '\uf201',
  upload: '\uf093',
  code: '\uf121',
  'worktree-shell': '\ue725',
  'shield-alert': '\uf132',
  'message-circle-question': '\uf059',
  eye: '\uf06e',
  workflow: '\uf0e8',
  gauge: '\uf0e4',
  'file-text': '\uf15c',
  'square-terminal': '\uf489',
  'file-pen': '\uf044',
  wrench: '\uf0ad'
};

export const asciiIcons = {
  project: '[]',
  'panel-right': '[]',
  agents: '##',
  branch: 'br',
  'pull-request': 'PR',
  terminal: '>_',
  split: '||',
  down: '==',
  'panel-bottom': '__',
  float: '[]',
  plus: '+',
  close: 'x',
  download: 'v',
  expand: '^',
  minus: '-',
  rename: 'rn',
  pin: '*',
  chevron: '>',
  'chevron-down': 'v',
  'chevron-up': '^',
  note: 'md',
  web: '@',
  more: '...',
  copy: 'cp',
  check: 'ok',
  refresh: 'rf',
  power: 'pw',
  resource: 'rm',
  settings: 'cf',
  search: '/',
  list: 'ls',
  'folder-plus': '+d',
  'folder-open': 'd/',
  folder: 'd/',
  bell: '!',
  palette: ':',
  files: 'f',
  loader: '*',
  question: '?',
  alert: '!',
  home: '~',
  sparkles: '*',
  external: '->',
  commit: 'o',
  'arrow-up': '^',
  'arrow-down': 'v',
  'arrow-up-down': '<>',
  history: 'hs',
  layers: '==',
  activity: '~',
  upload: '^',
  code: '<>',
  'worktree-shell': 'wt',
  'shield-alert': '!?',
  'message-circle-question': '?',
  eye: 'oo',
  workflow: 'dg',
  gauge: 'ms',
  'file-text': 'tx',
  'square-terminal': '>_',
  'file-pen': 'ed',
  wrench: 'fx'
};

export const launcherGlyphs = {
  shell: { nerd: '\uebc7', ascii: 'PS', color: '#5391fe' },
  pwsh: { nerd: '\uebc7', ascii: 'P7', color: '#60a5fa' },
  wsl: { nerd: '\uf31a', ascii: 'LX', color: '#eab308' },
  gitbash: { nerd: '\ue702', ascii: 'SH', color: '#f97316' },
  cmd: { nerd: '\uf489', ascii: 'CM', color: '#9ca3af' },
  claude: { nerd: '\u2733', ascii: 'CL', color: '#d97757' },
  codex: { nerd: '\u25ce', ascii: 'CX', color: '#a3e635' },
  agy: { nerd: '\u2726', ascii: 'AG', color: '#38bdf8' },
  custom: { nerd: '\uf489', ascii: '>_', color: '' }
};

const extIcons = {
  ps1: { nerd: '\uebc7', ascii: 'ps', color: '#5391fe' },
  psm1: { nerd: '\uebc7', ascii: 'ps', color: '#5391fe' },
  js: { nerd: '\ue74e', ascii: 'js', color: '#f7df1e' },
  mjs: { nerd: '\ue74e', ascii: 'js', color: '#f7df1e' },
  cjs: { nerd: '\ue74e', ascii: 'js', color: '#f7df1e' },
  jsx: { nerd: '\ue7ba', ascii: 'rx', color: '#61dafb' },
  ts: { nerd: '\ue628', ascii: 'ts', color: '#3178c6' },
  tsx: { nerd: '\ue7ba', ascii: 'tx', color: '#3178c6' },
  json: { nerd: '\ue60b', ascii: '{}', color: '#eab308' },
  md: { nerd: '\ue73e', ascii: 'md', color: '#94a3b8' },
  css: { nerd: '\ue749', ascii: 'cs', color: '#38bdf8' },
  html: { nerd: '\ue736', ascii: '<>', color: '#f97316' },
  py: { nerd: '\ue73c', ascii: 'py', color: '#3b82f6' },
  rs: { nerd: '\ue7a8', ascii: 'rs', color: '#fb923c' },
  go: { nerd: '\ue627', ascii: 'go', color: '#22d3ee' },
  yml: { nerd: '\ue6a8', ascii: 'ym', color: '#f472b6' },
  yaml: { nerd: '\ue6a8', ascii: 'ym', color: '#f472b6' },
  toml: { nerd: '\ue6b2', ascii: 'tm', color: '#a78bfa' },
  sh: { nerd: '\uf489', ascii: 'sh', color: '#4ade80' },
  sql: { nerd: '\ue706', ascii: 'db', color: '#60a5fa' },
  svg: { nerd: '\uf1c5', ascii: 'im', color: '#fbbf24' },
  png: { nerd: '\uf1c5', ascii: 'im', color: '#a78bfa' },
  ico: { nerd: '\uf1c5', ascii: 'im', color: '#a78bfa' },
  txt: { nerd: '\uf15c', ascii: 'tx', color: '' }
};

export function normalizeIconPack(pack) {
  return iconPacks.includes(pack) ? pack : 'sharp-svg';
}

export function iconGlyph(name, pack = 'sharp-svg') {
  const mode = normalizeIconPack(pack);
  if (mode === 'ascii') return asciiIcons[name] ?? '·';
  if (mode === 'nerd') return nerdIcons[name] ?? null;
  return null;
}

export function launcherIcon(launcher, pack = 'sharp-svg') {
  const mode = normalizeIconPack(pack);
  const entry = launcherGlyphs[launcher] ?? launcherGlyphs.custom;
  return { glyph: mode === 'ascii' ? entry.ascii : entry.nerd, color: entry.color };
}

export function fileIconFor(filename, isDir = false, isOpen = false, pack = 'sharp-svg') {
  const mode = normalizeIconPack(pack);
  const lower = String(filename ?? '').toLowerCase();
  if (isDir) {
    if (mode === 'ascii') return { glyph: isOpen ? 'v' : '>', color: '' };
    return { glyph: isOpen ? '\uf07c' : '\uf07b', color: lower === '.git' ? '#f97316' : '' };
  }
  if (lower === 'dockerfile') return { glyph: mode === 'ascii' ? 'dk' : '\uf308', color: '#38bdf8' };
  if (lower === '.gitignore' || lower === '.gitattributes') return { glyph: mode === 'ascii' ? 'gt' : '\ue702', color: '#f97316' };
  if (lower === 'package.json') return { glyph: mode === 'ascii' ? 'pk' : '\ue71e', color: '#4ade80' };
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  const hit = extIcons[ext];
  if (hit) return { glyph: mode === 'ascii' ? hit.ascii : hit.nerd, color: hit.color };
  return { glyph: mode === 'ascii' ? '-' : '\uf15b', color: '' };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let currentPack = 'sharp-svg';

  function applyPackToElement(element, name, svgFallback) {
    if (!element || !name) return;
    element.dataset.iconKey = name;
    // 브랜드 로고(claude-logo, openai-logo)는 항상 SVG 마크 유지.
    if (name.endsWith('-logo') || currentPack === 'sharp-svg') {
      svgFallback(element, name);
      return;
    }
    const glyph = iconGlyph(name, currentPack);
    if (!glyph) { svgFallback(element, name); return; }
    const span = document.createElement('span');
    span.className = currentPack === 'ascii' ? 'tui-glyph tui-glyph-ascii' : 'tui-glyph';
    span.setAttribute('aria-hidden', 'true');
    span.dataset.glyph = glyph;
    element.replaceChildren(span);
  }

  function renderFileIcon(element, name, isDir, isOpen) {
    if (!element) return;
    if (currentPack === 'sharp-svg' && typeof window.setPanelIcon === 'function') {
      window.setPanelIcon(element, isDir ? (isOpen ? 'folder-open' : 'folder') : 'files');
      return;
    }
    const info = fileIconFor(name, isDir, isOpen, currentPack);
    const span = document.createElement('span');
    span.className = currentPack === 'ascii' ? 'tui-glyph tui-glyph-ascii file-devicon' : 'tui-glyph file-devicon';
    span.setAttribute('aria-hidden', 'true');
    span.dataset.glyph = info.glyph;
    if (info.color) span.style.color = info.color;
    element.replaceChildren(span);
  }

  function setPack(pack, svgRenderer) {
    currentPack = normalizeIconPack(pack);
    document.documentElement.dataset.iconPack = currentPack;
    if (typeof svgRenderer === 'function') {
      for (const el of document.querySelectorAll('[data-icon-key]')) {
        if (el instanceof HTMLElement) applyPackToElement(el, el.dataset.iconKey, svgRenderer);
      }
    }
  }

  window.hermitIconPack = {
    iconPacks,
    normalizeIconPack,
    iconGlyph,
    launcherIcon,
    fileIconFor,
    getPack: () => currentPack,
    setPack,
    applyPackToElement,
    renderFileIcon
  };
}
