const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('terminal-schemes는 20종 스킴을 제공하고 Vesper·Rosé Pine·CRT를 포함한다', async () => {
  const { schemes, resolveScheme } = await load('renderer/core/terminal-schemes.mjs');
  const ids = Object.keys(schemes);
  assert.ok(ids.length >= 20, '스킴 개수: ' + ids.length);
  for (const id of ['vesper', 'rose-pine', 'kanagawa-wave', 'everforest-dark', 'nord', 'phosphor-green', 'amber-crt']) {
    assert.ok(schemes[id], id + ' 스킴 존재');
    assert.match(schemes[id].colors.background, /^#[0-9a-f]{6}$/i);
  }
  assert.equal(resolveScheme('vesper', 'dark').id, 'vesper');
});

test('ricing.normalizeRicing은 잘못된 입력을 안전한 기본값으로 정규화한다', async () => {
  const { normalizeRicing, defaults } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(normalizeRicing(null), { ...defaults });
  const normalized = normalizeRicing({
    syncChrome: false,
    iconPack: 'ascii',
    emblem: 'amber-crt',
    paneGap: 8,
    borderStyle: 'glow',
    inactiveDim: 99,
    windowMaterial: 'mica',
    terminalOpacity: 50,
    statusbarStyle: 'powerline',
    promptTheme: 'compact',
    bannerPreset: 'minimal'
  });
  assert.equal(normalized.surface, 'charcoal', '예전 syncChrome: false는 차콜 면 세트로 옮긴다');
  assert.equal(normalized.iconPack, 'ascii');
  assert.equal(normalized.emblem, 'amber-crt');
  assert.equal(normalized.paneGap, 8);
  assert.equal(normalized.borderStyle, 'glow');
  assert.equal(normalized.inactiveDim, 25);
  assert.equal(normalized.windowMaterial, 'mica');
  assert.equal(normalized.terminalOpacity, 80);
  assert.equal(normalized.statusbarStyle, 'powerline');
  assert.equal(normalized.promptTheme, 'compact');
  assert.equal(normalized.bannerPreset, 'minimal');
});

test('deriveChromeTokens는 다크·라이트 스킴에서 유효한 HEX 크롬 토큰을 파생한다', async () => {
  const { deriveChromeTokens } = await load('renderer/core/ricing.mjs');
  const { schemes } = await load('renderer/core/terminal-schemes.mjs');
  for (const id of ['tokyo-night', 'vesper', 'catppuccin-latte', 'phosphor-green']) {
    const tokens = deriveChromeTokens(schemes[id].colors, schemes[id].dark);
    for (const [key, value] of Object.entries(tokens)) {
      assert.match(value, /^#[0-9a-f]{6}$/i, id + ' ' + key + '=' + value);
    }
    assert.equal(tokens['--terminal'], schemes[id].colors.background);
  }
});

test('Ricing v2 Phase 2: canvasTexture, tui-frame, paneGap 6px, statusbar-config 하위 호환, fastfetch 요약 및 대비 검사', async () => {
  const fs = require('node:fs');
  const { normalizeRicing, defaults, contrastRatio } = await load('renderer/core/ricing.mjs');
  assert.equal(defaults.canvasTexture, 'none');
  const r = normalizeRicing({ borderStyle: 'tui-frame', canvasTexture: 'scanline', paneGap: 6 });
  assert.deepEqual([r.borderStyle, r.canvasTexture, r.paneGap], ['tui-frame', 'scanline', 6]);
  const bad = normalizeRicing({ borderStyle: 'nope', canvasTexture: 'nope', paneGap: 7 });
  assert.deepEqual([bad.borderStyle, bad.canvasTexture, bad.paneGap], ['line', 'none', 4]);

  const { normalizeStatusbarConfig, normalizeHidden } = await load('renderer/core/statusbar-config.mjs');
  assert.deepEqual(normalizeHidden({ hidden: ['agy', 'bogus'] }), ['agy']);
  const sb = normalizeStatusbarConfig({ hidden: ['agy'] });
  assert.deepEqual(sb.hidden, ['agy']);
  assert.equal(sb.gaugeStyle, 'text');
  assert.equal(sb.showReset, true);
  assert.deepEqual(sb.left, ['claude', 'codex', 'agy']);
  assert.equal(normalizeStatusbarConfig({ gaugeStyle: 'invalid', showReset: false }).gaugeStyle, 'text');
  assert.equal(normalizeStatusbarConfig({ gaugeStyle: 'block', showReset: false }).gaugeStyle, 'block');
  assert.equal(normalizeStatusbarConfig({ showReset: false }).showReset, false);

  const { fitBanner, resolveBanner } = await load('renderer/views/welcome-tui.mjs');
  const widthOf = name => Math.max(...resolveBanner(name).split('\n').map(line => line.length));
  assert.equal(fitBanner('crab', '', 200), resolveBanner('crab'));
  assert.equal(fitBanner('crab', '', widthOf('crab') - 1), resolveBanner(widthOf('hermit-block') < widthOf('crab') ? 'hermit-block' : 'minimal'), '안 들어가면 더 작은 배너');
  for (const cols of [10, 30, 50, 80]) for (const preset of ['crab', 'hermit-block', 'minimal']) {
    const text = fitBanner(preset, '', cols);
    assert.ok(Math.max(...text.split('\n').map(line => line.length)) <= Math.max(cols, 9), preset + ' ' + cols);
  }
  assert.equal(fitBanner('custom', 'x'.repeat(90), 40), 'x'.repeat(90), '직접 만든 배너는 바꾸지 않는다');

  const { isWideWelcomeCols, buildWelcomeSummary } = await load('renderer/views/welcome-tui.mjs');
  assert.equal(isWideWelcomeCols(91), false);
  assert.equal(isWideWelcomeCols(92), true);
  const sum = buildWelcomeSummary({ host: 'Windows', shell: 'PowerShell', themeName: 'Tokyo Night', projects: 2, worktrees: 3, paletteColors: ['#000000', '#111111'] });
  assert.equal(sum.rows.length, 4);
  assert.equal(sum.swatches.length, 2);

  const ricingCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles', 'ricing.css'), 'utf8');
  const phase2End = ricingCss.indexOf('/* ── 상태 움직임');
  const phase2Css = ricingCss.slice(ricingCss.indexOf('Ricing v2 Phase 2'), phase2End > 0 ? phase2End : undefined);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(phase2Css), false, 'ricing.css Phase 2 규칙에 hex 직접 기재 금지');

  // 포커스 선은 강조색 하나다. 예전에 저장한 에이전트별 색 설정은 버린다(2026-12-22 결정).
  assert.equal(Object.hasOwn(normalizeRicing({ agentAccent: 'on' }), 'agentAccent'), false);
  assert.doesNotMatch(ricingCss, /agent-accent/);

  // 신규 색 WCAG 4.5:1 대비 검증 (다크/라이트)
  assert.ok(contrastRatio('#8be4c4', '#0e0e10') >= 4.5, '다크 --brand-shell 대비');
  assert.ok(contrastRatio('#15803d', '#ffffff') >= 4.5, '라이트 --brand-shell 대비');
});

test('동기화 크롬의 흐린 글자는 모든 스킴에서 카드 면 위 4.5:1 이상이다(2026-12-20 점검)', async () => {
  const { deriveChromeTokens, contrastRatio } = await load('renderer/core/ricing.mjs');
  const { schemes } = await load('renderer/core/terminal-schemes.mjs');
  for (const [id, scheme] of Object.entries(schemes)) {
    const t = deriveChromeTokens(scheme.colors, scheme.dark);
    for (const key of ['--muted-foreground', '--faint-foreground']) {
      const ratio = contrastRatio(t[key], t['--secondary']);
      assert.ok(ratio >= 4.5, `${id} ${key} ${t[key]} on ${t['--secondary']} = ${ratio.toFixed(2)}`);
    }
  }
});
