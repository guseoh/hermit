// 테마 묶음(꾸미기 분석 C7): 꾸미기(hermit-ricing-v1) 전부와 터미널 모양(스킴·덮어쓴 색·글꼴·크기·줄 간격·커서·여백)을
// JSON 하나로 내보내고 가져온다. 셸 경로·단축키·스니펫·프로필은 담지 않는다(남과 나눠도 안전하게).
//  - 지금 스킴이 사용자 스킴(custom-…)이면 그 정의도 함께 담아, 받는 쪽에 그 스킴이 없어도 같은 색이 나온다.
//  - 가져올 때는 각 저장소의 정규화 함수(normalizeRicing·normalizeConfig)로 다시 검사한다. 모르는 키는 버린다.
// 순수 함수만 있다(DOM 없이 node --test로 검사). 파일 고르기는 main/ipc/presets.cjs, 화면은 renderer/views/settings-hub.mjs.
import { normalizeRicing, paletteLabels, sanitizeUserCss } from './ricing.mjs';
import { normalizeConfig } from './terminal-config.mjs';
import { schemes, isCustomSchemeId, normalizeCustomSchemes, mergeCustomSchemes } from './terminal-schemes.mjs';

export const themeFormat = 'hermit-theme';
export const themeMaxBytes = 256 * 1024;
// 터미널 설정 중 '모양'에 드는 키. 스크롤백·복사·붙여넣기·벨·WebGL 같은 동작 설정은 담지 않는다.
export const themeTerminalKeys = ['scheme', 'overrides', 'fontFamily', 'fallbackFamily', 'fontSize', 'lineHeight', 'letterSpacing',
  'fontWeight', 'fontWeightBold', 'cursorStyle', 'cursorBlink', 'cursorInactiveStyle', 'padding', 'scrollbar', 'contrastBoost', 'accentCursor'];

const cleanName = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';

// 이름을 주지 않으면 '색 세트 · 스킴'으로 짓는다(예: 진주 · Tokyo Night).
export function themeName(ricing, terminal) {
  const palette = paletteLabels?.[ricing?.palette] ?? ricing?.palette ?? '';
  const scheme = terminal?.scheme === 'auto' ? '앱 테마' : (schemes[terminal?.scheme]?.name ?? terminal?.customSchemes?.[terminal?.scheme]?.name ?? '');
  return [palette, scheme].filter(Boolean).join(' · ') || 'Hermit 테마';
}

export function buildTheme({ ricing, terminal, name, includeUserCss = false, userCss = '', now = Date.now() } = {}) {
  const r = normalizeRicing(ricing);
  const t = normalizeConfig(terminal);
  const bundle = { format: themeFormat, version: 1, name: cleanName(name) || themeName(r, t), exportedAt: new Date(now).toISOString(), ricing: r, terminal: {} };
  for (const key of themeTerminalKeys) bundle.terminal[key] = t[key];
  if (isCustomSchemeId(t.scheme) && t.customSchemes[t.scheme]) bundle.schemes = { [t.scheme]: t.customSchemes[t.scheme] };
  if (includeUserCss === true && typeof userCss === 'string' && userCss.trim()) {
    const clean = sanitizeUserCss(userCss);
    if (clean) bundle.userCss = clean;
  }
  return bundle;
}

// text: 묶음 JSON. current: 지금 꾸미기·터미널 설정. 적용할 다음 값과 바뀌는 항목 요약을 돌려준다.
export function parseTheme(text, { ricing: currentRicing, terminal: currentTerminal } = {}) {
  const source = String(text ?? '');
  if (new TextEncoder().encode(source).length > themeMaxBytes) throw new Error('테마 묶음은 256KB까지 가져올 수 있습니다.');
  let data;
  try { data = JSON.parse(source); } catch { throw new Error('JSON을 읽지 못했습니다.'); }
  if (data?.format !== themeFormat) throw new Error('Hermit 테마 묶음이 아닙니다(format: hermit-theme).');
  if (data.version !== 1) throw new Error('지원하지 않는 테마 묶음 버전입니다: ' + data.version);
  const current = normalizeConfig(currentTerminal);
  const incoming = data.terminal && typeof data.terminal === 'object' ? data.terminal : {};
  const patch = {};
  for (const key of themeTerminalKeys) if (Object.hasOwn(incoming, key)) patch[key] = incoming[key];
  const added = normalizeCustomSchemes(data.schemes);
  const terminal = normalizeConfig({ ...current, ...patch, overrides: patch.overrides ?? {}, customSchemes: mergeCustomSchemes(current.customSchemes, added) });
  // 꾸미기는 묶음에 없는 키만 지금 값을 둔다.
  const ricing = normalizeRicing({ ...normalizeRicing(currentRicing), ...(data.ricing && typeof data.ricing === 'object' ? data.ricing : {}) });
  const name = cleanName(data.name) || themeName(ricing, terminal);
  const userCss = typeof data.userCss === 'string' ? sanitizeUserCss(data.userCss) : undefined;
  return {
    name,
    ricing,
    terminal,
    ...(userCss !== undefined ? { userCss } : {}),
    addedSchemes: Object.keys(added).filter(id => !Object.hasOwn(current.customSchemes, id)).length,
    schemeMissing: Object.hasOwn(patch, 'scheme') && terminal.scheme !== patch.scheme
  };
}
