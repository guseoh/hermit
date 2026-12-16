// docs/design/hermit-ui-ricing-analysis.md PR 4(터미널 글꼴·대비·커서·줄 간격·소라 프롬프트·배너)를 지키는 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
// 릴리스 CI(Windows)는 CRLF로 체크아웃한다.
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

test('글꼴: D2Coding(굵기 둘)과 Symbols Nerd Font Mono를 앱에 넣고, 설치본이 있으면 그것을 먼저', () => {
  for (const file of ['D2Coding-Regular.woff2', 'D2Coding-Bold.woff2', 'SymbolsNerdFontMono-Regular.woff2', 'LICENSE-D2Coding.txt', 'LICENSE-SymbolsNerdFont.txt']) {
    assert.ok(fs.existsSync(path.join(root, 'assets', 'fonts', file)), file + '이 있어야 한다');
  }
  const head = fs.readFileSync(path.join(root, 'assets', 'fonts', 'D2Coding-Regular.woff2')).subarray(0, 4).toString('latin1');
  assert.equal(head, 'wOF2', 'woff2 파일이어야 한다');
  const css = read('styles.css');
  assert.match(css, /font-family: 'D2Coding';\n  src: local\('D2Coding'\), url\('assets\/fonts\/D2Coding-Regular\.woff2'\)/);
  assert.match(css, /font-family: 'Symbols Nerd Font Mono';\n  src: local\('Symbols Nerd Font Mono'\), url\('assets\/fonts\/SymbolsNerdFontMono-Regular\.woff2'\)/);
  assert.match(css, /--terminal-font: [^;]*'Symbols Nerd Font Mono'/);
  assert.match(read('assets/fonts/LICENSE-D2Coding.txt'), /SIL OPEN FONT LICENSE/i);
  assert.match(read('assets/fonts/LICENSE-SymbolsNerdFont.txt'), /MIT License/);
});

test('터미널 옵션: 줄 간격 1.1, 대비 보정 4.5(끄면 1), 커서는 강조색(직접 덮어쓴 색이 먼저)', async () => {
  const { defaults, normalizeConfig, terminalOptions, fontStack } = await load('renderer/core/terminal-config.mjs');
  assert.equal(defaults.lineHeight, 1.1);
  assert.equal(normalizeConfig({}).lineHeight, 1.1);
  const base = normalizeConfig({});
  assert.equal(terminalOptions(base).minimumContrastRatio, 4.5);
  assert.equal(terminalOptions(normalizeConfig({ contrastBoost: false })).minimumContrastRatio, 1);
  const withAccent = terminalOptions(base, { accentColor: '#B69CFF' });
  assert.equal(withAccent.theme.cursor, '#b69cff');
  assert.equal(withAccent.theme.cursorAccent, withAccent.theme.background);
  const off = terminalOptions(normalizeConfig({ accentCursor: false }), { accentColor: '#b69cff' });
  assert.notEqual(off.theme.cursor, '#b69cff');
  const overridden = terminalOptions(normalizeConfig({ overrides: { cursor: '#ff0000' } }), { accentColor: '#b69cff' });
  assert.equal(overridden.theme.cursor, '#ff0000');
  assert.equal(terminalOptions(base, { accentColor: 'var(--x)' }).theme.cursor !== 'var(--x)', true, '잘못된 색은 무시한다');
  // 한글은 영문 글꼴 뒤 D2Coding, 아이콘 글꼴은 기본 목록에 있다.
  const stack = fontStack(base, "'MesloLGS Nerd Font', 'Cascadia Mono', Consolas, 'Symbols Nerd Font Mono', monospace");
  assert.ok(stack.indexOf("'Symbols Nerd Font Mono'") > stack.indexOf('Consolas'));
  assert.ok(stack.indexOf("'D2Coding'") > stack.indexOf('Consolas'));
});

test("소라 프롬프트: 기본 테마, 강조색 두 단을 'r;g;b|r;g;b'로 새 터미널 환경에 넘긴다", async () => {
  const { defaults, promptThemes, normalizeRicing } = await load('renderer/core/ricing.mjs');
  assert.equal(defaults.promptTheme, 'sora');
  assert.equal(promptThemes[0], 'sora');
  assert.equal(normalizeRicing({ promptTheme: 'hermit' }).promptTheme, 'hermit');
  const chrome = require('../main/ipc/window-chrome.cjs');
  assert.equal(chrome.getPromptTheme(), 'sora');
  assert.equal(chrome.promptAccentValue(['#b69cff', '#f0a6ca']), '182;156;255|240;166;202');
  assert.equal(chrome.promptAccentValue(['#b69cff']), '');
  assert.equal(chrome.promptAccentValue(['red', '#f0a6ca']), '');
  const handlers = {};
  chrome({ handle: (name, fn) => { handlers[name] = fn; }, getWindow: () => null });
  assert.equal(handlers['prompt-theme-set']('sora', ['#5ccfcf', '#6cb6ee']), 'sora');
  assert.equal(chrome.getPromptAccent(), '92;207;207|108;182;238');
  assert.equal(handlers['prompt-theme-set']('nope', null), 'sora');
  const { terminalEnv } = require('../main/terminal-launch.cjs');
  const env = terminalEnv({ id: 'p1', cwd: 'C:\\work', promptAccent: '1;2;3|4;5;6', base: {} });
  assert.equal(env.HERMIT_PROMPT_THEME, 'sora');
  assert.equal(env.HERMIT_PROMPT_ACCENT, '1;2;3|4;5;6');
  assert.equal(Object.hasOwn(terminalEnv({ id: 'p1', cwd: '', base: {} }), 'HERMIT_PROMPT_ACCENT'), false);
  const ps = read('prompt.ps1');
  assert.match(ps, /\$promptTheme -in @\('sora', 'hermit', 'powerline', 'compact'\)/);
  assert.match(ps, /if \(\$Theme -eq 'sora'\)/);
  assert.match(ps, /38;2;\$\(\$stops\[0\]\)m/);
});

test('시작 배너: 글자만 색 세트 그라데이션', () => {
  assert.match(read('renderer/views/welcome-tui.mjs'), /art\.className = 'welcome-ascii-art'/);
  assert.match(read('renderer/styles/top-bar.css'), /\.welcome-ascii \.welcome-ascii-art \{\s*background: var\(--accent-gradient\);/);
});
