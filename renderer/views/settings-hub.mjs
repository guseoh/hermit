import { maskSecrets as maskBackupSecrets } from '../core/chat-bridge.mjs';
// 설정 허브(renderer/views/settings-hub.mjs): #app-settings 대화상자를 7개 탭으로 나눈다.
//   외관 & 테마 · 터미널 · 셸 & 에이전트 프로필 · 작업공간 & Worktree · 지침 & MCP · 알림 & 업데이트 · 단축키 & 상태바
// 터미널 설정은 renderer/core/terminal-config.mjs, 프로필은 renderer/core/profiles.mjs, 단축키는 keybindings.js가 저장한다.
// 바꾸면 바로 반영되고(열린 터미널 포함), 따로 저장 단추가 없다.
import { observeSummary } from '../core/state-observer.mjs';
import { describeSupport, settingsQueryAlternatives, matchesSettingsQuery } from '../core/settings-search.mjs';
import { schemes, baseKeys, ansiKeys, schemeTheme, isCustomSchemeId, customSchemeId, normalizeCustomScheme, parseWindowsTerminalSchemes, mergeCustomSchemes } from '../core/terminal-schemes.mjs';
import { buildTheme, parseTheme } from '../core/theme-bundle.mjs';
import { lookPresets, mainLookIds, applyLookPreset, matchLookPreset } from '../core/look-presets.mjs';
import { previewText, previewRows } from '../core/terminal-preview.mjs';
import { buildRemoteCard } from './remote-ui.mjs';
import { buildCliThemeCard } from './settings/cli-themes.mjs';
import { buildCliStatusCard } from './cli-status.mjs';
import { buildTuiCard } from './hermit-tui.mjs';
import { homeOf, pageById, pageGroups, pageOf } from '../core/settings-pages.mjs';
import { el, section, card, onPage, advanced, row, segmented, toggle, numberInput, select } from './settings/controls.mjs';
import { buildInstructionsTab, buildGitIdentityCard } from './settings/agents-tab.mjs';
import { buildTerminalPane, buildProfilesPane, buildShortcutsPane, buildNotificationsPane } from './settings/terminal-tab.mjs';
// 꾸미기 엔진을 먼저 평가한다. index.html에서 이 파일이 ricing.mjs보다 앞에 있어, 이 줄이 없으면 외관 탭을 만들 때
// window.hermitRicing이 아직 없어 꾸미기(Ricing Studio) 카드가 통째로 빠졌다.
import '../core/ricing.mjs';
import { overviewOn, setOverviewOn } from './chat-overview.mjs';

const TABS = [
  { id: 'appearance', label: '외관 & 테마' },
  { id: 'terminal', label: '터미널' },
  { id: 'profiles', label: '셸 & 에이전트 프로필' },
  { id: 'workspace', label: '작업공간 & Worktree' },
  { id: 'instructions', label: '지침 & MCP' },
  { id: 'notifications', label: '알림 & 업데이트' },
  { id: 'shortcuts', label: '단축키 & 상태바' }
];

const dialog = byId('app-settings');
const form = dialog?.querySelector('form');

let activeTab = 'appearance';
const panes = new Map();

const config = () => window.hermitTerminalConfig.get();
const update = patch => window.hermitTerminalConfig.update(patch);
const appTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
const colorLabels = {
  background: '바탕', foreground: '글자', cursor: '커서', cursorAccent: '커서 안 글자', selectionBackground: '선택 영역',
  black: '검정', red: '빨강', green: '초록', yellow: '노랑', blue: '파랑', magenta: '자홍', cyan: '청록', white: '흰색',
  brightBlack: '밝은 검정', brightRed: '밝은 빨강', brightGreen: '밝은 초록', brightYellow: '밝은 노랑',
  brightBlue: '밝은 파랑', brightMagenta: '밝은 자홍', brightCyan: '밝은 청록', brightWhite: '밝은 흰색'
};

// 컬러 스킴 미리보기: 프롬프트·명령·결과처럼 보이는 몇 줄을 그 스킴의 색으로 그린다.
function schemePreview(colors) {
  const preview = el('div', 'scheme-preview');
  preview.style.background = colors.background;
  preview.style.color = colors.foreground;
  const line = (...parts) => {
    const node = el('div');
    for (const [text, color] of parts) {
      const span = el('span', '', text);
      if (color) span.style.color = colors[color];
      node.append(span);
    }
    return node;
  };
  preview.append(
    line(['~/repo ', 'blue'], ['main ', 'magenta'], ['❯ ', 'green'], ['npm test']),
    line(['✓ ', 'green'], ['42 passed  '], ['✕ ', 'red'], ['1 failed  '], ['⚠ ', 'yellow'], ['2 skipped', 'brightBlack']),
    line(['src/app.ts', 'cyan'], [':12:5 '], ['TODO', 'brightYellow'])
  );
  const swatches = el('div', 'scheme-swatches');
  for (const key of ansiKeys) {
    const chip = el('span');
    chip.style.background = colors[key];
    chip.title = colorLabels[key];
    swatches.append(chip);
  }
  preview.append(swatches);
  return preview;
}

// Windows Terminal 스킴 가져오기(C7). 붙여 넣은 JSON의 스킴을 사용자 스킴으로 더하고, 첫 스킴을 고른다.
function openSchemeImport(onDone) {
  const content = toolDialog('터미널 스킴 가져오기');
  const area = el('textarea', 'settings-hub-text scheme-import-text');
  area.rows = 12;
  area.spellcheck = false;
  area.placeholder = '{ "name": "Dracula", "background": "#282A36", "foreground": "#F8F8F2", "black": "#21222C", ... "brightWhite": "#FFFFFF" }';
  const apply = el('button', 'primary', '스킴 더하기');
  apply.type = 'button';
  apply.onclick = () => {
    try {
      const added = parseWindowsTerminalSchemes(area.value);
      const ids = Object.keys(added);
      window.hermitTerminalConfig.replace({ ...config(), customSchemes: mergeCustomSchemes(config().customSchemes, added), scheme: ids[0] });
      byId('workbench-tools-dialog')?.close();
      onDone?.();
      toast(`스킴 ${ids.length}개를 더했습니다: ${ids.map(id => added[id].name).slice(0, 4).join(', ')}${ids.length > 4 ? ' 외' : ''}`, { kind: 'info', timeout: 4000 });
    } catch (error) {
      toast('스킴 가져오기: ' + (error?.message || error), { kind: 'warn', timeout: 5000 });
    }
  };
  content.append(el('p', 'tool-muted', 'Windows Terminal 스킴 JSON(스킴 하나, 여러 개의 배열, 또는 settings.json 전체)을 붙여 넣으세요. 이름이 같은 사용자 스킴은 새것으로 바뀝니다. 사용자 스킴은 30개까지 둡니다.'), area, apply);
  area.focus();
}

