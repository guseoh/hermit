// 터미널 설정(hermit-terminal-config-v1)과 터미널 상호작용.
//  - 설정: 컬러 스킴(앱 테마 따라가기 또는 프리셋) + 색 덮어쓰기, 글꼴(한글 폴백 따로)·크기·줄 간격·자간·굵기,
//    커서 모양·깜빡임, 안쪽 여백, 스크롤백, WebGL, Unicode 11, 복사·붙여넣기·오른쪽 단추 동작, 벨, 링크 열기 조건.
//    바꾸면 열린 모든 터미널에 바로 반영하고 상태 파일에 남긴다(window.hermitTerminalConfig).
//  - 상호작용(window.hermitTerminalFeatures.attach): 터미널 안 찾기(Ctrl+F·Ctrl+Shift+F), URL·file:줄 링크,
//    스마트 Ctrl+C/Ctrl+V, Ctrl+=/-/0·Ctrl+휠 글자 크기, 선택 시 복사, 오른쪽 단추 메뉴·붙여넣기, 벨.
// 위쪽의 export 함수는 DOM 없이 node --test로 검사한다.
import { tune } from './xterm-tuning.mjs';
import { schemeTheme, colorKeys, colorPattern, builtinSchemeIds, normalizeCustomSchemes, setCustomSchemes } from './terminal-schemes.mjs';
import { pasteQuestion } from './paste-guard.mjs';
import { wheelAction, wheelLines, altPageSequence } from './terminal-scroll.mjs';

export const configKey = 'hermit-terminal-config-v1';
export const paddings = { compact: '4px 4px 2px 6px', normal: '8px 6px 4px 10px', relaxed: '14px 12px 8px 16px' };
// 세로 스크롤바 폭(px). xterm 6은 overviewRuler.width를 스크롤바 폭으로 쓴다(없으면 14). 얇게는 마우스를 올리면 CSS로 넓힌다.
export const scrollbarWidths = { thin: 6, normal: 14 };
export const limits = { fontSize: [10, 28], lineHeight: [1, 1.8], letterSpacing: [-1, 3], scrollback: [5000, 100000] };
export const defaults = Object.freeze({
  scheme: 'auto', overrides: {},
  // lineHeight 1.1: 한글이 위아래로 빽빽하지 않게(꾸미기 분석 PR 4). 1.0은 영문 Meslo에만 맞았다.
  fontFamily: '', fallbackFamily: '', fontSize: 14, lineHeight: 1.1, letterSpacing: 0, fontWeight: 'normal', fontWeightBold: 'bold',
  cursorStyle: 'block', cursorBlink: true, cursorInactiveStyle: 'outline',
  // webgl: 기본은 끔(일반 렌더러). 3차 분석 실측에서 보통 TUI는 두 렌더러가 같고, 색이 많은 전체 화면 다시 그리기는
  // WebGL이 약 50% 느렸다(글리프 아틀라스). rendererPolicy 2: 이 기본값을 정한 뒤의 설정이라는 표시(아래 normalizeConfig).
  // directAgent: 에이전트를 PowerShell 없이 띄운다. directPolicy 2: 기본을 켠 뒤의 설정이라는 표시(아래 normalizeConfig).
  padding: 'normal', scrollback: 10000, webgl: false, rendererPolicy: 2, unicode11: true, skipPowerShellProfile: false, directAgent: true, directPolicy: 2,
  copyOnSelect: false, rightClick: 'menu', smartCopy: true, ctrlVPaste: true, multilinePasteAsk: true, bell: 'visual', linkModifier: true,
  // altScrollArrows: 대체 화면(전체 화면 TUI)에서 마우스를 쓰지 않는 앱이면 휠을 위·아래 화살표로 보낸다(xterm 기본).
  // agentWheel: 새 터미널의 Claude·Codex 휠. hermit은 칸마다 약 3줄로 맞추고, cli는 각 CLI 설정을 그대로 둔다(prompt.ps1 WorkbenchHookArgs).
  // keepScrollback: 앱이 보낸 스크롤백 지우기(CSI 3 J)를 무시한다(실험). 계획 03.3 S3·S4.
  altScrollArrows: true, agentWheel: 'hermit', keepScrollback: false, autoCompactSplit: false,
  scrollbar: 'thin',
  // contrastBoost: 흐린 글자(90m 회색 등)를 바탕 위 4.5:1까지 끌어올린다(xterm minimumContrastRatio, VS Code 터미널 기본과 같다).
  // accentCursor: 커서 색을 꾸미기 색 세트의 강조색으로(스킴 커서 대신). 커서 색을 직접 덮어쓰면 그것이 먼저다.
  // inlineImages: @xterm/addon-image로 Sixel·iTerm2(OSC 1337) 인라인 이미지를 표시한다(미설치 시 자동 폴백).
  contrastBoost: true, accentCursor: true, inlineImages: true
});
const choices = {
  cursorStyle: ['block', 'underline', 'bar'],
  cursorInactiveStyle: ['outline', 'block', 'bar', 'underline', 'none'],
  padding: Object.keys(paddings),
  rightClick: ['menu', 'paste'],
  bell: ['off', 'visual', 'notify'],
  fontWeight: ['normal', 'bold', '300', '400', '500', '600', '700'],
  fontWeightBold: ['normal', 'bold', '500', '600', '700', '800'],
  scrollbar: Object.keys(scrollbarWidths),
  agentWheel: ['hermit', 'cli']
};

const clamp = (value, [min, max], fallback, step) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const bounded = Math.min(max, Math.max(min, number));
  return step ? Math.round(bounded / step) * step : bounded;
};

