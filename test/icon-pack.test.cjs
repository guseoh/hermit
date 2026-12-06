const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('icon-pack은 sharp-svg(기본)·nerd·ascii 팩과 셸·파일 확장자 Devicon을 매핑한다', async () => {
  const { normalizeIconPack, iconGlyph, launcherIcon, fileIconFor } = await load('renderer/core/icon-pack.mjs');
  assert.equal(normalizeIconPack('unknown'), 'sharp-svg');
  assert.equal(normalizeIconPack('ascii'), 'ascii');
  assert.ok(iconGlyph('terminal', 'nerd'));
  assert.equal(iconGlyph('terminal', 'ascii'), '>_');
  assert.equal(iconGlyph('terminal', 'sharp-svg'), null);

  assert.equal(launcherIcon('shell', 'ascii').glyph, 'PS');
  assert.equal(launcherIcon('wsl', 'ascii').glyph, 'LX');
  assert.notEqual(launcherIcon('shell', 'nerd').glyph, launcherIcon('wsl', 'nerd').glyph);

  assert.equal(fileIconFor('main.ts', false, false, 'ascii').glyph, 'ts');
  assert.equal(fileIconFor('prompt.ps1', false, false, 'ascii').glyph, 'ps');
  assert.equal(fileIconFor('Dockerfile', false, false, 'ascii').glyph, 'dk');
  assert.equal(fileIconFor('src', true, true, 'ascii').glyph, 'v');
});
