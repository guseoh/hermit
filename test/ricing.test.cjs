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