// 글꼴 이름은 CSS font-family 목록 그대로 쓰므로, 이름에 쓰는 글자(문자·숫자·공백·쉼표·따옴표·-·.)만 받는다.
export function cleanFontList(value) {
  const text = String(value ?? '').trim().slice(0, 200);
  return /^[\p{L}\p{N} ,'"._-]*$/u.test(text) ? text : '';
}

// 저장된 값을 믿지 않고 하나씩 확인한다. 모르는 키는 버리고, 범위 밖 숫자는 가장자리로, 잘못된 선택지는 기본값으로.
export function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const config = { ...defaults, overrides: {} };
  // 사용자 스킴(C7, Windows Terminal에서 가져온 스킴)은 설정 안에 함께 저장한다. 초기화(reset)해도 남는다.
  config.customSchemes = normalizeCustomSchemes(input.customSchemes);
  config.scheme = input.scheme === 'auto' || builtinSchemeIds.includes(input.scheme) || Object.hasOwn(config.customSchemes, input.scheme) ? input.scheme : defaults.scheme;
  for (const key of colorKeys) {
    const value = input.overrides?.[key];
    if (typeof value === 'string' && colorPattern.test(value)) config.overrides[key] = value.toLowerCase();
  }
  config.fontFamily = cleanFontList(input.fontFamily);
  config.fallbackFamily = cleanFontList(input.fallbackFamily);
  config.fontSize = clamp(input.fontSize, limits.fontSize, defaults.fontSize, 1);
  // Preserve the two preset values between the existing 0.05 increments.
  config.lineHeight = [1.12, 1.18].includes(Number(input.lineHeight)) ? Number(input.lineHeight)
    : clamp(input.lineHeight, limits.lineHeight, defaults.lineHeight, 0.05);
  config.letterSpacing = clamp(input.letterSpacing, limits.letterSpacing, defaults.letterSpacing, 0.5);
  config.scrollback = clamp(input.scrollback, limits.scrollback, defaults.scrollback, 1000);
  for (const [key, list] of Object.entries(choices)) config[key] = list.includes(String(input[key])) ? String(input[key]) : defaults[key];
  for (const key of ['cursorBlink', 'unicode11', 'skipPowerShellProfile', 'copyOnSelect', 'smartCopy', 'ctrlVPaste', 'multilinePasteAsk', 'linkModifier', 'altScrollArrows', 'keepScrollback', 'autoCompactSplit', 'contrastBoost', 'accentCursor', 'inlineImages']) {
    config[key] = typeof input[key] === 'boolean' ? input[key] : defaults[key];
  }
  // 예전 설정의 webgl: true는 그때 기본값이 저장된 것이라 새 기본값(끔)으로 한 번 옮긴다. 그 뒤 사용자가 고른 값은 그대로 둔다.
  config.webgl = input.rendererPolicy === 2 && typeof input.webgl === 'boolean' ? input.webgl : defaults.webgl;
  config.rendererPolicy = 2;
  // 실험이던 때의 directAgent: false도 그때 기본값이 저장된 것이라 한 번 켠다. 그 뒤 사용자가 끈 것은 그대로 둔다.
  config.directAgent = input.directPolicy === 2 && typeof input.directAgent === 'boolean' ? input.directAgent : defaults.directAgent;
  config.directPolicy = 2;
  // 소수 계산 찌꺼기(1.1500000000000001)를 없앤다.
  config.lineHeight = Number(config.lineHeight.toFixed(2));
  return config;
}

