// 터미널 라이싱·꾸미기 엔진(hermit-ricing-v1):
// 스킴↔앱 크롬 동기화, 아이콘 팩, 엠블럼, 패인 간격, 테두리 스타일, 비활성 디밍, 창 재질(Mica/Acrylic),
// 터미널 투명도, 상태줄 스킨, 내장 PowerShell 프롬프트 테마, 시작 화면 ASCII 배너를 한곳에서 관리한다.
// 순수 로직(normalizeRicing, deriveChromeTokens)은 DOM 없이 node --test로 검증한다.
import { resolveScheme } from './terminal-schemes.mjs';
import { normalizeIconPack } from './icon-pack.mjs';
import { emblemIds, emblemSvg } from './emblems.mjs';

export const storageKey = 'hermit-ricing-v1';

// 면 세트 '스킴 따르기'일 때 크롬 면을 터미널 스킴에서 뽑을지.
// hermit-dark(어두운 앱)는 v4 면 토큰을 그대로 쓴다(동기화 표시를 달면 tokens.css가 옛 값으로 덮는다).
// B8: '밝게'를 골랐는데 터미널 스킴이 어두운 스킴이면 면이 그 스킴을 따라 앱 본체가 어둡게 남고 설정 창만 밝아졌다.
// 스킴 밝기가 앱 테마와 같을 때만 따른다(반대면 앱 테마의 면 토큰을 쓰고 터미널만 스킴 색으로 둔다).
export function shouldSyncChrome(surface, appTheme, scheme) {
  if (surface !== 'scheme' || !scheme) return false;
  if (appTheme === 'dark' && scheme.id === 'hermit-dark') return false;
  return Boolean(scheme.dark) === (appTheme === 'dark');
}

export const borderStyles = ['line', 'box', 'rounded', 'glow', 'tui-frame'];
export const canvasTextures = ['none', 'dot-grid', 'scanline', 'ambient-glow'];
export const bgWatermarks = ['none', 'crab', 'image'];
export const bgImageFits = ['cover', 'contain', 'bottom-right'];
export const USER_CSS_MAX_BYTES = 64 * 1024;
export const bgImageNamePattern = /^[a-z0-9._-]{1,80}\.(png|jpe?g|webp|gif)$/i;

