// 터미널 라이싱·꾸미기 엔진(hermit-ricing-v1):
// 스킴↔앱 크롬 동기화, 아이콘 팩, 엠블럼, 패인 간격, 테두리 스타일, 비활성 디밍, 창 재질(Mica/Acrylic),
// 터미널 투명도, 상태줄 스킨, 내장 PowerShell 프롬프트 테마, 시작 화면 ASCII 배너를 한곳에서 관리한다.
// 순수 로직(normalizeRicing, deriveChromeTokens)은 DOM 없이 node --test로 검증한다.
import { resolveScheme } from './terminal-schemes.mjs';
import { normalizeIconPack } from './icon-pack.mjs';
import { emblemIds, emblemSvg } from './emblems.mjs';

export const storageKey = 'hermit-ricing-v1';

export const borderStyles = ['line', 'box', 'rounded', 'glow'];
export const chromeFonts = ['sans', 'mono'];
export const uiZooms = [85, 90, 95, 100, 105, 110, 125];
export const uiDensities = ['compact', 'normal', 'relaxed'];
export const windowMaterials = ['none', 'mica', 'acrylic'];
export const statusbarStyles = ['pipe', 'powerline', 'bracket', 'capsule'];
export const promptThemes = ['hermit', 'powerline', 'compact', 'profile'];
export const bannerPresets = ['crab', 'hermit-block', 'minimal', 'custom'];
export const paneGaps = [0, 4, 8];

export const defaults = Object.freeze({
  syncChrome: true,
  iconPack: 'sharp-svg',
  chromeFont: 'sans',
  uiZoom: 100,
  uiDensity: 'normal',
  emblem: 'pixel-crab',
  paneGap: 4,
  borderStyle: 'line',
  inactiveDim: 8,
  windowMaterial: 'none',
  terminalOpacity: 100,
  statusbarStyle: 'pipe',
  promptTheme: 'hermit',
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
    syncChrome: typeof input.syncChrome === 'boolean' ? input.syncChrome : defaults.syncChrome,
    iconPack: normalizeIconPack(input.iconPack ?? defaults.iconPack),
    chromeFont: chromeFonts.includes(input.chromeFont) ? input.chromeFont : defaults.chromeFont,
    uiZoom: uiZooms.includes(zoom) ? zoom : defaults.uiZoom,
    uiDensity: uiDensities.includes(input.uiDensity) ? input.uiDensity : defaults.uiDensity,
    emblem: emblemIds.includes(input.emblem) ? input.emblem : defaults.emblem,
    paneGap: paneGaps.includes(gap) ? gap : defaults.paneGap,
    borderStyle: borderStyles.includes(input.borderStyle) ? input.borderStyle : defaults.borderStyle,
    inactiveDim: Number.isFinite(dim) ? Math.max(0, Math.min(25, Math.round(dim))) : defaults.inactiveDim,
    windowMaterial: windowMaterials.includes(input.windowMaterial) ? input.windowMaterial : defaults.windowMaterial,
    terminalOpacity: Number.isFinite(opacity) ? Math.max(80, Math.min(100, Math.round(opacity))) : defaults.terminalOpacity,
    statusbarStyle: statusbarStyles.includes(input.statusbarStyle) ? input.statusbarStyle : defaults.statusbarStyle,
    promptTheme: promptThemes.includes(input.promptTheme) ? input.promptTheme : defaults.promptTheme,
    bannerPreset: bannerPresets.includes(input.bannerPreset) ? input.bannerPreset : defaults.bannerPreset,
    customBanner: typeof input.customBanner === 'string' ? input.customBanner.slice(0, 1200) : ''
  };
}

// 터미널 스킴 색상으로부터 앱 크롬(사이드바·상단바·패인 경계·상태줄·포커스 강조) CSS 변수를 자동 파생한다.
export function deriveChromeTokens(schemeColors, dark = true) {
  const bg = schemeColors?.background || (dark ? '#111113' : '#fafafa');
  const fg = schemeColors?.foreground || (dark ? '#ececef' : '#171717');
  const accentHue = schemeColors?.cursor || schemeColors?.blue || (dark ? '#d4d4d8' : '#0451a5');
  const floor = dark ? '#000000' : '#ffffff';
  const sidebar = mixHex(bg, floor, dark ? 0.24 : 0.03);
  const card = mixHex(bg, floor, dark ? 0.14 : 0.05);
  const canvas = dark ? bg : (bg.toLowerCase() === '#fafafa' ? '#ffffff' : bg);
  const popover = mixHex(bg, fg, dark ? 0.06 : 0.03);
  const secondary = mixHex(bg, fg, dark ? 0.08 : 0.07);
  const accent = mixHex(bg, fg, dark ? 0.13 : 0.11);
  const mutedFg = mixHex(fg, bg, 0.38);
  const faintFg = mixHex(fg, bg, 0.56);
  const border = mixHex(bg, fg, dark ? 0.10 : 0.13);
  const borderStrong = mixHex(bg, fg, dark ? 0.18 : 0.22);
  // 순수 다크·스킴 조화 활성 강조: 과한 색조 없이 포커스만 선명하게 구분한다.
  const activeBorder = mixHex(accentHue, borderStrong, dark ? 0.28 : 0.12);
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
    '--pane-border-active': activeBorder,
    '--terminal': bg,
    '--text': fg,
    '--terminal-selection': schemeColors?.selectionBackground || accent
  };
}

const chromeTokenNames = Object.keys(deriveChromeTokens({}, true));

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
    root.dataset.chromeFont = config.chromeFont;
    root.dataset.uiDensity = config.uiDensity;
    root.dataset.statusbarStyle = config.statusbarStyle;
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
    const synced = config.syncChrome && !(appTheme === 'dark' && scheme.id === 'hermit-dark');
    root.dataset.syncChrome = String(synced);
    if (synced) {
      const tokens = deriveChromeTokens(scheme.colors, scheme.dark);
      for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
      window.workbench?.windowChromeSet?.({
        background: tokens['--background'],
        titleBarColor: tokens['--card'],
        symbolColor: tokens['--muted-foreground'],
        material: config.windowMaterial
      }).catch?.(() => {});
    } else {
      for (const k of chromeTokenNames) root.style.removeProperty(k);
      window.workbench?.windowChromeSet?.({
        background: appTheme === 'light' ? '#ffffff' : '#0e0e10',
        titleBarColor: appTheme === 'light' ? '#f5f5f7' : '#141416',
        symbolColor: appTheme === 'light' ? '#18181b' : '#a1a1aa',
        height: 44,
        material: config.windowMaterial
      }).catch?.(() => {});
    }

    if (window.hermitIconPack && typeof window.setPanelIconSvg === 'function') {
      window.hermitIconPack.setPack(config.iconPack, window.setPanelIconSvg);
    } else if (window.hermitIconPack) {
      window.hermitIconPack.setPack(config.iconPack);
    }
    applyEmblem(config.emblem);
    window.workbench?.setPromptTheme?.(config.promptTheme).catch?.(() => {});
  }

  function update(patch) {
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
  document.addEventListener('hermit-terminal-config-change', () => apply());
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => apply(), { once: true });
  else apply();

  window.hermitRicing = {
    storageKey,
    defaults,
    borderStyles,
    chromeFonts,
    uiZooms,
    uiDensities,
    windowMaterials,
    statusbarStyles,
    promptThemes,
    bannerPresets,
    paneGaps,
    get: () => ({ ...config }),
    update,
    reset,
    apply,
    deriveChromeTokens,
    onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); }
  };
}