// 글꼴 목록: 사용자가 고른 글꼴 → 앱 기본 터미널 글꼴 → 한글 폴백 → monospace. 같은 이름은 한 번만.
// 영문 글꼴(Cascadia·Meslo 등)에는 한글이 없어서, 한글 글자만 뒤의 폴백 글꼴로 그려진다.
export const koreanFallback = "'D2Coding', 'Sarasa Mono K', 'NanumGothicCoding'";
const genericFamilies = new Set(['monospace', 'ui-monospace', 'sans-serif', 'serif']);
export function fontStack(config, baseFont = "'Cascadia Mono', Consolas, monospace") {
  const split = list => String(list ?? '').split(',').map(name => name.trim()).filter(Boolean);
  const base = split(baseFont);
  const named = base.filter(name => !genericFamilies.has(name.replace(/['"]/g, '').toLowerCase()));
  const generic = base.filter(name => !named.includes(name));
  const parts = [...split(config.fontFamily), ...named, ...split(config.fallbackFamily || koreanFallback), ...(generic.length ? generic : ['monospace'])];
  const seen = new Set();
  return parts.filter(name => { const key = name.replace(/['"]/g, '').toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).join(', ');
}

// 패인별 독립 글자 크기(fontSizeOverride)와 다중 분할 시 자동 축소(autoCompactSplit)를 반영한 실효 글자 크기.
export function effectiveFontSize(config, { override, splitCount = 1 } = {}) {
  if (Number.isFinite(override)) return clamp(override, limits.fontSize, config.fontSize, 1);
  if (config.autoCompactSplit && splitCount >= 2) return Math.max(limits.fontSize[0], config.fontSize - 1);
  return config.fontSize;
}

// xterm Terminal 옵션. scheme은 프로필이 정한 스킴(있으면)이 설정보다 앞선다.
// backgroundAlpha(꾸미기의 터미널 불투명도, 0.8~1): 1보다 작으면 바탕색에만 알파를 넣는다. 예전에는 CSS opacity로
// 화면 전체를 흐려 글자까지 옅어졌다. xterm은 allowTransparency가 켜져야 알파 바탕을 그린다.
// accentColor(꾸미기 색 세트의 --accent-1): accentCursor가 켜져 있고 커서 색을 직접 덮어쓰지 않았으면 커서에 쓴다.
export function terminalOptions(config, { appTheme = 'dark', baseFont, scheme, fontSizeOverride, splitCount = 1, backgroundAlpha = 1, accentColor } = {}) {
  const theme = withScrollbarColors(schemeTheme(scheme ?? config.scheme, appTheme, scheme ? {} : config.overrides));
  if (config.accentCursor && colorPattern.test(String(accentColor ?? '')) && !config.overrides?.cursor) {
    theme.cursor = accentColor.toLowerCase();
    theme.cursorAccent = theme.background;
  }
  const alpha = Number.isFinite(backgroundAlpha) ? Math.max(0, Math.min(1, backgroundAlpha)) : 1;
  const translucent = alpha < 1 && Boolean(withAlpha(theme.background, alpha));
  if (translucent) theme.background = withAlpha(theme.background, alpha);
  return {
    fontFamily: fontStack(config, baseFont),
    fontSize: effectiveFontSize(config, { override: fontSizeOverride, splitCount }),
    lineHeight: config.lineHeight,
    letterSpacing: config.letterSpacing,
    fontWeight: config.fontWeight,
    fontWeightBold: config.fontWeightBold,
    cursorStyle: config.cursorStyle,
    cursorBlink: config.cursorBlink,
    cursorInactiveStyle: config.cursorInactiveStyle,
    scrollback: config.scrollback,
    overviewRuler: { width: scrollbarWidths[config.scrollbar] ?? scrollbarWidths.thin },
    allowTransparency: translucent,
    minimumContrastRatio: config.contrastBoost ? 4.5 : 1,
    theme
  };
}

// Shift+Enter로 보낼 입력. xterm은 Shift+Enter도 Enter와 똑같이 \r로 보내서 에이전트 CLI가 바로 제출했다.
// ConPTY는 받은 입력을 콘솔 키 이벤트로 바꾸는데(직접 확인):
//   ESC CR → Alt+Enter: Claude Code·Codex 같은 TUI는 줄바꿈으로 받는다(Claude Code /terminal-setup이 쓰는 값).
//   win32-input-mode(ConPTY가 시작할 때 ?9001h로 요청하는 형식) → 진짜 Shift+Enter: PSReadLine은 AddLine(줄 추가).
//     Node로 도는 Claude Code는 Shift를 잃고 Enter로 받아 제출하므로 PowerShell 프롬프트에서만 쓴다.
// 앱 단축키를 가로채지 않고 키를 터미널 앱에 그대로 넘길 터미널인지(단일 정의: keybindings.js도 이것을 쓴다).
//  - 에이전트 CLI가 도는 중: 앱이 띄운 에이전트이거나, PowerShell에서 직접 친 claude·codex·agy(prompt.ps1이 started를 알린다).
//  - 셸 통합이 없는 셸(WSL·cmd·Git Bash·사용자 프로필): Ctrl+F·Ctrl+T 같은 키를 그 셸이 쓴다.
//  - PowerShell(shell·pwsh)이 프롬프트에 있을 때, 또는 에이전트가 끝나 돌아왔거나(returned) 실행 파일이 없을 때(missing)는 아니다.
export function isAgentTerminal(pane) {
  if (!pane) return false;
  if (pane.agentState === 'started') return true;
  if (pane.agentState === 'returned' || pane.agentState === 'missing') return false;
  return pane.launcher !== 'shell' && pane.launcher !== 'pwsh';
}

// 지금 돌고 있는 에이전트 이름(claude·codex·agy). 직접 친 에이전트는 started와 함께 온 이름, 아니면 실행기.
export function runningAgent(pane) {
  if (!pane || pane.agentState === 'returned' || pane.agentState === 'missing') return null;
  if (pane.agentState === 'started' && pane.agentName) return pane.agentName;
  return globalThis.hermitAgents.isAgent(pane.launcher) ? pane.launcher : null;
}

export const shiftEnterTui = '\x1b\r';
export const shiftEnterShell = '\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_';
export function shiftEnterSequence(pane) {
  return pane?.atPrompt && pane.agentState !== 'started' ? shiftEnterShell : shiftEnterTui;
}

// '#rgb'·'#rrggbb'·'rgb(…)'에 투명도를 준다. 모르는 형식이면 null(xterm 기본값을 쓴다).
export function withAlpha(color, alpha) {
  const value = String(color ?? '').trim();
  let rgb = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map(ch => ch + ch).join('') : hex[1];
    rgb = [0, 2, 4].map(index => parseInt(digits.slice(index, index + 2), 16));
  } else {
    const fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value);
    if (fn) rgb = fn.slice(1, 4).map(Number);
  }
  return rgb ? `rgba(${rgb.join(', ')}, ${alpha})` : null;
}

// 스크롤바 막대: xterm 기본(글자색 20%)은 어두운 배경에서 거의 보이지 않아 대비를 상향한다(0.42 / 호버 0.68 / 활성 0.78). 스킴이 정했으면 그대로.
function withScrollbarColors(theme) {
  const next = { ...theme };
  for (const [key, alpha] of [['scrollbarSliderBackground', 0.42], ['scrollbarSliderHoverBackground', 0.68], ['scrollbarSliderActiveBackground', 0.78]]) {
    if (next[key]) continue;
    const color = withAlpha(next.foreground, alpha);
    if (color) next[key] = color;
  }
  // overviewRuler를 켜면 스크롤바 자리에 눈금 캔버스가 생기고, 왼쪽에 테두리 1px(기본은 글자색)를 그린다.
  // xterm은 'transparent'를 색으로 읽지 못해 글자색으로 되돌리므로, 배경색으로 칠해 보이지 않게 한다.
  if (next.background) next.overviewRulerBorder ??= next.background;
  return next;
}

export function zoomedSize(size, step) {
  if (step === 0) return defaults.fontSize;
  return clamp(size + step, limits.fontSize, defaults.fontSize, 1);
}

// 터미널 한 줄에서 "경로:줄(:칸)" 또는 "경로(줄,칸)"을 찾는다. 줄 번호가 있는 것만 링크로 본다(아무 단어나 링크가 되지 않게).
// 주소(http://…)는 웹 링크 애드온이 맡으므로 건너뛴다.
export function findFileLinks(text) {
  const pattern = /(?<![\w/\\.:-])((?:[A-Za-z]:[\\/]|\.{1,2}[\\/])?(?:[\w.@-]+[\\/])*[\w.@-]*[\w-]\.[A-Za-z0-9]{1,8})(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))/g;
  const links = [];
  for (const match of String(text ?? '').matchAll(pattern)) {
    const before = text.slice(Math.max(0, match.index - 8), match.index);
    if (/[a-z]+:\/\/\S*$/i.test(before) || /^\w+:\/\//.test(match[0])) continue;
    const line = Number(match[2] ?? match[4]);
    const column = Number(match[3] ?? match[5] ?? 1);
    if (!line) continue;
    links.push({ start: match.index, end: match.index + match[0].length, path: match[1], line, column });
  }
  return links;
}

// 링크 경로를 터미널 폴더 기준 상대 경로로. 폴더 밖의 절대 경로는 null.
export function relativeTo(root, target) {
  const normalize = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '');
  const base = normalize(root);
  const value = normalize(target);
  if (/^[A-Za-z]:\\/.test(value)) {
    if (!value.toLowerCase().startsWith(base.toLowerCase() + '\\')) return null;
    return value.slice(base.length + 1).replace(/\\/g, '/');
  }
  const parts = [];
  for (const part of value.split('\\')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(part);
  }
  return parts.join('/');
}

// T12: 클릭 1회 = 외부 실행 1회. 같은 사건(OSC 8 링크와 주소 인식 애드온이 함께 잡는 경우)은 한 번만,
// 같은 주소를 짧은 사이에 다시 누르면(더블클릭·연타) 무시하고, 확인 창·실행이 진행 중인 주소도 다시 열지 않는다.
// 브라우저를 열지 못하면 오류 대신 복구 동작(다시 시도·주소 복사)을 준다.
export const repeatWindowMs = 800;
export function createWebActivator({modifier, toast, report, open, confirm, preview, copy, now = () => Date.now()}) {
  const opened = new WeakSet();
  const recent = new Map();
  const pending = new Set();
  const launch = async url => {
    try { await open(url); }
    catch (error) {
      const message = String(error?.message ?? error ?? '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      toast('브라우저를 열지 못했습니다 · ' + url.host + (message ? ' · ' + message : ''), { kind: 'error', timeout: 10000,
        eventKey: 'link-open-failed:' + url.href,
        action: { label: '다시 시도', run: () => launch(url) },
        actions: [{ label: '다시 시도', run: () => launch(url) }, { label: '주소 복사', run: () => copy?.(url.href) }] });
    }
  };
  return async function activateWeb(pane, event, uri, label = '') {
    if (opened.has(event)) return;
    opened.add(event);
    if (modifier() && !event.ctrlKey) {
      toast('Ctrl을 누른 채 클릭하면 링크를 엽니다.', {kind:'info', timeout:1600});
      return;
    }
    let url;
    try {
      url = new URL(uri);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('열 수 없는 링크입니다.');
    } catch (error) { report(error); return; }
    const at = now();
    if (pending.has(url.href) || at - (recent.get(url.href) ?? -Infinity) < repeatWindowMs) return;
    recent.set(url.href, at);
    pending.add(url.href);
    try {
      if (/^https?:\/\//i.test(label) && new URL(label).host !== url.host) {
        const ok = await confirm({title:'표시 주소와 목적지가 다릅니다', target:url.href, result:'기본 브라우저에서 엽니다.', confirmLabel:'열기'});
        if (ok !== true) return;
      }
      if (event.ctrlKey && event.shiftKey && ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && preview()) {
        preview()(pane, url.href, 'right');
      } else await launch(url);
    } catch (error) { report(error); }
    finally { pending.delete(url.href); recent.set(url.href, now()); }
  };
}

const STREAM_QUIET_MS = 600;

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const listeners = new Set();
  let config;
  try { config = normalizeConfig(JSON.parse(localStorage.getItem(configKey) ?? 'null')); }
  catch { config = normalizeConfig(null); }
  setCustomSchemes(config.customSchemes);

  const appTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const baseFont = () => getComputedStyle(document.documentElement).getPropertyValue('--terminal-font').trim() || undefined;
  const paneScheme = pane => window.hermitProfiles?.resolve(pane?.tab?.profileId)?.scheme || undefined;
  const allPanes = () => typeof panes === 'undefined' ? [] : [...panes.values()];

  function options(pane) {
    const splitCount = typeof leaves === 'function' ? leaves().length : 1;
    return terminalOptions(config, {
      appTheme: appTheme(),
      baseFont: baseFont(),
      scheme: paneScheme(pane),
      fontSizeOverride: pane?.fontSizeOverride,
      splitCount,
      backgroundAlpha: (window.hermitRicing?.get?.().terminalOpacity ?? 100) / 100,
      accentColor: getComputedStyle(document.documentElement).getPropertyValue('--accent-1').trim()
    });
  }

  function applyToPane(pane) {
    if (!pane?.terminal) return;
    const next = options(pane);
    for (const [key, value] of Object.entries(next)) {
      if (JSON.stringify(pane.terminal.options[key]) !== JSON.stringify(value)) pane.terminal.options[key] = value;
    }
    pane.host.style.padding = paddings[config.padding];
    pane.section.dataset.scrollbar = config.scrollbar;
    pane.section.style.background = next.theme.background;
    // 여백(padding) 자리인 .pane-screen도 같은 색으로. 예전에는 이 칸만 패널 면 색이라 터미널 둘레에 한 단 다른 테가 보였다(꾸미기 2차 분석).
    pane.host.style.background = next.theme.background;
    // 여백 이음새: 터미널 둘레(탭 영역)도 xterm 바탕과 같은 색으로. 예전에는 패널 면(#0e0e10)과 xterm 바탕(#101011)이 한 단 달랐다.
    const holder = pane.section.closest('.terminal-tab');
    if (holder) holder.style.background = next.theme.background;
    if (config.unicode11 && pane.unicode11 && pane.terminal.unicode.activeVersion !== '11') pane.terminal.unicode.activeVersion = '11';
    if (!config.unicode11 && pane.terminal.unicode.activeVersion === '11') pane.terminal.unicode.activeVersion = '6';
    if (config.webgl && pane.renderer !== 'webgl') window.hermitTerminalRenderer?.attach(pane);
    if (!config.webgl && pane.renderer === 'webgl') window.hermitTerminalRenderer?.detach(pane, '설정에서 끔');
  }

  function applyAll() {
    if (config.webgl) window.hermitTerminalRenderer?.load?.();
    for (const pane of allPanes()) applyToPane(pane);
    if (typeof scheduleFit === 'function') scheduleFit();
    for (const listener of listeners) listener(config);
  }

  // 꾸미기의 터미널 불투명도·색 세트가 바뀌면 바탕 알파와 커서 색을 다시 넣는다.
  let lastRicing = null;
  document.addEventListener('hermit-ricing-change', event => {
    const key = JSON.stringify([event.detail?.terminalOpacity, event.detail?.palette, getComputedStyle(document.documentElement).getPropertyValue('--accent-1').trim()]);
    if (key === lastRicing) return;
    lastRicing = key;
    for (const pane of allPanes()) applyToPane(pane);
  });
  // 앱에 넣은 글꼴(D2Coding·Symbols Nerd Font Mono)은 웹 글꼴이라 늦게 올 수 있다. 다 오면 글자 칸을 다시 잰다.
  Promise.all([
    document.fonts?.load?.("14px 'D2Coding'", '가'),
    document.fonts?.load?.("14px 'Symbols Nerd Font Mono'", '\ue0a0')
  ]).catch(() => {}).then(() => {
    for (const pane of allPanes()) {
      if (!pane.terminal) continue;
      const family = pane.terminal.options.fontFamily;
      pane.terminal.options.fontFamily = family + ' ';
      pane.terminal.options.fontFamily = family;
    }
    if (typeof scheduleFit === 'function') scheduleFit();
  });

  function update(patch) {
    config = normalizeConfig({ ...config, ...patch, overrides: { ...config.overrides, ...(patch?.overrides ?? {}) } });
    if (patch?.overrides === null) config.overrides = {};
    return commit();
  }

  // 통째로 바꾼다(테마 가져오기·되돌리기). update와 달리 덮어쓴 색을 합치지 않는다.
  function replace(next) {
    config = normalizeConfig(next);
    return commit();
  }

  // Ctrl+K 프리셋 라이브 프리뷰용: localStorage를 건드리지 않고 현재 열린 터미널에만 임시 적용한다.
  function preview(next) {
    config = normalizeConfig(next);
    setCustomSchemes(config.customSchemes);
    applyAll();
    return config;
  }

  function commit() {
    setCustomSchemes(config.customSchemes);
    localStorage.setItem(configKey, JSON.stringify(config));
    applyAll();
    document.dispatchEvent(new CustomEvent('hermit-terminal-config-change', { detail: config }));
    return config;
  }

  const zoom = step => {
    update({ fontSize: zoomedSize(config.fontSize, step) });
    toast('터미널 글자 크기 ' + config.fontSize + 'px', { kind: 'info', timeout: 1200 });
  };

  function zoomPane(pane, step) {
    const target = pane ?? (typeof currentPane === 'function' ? currentPane() : null);
    if (!target) return;
    if (step === 0) {
      delete target.fontSizeOverride;
      applyToPane(target);
      if (typeof scheduleFit === 'function') scheduleFit();
      document.dispatchEvent(new CustomEvent('hermit-terminal-config-change', { detail: config }));
      toast('이 패인 글자 크기: 전역(' + config.fontSize + 'px)', { kind: 'info', timeout: 1200 });
      return;
    }
    const splitCount = typeof leaves === 'function' ? leaves().length : 1;
    const base = effectiveFontSize(config, { override: target.fontSizeOverride, splitCount });
    target.fontSizeOverride = zoomedSize(base, step);
    applyToPane(target);
    if (typeof scheduleFit === 'function') scheduleFit();
    document.dispatchEvent(new CustomEvent('hermit-terminal-config-change', { detail: config }));
    toast('이 패인 글자 크기 ' + target.fontSizeOverride + 'px', { kind: 'info', timeout: 1200 });
  }

  window.hermitTerminalConfig = {
    get: () => config,
    update,
    replace,
    preview,
    reset: () => update({ ...defaults, overrides: null }),
    options,
    effectiveFontSize,
    applyToPane,
    applyAll,
    onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    zoomIn: () => zoom(1),
    zoomOut: () => zoom(-1),
    zoomReset: () => zoom(0),
    zoomPane,
    isAgentTerminal,
    runningAgent
  };
  document.addEventListener('hermit-theme-change', applyAll);

  // ── 터미널 상호작용 ────────────────────────────────────────────────
  const searchDecorations = {
    matchBackground: '#7c6a1f', matchBorder: '#b39b30', matchOverviewRuler: '#d4b84a',
    activeMatchBackground: '#c8711a', activeMatchBorder: '#ffffff', activeMatchColorOverviewRuler: '#ff8c00'
  };

  function iconButton(icon, label, action) {
    const element = button('', action);
    element.type = 'button';
    element.className = 'icon-button';
    element.title = element.ariaLabel = label;
    setPanelIcon(element, icon);
    return element;
  }

  function searchBar(pane) {
    if (pane.searchBar) return pane.searchBar;
    const bar = document.createElement('div');
    bar.className = 'terminal-search';
    bar.setAttribute('role', 'search');
    bar.hidden = true;
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '터미널에서 찾기';
    input.setAttribute('aria-label', '터미널에서 찾기');
    input.spellcheck = false;
    const count = document.createElement('span');
    count.className = 'terminal-search-count';
    count.setAttribute('role', 'status');
    const toggle = (label, title) => {
      const element = button(label, () => { element.setAttribute('aria-pressed', String(element.getAttribute('aria-pressed') !== 'true')); find(1, true); });
      element.className = 'terminal-search-toggle';
      element.title = element.ariaLabel = title;
      element.setAttribute('aria-pressed', 'false');
      return element;
    };
    const caseToggle = toggle('Aa', '대소문자 구분');
    const regexToggle = toggle('.*', '정규식');
    const find = (direction, incremental = false) => {
      const search = pane.search;
      if (!search) { count.textContent = '찾기 기능 없음'; return; }
      const term = input.value;
      if (!term) { search.clearDecorations(); count.textContent = ''; return; }
      const optionsFor = { caseSensitive: caseToggle.getAttribute('aria-pressed') === 'true', regex: regexToggle.getAttribute('aria-pressed') === 'true',
        incremental, decorations: searchDecorations };
      let found;
      try { found = direction < 0 ? search.findPrevious(term, optionsFor) : search.findNext(term, optionsFor); }
      catch { count.textContent = '정규식 오류'; return; }
      if (!found) count.textContent = '없음';
    };
    const close = () => {
      bar.hidden = true;
      pane.search?.clearDecorations();
      pane.terminal.focus();
    };
    input.addEventListener('input', () => find(1, true));
    input.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') { event.preventDefault(); find(event.shiftKey ? -1 : 1); }
      else if (event.key === 'Escape') { event.preventDefault(); close(); }
    });
    bar.append(input, count, caseToggle, regexToggle,
      iconButton('chevron-up', '이전 (Shift+Enter)', () => find(-1)), iconButton('chevron-down', '다음 (Enter)', () => find(1)),
      iconButton('close', '닫기 (Esc)', close));
    pane.search?.onDidChangeResults?.(({ resultIndex, resultCount }) => {
      count.textContent = resultCount ? (resultIndex >= 0 ? resultIndex + 1 : '?') + '/' + resultCount : (input.value ? '없음' : '');
    });
    pane.section.append(bar);
    pane.searchBar = { bar, input, open: () => {
      const target = pane.tab?.name || pane.promptDirectory || pane.cwd || '현재 터미널';
      bar.setAttribute('aria-label', target + ' 검색');
      input.title = target + ' · Enter 다음 · Shift+Enter 이전 · Esc 닫기';
      input.placeholder = target + '에서 찾기';
      input.setAttribute('aria-label', target + ' 터미널에서 찾기');
      bar.hidden = false;
      const selected = pane.terminal.getSelection();
      if (selected && !selected.includes('\n')) input.value = selected;
      input.focus();
      input.select();
      if (input.value) find(1, true);
    }, close };
    return pane.searchBar;
  }

  // 단축키·메뉴·오른쪽 단추의 붙여넣기는 모두 여기를 지난다.
  const questionFor = (pane, text) => pasteQuestion({ text, bracketed: pane.terminal.modes.bracketedPasteMode, agent: Boolean(runningAgent(pane)), ask: config.multilinePasteAsk });
  async function pasteText(pane, text) {
    const question = text ? questionFor(pane, text) : null;
    if (question) {
      const answer = await window.confirmAction({
        title: question.lines > 1 ? `${question.lines}줄을 붙여넣을까요?` : '줄바꿈이 든 글을 붙여넣을까요?',
        details: [['내용', question.preview]],
        note: '이 셸은 줄마다 바로 실행합니다.',
        confirmLabel: '붙여넣기', secondaryLabel: '붙여넣고 다시 묻지 않기'
      });
      if (answer === 'secondary') window.hermitTerminalConfig.update({ multilinePasteAsk: false });
      if (!answer || !panes.has(pane.id) || pane.exited) { if (panes.has(pane.id)) pane.terminal.focus(); return false; }
    }
    if (text) pane.terminal.paste(text);
    pane.terminal.focus();
    return Boolean(text);
  }
  const pasteClipboard = async pane => pasteText(pane, await api.readClipboard().catch(() => ''));

  async function copySelection(pane) {
    const text = pane.terminal.getSelection();
    if (!text) return false;
    await api.copy(text);
    return true;
  }

  function terminalMenu(pane, x, y) {
    const selected = !!pane.terminal.getSelection();
    const area = pane.tab.workArea;
    showContextMenu([
      ['복사', async () => { await copySelection(pane); pane.terminal.clearSelection(); }, !selected],
      ['붙여넣기', () => pasteClipboard(pane)],
      ['모두 선택', () => pane.terminal.selectAll()],
      ...(pane.openPreviousHistory ? [['이전 터미널 기록 보기', pane.openPreviousHistory]] : []),
      ['터미널에서 찾기', () => searchBar(pane).open()],
      ['화면 지우기', () => { pane.terminal.clear(); pane.terminal.focus(); }],
      null,
      area ? ['오른쪽으로 분할', () => newSplitTerminal(area.panel, 'right', pane.promptDirectory || pane.cwd)] : null,
      area ? ['아래로 분할', () => newSplitTerminal(area.panel, 'down', pane.promptDirectory || pane.cwd)] : null,
      null,
      ['글자 크기', [
        ['크게', () => window.hermitTerminalConfig.zoomIn(), { key: 'terminal.zoomIn' }],
        ['작게', () => window.hermitTerminalConfig.zoomOut(), { key: 'terminal.zoomOut' }],
        ['이 패인만 작게', () => window.hermitTerminalConfig.zoomPane(pane, -1), { hint: 'Ctrl+Alt+-' }],
        ['이 패인 크기 되돌리기', () => window.hermitTerminalConfig.zoomPane(pane, 0), !pane.fontSizeOverride]
      ]],
      null,
      ['최근 출력 미리보기', () => showRecentContext(pane)],
      [selected ? '선택 영역 줄바꿈 없이 보기' : '최근 출력 줄바꿈 없이 보기', () => window.openUnwrappedView?.(pane)],
      ['채팅으로 보내기', () => window.hermitChat?.sendPane(pane)],
      ['명령 결과 보기', () => openReview('results')],
      pane.cwd ? ['탐색기에서 열기', () => api.openInExplorer(pane.promptDirectory || pane.cwd)] : null,
      ['터미널 설정…', () => window.openTerminalSettings?.()]
    ], x, y, '터미널');
  }

  // 터미널이 키를 받기 전에 앱 동작으로 가로챌 키. false를 돌려주면 xterm이 그 키를 터미널로 보내지 않는다.
  function keyHandler(pane, event) {
    // Shift+Enter → 줄바꿈(shiftEnterSequence 설명 참고). keydown에서 기본 동작을 막아 keypress의 \r도 나가지 않게 한다.
    if (event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.type !== 'keydown') return false;
      event.preventDefault();
      const send = () => pane.terminal.input(shiftEnterSequence(pane), true);
      if (!event.isComposing) send();
      else {
        // 한글 조합 중이면 xterm이 조합한 글자를 먼저 보낸 뒤(compositionend 다음 틱) 줄바꿈을 보낸다.
        const at = Date.now();
        pane.terminal.textarea?.addEventListener('compositionend', () => setTimeout(() => { if (Date.now() - at < 1500) send(); }, 0), { once: true });
      }
      return false;
    }
    if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229) return true;
    if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && pane.terminal.hasSelection()) {
      event.preventDefault();
      event.stopPropagation();
      pane.terminal.clearSelection();
      return false;
    }
    const page = altPageSequence({ buffer: pane.terminal.buffer.active.type, key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey, meta: event.metaKey });
    if (page) {
      event.preventDefault();
      pane.terminal.input(page, true);
      return false;
    }
    const plain = event.ctrlKey && !event.altKey && !event.metaKey;
    const key = event.key.toLowerCase();
    const agent = isAgentTerminal(pane);
    if (plain && event.shiftKey && key === 'f') { searchBar(pane).open(); return false; }
    if (plain && !event.shiftKey && key === 'f' && !agent) { searchBar(pane).open(); return false; }
    if (plain && (event.key === '=' || event.key === '+' || event.code === 'NumpadAdd')) { window.hermitTerminalConfig.zoomIn(); return false; }
    if (plain && (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract')) { window.hermitTerminalConfig.zoomOut(); return false; }
    if (plain && !event.shiftKey && (event.key === '0' || event.code === 'Numpad0')) { window.hermitTerminalConfig.zoomReset(); return false; }
    // Ctrl+Alt+(=/-/0): 현재 패인만 독립 글자 크기 조절
    if (event.ctrlKey && event.altKey && !event.metaKey) {
      if (event.key === '=' || event.key === '+' || event.code === 'NumpadAdd') { window.hermitTerminalConfig.zoomPane(pane, 1); return false; }
      if (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract') { window.hermitTerminalConfig.zoomPane(pane, -1); return false; }
      if (event.key === '0' || event.code === 'Numpad0') { window.hermitTerminalConfig.zoomPane(pane, 0); return false; }
    }
    if (plain && event.shiftKey && key === 'c') { copySelection(pane); return false; }
    // Ctrl+V·Ctrl+Shift+V: 브라우저 붙여넣기(paste 이벤트)로 넘겨 xterm이 bracketed paste로 보낸다.
    if (plain && key === 'v' && (event.shiftKey || config.ctrlVPaste)) return false;
    // 선택한 글이 있으면 Ctrl+C는 복사, 없으면 그대로 터미널로(중단 신호).
    if (plain && !event.shiftKey && key === 'c' && config.smartCopy && pane.terminal.hasSelection()) {
      copySelection(pane).then(() => pane.terminal.clearSelection());
      return false;
    }
    return true;
  }

  function linkProvider(pane) {
    return {
      provideLinks(y, callback) {
        const line = pane.terminal.buffer.active.getLine(y - 1);
        if (!line) { callback(undefined); return; }
        const text = line.translateToString(true);
        const links = findFileLinks(text).map(link => ({
          range: { start: { x: link.start + 1, y }, end: { x: link.end, y } },
          text: text.slice(link.start, link.end),
          decorations: { pointerCursor: true, underline: true },
          activate(event) {
            if (config.linkModifier && !event.ctrlKey) { toast('Ctrl을 누른 채 클릭하면 파일을 엽니다.', { kind: 'info', timeout: 1600 }); return; }
            const root = pane.promptDirectory || pane.cwd;
            const relative = relativeTo(root, link.path);
            if (relative === null) { toast('작업 폴더 밖의 파일입니다: ' + link.path, { kind: 'warn' }); return; }
            const area = pane.tab.workArea && panelTree.contains(pane.tab.workArea.panel) ? pane.tab.workArea : workAreaFor();
            openFileTab(root, relative, { line: link.line, area }).catch(report);
          }
        }));
        callback(links.length ? links : undefined);
      }
    };
  }

  const tuiWheelHintKey = 'hermit-tui-wheel-hint-v1';
  function showTuiWheelHint(pane) {
    pane.section.querySelector('.terminal-tui-hint')?.remove();
    const hint = document.createElement('button');
    hint.type = 'button';
    hint.className = 'terminal-tui-hint';
    hint.setAttribute('role', 'status');
    hint.textContent = 'TUI 화면 · 기록 스크롤은 CLI가 처리';
    hint.title = '전체 화면 앱(TUI)에서는 휠이 앱으로 갑니다. 지난 출력은 앱 안에서 스크롤하거나\n터미널 메뉴의 \'최근 출력 줄바꿈 없이 보기\'로 봅니다. 누르면 닫힙니다.';
    hint.onclick = () => { hint.remove(); pane.terminal.focus(); };
    pane.section.append(hint);
    setTimeout(() => hint.remove(), 6000);
  }

  const activateWeb = createWebActivator({
    modifier: () => config.linkModifier, toast: (...args) => toast(...args),
    report: error => report(error), open: url => api.openLink(url.href), copy: text => api.copy(text),
    confirm: options => window.confirmAction?.(options),
    preview: () => window.hermitPortBanner?.openPreviewSplit
  });

  async function attach(pane) {
    pane.terminal.options.linkHandler = {activate(event, uri, range) {
      const text = range && range.start.y === range.end.y
        ? pane.terminal.buffer.active.getLine(range.start.y-1)?.translateToString(true,range.start.x-1,range.end.x) : '';
      return activateWeb(pane,event,uri,text);
    }};
    if (pane.featuresAttached) return;
    pane.featuresAttached = true;
    applyToPane(pane);
    tune(pane.terminal);
    window.ptyBridge?.attach(pane);
    pane.terminal.attachCustomKeyEventHandler(event => keyHandler(pane, event));
    // xterm 6 스크롤바는 스크롤하는 순간·마우스를 올렸을 때만 보였다가 사라진다.
    // 올려 볼 줄이 있으면(일반 화면 + 스크롤백) data-scrollable로 알려 CSS가 늘 보이게 한다.
    let scrollFrame = 0;
    // 위로 올려 읽는 중에 새 출력이 오면 아래쪽에 '새 출력 · 맨 아래로'를 띄운다(계획 03.3 S5). 맨 아래로 오면 숨긴다.
    const newOutput = document.createElement('button');
    newOutput.type = 'button';
    newOutput.className = 'terminal-new-output';
    newOutput.textContent = '새 출력 · 맨 아래로';
    newOutput.hidden = true;
    newOutput.onclick = () => { pane.terminal.scrollToBottom(); pane.terminal.focus(); };
    pane.section.append(newOutput);
    const scrolledUp = () => { const buffer = pane.terminal.buffer.active; return buffer.viewportY < buffer.baseY; };
    let writeSeen = false;
    const syncScrollable = () => {
      scrollFrame = 0;
      const buffer = pane.terminal.buffer.active;
      const value = String(buffer.type === 'normal' && buffer.baseY > 0);
      if (pane.section.dataset.scrollable !== value) pane.section.dataset.scrollable = value;
      const up = scrolledUp();
      // 출력마다 도는 자리라 바뀔 때만 쓴다(가려진 터미널 출력 중 DOM 변경의 대부분이 여기서 나왔다).
      if (!up) { if (!newOutput.hidden) newOutput.hidden = true; }
      else if (writeSeen && newOutput.hidden) newOutput.hidden = false;
      writeSeen = false;
    };
    const queueScrollable = () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(syncScrollable); };
    pane.terminal.onResize(queueScrollable);
    pane.syncScrollable = queueScrollable;
    pane.terminal.onScroll(queueScrollable);
    pane.terminal.onWriteParsed(() => { if (scrolledUp()) writeSeen = true; queueScrollable(); });
    pane.terminal.buffer.onBufferChange(queueScrollable);
    queueScrollable();
    // 출력이 이어지는 동안에는 커서를 깜빡이지 않고 켜 둔다(styles.css data-streaming). DOM 렌더러는 커서 줄을 그릴 때마다
    // 커서 요소를 새로 만들어 깜빡임 애니메이션이 처음부터 다시 시작하고, 그때마다 화면을 한 번 더 합성했다.
    let lastWriteAt = 0, streamTimer = 0;
    const settle = () => {
      const quiet = performance.now() - lastWriteAt;
      if (quiet < STREAM_QUIET_MS) { streamTimer = setTimeout(settle, STREAM_QUIET_MS - quiet + 10); return; }
      streamTimer = 0;
      delete pane.section.dataset.streaming;
    };
    pane.terminal.onWriteParsed(() => {
      lastWriteAt = performance.now();
      if (streamTimer) return;
      pane.section.dataset.streaming = 'true';
      streamTimer = setTimeout(settle, STREAM_QUIET_MS);
    });
    // C5: 대체 화면(TUI)에서 휠을 처음 쓸 때 한 번만 안내한다. 휠은 앱으로 가고 기록 스크롤은 그 앱이 맡는다.
    pane.section.addEventListener('wheel', event => {
      if (event.ctrlKey || pane.terminal.buffer.active.type !== 'alternate' || localStorage.getItem(tuiWheelHintKey)) return;
      localStorage.setItem(tuiWheelHintKey, String(Date.now()));
      showTuiWheelHint(pane);
    }, { passive: true });
    // T11 휠 정책(terminal-scroll.mjs): 일반 버퍼는 스크롤백(마우스 추적 앱에는 넘기되 Shift+휠은 스크롤백),
    // 대체 화면은 마우스 추적이면 앱, 아니면 화살표 변환(설정) 또는 막음. 결정은 pane.lastWheel에 남긴다(진단·시험).
    pane.terminal.attachCustomWheelEventHandler(event => {
      const action = wheelAction({ ctrl: event.ctrlKey, shift: event.shiftKey, buffer: pane.terminal.buffer.active.type,
        mouseTracking: pane.terminal.modes.mouseTrackingMode, altScrollArrows: config.altScrollArrows });
      if (event.shiftKey && (action === 'app' || action === 'arrows')) {
        // Shift+휠은 가로 스크롤(deltaX)이나 Shift가 붙은 마우스 신호가 되어 앱이 알아듣지 못한다. 같은 양의 보통 휠로 다시 보낸다.
        event.preventDefault();
        const deltaY = event.deltaY || event.deltaX;
        if (deltaY) event.target.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode: event.deltaMode,
          clientX: event.clientX, clientY: event.clientY, bubbles: true, cancelable: true }));
        return false;
      }
      pane.lastWheel = action;
      if (action === 'scrollback' && event.shiftKey) {
        // Shift+휠은 xterm이 앱에 넘기거나 가로 스크롤로 읽으므로 직접 줄 단위로 움직인다.
        const rowHeight = pane.host.clientHeight / Math.max(1, pane.terminal.rows);
        const lines = wheelLines(event, rowHeight);
        if (lines) pane.terminal.scrollLines(lines);
        event.preventDefault();
        return false;
      }
      return action === 'scrollback' || action === 'app' || action === 'arrows';
    });
    // 스크롤백 보존(실험): 앱이 보낸 CSI 3 J(스크롤백 지우기)만 삼킨다. 화면 지우기(CSI 2 J)는 그대로.
    pane.terminal.parser.registerCsiHandler({ final: 'J' }, params => config.keepScrollback && params.length === 1 && params[0] === 3);
    pane.terminal.registerLinkProvider(linkProvider(pane));
    pane.terminal.onSelectionChange(() => {
      if (config.copyOnSelect && pane.terminal.hasSelection()) api.copy(pane.terminal.getSelection()).catch(() => {});
    });
    pane.terminal.onBell(() => {
      if (config.bell === 'visual') {
        pane.section.classList.remove('bell');
        requestAnimationFrame(() => pane.section.classList.add('bell'));
        setTimeout(() => pane.section.classList.remove('bell'), 400);
      } else if (config.bell === 'notify') {
        // T05: 같은 터미널의 벨은 한 사건(횟수로 모음). 포커스 정책은 notifyEvent가 정한다.
        window.notifyEvent?.({ title: (pane.tab.task?.name ?? pane.tab.name) + ' · 터미널 벨', body: pane.cwd,
          target: { paneId: pane.id, ...(pane.tab.task?.id ? { taskId: pane.tab.task.id } : {}) }, eventKey: 'bell:' + pane.id + ':' + Math.floor(Date.now() / 60000),
          looking: !document.hidden && document.hasFocus() && typeof currentPane === 'function' && currentPane() === pane,
          enabled: typeof appPreferences === 'undefined' || appPreferences.notifications }).catch(() => {});
      }
    });
    // xterm이 붙여넣기 전에(capture) 물을 것이 있는지 본다. 찾기 칸 같은 다른 입력칸의 붙여넣기는 건드리지 않는다.
    pane.section.addEventListener('paste', event => {
      const text = event.target === pane.terminal.textarea ? event.clipboardData?.getData('text/plain') : '';
      if (!text || !questionFor(pane, text)) return;
      event.preventDefault();
      event.stopPropagation();
      pasteText(pane, text).catch(report);
    }, true);
    pane.section.addEventListener('contextmenu', event => {
      // 마우스를 쓰는 TUI(마우스 추적을 켠 앱)에는 오른쪽 단추를 넘긴다. Shift를 누르면 언제나 앱 메뉴.
      if (pane.terminal.modes.mouseTrackingMode !== 'none' && !event.shiftKey) return;
      event.preventDefault();
      if (config.rightClick === 'paste' && !event.shiftKey) {
        if (pane.terminal.hasSelection()) copySelection(pane).then(() => pane.terminal.clearSelection());
        else pasteClipboard(pane);
      } else terminalMenu(pane, event.clientX, event.clientY);
    });
    pane.section.addEventListener('wheel', event => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.deltaY < 0) window.hermitTerminalConfig.zoomIn();
      else if (event.deltaY > 0) window.hermitTerminalConfig.zoomOut();
    }, { passive: false, capture: true });
    const addons = await window.hermitTerminalAddons?.ready.catch(() => null);
    if (!addons || !panes.has(pane.id)) return;
    if (addons.unicode11) {
      try { pane.terminal.loadAddon(new addons.unicode11()); pane.unicode11 = true; } catch {}
    }
    if (addons.webLinks) {
      try {
        pane.terminal.loadAddon(new addons.webLinks((event, uri) => activateWeb(pane, event, uri)));
      } catch {}
    }
    if (addons.search) {
      try { pane.search = new addons.search(); pane.terminal.loadAddon(pane.search); } catch { pane.search = null; }
    }
    if (addons.image && config.inlineImages) {
      try {
        pane.imageAddon = new addons.image({
          storageLimit: 32,       // MB 단위 FIFO 캐시 상한(@xterm/addon-image)
          pixelLimit: 16777216,   // 단일 이미지 최대 픽셀 상한(16MP)
          // 엄격한 CSP(script-src 'self', wasm-unsafe-eval 미허용)에서 Sixel WASM 컴파일 오류를 피하고
          // 순수 JS 기반 iTerm2 Inline Images(OSC 1337)만 활성화한다.
          sixelSupport: false,
          iipSupport: true
        });
        pane.terminal.loadAddon(pane.imageAddon);
      } catch { pane.imageAddon = null; }
    }
    applyToPane(pane);
  }

  window.hermitTerminalFeatures = { attach, openSearch: pane => searchBar(pane).open(), menu: terminalMenu };
}