// Custom CSS(user.css) 보안 정화: 주석·@import·외부 url() 제거 및 UTF-8 64KB 상한 적용.
export function sanitizeUserCss(text, { maxBytes = USER_CSS_MAX_BYTES } = {}) {
  let css = String(text ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import\b[^;\n]*(?:;|$)/gi, '')
    .replace(/url\(\s*(['"]?)\s*(?:https?:|\/\/|ftp:|javascript:)[^)]*\)/gi, 'none');
  css = css.trim();
  const limit = Math.max(0, Number(maxBytes) || USER_CSS_MAX_BYTES);
  const enc = new TextEncoder();
  if (enc.encode(css).length <= limit) return css;
  let lo = 0;
  let hi = css.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (enc.encode(css.slice(0, mid)).length <= limit) lo = mid;
    else hi = mid - 1;
  }
  return css.slice(0, lo);
}
export const chromeFonts = ['sans', 'mono'];
export const uiZooms = [85, 90, 95, 100, 105, 110, 125];
export const uiDensities = ['compact', 'normal', 'relaxed'];
export const windowMaterials = ['none', 'mica', 'acrylic'];
export const statusbarStyles = ['pipe', 'powerline', 'bracket', 'capsule'];
export const recapBars = ['auto', 'always', 'off'];
export const promptThemes = ['sora', 'hermit', 'powerline', 'compact', 'starship-rich', 'profile'];
export const bannerPresets = ['crab', 'hermit-block', 'minimal', 'custom'];
export const paneGaps = [0, 4, 6, 8];
// 맨 위 줄(브랜드·작업 탭 줄·창 단추) 높이: UI 밀도를 따른다(꾸미기 2차 분석). shell.css의 --header-h와 같은 값이다.
export const headerHeights = Object.freeze({ compact: 28, normal: 32, relaxed: 40 });
// Windows 창 단추(titleBarOverlay)는 화면 배율을 모르므로 CSS 높이에 배율을 곱해 넘긴다.
// 새 화면(data-ui=next)의 상단은 36px이다(next-shell.css의 --header-h와 같은 값).
export const nextHeaderHeights = Object.freeze({ compact: 32, normal: 36, relaxed: 40 });
export function headerHeight(config = {}, next = typeof document !== 'undefined' && document.documentElement?.dataset?.ui === 'next') {
  const heights = next ? nextHeaderHeights : headerHeights;
  const base = heights[config.uiDensity] ?? heights.normal;
  const zoom = Number(config.uiZoom) > 0 ? Number(config.uiZoom) / 100 : 1;
  return Math.round(base * zoom);
}
// 경로 줄: 'full'은 탭 줄 아래 한 줄, 'collapsed'는 경로 줄을 숨기고 도구를 탭 줄로 옮긴다.
export const contextBars = ['full', 'collapsed'];
// 상태 움직임(작업 중·승인 대기·안 본 완료·메뉴 열림): 'on'이어도 OS의 '애니메이션 효과 끄기'(prefers-reduced-motion)를 따른다.
export const motions = ['on', 'off'];
// 색 세트(강조색). 값은 renderer/styles/tokens.css에 있고, 'scheme'만 터미널 스킴에서 뽑아 인라인으로 넣는다.
export const palettes = ['nacre', 'graphite', 'ocean', 'forest', 'sunset', 'rose', 'scheme'];
export const paletteLabels = Object.freeze({
  nacre: '진주', graphite: '그래파이트', ocean: '오션', forest: '포레스트', sunset: '선셋', rose: '로즈', scheme: '스킴 따르기'
});

// 면 세트(꾸미기 2차 분석, C1 나머지): 바탕·사이드바·패널 면 색. 강조색(palette)과 다른 축이다.
// 'scheme'은 터미널 스킴에서 면을 뽑는다(예전 syncChrome 켬). 나머지 값은 renderer/styles/tokens.css에 있다.
export const surfaces = ['scheme', 'charcoal', 'black', 'slate', 'warm'];
export const surfaceLabels = Object.freeze({ scheme: '스킴 따르기', charcoal: '차콜', black: '블랙', slate: '슬레이트', warm: '웜' });

export const defaults = Object.freeze({
  palette: 'nacre',
  // 패널 머리(꾸미기 분석 C3): 기본은 한 줄(collapsed). 두 줄(full)은 사용자가 직접 고른 경우(contextBarSet)에만 남긴다.
  // PR 3(0.1.82~)은 기본이 full이라 모두의 저장값에 full이 들어 있어, 고른 것과 기본값을 이 표시로 가른다.
  contextBar: 'collapsed',
  contextBarSet: false,
  motion: 'on',
  surface: 'scheme',
  iconPack: 'sharp-svg',
  chromeFont: 'sans',
  uiZoom: 100,
  uiDensity: 'normal',
  emblem: 'pixel-crab',
  paneGap: 4,
  borderStyle: 'line',
  canvasTexture: 'none',
  bgWatermark: 'none',
  bgImagePath: '',
  bgImageOpacity: 12,
  bgImageBlur: 2,
  bgImageFit: 'cover',
  customCssEnabled: false,
  inactiveDim: 8,
  windowMaterial: 'none',
  terminalOpacity: 100,
  statusbarStyle: 'pipe',
  recapBar: 'auto',
  promptTheme: 'sora',
  bannerPreset: 'crab',
  customBanner: ''
});

function parseHex(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]) {
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + [r, g, b].map(v => clamp(v).toString(16).padStart(2, '0')).join('');
}

function mixHex(a, b, ratio) {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a || b || '#14161b';
  return toHex([
    ca[0] + (cb[0] - ca[0]) * ratio,
    ca[1] + (cb[1] - ca[1]) * ratio,
    ca[2] + (cb[2] - ca[2]) * ratio
  ]);
}

export function normalizeRicing(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const gap = Number(input.paneGap);
  const dim = Number(input.inactiveDim);
  const opacity = Number(input.terminalOpacity);
  const zoom = Number(input.uiZoom);
  return {
    palette: palettes.includes(input.palette) ? input.palette : defaults.palette,
    contextBar: input.contextBarSet === true && contextBars.includes(input.contextBar) ? input.contextBar : defaults.contextBar,
    contextBarSet: input.contextBarSet === true,
    motion: motions.includes(input.motion) ? input.motion : defaults.motion,
    // 예전 저장값·테마 묶음의 syncChrome(false)은 차콜로 옮긴다.
    surface: surfaces.includes(input.surface) ? input.surface : (input.syncChrome === false ? 'charcoal' : defaults.surface),
    iconPack: normalizeIconPack(input.iconPack ?? defaults.iconPack),
    chromeFont: chromeFonts.includes(input.chromeFont) ? input.chromeFont : defaults.chromeFont,
    uiZoom: uiZooms.includes(zoom) ? zoom : defaults.uiZoom,
    uiDensity: uiDensities.includes(input.uiDensity) ? input.uiDensity : defaults.uiDensity,
    emblem: emblemIds.includes(input.emblem) ? input.emblem : defaults.emblem,
    paneGap: paneGaps.includes(gap) ? gap : defaults.paneGap,
    borderStyle: borderStyles.includes(input.borderStyle) ? input.borderStyle : defaults.borderStyle,
    canvasTexture: canvasTextures.includes(input.canvasTexture) ? input.canvasTexture : defaults.canvasTexture,
    bgWatermark: bgWatermarks.includes(input.bgWatermark) ? input.bgWatermark : defaults.bgWatermark,
    bgImagePath: typeof input.bgImagePath === 'string' && bgImageNamePattern.test(input.bgImagePath) ? input.bgImagePath : '',
    bgImageOpacity: Number.isFinite(Number(input.bgImageOpacity)) ? Math.max(5, Math.min(35, Math.round(Number(input.bgImageOpacity)))) : defaults.bgImageOpacity,
    bgImageBlur: Number.isFinite(Number(input.bgImageBlur)) ? Math.max(0, Math.min(16, Math.round(Number(input.bgImageBlur)))) : defaults.bgImageBlur,
    bgImageFit: bgImageFits.includes(input.bgImageFit) ? input.bgImageFit : defaults.bgImageFit,
    customCssEnabled: typeof input.customCssEnabled === 'boolean' ? input.customCssEnabled : defaults.customCssEnabled,
    inactiveDim: Number.isFinite(dim) ? Math.max(0, Math.min(25, Math.round(dim))) : defaults.inactiveDim,
    windowMaterial: windowMaterials.includes(input.windowMaterial) ? input.windowMaterial : defaults.windowMaterial,
    terminalOpacity: Number.isFinite(opacity) ? Math.max(80, Math.min(100, Math.round(opacity))) : defaults.terminalOpacity,
    statusbarStyle: statusbarStyles.includes(input.statusbarStyle) ? input.statusbarStyle : defaults.statusbarStyle,
    recapBar: recapBars.includes(input.recapBar) ? input.recapBar : defaults.recapBar,
    promptTheme: promptThemes.includes(input.promptTheme) ? input.promptTheme : defaults.promptTheme,
    bannerPreset: bannerPresets.includes(input.bannerPreset) ? input.bannerPreset : defaults.bannerPreset,
    customBanner: typeof input.customBanner === 'string' ? input.customBanner.slice(0, 1200) : ''
  };
}

// 터미널 스킴 색상으로부터 앱 크롬(사이드바·상단바·패인 경계·상태줄·포커스 강조) CSS 변수를 자동 파생한다.
export function deriveChromeTokens(schemeColors, dark = true) {
  const bg = schemeColors?.background || (dark ? '#111113' : '#fafafa');
  const fg = schemeColors?.foreground || (dark ? '#ececef' : '#171717');
  const floor = dark ? '#000000' : '#ffffff';
  const sidebar = mixHex(bg, floor, dark ? 0.24 : 0.03);
  const card = mixHex(bg, floor, dark ? 0.14 : 0.05);
  const canvas = dark ? bg : (bg.toLowerCase() === '#fafafa' ? '#ffffff' : bg);
  const popover = mixHex(bg, fg, dark ? 0.06 : 0.03);
  const secondary = mixHex(bg, fg, dark ? 0.08 : 0.07);
  const accent = mixHex(bg, fg, dark ? 0.13 : 0.11);
  // 흐린 글자는 카드 면(--secondary, 글자가 놓이는 가장 진한 면) 위에서 4.5:1을 넘을 때까지 글자색 쪽으로 당긴다.
  // 밝은 스킴에서 고정 비율(0.38·0.56)만 쓰면 2~4.3:1로 떨어졌다(2026-12-20 점검).
  const readable = color => {
    let out = color;
    for (let i = 0; i < 24 && contrastRatio(out, secondary) < 4.5; i++) out = mixHex(out, fg, 0.12);
    // 글자색 자체가 모자란 스킴(예: Solarized Dark)은 흰색·검정 쪽으로 더 당긴다.
    const ink = dark ? '#ffffff' : '#000000';
    for (let i = 0; i < 24 && contrastRatio(out, secondary) < 4.5; i++) out = mixHex(out, ink, 0.12);
    return out;
  };
  const mutedFg = readable(mixHex(fg, bg, 0.38));
  const faintFg = readable(mixHex(fg, bg, 0.56));
  const border = mixHex(bg, fg, dark ? 0.10 : 0.13);
  const borderStrong = mixHex(bg, fg, dark ? 0.18 : 0.22);
  return {
    '--background': sidebar,
    '--foreground': fg,
    '--card': card,
    '--sidebar': sidebar,
    '--canvas': canvas,
    '--editor-surface': canvas,
    '--popover': popover,
    '--secondary': secondary,
    '--muted': secondary,
    '--muted-foreground': mutedFg,
    '--faint-foreground': faintFg,
    '--accent': accent,
    '--border': border,
    '--border-strong': borderStrong,
    '--terminal': bg,
    '--text': fg,
    '--terminal-selection': schemeColors?.selectionBackground || accent
  };
}

const chromeTokenNames = Object.keys(deriveChromeTokens({}, true));

function luminance(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const lin = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}
export function contrastRatio(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function chroma(hex) {
  const rgb = parseHex(hex);
  return rgb ? Math.max(...rgb) - Math.min(...rgb) : 0;
}

// '스킴 따르기' 색 세트: 스킴의 커서가 색이 있으면 그것, 아니면 파랑·자홍·청록 중 가장 선명한 것을 강조색으로 쓴다.
// 바탕 위 4.5:1에 못 미치면 흰색(어두운 스킴)·검정(밝은 스킴) 쪽으로 끌어올린다. 세 단은 같은 스킴의 이웃 색(자홍·청록)으로 채운다.
export function deriveSchemeAccent(schemeColors, dark = true) {
  const bg = schemeColors?.background || (dark ? '#111113' : '#fafafa');
  const candidates = [schemeColors?.cursor, schemeColors?.blue, schemeColors?.magenta, schemeColors?.cyan].filter(c => parseHex(c));
  let line = candidates.find(c => chroma(c) >= 60) || candidates.sort((a, b) => chroma(b) - chroma(a))[0] || (dark ? '#b69cff' : '#6a4bd0');
  // 스킴 글자색 자체가 4.5:1에 못 미치는 스킴(solarized)도 있어 글자색이 아니라 흰색·검정 쪽으로 끌어올린다.
  const lift = contrastRatio('#ffffff', bg) >= contrastRatio('#000000', bg) ? '#ffffff' : '#000000';
  for (let step = 0; step < 20 && contrastRatio(line, bg) < 4.5; step++) line = mixHex(line, lift, 0.1);
  const second = parseHex(schemeColors?.magenta) ? mixHex(schemeColors.magenta, line, 0.35) : line;
  const third = parseHex(schemeColors?.cyan) ? mixHex(schemeColors.cyan, line, 0.35) : line;
  const ink = contrastRatio('#ffffff', line) >= contrastRatio('#111113', line) ? '#ffffff' : '#111113';
  return { '--accent-1': line, '--accent-2': second, '--accent-3': third, '--accent-ink': ink };
}
// Claude Code는 이 명령을 Git Bash나 cmd로 돌린다. 어느 쪽에서도 바뀌지 않게 $와 안쪽 큰따옴표를 쓰지 않는다.
export function claudeStatusLineSnippet() {
  return JSON.stringify({
    statusLine: {
      type: 'command',
      command: `powershell -NoProfile -Command "'[hermit:{0}] pane={1}' -f [Environment]::GetEnvironmentVariable('HERMIT_SCHEME'),[Environment]::GetEnvironmentVariable('HERMIT_PANE_ID')"`
    }
  }, null, 2);
}

const accentTokenNames = ['--accent-1', '--accent-2', '--accent-3', '--accent-ink'];

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let config;
  try { config = normalizeRicing(JSON.parse(localStorage.getItem(storageKey) ?? 'null')); }
  catch { config = { ...defaults }; }

  const listeners = new Set();

  function applyEmblem(id) {
    const slot = document.querySelector('#window-bar .window-emblem');
    if (slot) slot.innerHTML = emblemSvg(id);
  }

  function apply() {
    const root = document.documentElement;
    root.dataset.borderStyle = config.borderStyle;
    root.dataset.canvasTexture = config.canvasTexture;
    root.dataset.bgWatermark = config.bgWatermark;
    root.dataset.bgImageFit = config.bgImageFit;
    root.style.setProperty('--bg-image-opacity', (config.bgImageOpacity / 100).toFixed(2));
    root.style.setProperty('--bg-image-blur', config.bgImageBlur + 'px');
    root.dataset.chromeFont = config.chromeFont;
    root.dataset.uiDensity = config.uiDensity;
    root.dataset.statusbarStyle = config.statusbarStyle;
    root.dataset.contextBar = config.contextBar;
    root.dataset.motion = config.motion;
    root.dataset.windowMaterial = config.windowMaterial;
    root.style.setProperty('--pane-gap', config.paneGap + 'px');
    root.style.setProperty('--inactive-dim', (config.inactiveDim / 100).toFixed(2));
    root.style.setProperty('--terminal-opacity', (config.terminalOpacity / 100).toFixed(2));
    window.workbench?.setUiZoom?.(config.uiZoom / 100);

    const appTheme = root.dataset.theme === 'light' ? 'light' : 'dark';
    const termCfg = window.hermitTerminalConfig?.get?.();
    const scheme = resolveScheme(termCfg?.scheme ?? 'auto', appTheme);

    root.dataset.hermitDark = String(scheme.id === 'hermit-dark');
    // 실제로 스킴 색을 크롬에 입힐 때만 동기화 표시를 단다. hermit-dark처럼 건너뛰는 경우에 달면
    // tokens.css가 v4 면 토큰을 옛 styles.css 값으로 덮는다(--line-strong이 #5a5a60이 되는 등).
    const synced = shouldSyncChrome(config.surface, appTheme, scheme);
    root.dataset.syncChrome = String(synced);
    root.dataset.surface = config.surface;
    root.dataset.palette = config.palette;
    if (config.palette === 'scheme') {
      for (const [k, v] of Object.entries(deriveSchemeAccent(scheme.colors, scheme.dark))) root.style.setProperty(k, v);
    } else {
      for (const k of accentTokenNames) root.style.removeProperty(k);
    }
    if (synced) {
      const tokens = deriveChromeTokens(scheme.colors, scheme.dark);
      for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
      window.workbench?.windowChromeSet?.({
        background: tokens['--background'],
        titleBarColor: tokens['--card'],
        symbolColor: tokens['--muted-foreground'],
        height: headerHeight(config),
        material: config.windowMaterial
      }).catch?.(() => {});
    } else {
      for (const k of chromeTokenNames) root.style.removeProperty(k);
      // 창 단추 줄 색은 지금 면 세트의 면 토큰을 읽어 맞춘다(예전에는 차콜 값을 박아 두었다).
      const css = getComputedStyle(root);
      const pick = (name, fallback) => { const v = css.getPropertyValue(name).trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback; };
      window.workbench?.windowChromeSet?.({
        background: pick('--surface-canvas', appTheme === 'light' ? '#ffffff' : '#101112'),
        titleBarColor: pick('--surface-shell', appTheme === 'light' ? '#f5f5f7' : '#171819'),
        symbolColor: pick('--ink-secondary', appTheme === 'light' ? '#18181b' : '#babdc0'),
        height: headerHeight(config),
        material: config.windowMaterial
      }).catch?.(() => {});
    }

    if (window.hermitIconPack && typeof window.setPanelIconSvg === 'function') {
      window.hermitIconPack.setPack(config.iconPack, window.setPanelIconSvg);
    } else if (window.hermitIconPack) {
      window.hermitIconPack.setPack(config.iconPack);
    }
    applyEmblem(config.emblem);
    syncBackgroundImage(config);
    syncUserCss(config);
    // '소라' 프롬프트는 색 세트 강조색 두 단을 truecolor로 쓰고, CLI 브리지용 테마·스킴 정보를 함께 전달한다(새로 여는 터미널부터).
    const accentStops = ['--accent-1', '--accent-2'].map(name => getComputedStyle(root).getPropertyValue(name).trim());
    window.workbench?.setPromptTheme?.(config.promptTheme, accentStops,
      { appTheme, scheme: scheme.id, agentWheel: window.hermitTerminalConfig?.get?.()?.agentWheel }).catch?.(() => {});
  }

  let bgLoadSeq = 0;
  function syncBackgroundImage(cfg) {
    const root = document.documentElement;
    if (cfg.bgWatermark !== 'image' || !cfg.bgImagePath || !window.workbench?.readBackground) {
      root.style.removeProperty('--bg-image-url');
      return;
    }
    const seq = ++bgLoadSeq;
    window.workbench.readBackground(cfg.bgImagePath).then(res => {
      if (seq !== bgLoadSeq) return;
      if (res?.dataUrl && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(res.dataUrl)) {
        root.style.setProperty('--bg-image-url', `url("${res.dataUrl}")`);
      } else {
        root.style.removeProperty('--bg-image-url');
      }
    }).catch(() => { if (seq === bgLoadSeq) root.style.removeProperty('--bg-image-url'); });
  }

  let cssLoadSeq = 0;
  function applyUserCssText(rawText) {
    const existing = document.getElementById('hermit-user-css');
    const clean = sanitizeUserCss(rawText);
    if (!clean) {
      existing?.remove();
      return '';
    }
    const style = existing ?? document.createElement('style');
    style.id = 'hermit-user-css';
    style.textContent = clean;
    document.head.append(style);
    return clean;
  }
  function syncUserCss(cfg) {
    if (!cfg.customCssEnabled || !window.workbench?.readUserCss) {
      document.getElementById('hermit-user-css')?.remove();
      return;
    }
    const seq = ++cssLoadSeq;
    window.workbench.readUserCss().then(res => {
      if (seq !== cssLoadSeq) return;
      if (res?.safeMode) {
        document.getElementById('hermit-user-css')?.remove();
        return;
      }
      applyUserCssText(res?.text ?? '');
    }).catch(() => { if (seq === cssLoadSeq) document.getElementById('hermit-user-css')?.remove(); });
  }

  function preview(patch) {
    config = normalizeRicing({ ...config, ...patch });
    apply();
    return config;
  }

  function update(patch) {
    // 패널 머리를 직접 바꾸면 고른 것으로 친다(기본값이 바뀌어도 그대로 둔다).
    if (patch && Object.hasOwn(patch, 'contextBar') && !Object.hasOwn(patch, 'contextBarSet')) patch = { ...patch, contextBarSet: true };
    // 예전 이름(syncChrome)으로 부르면 면 세트로 옮긴다.
    if (patch && Object.hasOwn(patch, 'syncChrome') && !Object.hasOwn(patch, 'surface')) patch = { ...patch, surface: patch.syncChrome ? 'scheme' : 'charcoal' };
    config = normalizeRicing({ ...config, ...patch });
    localStorage.setItem(storageKey, JSON.stringify(config));
    apply();
    for (const listener of listeners) listener(config);
    document.dispatchEvent(new CustomEvent('hermit-ricing-change', { detail: config }));
    return config;
  }

  function reset() {
    return update({ ...defaults });
  }

  document.addEventListener('hermit-theme-change', () => apply());
  document.addEventListener('hermit-ui-change', () => apply());
  document.addEventListener('hermit-terminal-config-change', () => apply());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => apply(), { once: true });
  else apply();

  window.hermitRicing = {
    storageKey,
    defaults,
    borderStyles,
    canvasTextures,
    bgWatermarks,
    bgImageFits,
    USER_CSS_MAX_BYTES,
    sanitizeUserCss,
    applyUserCssText,
    chromeFonts,
    uiZooms,
    uiDensities,
    windowMaterials,
    statusbarStyles,
    recapBars,
    palettes,
    paletteLabels,
    surfaces,
    surfaceLabels,
    contextBars,
    motions,
    promptThemes,
    bannerPresets,
    paneGaps,
    headerHeights,
    headerHeight: () => headerHeight(config),
    get: () => ({ ...config }),
    // 꾸미기 화면의 '스킴 따르기' 카드 미리보기용: 지금 터미널 스킴에서 뽑은 강조색.
    schemeAccent: () => {
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const scheme = resolveScheme(window.hermitTerminalConfig?.get?.()?.scheme ?? 'auto', theme);
      return deriveSchemeAccent(scheme.colors, scheme.dark);
    },
    update,
    preview,
    reset,
    apply,
    deriveChromeTokens,
    claudeStatusLineSnippet,
    onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); }
  };
}
