// 렌더러 esbuild 번들(CSS 1개 + 3단계 ESM 묶음) 무결성 검증.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outdir = path.join(root, 'vendor', 'renderer');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('index.html은 통합 스타일시트 1개와 3단계 모듈 번들을 고전 스크립트 순서에 맞춰 불러온다', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="stylesheet" href="vendor\/renderer\/styles\.css">/);
  assert.equal([...html.matchAll(/<link rel="stylesheet"/g)].length, 1);

  const bootAt = html.indexOf('<script type="module" src="vendor/renderer/boot.js"></script>');
  const rendererAt = html.indexOf('<script defer src="renderer.js"></script>');
  const startAt = html.indexOf('<script defer src="renderer/workspace/start.js"></script>');
  const wsAt = html.indexOf('<script type="module" src="vendor/renderer/workspace.js"></script>');
  const paletteAt = html.indexOf('<script defer src="palette.js"></script>');
  const shellAt = html.indexOf('<script type="module" src="vendor/renderer/shell.js"></script>');
  const keysAt = html.indexOf('<script defer src="keybindings.js"></script>');

  assert.ok(bootAt > 0 && bootAt < rendererAt, 'boot.js는 renderer.js보다 먼저');
  assert.ok(startAt < wsAt && wsAt < paletteAt, 'workspace.js는 start.js 뒤, palette.js 앞');
  assert.ok(paletteAt < shellAt && shellAt < keysAt, 'shell.js는 palette.js 뒤, keybindings.js 앞');
});

test('렌더러 번들 산출물이 존재하고 CSS 글꼴 상대 경로가 실제 파일을 가리킨다', () => {
  for (const name of ['styles.css', 'boot.js', 'workspace.js', 'shell.js']) {
    const full = path.join(outdir, name);
    assert.ok(fs.existsSync(full), name + ' 번들이 있어야 한다');
    assert.ok(fs.statSync(full).size > 100, name + ' 번들이 비어 있지 않아야 한다');
  }
  const css = fs.readFileSync(path.join(outdir, 'styles.css'), 'utf8');
  const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m => m[1]).filter(u => !u.startsWith('data:'));
  assert.ok(urls.length >= 5, '내장 글꼴 url이 포함돼야 한다');
  for (const rel of urls) {
    const resolved = path.resolve(outdir, rel);
    assert.ok(fs.existsSync(resolved), `글꼴 경로가 실제 파일을 가리켜야 한다: ${rel}`);
  }
});

test('renderer/entries/*.mjs와 styles.css의 모든 import가 실제 파일이다', () => {
  const entriesDir = path.join(root, 'renderer', 'entries');
  for (const file of ['boot.mjs', 'workspace.mjs', 'shell.mjs']) {
    const text = fs.readFileSync(path.join(entriesDir, file), 'utf8');
    const imports = [...text.matchAll(/^import '([^']+)';$/gm)].map(m => m[1]);
    assert.ok(imports.length > 0, file);
    for (const rel of imports) {
      assert.ok(fs.existsSync(path.resolve(entriesDir, rel)), `${file} -> ${rel}`);
    }
  }
  const cssEntry = fs.readFileSync(path.join(entriesDir, 'styles.css'), 'utf8');
  const cssImports = [...cssEntry.matchAll(/^@import "([^"]+)";$/gm)].map(m => m[1]);
  assert.equal(cssImports.length, 36);
  assert.ok(cssImports.includes('../styles/hermit-tui.css'));
  for (const rel of cssImports) {
    assert.ok(fs.existsSync(path.resolve(entriesDir, rel)), `styles.css -> ${rel}`);
  }
});