function buildAppearancePane() {
  const pane = section('appearance', '외관 & 테마', '앱 테마와 터미널 컬러 스킴. 스킴을 "앱 테마 따르기"로 두면 어둡게·밝게에 맞춰 바뀝니다.');
  const appearance = byId('appearance-settings');
  if (appearance) pane.append(appearance);
  const grid = el('div', 'scheme-grid');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-label', '터미널 컬러 스킴');
  const colorsBox = el('div', 'scheme-colors');
  const palette = el('details', 'settings-hub-card scheme-picker');
  const summary = el('summary', 'settings-hub-card-head');
  const schemeName = el('span', 'settings-hub-muted');
  summary.append(el('strong', '', '터미널 색상표'), schemeName);
  palette.append(summary);
  dialog.addEventListener('close', () => { palette.open = false; });
  const render = () => {
    const current = config().scheme;
    const density = { compact: '컴팩트', normal: '기본', relaxed: '여유' }[window.hermitRicing?.get()?.uiDensity] || '기본';
    schemeName.textContent = [appTheme() === 'light' ? '밝은 앱' : '어두운 앱', schemes[current]?.name ?? '앱 테마 따르기', density].join(' · ');
    grid.replaceChildren(...['auto', ...Object.keys(schemes)].map(id => {
      const option = el('button', 'scheme-card');
      option.type = 'button';
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(id === current));
      option.append(schemePreview(schemeTheme(id, appTheme())), el('span', 'scheme-name', id === 'auto' ? '앱 테마 따르기' : schemes[id].name));
      if (isCustomSchemeId(id)) { option.dataset.custom = 'true'; option.title = '가져온 사용자 스킴'; }
      option.onclick = () => { update({ scheme: id }); render(); };
      return option;
    }));
    removeScheme.hidden = !isCustomSchemeId(current);
    // 색 하나씩 덮어쓰기(baseKeys 5색 + ansiKeys 16색): 스워치 + hex 입력 + 개별 초기화.
    const theme = schemeTheme(current, appTheme(), config().overrides);
    const makeSwatchRow = key => {
      const wrap = el('div', 'scheme-swatch-item');
      const label = el('label', 'scheme-color');
      const input = el('input');
      input.type = 'color';
      input.value = theme[key];
      const hex = el('input', 'scheme-hex-input');
      hex.type = 'text';
      hex.maxLength = 7;
      hex.spellcheck = false;
      hex.value = theme[key];
      hex.setAttribute('aria-label', `${colorLabels[key]} HEX`);
      const applyHex = raw => {
        if (/^#[0-9a-f]{6}$/i.test(raw)) { update({ overrides: { [key]: raw.toLowerCase() } }); render(); }
      };
      input.onchange = () => applyHex(input.value);
      hex.onchange = () => applyHex(hex.value.trim());
      const changed = Object.hasOwn(config().overrides, key);
      label.dataset.changed = String(changed);
      label.append(input, el('span', '', colorLabels[key]));
      wrap.append(label, hex);
      if (changed) {
        const resetOne = el('button', 'icon-button scheme-reset-one');
        resetOne.type = 'button';
        resetOne.title = `${colorLabels[key]} 초기화`;
        resetOne.setAttribute('aria-label', `${colorLabels[key]} 초기화`);
        window.setPanelIconSvg?.(resetOne, 'close');
        resetOne.onclick = () => {
          const next = { ...config().overrides };
          delete next[key];
          window.hermitTerminalConfig.replace({ ...config(), overrides: next });
          render();
        };
        wrap.append(resetOne);
      }
      return wrap;
    };
    const baseTitle = el('div', 'scheme-colors-group-title', '기본 5색');
    const ansiTitle = el('div', 'scheme-colors-group-title', 'ANSI 16색');
    colorsBox.replaceChildren(baseTitle, ...baseKeys.map(makeSwatchRow), ansiTitle, ...ansiKeys.map(makeSwatchRow));
  };
  // 사용자 스킴(C7): Windows Terminal 스킴 JSON을 붙여 넣어 더하고, 지금 고른 사용자 스킴을 지운다.
  const importScheme = el('button', 'ghost scheme-import-btn', '스킴 가져오기…');
  importScheme.type = 'button';
  importScheme.onclick = () => openSchemeImport(render);
  const removeScheme = el('button', 'ghost scheme-remove-btn', '이 사용자 스킴 지우기');
  removeScheme.type = 'button';
  removeScheme.onclick = () => {
    const id = config().scheme;
    if (!isCustomSchemeId(id)) return;
    const name = schemes[id]?.name ?? id;
    const rest = { ...config().customSchemes };
    delete rest[id];
    window.hermitTerminalConfig.replace({ ...config(), scheme: 'auto', customSchemes: rest });
    render();
    toast(`사용자 스킴 '${name}'을 지웠습니다. 스킴은 '앱 테마 따르기'로 돌아갑니다.`, { kind: 'info', timeout: 3000 });
  };
  const schemeTools = el('div', 'settings-hub-card-head scheme-tools');
  schemeTools.append(el('span', 'settings-hub-muted', 'Windows Terminal 스킴 JSON을 가져와 목록에 더할 수 있습니다.'), importScheme, removeScheme);
  const resetColors = el('button', 'ghost', '바꾼 색 되돌리기');
  resetColors.type = 'button';
  resetColors.onclick = () => { update({ overrides: null }); render(); };
  const saveAsCustomScheme = el('button', 'ghost', '사용자 스킴으로 저장');
  saveAsCustomScheme.type = 'button';
  saveAsCustomScheme.onclick = () => {
    const baseName = (schemes[config().scheme]?.name ?? 'Custom') + ' 편집';
    const colors = schemeTheme(config().scheme, appTheme(), config().overrides);
    const created = normalizeCustomScheme({ name: baseName, colors });
    if (!created) return;
    const id = customSchemeId(created.name, config().customSchemes);
    window.hermitTerminalConfig.replace({
      ...config(),
      scheme: id,
      overrides: {},
      customSchemes: mergeCustomSchemes(config().customSchemes, { [id]: created })
    });
    render();
    toast(`사용자 스킴 '${created.name}'으로 저장했습니다.`, { kind: 'info', timeout: 3000 });
  };
  const colorsHead = el('div', 'settings-hub-card-head');
  colorsHead.append(el('strong', '', '색 직접 고르기 (기본 5색 · ANSI 16색)'), saveAsCustomScheme, resetColors);
  palette.append(schemeTools, grid, colorsHead, colorsBox);
  pane.append(palette);
  pane.append(onPage('cli-status', buildCliStatusCard()), onPage('cli-theme', buildCliThemeCard()));
  pane.append(onPage('cli-tui', buildTuiCard()));

  // ── Phase 5: 터미널 꾸미기(Ricing Studio) 카드 ─────────────────────────
  if (window.hermitRicing) {
    const ricing = () => window.hermitRicing.get();
    const setR = patch => window.hermitRicing.update(patch);
    // 면 세트(꾸미기 2차 분석): 예전 '스킴 ↔ 앱 크롬 동기화' 켜고 끄기를 다섯 갈래로 넓혔다.
    const surfaceLabels = window.hermitRicing.surfaceLabels ?? {};
    const surfaceSeg = segmented('면 세트', (window.hermitRicing.surfaces ?? []).map(id => [id, surfaceLabels[id] ?? id]), ricing().surface, v => setR({ surface: v }));
    const emblemSel = select([
      ['pixel-crab', '픽셀 소라게 (>_)'],
      ['phosphor-green', '포스퍼 그린 CRT'],
      ['amber-crt', '앰버 CRT'],
      ['cyber-cyan', '사이버 시안'],
      ['minimal-prompt', '미니멀 >_']
    ], ricing().emblem, v => setR({ emblem: v }), '앱 엠블럼');
    const iconPackSeg = segmented('아이콘 팩', [['sharp-svg', '샤프 SVG'], ['nerd', 'Nerd Font'], ['ascii', 'ASCII']], ricing().iconPack, v => setR({ iconPack: v }));
    const chromeFontSeg = segmented('UI 크롬 글꼴', [['sans', '산세리프'], ['mono', '고정폭']], ricing().chromeFont, v => setR({ chromeFont: v }));
    const uiZoomSeg = segmented('앱 UI 배율', [['85', '85%'], ['90', '90%'], ['100', '100%'], ['110', '110%'], ['125', '125%']], String(ricing().uiZoom), v => setR({ uiZoom: Number(v) }));
    const uiDensitySeg = segmented('UI 밀도', [['compact', '컴팩트'], ['normal', '기본'], ['relaxed', '여유']], ricing().uiDensity, v => setR({ uiDensity: v }));
    const gapSeg = segmented('패인 간격', [['0', '0px'], ['4', '4px'], ['6', '6px'], ['8', '8px']], String(ricing().paneGap), v => setR({ paneGap: Number(v) }));
    const borderSeg = segmented('패인 테두리', [['line', '실선'], ['box', '직각'], ['rounded', '둥근'], ['glow', '광채'], ['tui-frame', 'TUI']], ricing().borderStyle, v => setR({ borderStyle: v }));
    const textureSeg = segmented('캔버스 텍스처', [['none', '없음'], ['dot-grid', '도트'], ['scanline', '주사선'], ['ambient-glow', '글로우']], ricing().canvasTexture, v => setR({ canvasTexture: v }));
    const dimInput = numberInput(ricing().inactiveDim, { min: 0, max: 25, step: 1 }, v => setR({ inactiveDim: v }), '비활성 패인 흐리기(%)');
    const matSeg = segmented('창 재질', [['none', '기본'], ['mica', 'Mica'], ['acrylic', 'Acrylic']], ricing().windowMaterial, v => setR({ windowMaterial: v }));
    const opacityInput = numberInput(ricing().terminalOpacity, { min: 80, max: 100, step: 1 }, v => setR({ terminalOpacity: v }), '터미널 불투명도(%)');
    const bgWatermarkSeg = segmented('배경 워터마크', [['none', '없음'], ['crab', '프롬프트'], ['image', '이미지']], ricing().bgWatermark ?? 'none', v => setR({ bgWatermark: v }));
    const bgFitSeg = segmented('배경 맞춤', [['cover', '채우기'], ['contain', '맞추기'], ['bottom-right', '우하단']], ricing().bgImageFit ?? 'cover', v => setR({ bgImageFit: v }));
    const bgOpacityInput = numberInput(ricing().bgImageOpacity ?? 12, { min: 5, max: 35, step: 1 }, v => setR({ bgImageOpacity: v }), '배경 불투명도(%)');
    const bgBlurInput = numberInput(ricing().bgImageBlur ?? 2, { min: 0, max: 16, step: 1 }, v => setR({ bgImageBlur: v }), '배경 블러(px)');
    const bgPickWrap = el('span', 'settings-hub-inline');
    const bgPickBtn = el('button', 'ghost', '이미지 선택…');
    bgPickBtn.type = 'button';
    bgPickBtn.onclick = async () => {
      try {
        const picked = await api.pickBackground?.();
        if (picked?.name) { setR({ bgWatermark: 'image', bgImagePath: picked.name }); syncRicingControls(); }
      } catch (error) { toast('배경 이미지: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); }
    };
    const bgClearBtn = el('button', 'ghost', '제거');
    bgClearBtn.type = 'button';
    bgClearBtn.onclick = async () => {
      const old = ricing().bgImagePath;
      if (old) await api.clearBackground?.(old).catch(() => {});
      setR({ bgWatermark: 'none', bgImagePath: '' });
      syncRicingControls();
    };
    bgPickWrap.append(bgPickBtn, bgClearBtn);
    const motionToggle = toggle(ricing().motion === 'on', v => setR({ motion: v ? 'on' : 'off' }), '상태 움직임');
    const statusSeg = segmented('상태줄 스킨', [['pipe', '파이프'], ['powerline', 'Powerline'], ['bracket', '브래킷'], ['capsule', '캡슐']], ricing().statusbarStyle, v => setR({ statusbarStyle: v }));
    const promptSel = select([
      ['sora', '소라 (강조색 2줄)'],
      ['hermit', 'Hermit 2줄 클린'],
      ['powerline', 'Powerline 배지'],
      ['compact', '컴팩트 1줄'],
      ['starship-rich', 'Starship Nerd Font (starship-rich.toml)'],
      ['profile', '내 PowerShell $PROFILE 유지']
    ], ricing().promptTheme, v => setR({ promptTheme: v }), '내장 프롬프트 테마');
    const claudeStatusLineBtn = el('button', 'ghost', 'Claude statusLine 스니펫 복사');
    claudeStatusLineBtn.type = 'button';
    claudeStatusLineBtn.onclick = () => {
      const snippet = window.hermitRicing?.claudeStatusLineSnippet?.() ?? '';
      if (!snippet) return;
      api.copy(snippet).then(() => toast('Claude statusLine 설정 스니펫을 클립보드에 복사했습니다.', { kind: 'info', timeout: 2500 })).catch(() => {});
    };
    const bannerSel = select([
      ['crab', '소라게 ASCII 아트'],
      ['hermit-block', 'HERMIT 블록 로고'],
      ['minimal', '미니멀 한 줄'],
      ['custom', '직접 입력']
    ], ricing().bannerPreset, v => { setR({ bannerPreset: v }); for (const leaf of leaves()) if (!leaf.workArea.tabs.size) window.renderWelcome?.(leaf.workArea); }, '시작 화면 배너');
    const currentPrefix = () => {
      const p = window.hermitPrefix?.get?.();
      return p?.enabled && p?.key ? p.key : '';
    };
    const prefixSel = select([
      ['', '사용 안 함 (기본)'],
      ['Ctrl+B', 'Ctrl+B (Herdr · tmux 표준)'],
      ['Alt+Space', 'Alt+Space'],
      ['Ctrl+Space', 'Ctrl+Space'],
      ['Ctrl+A', 'Ctrl+A']
    ], currentPrefix(), v => window.hermitPrefix?.update?.(v ? { key: v, enabled: true } : { enabled: false }), '리더(Prefix) 키');

    // 색 세트 카드: 누르면 앱 전체에 바로 반영된다. 각 카드는 data-palette로 자기 세트의 --accent-1..3을 받아 작은 화면 그림을 그린다.
    const paletteCards = el('div', 'ricing-palettes');
    paletteCards.setAttribute('role', 'radiogroup');
    paletteCards.setAttribute('aria-label', '색 세트');
    const syncPaletteCards = current => {
      for (const item of paletteCards.children) {
        item.setAttribute('aria-checked', String(item.dataset.palette === current));
        item.tabIndex = item.dataset.palette === current ? 0 : -1;
      }
      const schemeCard = paletteCards.querySelector('[data-palette=scheme]');
      if (schemeCard) for (const [k, v] of Object.entries(window.hermitRicing.schemeAccent?.() ?? {})) schemeCard.style.setProperty(k, v);
    };
    for (const id of window.hermitRicing.palettes) {
      const item = el('button', 'ricing-palette-card');
      item.type = 'button';
      item.dataset.palette = id;
      item.setAttribute('role', 'radio');
      const mini = el('span', 'ricing-palette-mini');
      mini.setAttribute('aria-hidden', 'true');
      mini.append(el('span', 'mini-rail'), el('span', 'mini-tab'), el('span', 'mini-row'), el('span', 'mini-send'));
      item.append(mini, el('span', 'ricing-palette-name', window.hermitRicing.paletteLabels[id]));
      item.onclick = () => { setR({ palette: id }); syncPaletteCards(id); };
      item.onkeydown = event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const items = [...paletteCards.children];
        const next = items[(items.indexOf(item) + step + items.length) % items.length];
        next.focus();
        next.click();
      };
      paletteCards.append(item);
    }
    syncPaletteCards(ricing().palette);
    const paletteCard = card(el('span', '', '색 세트'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '강조색은 활성 탭 밑줄, 선택한 줄, 포커스 테두리, 보내기 단추에만 쓰입니다. 작업 중·완료·대기·실패 같은 상태색은 그대로입니다.'),
      paletteCards);

    // 시작 룩 프리셋(꾸미기 2차 분석, C5 나머지): 색 세트·면 세트·터미널 스킴·프롬프트·배너·상태줄을 한 번에. 알림에서 되돌린다.
    // 스킴과 색 세트의 짝은 여기서만 맞춘다(색 세트만 바꾸면 스킴은 그대로).
    const lookCards = el('div', 'look-presets');
    lookCards.setAttribute('role', 'radiogroup');
    lookCards.setAttribute('aria-label', '룩 프리셋');
    const moreLooks = el('details', 'look-more');
    const moreCards = el('div', 'look-presets');
    moreCards.setAttribute('role', 'radiogroup');
    moreCards.setAttribute('aria-label', '다른 룩');
    moreLooks.append(el('summary', '', `다른 룩 ${lookPresets.length - mainLookIds.length}개`), moreCards);
    let lookSeen = null;
    const syncLookCards = () => {
      const current = matchLookPreset({ ricing: ricing(), terminal: config() });
      for (const item of [...lookCards.children, ...moreCards.children]) item.setAttribute('aria-checked', String(item.dataset.look === current));
      // 쓰는 룩이 접힌 쪽에 있으면 펼쳐 보인다. 사용자가 접은 뒤에는 룩을 바꿀 때까지 그대로 둔다.
      if (current !== lookSeen && current && !mainLookIds.includes(current)) moreLooks.open = true;
      lookSeen = current;
    };
    const rerenderWelcome = () => { for (const leaf of leaves()) if (!leaf.workArea.tabs.size) window.renderWelcome?.(leaf.workArea); };
    for (const preset of lookPresets) {
      const item = el('button', 'look-preset-card');
      item.type = 'button';
      item.dataset.look = preset.id;
      item.dataset.palette = preset.ricing.palette;
      item.setAttribute('role', 'radio');
      item.title = preset.hint;
      const colors = schemeTheme(preset.terminal.scheme, appTheme());
      const mini = el('span', 'look-preset-mini');
      mini.setAttribute('aria-hidden', 'true');
      mini.style.background = colors.background;
      for (const [width, color] of [[58, colors.blue], [34, colors.magenta], [72, colors.foreground], [44, colors.green]]) {
        const bar = el('span', 'look-line');
        bar.style.width = width + '%';
        bar.style.background = color;
        mini.append(bar);
      }
      mini.append(el('span', 'look-accent'));
      item.append(mini, el('span', 'look-preset-name', preset.name), el('span', 'look-preset-hint', preset.hint));
      item.onclick = () => {
        const before = { ricing: { ...ricing() }, terminal: JSON.parse(JSON.stringify(config())) };
        const next = applyLookPreset(preset.id, before);
        window.hermitRicing.update(next.ricing);
        window.hermitTerminalConfig.replace(next.terminal);
        rerenderWelcome();
        syncRicingControls();
        render();
        toast(`룩 '${preset.name}'을 적용했습니다. 새로 여는 터미널부터 프롬프트가 바뀝니다.`, {
          kind: 'info', timeout: 10000, eventKey: 'look-apply-' + Date.now(),
          action: { label: '되돌리기', run: () => {
            window.hermitRicing.update(before.ricing);
            window.hermitTerminalConfig.replace(before.terminal);
            rerenderWelcome();
            syncRicingControls();
            render();
            toast('이전 모양으로 되돌렸습니다.', { kind: 'info', timeout: 2500 });
          } }
        });
      };
      (mainLookIds.includes(preset.id) ? lookCards : moreCards).append(item);
    }
    const lookCard = card(el('span', '', '룩 프리셋'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '색 세트·면 세트·터미널 스킴·프롬프트·배너·상태줄을 한 번에 바꿉니다. 글꼴·크기·밀도는 그대로 둡니다.'),
      lookCards, moreLooks);
    lookCard.classList.add('look-preset-card-wrap');
    pane.append(lookCard, paletteCard);

    // 터미널 실시간 미리보기(꾸미기 2차 분석, C2 나머지): 지금 스킴·글꼴·커서·프롬프트·강조색으로 xterm 하나에 그린다.
    // 터미널 설정 탭의 글꼴 견본과 같은 방식(진짜 xterm, 입력 없음). 화면에 보일 때만 만들고 고친다.
    const previewHost = el('div', 'ricing-terminal-preview');
    let livePreview = null;
    let livePromptTheme = '';
    const syncLivePreview = () => {
      if (!previewHost.getClientRects().length || typeof Terminal !== 'function') return;
      const r = ricing();
      const accent = ['--accent-1', '--accent-2'].map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim());
      const options = window.hermitTerminalConfig.options();
      const rows = previewRows(r.promptTheme);
      if (!livePreview) {
        livePreview = new Terminal({ ...options, cols: 64, rows, disableStdin: true, scrollback: 0, allowProposedApi: true });
        livePreview.open(previewHost);
      } else {
        livePreview.options = options;
        if (livePreview.rows !== rows || livePromptTheme !== r.promptTheme) livePreview.resize(64, rows);
      }
      livePromptTheme = r.promptTheme;
      // reset()은 바로 지우지만 쓰기는 줄을 서서 처리돼, 잇달아 부르면 앞 글이 남아 두 벌이 겹쳤다. 지우기도 같은 줄(ESC c)로 보낸다.
      livePreview.write('\x1bc' + previewText({ promptTheme: r.promptTheme, accent }));
      previewHost.style.background = options.theme?.background ?? '';
    };
    for (const name of ['hermit-ricing-change', 'hermit-terminal-config-change', 'hermit-theme-change']) document.addEventListener(name, () => { syncLivePreview(); syncLookCards(); });
    const previewCard = card(el('span', '', '터미널 미리보기'),
      el('p', 'settings-hub-muted ricing-palettes-hint', '지금 스킴·글꼴·커서·프롬프트·강조색으로 그립니다. 프롬프트는 새로 여는 터미널부터 바뀝니다.'),
      previewHost);
    previewCard.classList.add('ricing-terminal-preview-card');
    pane.append(previewCard);

    const resetRicing = el('button', 'ghost', '꾸미기 기본값');
    resetRicing.type = 'button';
    resetRicing.onclick = () => { window.hermitRicing.reset(); syncRicingControls(); };
    const ricingCard = card(el('span', '', '터미널 꾸미기 & 아이콘 (Ricing Studio)'),
      row('면 세트', '바탕·사이드바·패널 면 색입니다. 스킴 따르기는 터미널 컬러 스킴에서 면을 뽑습니다. 강조색(색 세트)과 따로 고릅니다.', surfaceSeg),
      row('UI 크롬 글꼴', '사이드바·탭·버튼 글꼴을 깔끔한 산세리프 또는 터미널 고정폭으로 전환합니다.', chromeFontSeg),
      row('앱 UI 전체 배율', '사이드바·패널·탭 전체 크기를 조절합니다 (85%~125%).', uiZoomSeg),
      row('UI 밀도', '목록 행 높이와 여백 밀도를 조절합니다.', uiDensitySeg),
      advanced(
        row('패인 간격', '분할된 터미널 패인 사이의 여백.', gapSeg),
        row('패인 테두리 스타일', '활성 패인 강조 및 모서리 조형.', borderSeg),
        row('상태 움직임', '작업 중·승인 대기·안 본 완료 표시와 메뉴 열림에만 움직임을 씁니다. Windows의 애니메이션 끄기 설정을 따릅니다.', motionToggle),
        row('하단 상태줄 스킨', '상태줄 항목 전체의 모양: 세로 선, Powerline 화살표, 괄호, 알약.', statusSeg),
        row('타이틀바 엠블럼', '왼쪽 상단 시그니처 아이콘 스타일.', emblemSel),
        row('UI 아이콘 팩', '깨짐 없는 직선 벡터 SVG(기본), Nerd Font 글리프, 또는 순수 ASCII 기호.', iconPackSeg),
        row('터미널 캔버스 텍스처', '입력·선택을 방해하지 않는 은은한 도트·주사선·글로우 질감.', textureSeg),
        row('비활성 패인 흐리기 (%)', '포커스되지 않은 패인의 명도를 살짝 낮춥니다 (0~25%).', dimInput),
        row('Windows 11 창 재질', 'Mica 또는 Acrylic 반투명 배경 효과.', matSeg),
        row('터미널 불투명도 (%)', '터미널 화면 불투명도 (80~100%).', opacityInput),
        row('배경 워터마크', 'userData/backgrounds 폴더로 복사해 안전하게 표시합니다.', bgWatermarkSeg),
        row('배경 이미지', 'PNG·JPEG·WebP·GIF (8MB 이하).', bgPickWrap),
        row('배경 불투명도 (%)', '5~35% (가독성 보호).', bgOpacityInput),
        row('배경 블러 (px)', '0~16px.', bgBlurInput),
        row('배경 맞춤', '배치 방식.', bgFitSeg),
        row('내장 PowerShell 프롬프트', '새로 여는 PowerShell 5.1/7에 적용되는 프롬프트 테마.', promptSel),
        row('CLI 테마 브리지', '새 터미널에 HERMIT_THEME·HERMIT_SCHEME·HERMIT_ACCENT·HERMIT_PANE_ID 환경 변수를 전달합니다.', claudeStatusLineBtn),
        row('시작 화면 ASCII 배너', '빈 패널에 표시되는 터미널 아트 배너.', bannerSel),
        row('리더(Prefix) 키', '에이전트 CLI와 충돌 없이 패인·탭을 제어하는 2타 리더 키.', prefixSel))
    );
    ricingCard.querySelector('.settings-hub-card-head')?.append(resetRicing);
    pane.append(onPage('layout', ricingCard));

    // 테마 공유(꾸미기 분석 C7): 꾸미기 전부 + 터미널 모양을 파일 또는 클립보드로 주고받는다. 가져오면 바로 바뀌고 알림에서 되돌린다.
    const themeButton = (label, cls, run) => {
      const button = el('button', 'ghost ' + cls, label);
      button.type = 'button';
      button.onclick = () => Promise.resolve().then(run).catch(error => toast('테마: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }));
      return button;
    };
    const includeUserCssLabel = el('label', 'user-css-include-label');
    const includeUserCssBox = el('input');
    includeUserCssBox.type = 'checkbox';
    includeUserCssBox.checked = false;
    includeUserCssLabel.append(includeUserCssBox, el('span', '', 'Custom CSS 포함'));
    const currentTheme = async () => {
      let userCss = '';
      if (includeUserCssBox.checked) {
        const res = await api.readUserCss?.().catch(() => null);
        userCss = res?.text ?? '';
      }
      return buildTheme({ ricing: ricing(), terminal: config(), includeUserCss: includeUserCssBox.checked, userCss });
    };
    const themeActions = el('div', 'theme-share-actions');
    themeActions.append(
      themeButton('파일로 저장…', 'theme-save-btn', async () => {
        const bundle = await currentTheme();
        const saved = await api.themeExport(JSON.stringify(bundle, null, 2), bundle.name);
        if (saved) toast(`테마 '${bundle.name}'을 저장했습니다.`, { kind: 'info', timeout: 3000 });
      }),
      themeButton('파일 열기…', 'theme-open-btn', async () => {
        const file = await api.themeImport();
        if (file) applyThemeText(file.text);
      }),
      themeButton('복사', 'theme-copy-btn', async () => {
        const bundle = await currentTheme();
        await api.copy(JSON.stringify(bundle, null, 2));
        toast(`테마 '${bundle.name}' JSON을 클립보드에 복사했습니다.`, { kind: 'info', timeout: 2500 });
      }),
      themeButton('붙여넣기…', 'theme-paste-btn', () => {
        const content = toolDialog('테마 붙여넣기');
        const area = el('textarea', 'settings-hub-text theme-paste-text');
        area.rows = 10;
        area.spellcheck = false;
        area.placeholder = '{ "format": "hermit-theme", "version": 1, ... }';
        const apply = el('button', 'primary', '테마 적용');
        apply.type = 'button';
        apply.onclick = () => { try { if (applyThemeText(area.value)) byId('workbench-tools-dialog')?.close(); } catch (error) { toast('테마: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); } };
        content.append(el('p', 'tool-muted', '내보낸 Hermit 테마 JSON을 붙여 넣으세요. 적용하면 바로 바뀌고, 알림에서 되돌릴 수 있습니다.'), area, apply);
        area.focus();
      })
    );
    const themeCard = card(el('span', '', '테마 공유'),
      el('p', 'settings-hub-muted', '색 세트·상태줄·프롬프트·배너 같은 꾸미기 전부와 터미널 스킴·색·글꼴·크기·줄 간격·커서를 묶습니다. 셸 경로·단축키·스니펫은 담지 않습니다.'),
      includeUserCssLabel,
      themeActions);
    themeCard.classList.add('theme-share-card');
    pane.append(onPage('layout', themeCard));
    const overviewRow = row('대화 옆 개요', '오른쪽 패널이 닫혀 있고 글 옆이 비었을 때, 답할 것·할 일·바뀐 파일·검사·PR을 대화 옆에 작게 보입니다.', toggle(overviewOn(), setOverviewOn, '대화 옆 개요 카드'));
    overviewRow.id = 'settings-chat-overview';
    pane.append(onPage('layout', card('채팅', overviewRow)));

    // Custom CSS(user.css) 편집기 카드(보안 정화: @import·외부 url() 제거, 64KB 상한, --no-user-css 안전 모드).
    const cssToggle = toggle(Boolean(ricing().customCssEnabled), v => setR({ customCssEnabled: v }), 'Custom CSS 활성화');
    const cssArea = el('textarea', 'user-css-editor');
    cssArea.spellcheck = false;
    cssArea.placeholder = '/* @import 및 외부 url()은 보안상 자동 제거됩니다 (최대 64KB) */';
    const cssActions = el('div', 'user-css-actions');
    const cssApply = el('button', 'primary', '적용');
    cssApply.type = 'button';
    cssApply.onclick = async () => {
      try {
        const clean = window.hermitRicing?.sanitizeUserCss?.(cssArea.value) ?? cssArea.value;
        await api.writeUserCss?.(clean);
        cssArea.value = clean;
        setR({ customCssEnabled: true });
        window.hermitRicing?.applyUserCssText?.(clean);
        syncRicingControls();
        toast('Custom CSS를 저장하고 적용했습니다.', { kind: 'info', timeout: 2500 });
      } catch (error) { toast('Custom CSS: ' + (error?.message || error), { kind: 'warn', timeout: 4000 }); }
    };
    const cssDisable = el('button', 'ghost', '비활성화');
    cssDisable.type = 'button';
    cssDisable.onclick = () => { setR({ customCssEnabled: false }); syncRicingControls(); };
    const cssReset = el('button', 'ghost', '초기화');
    cssReset.type = 'button';
    cssReset.onclick = async () => {
      cssArea.value = '';
      await api.writeUserCss?.('').catch(() => {});
      setR({ customCssEnabled: false });
      syncRicingControls();
    };
    const cssOpenDir = el('button', 'ghost', '파일 폴더 열기');
    cssOpenDir.type = 'button';
    cssOpenDir.onclick = () => api.openUserCssDir?.().catch(() => {});
    const cssSafeBadge = el('span', 'settings-hub-muted', '');
    cssActions.append(cssApply, cssDisable, cssReset, cssOpenDir, cssSafeBadge);
    const userCssCard = card(el('span', '', 'Custom CSS (user.css)'),
      row('Custom CSS 활성화', 'userData/user.css를 <head> 끝에 주입합니다(@import·외부 url() 제거, 64KB 상한, --no-user-css 안전 모드).', cssToggle),
      cssArea, cssActions);
    pane.append(onPage('layout', userCssCard));
    api.readUserCss?.().then(res => {
      if (res?.text && !cssArea.value) cssArea.value = res.text;
      if (res?.safeMode) cssSafeBadge.textContent = '안전 모드(--no-user-css) 적용 중';
    }).catch(() => {});

    // 묶음을 적용하고 되돌리기를 단 알림을 띄운다. 형식이 틀리면 던진다.
    function applyThemeText(text) {
      const before = { ricing: { ...ricing() }, terminal: JSON.parse(JSON.stringify(config())) };
      const next = parseTheme(text, before);
      window.hermitRicing.update(next.ricing);
      window.hermitTerminalConfig.replace(next.terminal);
      syncRicingControls();
      render();
      const extra = [next.addedSchemes && `사용자 스킴 ${next.addedSchemes}개 추가`, next.schemeMissing && '묶음의 스킴이 없어 앱 테마를 따릅니다'].filter(Boolean).join(' · ');
      toast(`테마 '${next.name}'을 적용했습니다.` + (extra ? ' (' + extra + ')' : ''), {
        kind: 'info', timeout: 10000, eventKey: 'theme-apply-' + Date.now(),
        action: { label: '되돌리기', run: () => {
          window.hermitRicing.update(before.ricing);
          window.hermitTerminalConfig.replace(before.terminal);
          syncRicingControls();
          render();
          toast('이전 테마로 되돌렸습니다.', { kind: 'info', timeout: 2500 });
        } }
      });
      return true;
    }

    function syncRicingControls() {
      const r = ricing();
      surfaceSeg.sync(r.surface);
      syncLookCards();
      requestAnimationFrame(syncLivePreview);
      syncPaletteCards(r.palette);
      emblemSel.value = r.emblem;
      iconPackSeg.sync(r.iconPack);
      chromeFontSeg.sync(r.chromeFont);
      uiZoomSeg.sync(String(r.uiZoom));
      uiDensitySeg.sync(r.uiDensity);
      gapSeg.sync(String(r.paneGap));
      borderSeg.sync(r.borderStyle);
      textureSeg.sync(r.canvasTexture);
      dimInput.value = r.inactiveDim;
      matSeg.sync(r.windowMaterial);
      opacityInput.value = r.terminalOpacity;
      bgWatermarkSeg.sync(r.bgWatermark ?? 'none');
      bgFitSeg.sync(r.bgImageFit ?? 'cover');
      bgOpacityInput.value = r.bgImageOpacity ?? 12;
      bgBlurInput.value = r.bgImageBlur ?? 2;
      cssToggle.checked = Boolean(r.customCssEnabled);
      statusSeg.sync(r.statusbarStyle);
      motionToggle.checked = r.motion === 'on';
      promptSel.value = r.promptTheme;
      bannerSel.value = r.bannerPreset;
      if (window.hermitPrefix) prefixSel.value = currentPrefix();
    }
    const origRender = render;
    document.addEventListener('hermit-theme-change', origRender);
    return { element: pane, refresh: () => { origRender(); syncRicingControls(); } };
  }

  document.addEventListener('hermit-theme-change', render);
  return { element: pane, refresh: render };
}

const issues = [
  ['스크롤 안 됨','terminal'],['링크가 안 열림','terminal'],
  ['모델 선택·추론 수준','instructions'],['알림 안 옴','notifications']
];
window.hermitIssueDiagnostic = async index => {
  const [label,tab] = issues[index];
  let revision = 0;
  const selected = () => {
    const id = window.hermitSelection?.get()?.input?.paneId;
    const pane=currentPane();
    return !id || pane?.id===id ? pane : null;
  };
  const view = toolDialog(label+' · 진단');
  const output = el('p');
  output.setAttribute('role','status');
  const refresh = async () => {
    const ticket = ++revision;
    const pane = selected();
    const provider = window.hermitTerminalConfig.runningAgent(pane);
    const cfg = window.hermitTerminalConfig.get();
    const execution = pane?.runId;
    const target = window.hermitAgents.isAgent(provider) ? provider : (pane ? '셸' : '선택한 터미널 없음');
    const activeBuffer = pane?.terminal.buffer.active;
    const info = [
      activeBuffer?.type==='alternate' ? '대체 화면 · 휠은 CLI가 처리합니다.' : '스크롤 기록 '+(activeBuffer?.baseY ?? 0)+'줄',
      cfg.linkModifier ? 'Ctrl+클릭 · 기본 브라우저' : '클릭 · 기본 브라우저',
      'CLI 정보 확인 중…',
      appPreferences.notifications ? '알림 켜짐 · 백그라운드에서 Windows 알림 사용' : '알림 꺼짐'
    ];
    output.textContent=target+' · '+info[index];
    if (index===2) {
      const c=window.hermitAgents.isAgent(provider) ? await api.agentCapabilities(provider,{refresh:true}).catch(()=>null) : null;
      if (ticket!==revision || !view.isConnected) return;
      if (pane!==selected() || execution!==pane?.runId || provider!==window.hermitTerminalConfig.runningAgent(pane)) {
        output.textContent='대상이 변경됐습니다. 다시 조회하세요.';
        return;
      }
      output.textContent=target+' · '+(!window.hermitAgents.isAgent(provider)?'에이전트를 선택하세요.':describeSupport(c));
    }
  };
  const retry = el('button','','재조회'), settings = el('button','','관련 설정');
  retry.type=settings.type='button';
  retry.onclick=refresh;
  settings.onclick=()=>{
    toolsDialog.close();
    openAppSettings();
    selectTab(tab,true);
    requestAnimationFrame(()=>{
      const selector=['[data-key=scrollback]','[data-key=linkModifier]','#settings-agent-models','[name=notifications]'][index];
      const field=document.querySelector('#app-settings '+selector);
      if (!field) return;
      revealSetting(field);
      field.scrollIntoView({block:'center'});
      (field.querySelector('button,input') ?? field).focus({preventScroll:true});
      (field.closest('.settings-hub-row') ?? field).animate(
        [{outline:'2px solid currentColor'},{outline:'2px solid transparent'}],1500);
    });
  };
  view.append(output,retry,settings);
  await refresh();
};

// 앱 진단: 버전·상태·로그를 모은 글을 보고, 파일로 저장한다(main/diagnostics.cjs). 자동으로 보내지 않는다.
window.hermitDiagnostics = async () => {
  const text = [await api.diagnosticsText(), observeSummary(window.hermitWork?.report())].filter(Boolean).join('\n\n');
  const view = toolDialog('앱 진단');
  const pre = el('pre', 'error-detail', text);
  const action = (label, run) => { const btn = el('button', '', label); btn.type = 'button'; btn.onclick = () => Promise.resolve().then(run).catch(report); return btn; };
  const bar = el('div', 'settings-hub-inline');
  bar.append(
    action('파일로 저장…', async () => { const file = await api.diagnosticsSave(); if (file) toast('진단 파일을 저장했습니다: ' + file, { kind: 'info', timeout: 5000 }); }),
    action('복사', () => api.copy(text).then(() => toast('진단 내용을 복사했습니다.'))),
    action('로그 폴더 열기', () => api.logsOpen())
  );
  view.append(bar, pre);
};
function diagnosticsRow() {
  const btn = el('button', '', '열기');
  btn.type = 'button';
  btn.dataset.setting = 'app-diagnostics';
  btn.onclick = () => { dialog.close(); window.hermitDiagnostics().catch(report); };
  return row('앱 진단과 로그', '앱 버전·서비스 상태·최근 오류를 포함합니다. 경로와 비밀 값을 가린 내용을 확인한 뒤 복사하거나 저장하세요.', btn);
}

function buildWorkspacePane(...fieldsets) {
  const pane = section('workspace', '작업공간 & Worktree', '터미널 목록, 닫은 작업, 작업 기록, 노트, 외부 채팅, 저장된 배치, 폴더별 도구.');
  pane.append(...fieldsets.filter(Boolean).map(node => (node.querySelector('[name=execution-service]') ? onPage('service', node) : node)));
  // 선택 기능(v3 7단계): 하나씩 켜고 끈다. 꺼진 기능은 화면과 주기 작업에 아무것도 남기지 않는다.
  const featureBox = window.hermitFeatures;
  if (featureBox) pane.append(onPage('work', card('선택 기능', ...featureBox.list.map(feature => {
    const input = toggle(featureBox.isOn(feature.id), on => featureBox.set(feature.id, on), feature.name);
    input.dataset.feature = feature.id;
    return row(feature.name, feature.hint, input);
  }))));
  pane.append(onPage('service', card('문제 진단',...issues.map(([label],i)=>{
    const btn = el('button','','진단');
    btn.type='button';
    btn.onclick=()=>{dialog.close();window.hermitIssueDiagnostic(i);};
    return row(label,'현재 대상과 지원 상태 확인',btn);
  }), diagnosticsRow())));
  const layouts = el('div', 'settings-hub-list');
  const tools = el('div', 'settings-hub-inline settings-hub-tools');
  const toolButton = (label, action) => { const item = el('button', '', label); item.type = 'button'; item.onclick = () => { dialog.close(); Promise.resolve().then(action).catch(report); }; return item; };
  // 폴더별 설정은 어느 폴더인지 모르면 열지 않는다(홈 폴더에 저장되던 것, F-06).
  const inFolder = action => () => { const folder = reviewCwd(); return folder ? action(folder) : toast('어느 폴더인지 알 수 없습니다. 먼저 그 폴더의 터미널을 여세요.', { kind: 'warn' }); };
  tools.append(
    toolButton('worktree 환경 설정…', inFolder(folder => showWorktreeSetup(actionTask()?.cwd === folder ? actionTask().worktree?.root ?? folder : folder))),
    toolButton('실행 프로필…', inFolder(folder => showRunProfiles(projectDirectory(folder)))),
    toolButton('Git worktree 목록…', inFolder(folder => showWorktrees(folder))),
    toolButton('병합된 worktree 정리…', () => window.cleanupMergedWorktrees?.())
  );
  const notesFolderPath = el('small', '', '');
  const notesFolderPick = el('button', 'ghost', '폴더 선택');
  notesFolderPick.type = 'button';
  notesFolderPick.onclick = async () => { if (await window.hermitNotes?.chooseFolder()) render(); };
  const notesFolderOpen = el('button', 'ghost', '탐색기에서 열기');
  notesFolderOpen.type = 'button';
  notesFolderOpen.onclick = () => { const f = window.hermitNotes?.getFolder(); if (f) api.openInExplorer(f); };
  const notesFolderRow = el('div', 'settings-hub-row');
  const notesFolderText = el('span');
  notesFolderText.append(el('strong', '', '노트 폴더'), notesFolderPath);
  const notesFolderActions = el('span', 'settings-hub-inline');
  notesFolderActions.append(notesFolderPick, notesFolderOpen);
  notesFolderRow.append(notesFolderText, notesFolderActions);

  const autoArchiveSelect = select(
    [['3', '3일'], ['7', '7일 (기본)'], ['14', '14일'], ['30', '30일'], ['0', '끄기']],
    String(window.hermitTaskMeta?.getAutoArchiveDays?.() ?? 7),
    val => window.hermitTaskMeta?.setAutoArchiveDays?.(Number(val)),
    '닫은 작업 자동 아카이브'
  );
  // 외부 채팅(07.6): 채팅으로 보내기 뒤에 열 주소, 복사하면 바로 열기, 클립보드의 채팅 주소 연결 묻기.
  const chat = window.hermitChat?.get() ?? { target: 'chatgpt', customUrl: '', openAfterCopy: false, detectLinks: true };
  const customUrl = el('input', 'settings-hub-text');
  customUrl.type = 'url';
  customUrl.placeholder = 'https://…';
  customUrl.value = chat.customUrl;
  customUrl.disabled = chat.target !== 'custom';
  customUrl.onchange = () => window.hermitChat?.update({ customUrl: customUrl.value.trim() });
  const chatTarget = select([['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['custom', '사용자 지정']], chat.target,
    value => { window.hermitChat?.update({ target: value }); customUrl.disabled = value !== 'custom'; }, '채팅 서비스');
  const chatOpen = toggle(chat.openAfterCopy, value => window.hermitChat?.update({ openAfterCopy: value }), '복사하면 채팅 열기');
  const chatDetect = toggle(chat.detectLinks, value => window.hermitChat?.update({ detectLinks: value }), '채팅 주소 연결 묻기');
  // 터미널 목록(왼쪽 패널, 설계 §3.2)
  const listPrefs = window.hermitTerminalModel?.listPrefs;
  const listNow = () => listPrefs?.get() ?? { showShells: true, hideIdleShells: false, fields: ['project', 'branch', 'location'], wideOneLine: false };
  const showShells = toggle(listNow().showShells, value => { listPrefs?.update({ showShells: value }); hideIdle.disabled = !value; }, '일반 셸 보이기');
  const hideIdle = toggle(listNow().hideIdleShells, value => listPrefs?.update({ hideIdleShells: value }), '유휴 셸 숨기기');
  hideIdle.disabled = !listNow().showShells;
  const motionPrefs = window.hermitTerminalModel?.motionPrefs;
  const motionNow = () => motionPrefs?.get?.() ?? { progressRing: true, strongProgress: false, disableAnimations: false };
  const ringToggle = toggle(motionNow().progressRing, value => motionPrefs?.update?.({ progressRing: value }), '진행 링');
  const disableAnimToggle = toggle(motionNow().disableAnimations, value => motionPrefs?.update?.({ disableAnimations: value }), '애니메이션 끄기');
  pane.append(card('터미널 목록',
    row('일반 셸 보이기', '끄면 에이전트 터미널만 보입니다. 실패·실행 중인 셸은 그래도 보입니다.', showShells),
    row('유휴 셸 숨기기', '할 일이 없는 셸 줄을 숨깁니다.', hideIdle),
    row('진행 링', '작업 중인 세션의 에이전트 마크 둘레에 단색 회전 링을 표시합니다.', ringToggle),
    row('애니메이션 끄기', '진행 링과 작업 중 회전 아이콘의 움직임을 멈춥니다.', disableAnimToggle)));
  // 외부 PowerShell 연결(설계 §3.7, 6단계): hermit status는 늘 읽을 수 있고, 입력·닫기 같은 제어는 여기서 켤 때만.
  const profileLine = el('code', 'settings-hub-code', '확인하는 중…');
  const copyProfile = el('button', 'ghost', '복사');
  copyProfile.type = 'button';
  copyProfile.disabled = true;
  api.statusInfo?.().then(info => {
    profileLine.textContent = '. "' + info.profile + '"';
    copyProfile.disabled = false;
    copyProfile.onclick = () => api.copy(profileLine.textContent).then(() => toast('$PROFILE에 넣을 줄을 복사했습니다.', { kind: 'info', timeout: 2500 })).catch(report);
  }).catch(() => { profileLine.textContent = '상태 파이프를 열지 못했습니다.'; });
  const profileRow = el('div', 'settings-hub-row settings-hub-field');
  const profileText = el('span');
  profileText.append(el('strong', '', '$PROFILE에 넣을 줄'),
    el('small', '', '외부 PowerShell에서 hermit status [-Watch]를 쓰고, 직접 친 claude·codex·agy가 실행 기록에 외부 셸 실행으로 올라갑니다. Hermit 터미널에는 이미 있습니다.'));
  const profileValue = el('span', 'settings-hub-inline');
  profileValue.append(profileLine, copyProfile);
  profileRow.append(profileText, profileValue);
  const externalControl = toggle(window.hermitStatusControl?.get() ?? false, value => window.hermitStatusControl?.set(value), '외부 제어 허용');
  const externalAgents = toggle(window.hermitStatusControl?.getAgents?.() ?? false, value => window.hermitStatusControl?.setAgents?.(value), '에이전트 터미널도 허용');
  // T24: 제어 설정은 userData/control.json에 있어 창이 꺼져 있어도 CLI·실행 서비스에 적용된다. 환경 변수로 끈 항목은 이유를 보인다.
  const jobsControl = toggle(window.hermitStatusControl?.state?.()?.stored?.jobs ?? true, value => window.hermitStatusControl?.setItem?.('jobs', value), '독립 작업 시작·취소 허용');
  const startControl = toggle(window.hermitStatusControl?.state?.()?.stored?.start ?? false, value => window.hermitStatusControl?.setItem?.('start', value), '실행 시작 허용');
  const pipelinesControl = toggle(window.hermitStatusControl?.state?.()?.stored?.pipelines ?? false, value => window.hermitStatusControl?.setItem?.('pipelines', value), '파이프라인 제어 허용');
  // H3 Hermit MCP: 허용(control.json mcp)과 Claude Code·Codex 등록(버튼을 누를 때만 공식 명령으로).
  const mcpControl = toggle(window.hermitStatusControl?.state?.()?.stored?.mcp ?? false, value => window.hermitStatusControl?.setItem?.('mcp', value), 'MCP 서버 허용');
  const mcpSummary = el('span', 'settings-hub-muted', '확인 중…');
  const mcpAdd = el('button', 'ghost', 'Claude Code·Codex에 등록');
  mcpAdd.type = 'button';
  const mcpRemove = el('button', 'ghost', '해제');
  mcpRemove.type = 'button';
  const renderMcp = status => {
    const done = [status?.claude && 'Claude Code', status?.codex && 'Codex'].filter(Boolean);
    mcpSummary.textContent = done.length ? '등록됨: ' + done.join(', ') : '등록 안 됨';
    mcpRemove.hidden = !done.length;
  };
  const refreshMcp = () => api.mcpStatus?.().then(renderMcp).catch(() => { mcpSummary.textContent = '조회 실패'; });
  const runMcp = action => async () => {
    try {
      const res = await api.mcpRegister?.(action);
      const parts = (res?.results ?? []).map(r => r.label + ': ' + (r.skipped === 'not-installed' ? '설치 안 됨' : r.dryRun ? '미리 보기' : r.ok ? (action === 'add' ? '등록함' : '해제함') : '실패'));
      const failed = (res?.results ?? []).some(r => !r.ok && !r.skipped);
      toast('Hermit MCP ' + (action === 'add' ? '등록' : '해제') + ' · ' + parts.join(' · '), { kind: failed ? 'warn' : 'info', timeout: 6000 });
      window.hermitMcpLast = res;
      await refreshMcp();
    } catch (error) { report(error); }
  };
  mcpAdd.onclick = runMcp('add');
  mcpRemove.onclick = runMcp('remove');
  const mcpControls = el('span', 'settings-hub-inline');
  mcpControls.append(mcpSummary, mcpAdd, mcpRemove);
  const controlNote = el('p', 'settings-hub-empty', '');
  // H2: 최근 외부 제어(누가·무엇을·대상·결과)와 범위 토큰. 입력한 글은 기록에 없다.
  // styles.css를 늘리지 않고 기존 muted 글씨에 세로 목록 배치만 준다.
  const auditList = el('div', 'settings-hub-audit');
  const tokenList = el('div', 'settings-hub-audit');
  for (const box of [auditList, tokenList]) box.style.cssText = 'display:grid;gap:2px;max-width:460px;text-align:right';
  const when = at => new Date(at).toLocaleString('ko-KR', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const renderAudit = async () => {
    const [entries, tokens] = await Promise.all([api.controlAudit?.(8) ?? [], api.controlTokens?.() ?? []]);
    auditList.replaceChildren(...(entries.length ? entries.slice().reverse().map(e => el('div', 'settings-hub-muted settings-hub-audit-row',
      when(e.at) + '  ' + e.origin + (e.token ? '(' + e.token + ')' : '') + '  ' + e.op + '  ' + String(e.target ?? '-').slice(0, 24) + '  ' + (e.ok ? 'ok' : '거절 ' + (e.code ?? ''))))
      : [el('div', 'settings-hub-muted', '아직 없음')]));
    const active = tokens.filter(t => t.status === 'active');
    tokenList.replaceChildren(...(active.length ? active.map(t => {
      const line = el('div', 'settings-hub-muted settings-hub-audit-row settings-hub-inline');
      const revoke = el('button', 'ghost', '회수');
      revoke.type = 'button';
      revoke.onclick = async () => { await api.controlTokenRevoke?.(t.id); toast('범위 토큰 ' + t.name + '을(를) 회수했습니다.', { kind: 'info', timeout: 2400 }); renderAudit().catch(report); };
      line.append(el('span', '', t.name + '  ' + t.allow.join(',') + '  ' + (t.project ? t.project.split(/[\\/]/).filter(Boolean).at(-1) : '모든 프로젝트') + '  ~' + when(t.expiresAt)), revoke);
      return line;
    }) : [el('div', 'settings-hub-muted', '없음 (hermit token create로 만듭니다)')]));
  };
  const showControl = state => {
    if (!state?.stored) return;
    externalControl.checked = state.stored.input;
    externalAgents.checked = state.stored.agentPanes;
    jobsControl.checked = state.stored.jobs;
    startControl.checked = state.stored.start;
    pipelinesControl.checked = state.stored.pipelines;
    mcpControl.checked = state.stored.mcp;
    const forced = Object.entries(state.reasons ?? {}).map(([key, why]) => key + ' ← ' + why);
    controlNote.textContent = '창이 꺼져 있어도 적용됩니다(control.json). hermit control로도 바꿀 수 있습니다.' + (forced.length ? ' 환경 변수로 꺼짐: ' + forced.join(', ') : '');
  };
  // 설정 화면은 앱 시작 때 한 번 만들어진다. 열 때마다 control.json·감사 기록·토큰을 다시 읽는다(창 밖 CLI가 바꾼 값).
  const refreshControl = () => { window.hermitStatusControl?.refresh?.()?.then(showControl).catch(() => {}); renderAudit().catch(() => {}); refreshMcp(); };
  window.hermitSettingsControlRefresh = refreshControl;
  refreshControl();
  const skillSummary = el('span', 'settings-hub-muted', '확인 중…');
  const installSkillBtn = el('button', 'ghost', 'Skill 설치');
  installSkillBtn.type = 'button';
  const removeSkillBtn = el('button', 'ghost', '제거');
  removeSkillBtn.type = 'button';
  const renderSkillStatus = list => {
    if (!Array.isArray(list)) { skillSummary.textContent = '지원되지 않음'; return; }
    const done = list.filter(item => item.installed).map(item => item.label);
    const edited = list.filter(item => item.modified).map(item => item.label);
    skillSummary.textContent = (done.length ? '설치됨: ' + done.join(', ') : '미설치') + (edited.length ? ' · 직접 고친 파일은 그대로 둡니다: ' + edited.join(', ') : '');
    removeSkillBtn.hidden = !done.length;
  };
  api.agentSkillStatus?.().then(renderSkillStatus).catch(() => { skillSummary.textContent = '조회 실패'; });
  // 못 한 것과 일부러 남긴 것을 성공과 나눠 알린다.
  const skillToast = (res, done) => {
    if (res?.errors?.length) return toast('Skill 처리에 실패한 곳이 있습니다: ' + res.errors.map(item => item.id + ' ' + item.message).join(' / '), { kind: 'error' });
    return toast(res?.kept?.length ? '직접 고친 파일은 그대로 두었습니다: ' + res.kept.map(item => item.file).join(', ') : done, { kind: 'info', timeout: res?.kept?.length ? 6000 : 2600 });
  };
  installSkillBtn.onclick = async () => {
    try {
      const res = await api.agentSkillInstall?.();
      renderSkillStatus(res?.status);
      skillToast(res, 'hermit-orchestrator Skill을 설치했습니다.');
    } catch (error) { report(error); }
  };
  removeSkillBtn.onclick = async () => {
    try {
      const res = await api.agentSkillUninstall?.();
      renderSkillStatus(res?.status);
      skillToast(res, 'hermit-orchestrator Skill을 제거했습니다.');
    } catch (error) { report(error); }
  };
  const skillControls = el('span', 'settings-hub-inline');
  skillControls.append(skillSummary, installSkillBtn, removeSkillBtn);
  if (window.hermitKnowledge) pane.append(onPage('connect', card('참고 자료', window.hermitKnowledge.settingsRows())));
  pane.append(onPage('connect', card('외부 PowerShell 연결',
    profileRow,
    row('외부 제어 허용', 'hermit agent·send·close로 터미널에 입력을 보내거나 닫습니다. 끄면 상태 읽기·wait만 됩니다(기본).', externalControl),
    row('MCP 서버 허용', 'Claude Code·Codex 안의 에이전트가 hermit_runs·hermit_output·hermit_wait·hermit_input 같은 도구로 터미널을 다룹니다. 입력·시작은 위 허용을 따로 따르고, 자기 터미널에는 입력할 수 없습니다(기본 꺼짐).', mcpControl),
    row('Hermit MCP 등록', 'claude mcp add·codex mcp add로 사용자 범위에 hermit 서버를 넣습니다(누를 때만). 설정 파일을 직접 고치지 않습니다.', mcpControls),
    controlNote,
    advanced(
      row('에이전트 터미널도 허용', '켜면 에이전트가 도는 터미널에도 입력·닫기를 받습니다. 앱 안의 에이전트도 연결 파일을 읽을 수 있어, 켜 두면 한 에이전트가 다른 에이전트의 승인 화면에 입력할 수 있습니다(기본 꺼짐).', externalAgents),
      row('독립 작업 시작·취소 허용', 'hermit job start·submit·approve·cancel을 받습니다. 끄면 목록·조회만 됩니다(기본 켬, 예전과 같음).', jobsControl),
      row('실행 시작 허용', 'hermit run start로 새 Hermit 터미널을 엽니다. 창이 꺼져 있으면 실행 서비스가 띄우고, 창을 켜면 탭으로 받아들입니다(기본 꺼짐).', startControl),
      row('파이프라인 제어 허용', 'hermit pipeline cancel·approve·resume으로 파이프라인·DAG를 다룹니다. 창이 켜져 있어야 합니다(기본 꺼짐).', pipelinesControl),
      row('최근 외부 제어', 'CLI·MCP·범위 토큰이 터미널·파이프라인을 건드린 기록입니다(hermit audit). 입력한 글은 남기지 않습니다.', auditList),
      row('범위 토큰', '스크립트·에이전트에 프로젝트·권한을 좁혀 넘기는 토큰입니다(hermit token). 같은 계정의 프로그램을 막는 보안 경계는 아닙니다.', tokenList),
      row('Hermit 오케스트레이션 Skill', '에이전트가 HERMIT_ENV=1 가드를 확인하고 hermit agent prompt/wait로 협업하도록 공식 SKILL.md를 설치합니다.', skillControls)),
    el('p', 'settings-hub-empty', 'Zellij(0.44 이상, Windows 지원)를 쓰면 hermit zellij가 왼쪽에 상태 목록을 둔 배치를 만듭니다(실험).'))));
  // 프리셋 공유(Phase 5, F21): 파이프라인 프리셋·역할, 저장된 배치, 터미널 프로필을 JSON 파일로 내보내고 가져온다.
  const shareBox = el('div', 'settings-hub-inline preset-share');
  const shareChecks = [['pipelines', '파이프라인 프리셋·역할'], ['layouts', '터미널 배치'], ['profiles', '터미널 프로필(환경 변수 제외)']].map(([key, label]) => {
    const box = el('input');
    box.type = 'checkbox';
    box.checked = true;
    box.dataset.include = key;
    const wrap = el('label', 'settings-hub-check');
    wrap.append(box, document.createTextNode(' ' + label));
    shareBox.append(wrap);
    return box;
  });
  const shareExport = el('button', 'ghost', '내보내기…');
  shareExport.type = 'button';
  shareExport.onclick = () => {
    const include = Object.fromEntries(shareChecks.map(box => [box.dataset.include, box.checked]));
    if (!Object.values(include).some(Boolean)) { toast('내보낼 항목을 하나 이상 고르세요.', { kind: 'warn' }); return; }
    window.hermitPresetShare?.exportBundle(include).catch(report);
  };
  const shareImport = el('button', 'ghost', '가져오기…');
  shareImport.type = 'button';
  shareImport.onclick = () => window.hermitPresetShare?.importBundle().then(result => { if (result?.applied) render(); }).catch(report);
  const shareActions = el('span', 'settings-hub-inline');
  shareActions.append(shareExport, shareImport);
  // row()는 <label>이라 안에 체크박스·단추를 여럿 두면 글을 눌러도 첫 체크박스가 바뀐다. 여기서는 div로 둔다.
  const plainRow = (...args) => { const line = row(...args); const div = el('div', line.className); div.append(...line.childNodes); return div; };
  const shareCard = card('프리셋 공유',
    plainRow('담을 항목', '다른 PC나 팀원과 나눌 묶음(JSON)입니다. 배치의 폴더 경로는 그대로 담깁니다.', shareBox),
    plainRow('파일', '가져오면 같은 ID·같은 폴더의 항목은 가져온 것으로 바뀝니다. 가져오기 전에 개수와 실행 파일을 보여 줍니다.', shareActions));
  pane.append(card('닫은 작업',
    row('닫은 작업 자동 아카이브', '고정하지 않은 닫은 작업을 지정한 기간 뒤 아카이브로 옮깁니다.', autoArchiveSelect)),
    card('Markdown 노트', notesFolderRow),
    onPage('connect', card('외부 채팅',
      row('채팅 서비스', '채팅으로 보내기(Ctrl+Shift+M) 뒤에 열 주소입니다.', chatTarget),
      row('사용자 지정 주소', '사용자 지정을 고르면 이 주소를 엽니다.', customUrl),
      row('복사하면 바로 열기', '끄면 알림의 단추로 엽니다.', chatOpen),
      row('채팅 주소 연결 묻기', '창으로 돌아왔을 때 클립보드에 채팅 대화 주소가 있으면 지금 작업에 연결할지 묻습니다.', chatDetect))),
    card('저장된 터미널 배치', layouts), shareCard, card('폴더별 도구', tools));
  const gitIdentityCard = buildGitIdentityCard();
  // T26 원격 실행기(SSH): 등록·연결 확인·실행기 설치·최근 원격 실행은 remote-ui.mjs가 만든다.
  pane.append(onPage('connect', gitIdentityCard.element), onPage('connect', buildRemoteCard(card)));
  function render() {
    gitIdentityCard.refresh();
    const nf = window.hermitNotes?.getFolder() || '';
    notesFolderPath.textContent = nf || '미지정 (임시 폴더에 저장됩니다)';
    notesFolderOpen.hidden = !nf;
    const saved = loadToolSettings(layoutKey);
    const keys = Object.keys(saved);
    layouts.replaceChildren(...(keys.length ? keys.map(key => {
      const entry = saved[key];
      const line = el('div', 'settings-hub-row');
      const text = el('span');
      text.append(el('strong', '', entry.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? entry.cwd), el('small', '', entry.cwd + ' · 터미널 ' + layoutSize(entry.tree) + '개'));
      const actions = el('span', 'settings-hub-inline');
      const open = el('button', 'ghost', '열기');
      open.type = 'button';
      open.onclick = () => { dialog.close(); restoreWorkspaceLayout(entry).catch(report); };
      const remove = el('button', 'ghost', '삭제');
      remove.type = 'button';
      remove.onclick = async () => {
        if (!await confirmAction({ title: '저장한 배치 1개를 삭제할까요?', target: key, result: '열린 작업은 유지됩니다. 삭제한 배치는 복구할 수 없습니다.', confirmLabel: '1개 삭제', danger: true })) return;
        const next = loadToolSettings(layoutKey);
        if (JSON.stringify(next[key]) !== JSON.stringify(entry)) return render();
        delete next[key];
        localStorage.setItem(layoutKey, JSON.stringify(next));
        render();
      };
      actions.append(open, remove);
      line.append(text, actions);
      return line;
    }) : [el('p', 'settings-hub-empty', '저장된 배치가 없습니다. 패널 메뉴(…)의 "현재 배치 저장"으로 만들 수 있습니다.')]));
  }
  return { element: pane, refresh: render };
}

const builders = {};
const dirtyChecks = [];

// 탭의 카드 가운데 고른 화면의 것만 남긴다. 숨김은 data-page-off로만 해 찾기(hidden)와 섞이지 않는다.
let activePage = homeOf('appearance');
const pageButtons = new Map();
const pagePicker = el('select', 'settings-page-picker');
pagePicker.setAttribute('aria-label', '설정 분류 선택');
pagePicker.onchange = () => pageButtons.get(pagePicker.value)?.click();
const focusPage = id => (pagePicker.offsetWidth ? pagePicker : pageButtons.get(id))?.focus({ preventScroll: true });
function showPage(page) {
  activePage = page;
  pagePicker.value = page.id;
  for (const [id, btn] of pageButtons) { const on = id === page.id; btn.setAttribute('aria-selected', String(on)); btn.tabIndex = on ? 0 : -1; }
  for (const [tab, elements] of panes) for (const pane of elements) for (const node of pane.children) {
    const head = node.classList.contains('settings-hub-section-head') && !node.dataset.settingsPage;
    node.toggleAttribute('data-page-off', head || pageOf(tab, node.dataset.settingsPage) !== page);
  }
  const head = dialog.querySelector('.settings-page-head');
  if (head) { head.querySelector('h3').textContent = page.label; head.querySelector('p').textContent = page.hint; head.querySelector('.settings-scope').textContent = page.scope ? '적용 범위: ' + page.scope : ''; }
}
function selectPage(pageId, focus = false) {
  const page = pageById(pageId);
  if (!page) return;
  selectTab(page.tab, false, page);
  if (focus) focusPage(page.id);
}
/** 어느 카드 안의 것이든 보이게 한다(진단·상태줄에서 그 항목으로 바로 갈 때). */
function revealSetting(node) {
  const pane = node?.closest('[data-settings-pane]'), top = [...body().children].find(item => item.contains(node));
  if (!pane || !top) return;
  const tab = [...panes].find(([, elements]) => elements.includes(top))?.[0];
  const box = [...top.children].find(item => item.contains(node));
  selectPage(pageOf(tab, box?.dataset.settingsPage).id);
  node.scrollIntoView({ block: 'center' });
}
const body = () => dialog.querySelector('.settings-hub-body');

function selectTab(tabId, focus = false, page = homeOf(tabId)) {
  if (!TABS.some(tab => tab.id === tabId)) return;
  activeTab = tabId;
  showPage(page);
  for (const [id, elements] of panes) for (const node of elements) node.hidden = id !== tabId;
  const scrollBody = dialog.querySelector('.settings-hub-body');
  if (scrollBody) scrollBody.scrollTop = 0;
  if (focus) focusPage(page.id);
  if (dialog?.open) builders[tabId]?.refresh?.();
}

function refreshActiveTab() { builders[activeTab]?.refresh?.(); }

function initSettingsHub() {
  if (!dialog || !form || dialog.classList.contains('settings-hub')) return;
  dialog.classList.add('settings-hub');
  // 184px 분류와 22px 간격을 빼고 본문이 420px일 때 접는다.
  let compact = false;
  const sizing = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (!width || !dialog.open) return;
    const next = compact ? width < 642 : width <= 626;
    if (next === compact) return;
    const focused = document.activeElement;
    const move = focused === pagePicker || focused?.closest?.('.settings-page-group');
    compact = next;
    form.toggleAttribute('data-single-column', compact);
    if (move) focusPage(activePage.id);
  });
  sizing.observe(form);
  const notificationsFieldset = form.elements['notifications']?.closest('fieldset');
  // 실행 서비스(실험) 묶음은 예전에 탭 묶음 위에 그대로 남아 설정 창 높이의 3분의 1을 차지했다. 작업공간 탭으로 옮긴다.
  const serviceFieldset = form.elements['execution-service']?.closest('fieldset');
  const recordFieldset = form.elements['keep-requests']?.closest('fieldset');
  const actionsBar = form.querySelector(':scope > .actions');
  const shell = el('div', 'settings-hub-shell');
  const nav = el('nav', 'settings-hub-nav');
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', '설정 분류');
  nav.setAttribute('aria-orientation', 'vertical');
  const searchInput = el('input', 'settings-hub-search');
  searchInput.id = 'settings-hub-search';
  searchInput.type = 'search';
  searchInput.placeholder = '설정 검색…';
  searchInput.setAttribute('aria-label', '설정 검색');
  nav.append(searchInput, pagePicker);
  searchInput.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !searchInput.value || event.isComposing) return;
    event.stopPropagation();
    event.preventDefault();
    searchInput.value = '';
    applySettingsSearch('');
  });

  // 목록: 묶음 아래 작은 화면들(core/settings-pages.mjs).
  for (const { group, pages } of pageGroups()) {
    const box = el('div', 'settings-page-group');
    box.setAttribute('role', 'presentation');
    box.append(el('span', '', group));
    for (const page of pages) {
      const btn = el('button', 'settings-page-tab', page.label);
      btn.type = 'button';
      btn.dataset.settingsPageId = page.id;
      btn.setAttribute('role', 'tab');
      btn.onclick = () => {
        if (searchInput.value) { searchInput.value = ''; applySettingsSearch(''); }
        selectPage(page.id);
      };
      pagePicker.add(new Option(group + ' / ' + page.label, page.id));
      pageButtons.set(page.id, btn);
      box.append(btn);
    }
    nav.append(box);
  }
  // 세로 탭 목록: 위아래 화살표, Home·End로 옮긴다.
  nav.addEventListener('keydown', event => {
    if (event.target === searchInput || event.target === pagePicker) return;
    const ids = [...pageButtons.keys()], index = ids.indexOf(activePage.id);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: ids.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectPage(ids[(next + ids.length) % ids.length], true);
  });
  const body = el('div', 'settings-hub-body');
  body.setAttribute('role', 'tabpanel');
  const pageHead = el('div', 'settings-page-head');
  pageHead.append(el('h3'), el('p', 'settings-hub-muted'), el('p', 'settings-scope'));
  const results = el('p', 'settings-search-summary');
  results.setAttribute('role', 'status');
  results.hidden = true;
  body.append(pageHead, results);
  const add = (id, built) => {
    builders[id] = built;
    panes.set(id, [built.element]);
    body.append(built.element);
    if (built.dirty) dirtyChecks.push(built.dirty);
  };
  add('appearance', buildAppearancePane());
  add('terminal', buildTerminalPane());
  add('profiles', buildProfilesPane());
  add('workspace', buildWorkspacePane(recordFieldset, serviceFieldset));
  add('instructions', buildInstructionsTab());
  add('notifications', buildNotificationsPane(notificationsFieldset));
  add('shortcuts', buildShortcutsPane(() => activeTab));
  shell.append(nav, body);

  function applySettingsSearch(raw) {
    // C7: 동의어로 넓힌 검색어 묶음(하나라도 맞으면 보인다). 행의 data-search-keywords도 함께 본다.
    const alternatives = settingsQueryAlternatives(raw);
    const tokens = alternatives[0] ?? [];
    body.toggleAttribute('data-searching', tokens.length > 0);
    results.hidden = !tokens.length;
    const hits = new Set();
    body.scrollTop = 0;
    for (const [id, elements] of panes) {
      for (const paneEl of elements) {
        const rows = paneEl.querySelectorAll('.settings-hub-row, .app-setting-row, .cli-status-item');
        const cards = paneEl.querySelectorAll('.settings-hub-card, fieldset');
        const folds = paneEl.querySelectorAll('.settings-hub-advanced');
        if (!tokens.length) {
          for (const r of rows) r.hidden = false;
          for (const c of cards) c.hidden = false;
          for (const box of folds) { box.hidden = false; if (box.dataset.searchOpened) { box.open = false; delete box.dataset.searchOpened; } }
          paneEl.hidden = id !== activeTab;
          continue;
        }
        let anyInPane = false;
        for (const r of rows) {
          const cardHead = r.closest('.settings-hub-card, fieldset')?.querySelector('.settings-hub-card-head, legend')?.textContent ?? '';
          const ariaLabels = [...r.querySelectorAll('[aria-label]')].map(n => n.getAttribute('aria-label')).join(' ');
          const page = pageOf(id, r.closest('[data-settings-page]')?.dataset.settingsPage);
          const haystack = (page.group + ' ' + page.label + ' ' + (r.textContent ?? '') + ' ' + cardHead + ' ' + ariaLabels + ' ' + (r.dataset.searchKeywords ?? '')).toLowerCase();
          const normalizeKey = value => value.toLowerCase().replace(/control/g, 'ctrl').replace(/[+\s-]/g, '');
          const combo = r.querySelector('.keymap-key, kbd')?.textContent;
          const hit = matchesSettingsQuery(haystack, alternatives) ||
            Boolean(combo && normalizeKey(raw) && normalizeKey(combo).includes(normalizeKey(raw)));
          r.hidden = !hit;
          if (hit) anyInPane = true;
        }
        // 접힌 '고급'에서 찾았으면 펼쳐 보이고, 검색을 지우면 다시 접는다.
        for (const box of folds) {
          box.hidden = ![...box.querySelectorAll('.settings-hub-row, .cli-status-item')].some(r => !r.hidden);
          if (!box.hidden && !box.open) { box.open = true; box.dataset.searchOpened = 'true'; }
        }
        for (const c of cards) {
          const cardRows = [...c.querySelectorAll('.settings-hub-row, .app-setting-row, .cli-status-item')];
          if (!cardRows.length) {
            c.hidden = !matchesSettingsQuery(c.textContent ?? '', alternatives);
          } else c.hidden = !cardRows.some(r => !r.hidden);
          if (!c.hidden) {
            anyInPane = true;
            const page = pageOf(id, c.closest('[data-settings-page]')?.dataset.settingsPage);
            c.dataset.resultPath = page.group + ' / ' + page.label;
            hits.add(page.id);
          }
        }
        paneEl.hidden = !anyInPane;
      }
    }
    results.textContent = hits.size ? '설정 ' + hits.size + '개 분류에서 찾음 · Esc로 검색 닫기' : '일치하는 설정이 없습니다. Esc로 검색을 지우세요.';
  }
  searchInput.addEventListener('input', () => applySettingsSearch(searchInput.value));

  // 화이트리스트 설정 JSON 내보내기 / 가져오기 (백업·기기 간 동기화)
  const backupKeys = [
    'hermit-terminal-config-v1', 'hermit-ricing-v1', 'hermit-prefix-v1', 'hermit-keybindings-v1',
    'hermit-snippets-v1', 'hermit-space-meta-v1', 'hermit-terminal-list-v1', 'hermit-profiles-v1', 'hermit-watchers-v1'
  ];
  const backupNames = ['터미널', '화면 구성', '리더 키', '단축키', '스니펫', '프로젝트 꾸미기', '터미널 목록', '프로필', '감시 규칙'];
  const backupName = key => backupNames[backupKeys.indexOf(key)] || key;
  const exportBtn = el('button', 'ghost settings-backup-btn', '설정 내보내기');
  exportBtn.type = 'button';
  exportBtn.title = '터미널·라이싱·단축키·스니펫 설정을 JSON으로 복사합니다';
  exportBtn.onclick = async () => {
    const excluded = [];
    const payload = { version: 1, exportedAt: new Date().toISOString(), values: {} };
    for (const key of backupKeys) {
      const val = localStorage.getItem(key);
      if (val === null) continue;
      // 일부 필드를 빈 값으로 복원하는 일을 막기 위해 민감한 묶음 전체를 뺀다.
      if (maskBackupSecrets(val).masked || /"(?:env|environment|password|token|api[_-]?key|secret)"\s*:/i.test(val)) excluded.push(backupName(key));
      else payload.values[key] = val;
    }
    try {
      if (!await confirmAction({
        title: '설정 JSON을 복사할까요?',
        target: Object.keys(payload.values).map(backupName).join(', ') || '내보낼 항목 없음',
        result: excluded.length ? '민감한 값이 있을 수 있어 제외 · ' + excluded.join(', ') : '스니펫과 개인 경로가 포함될 수 있습니다.',
        confirmLabel: '복사'
      })) return;
      await api.copy(JSON.stringify(payload, null, 2));
      toast('설정 JSON을 클립보드에 복사했습니다.', { kind: 'info', timeout: 2200 });
    } catch (error) { report(error); }
  };
  const importBtn = el('button', 'ghost settings-backup-btn', '설정 가져오기…');
  importBtn.type = 'button';
  importBtn.onclick = () => {
    const content = toolDialog('설정 JSON 가져오기');
    const note = el('p', 'tool-muted', '내보낸 Hermit 설정 JSON을 붙여 넣고 적용을 누르세요.');
    const area = el('textarea', 'settings-hub-text');
    area.rows = 10;
    area.spellcheck = false;
    area.placeholder = '{ "version": 1, "values": { ... } }';
    const applyBtn = el('button', 'primary', '가져오기 적용');
    applyBtn.type = 'button';
    applyBtn.onclick = async () => {
      try {
        const source = area.value;
        const parsed = JSON.parse(source);
        const values = parsed?.values && typeof parsed.values === 'object' ? parsed.values : null;
        if (!values) throw new Error('올바른 Hermit 설정 JSON 형식이 아닙니다.');
        const before = new Map(backupKeys.map(key => [key, localStorage.getItem(key)]));
        const changed = backupKeys.filter(key => typeof values[key] === 'string' && before.get(key) !== values[key]);
        if (!changed.length) throw new Error('달라지는 설정이 없습니다.');
        if (!await confirmAction({
          title: '변경될 설정을 확인하세요',
          target: changed.map(backupName).join(', '),
          details: [['유지', backupKeys.filter(key => !changed.includes(key)).map(backupName).join(', ') || '없음']],
          result: '기존 값을 덮어씁니다. 일부 설정은 앱을 다시 시작해야 반영됩니다.',
          confirmLabel: '가져오기 적용', danger: true
        })) return;
        if (!area.isConnected || area.value !== source || changed.some(key => localStorage.getItem(key) !== before.get(key))) throw new Error('설정이 변경되었습니다. 다시 확인하세요.');
        const written = [];
        try {
          for (const key of changed) {
            localStorage.setItem(key, values[key]);
            written.push(key);
          }
        } catch (error) {
          const missed = [];
          for (const key of written.reverse()) {
            try {
              const previous = before.get(key);
              if (previous == null) localStorage.removeItem(key);
              else localStorage.setItem(key, previous);
            } catch { missed.push(backupName(key)); }
          }
          throw new Error('설정을 저장하지 못했습니다. ' + (missed.length ? '복구 필요 · ' + missed.join(', ') : '기존 설정을 유지했습니다.') + ' ' + error.message);
        }
        const applied = written.length;
        window.hermitRicing?.apply?.();
        window.hermitTerminalConfig?.applyAll?.();
        refreshActiveTab();
        byId('workbench-tools-dialog')?.close();
        toast(applied + '개 설정 항목을 복원했습니다. (일부 항목은 재시작 시 완전 반영)', { kind: 'info', timeout: 3000 });
      } catch (error) {
        toast('설정 가져오기 실패: ' + (error.message || error), { kind: 'warn', timeout: 3000 });
      }
    };
    content.append(note, area, applyBtn);
  };
  if (actionsBar) {
    const backup = el('select', 'settings-backup-picker');
    backup.setAttribute('aria-label', '설정 백업과 가져오기');
    for (const label of ['더 보기', exportBtn.textContent, importBtn.textContent]) backup.add(new Option(label));
    backup.onchange = () => {
      const target = [null, exportBtn, importBtn][backup.selectedIndex];
      backup.selectedIndex = 0;
      target?.click();
    };
    actionsBar.prepend(backup, exportBtn, importBtn);
    form.insertBefore(shell, actionsBar);
  } else form.append(shell);
  selectTab('appearance');
  // 대화상자가 열릴 때 지금 탭의 내용을 새로 읽는다.
  new MutationObserver(() => {
    if (!dialog.open) return;
    if (searchInput.value) { searchInput.value = ''; applySettingsSearch(''); }
    showPage(activePage.tab === activeTab ? activePage : homeOf(activeTab));
    focusPage(activePage.id);
    body.scrollTop = 0;
    refreshActiveTab();
  }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  // 저장하지 않은 지침 편집이 있으면 닫기 전에 확인한다.
  dialog.addEventListener('cancel', async event => {
    if (!dirtyChecks.some(check => check())) return;
    event.preventDefault();
    if (await confirmAction({ title: '저장하지 않은 변경이 있습니다', result: '지침 파일에서 고친 내용이 사라집니다.', confirmLabel: '버리고 닫기', danger: true })) dialog.close();
  });
}

// 설정 화면은 처음 쓸 때 만든다. 시작 때 만들면 열지도 않은 화면의 요소 2,500개를 늘 들고 있는다.
const built = use => (...args) => { initSettingsHub(); return use(...args); };

window.openTerminalSettings = () => { openAppSettings(); selectTab('terminal'); };
window.hermitSettingsHub = {
  ensure: initSettingsHub, // 창을 열기 직전에 openAppSettings가 부른다
  selectTab: built(selectTab),
  refresh: built(refreshActiveTab),
  currentTab: () => activeTab,
  selectPage: built(selectPage),
  reveal: built(revealSetting),
  currentPage: () => activePage.id,
  pages: pageGroups().flatMap(({ pages }) => pages.map(page => page.id)),
  tabs: TABS.map(tab => tab.id)
};
