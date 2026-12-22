// Ricing v2 Phase 4: sanitizeUserCss, 프리셋 라이브 프리뷰/Esc 원복, 배경 이미지 가드, addon-image 폴백 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = rel => import(pathToFileURL(path.join(__dirname, '..', rel)).href);

test('sanitizeUserCss: @import 및 외부 url() 제거, 주석 우회 차단, 64KB 상한 적용', async () => {
  const { sanitizeUserCss, USER_CSS_MAX_BYTES } = await load('renderer/core/ricing.mjs');
  const dirty = [
    '@import url("https://evil.example/a.css");',
    '@import/*bypass*/"http://evil.example/b.css";',
    '.ok { color: var(--ink-primary); background-image: url(/*c*/https://evil.example/bg.png); }',
    '.also { background: url(//cdn.example/x.png); }',
    '.js { list-style: url(javascript:alert(1)); }'
  ].join('\n');
  const clean = sanitizeUserCss(dirty);
  assert.doesNotMatch(clean, /@import/i);
  assert.doesNotMatch(clean, /evil\.example|cdn\.example|javascript:/i);
  assert.match(clean, /\.ok\s*\{\s*color:\s*var\(--ink-primary\);/);
  assert.match(clean, /none/);
  assert.doesNotMatch(clean, /url\(/i);

  const huge = 'a { color: red; }\n'.repeat(6000);
  const capped = sanitizeUserCss(huge);
  assert.ok(Buffer.byteLength(capped, 'utf8') <= USER_CSS_MAX_BYTES);
  assert.ok(USER_CSS_MAX_BYTES === 64 * 1024);
});

test('claudeStatusLineSnippet: 상태줄 명령은 cmd와 Git Bash 어느 쪽이 실행해도 같은 뜻이다', async () => {
  const { claudeStatusLineSnippet } = await load('renderer/core/ricing.mjs');
  const { command } = JSON.parse(claudeStatusLineSnippet()).statusLine;
  // bash는 큰따옴표 안의 $·`·\\를 먼저 풀고, cmd는 %이름%을 푼다. 안쪽 큰따옴표는 둘의 해석이 갈린다.
  assert.doesNotMatch(command, /[$`\\%]/);
  assert.equal(command.match(/"/g).length, 2);
});

test('createPresetPreviewController: ↑/↓ 프리뷰 중 스냅샷 유지, Esc 원복, Enter 확정', async () => {
  const { createPresetPreviewController } = await load('renderer/core/look-presets.mjs');
  let state = { ricing: { palette: 'nacre', borderStyle: 'line' }, terminal: { scheme: 'auto' } };
  const applied = [];
  const committed = [];
  const ctl = createPresetPreviewController({
    getSnapshot: () => JSON.parse(JSON.stringify(state)),
    applyPreview: next => { applied.push(next); state = next; },
    commitState: next => { committed.push(next); state = next; }
  });

  ctl.preview('cockpit');
  assert.equal(ctl.isActive(), true);
  assert.equal(state.ricing.borderStyle, 'tui-frame');
  assert.equal(committed.length, 0);

  ctl.preview('cyber-crt');
  assert.equal(state.terminal.scheme, 'phosphor-green');
  assert.equal(committed.length, 0);

  assert.equal(ctl.cancel(), true);
  assert.equal(ctl.isActive(), false);
  assert.equal(state.ricing.palette, 'nacre');
  assert.equal(state.terminal.scheme, 'auto');
  assert.equal(committed.length, 0);

  ctl.preview('zen-mono');
  const saved = ctl.commit();
  assert.equal(ctl.isActive(), false);
  assert.equal(saved.ricing.canvasTexture, 'dot-grid');
  assert.equal(committed.length, 1);
});

test('배경 이미지 경로 검증, theme-bundle Custom CSS 선택 포함, addon-image 지연 로드 폴백', async () => {
  const { normalizeRicing } = await load('renderer/core/ricing.mjs');
  assert.equal(normalizeRicing({ bgImagePath: '../secret.png' }).bgImagePath, '');
  assert.equal(normalizeRicing({ bgImagePath: 'C:\\evil.png' }).bgImagePath, '');
  assert.equal(normalizeRicing({ bgImagePath: 'bg-12345.png' }).bgImagePath, 'bg-12345.png');
  assert.equal(normalizeRicing({ bgImageOpacity: 99 }).bgImageOpacity, 35);
  assert.equal(normalizeRicing({ bgImageOpacity: 1 }).bgImageOpacity, 5);
  assert.equal(normalizeRicing({ bgImageBlur: 99 }).bgImageBlur, 16);
  assert.equal(normalizeRicing({ bgWatermark: 'image', bgImageFit: 'bottom-right' }).bgImageFit, 'bottom-right');

  const { buildTheme, parseTheme } = await load('renderer/core/theme-bundle.mjs');
  const withoutCss = buildTheme({ userCss: '.x{color:red}' });
  assert.equal('userCss' in withoutCss, false, '기본은 Custom CSS 미포함');
  const withCss = buildTheme({ includeUserCss: true, userCss: '@import "https://evil"; .x{color:red}' });
  assert.doesNotMatch(withCss.userCss, /@import/);
  assert.match(withCss.userCss, /\.x\{color:red\}/);
  const parsed = parseTheme(JSON.stringify({ ...withCss, userCss: '@import "https://x"; .y{margin:0}' }), {});
  assert.doesNotMatch(parsed.userCss, /@import/);
  assert.match(parsed.userCss, /\.y\{margin:0\}/);

  const { addonScripts, addonClass } = await load('renderer/core/terminal-addons.mjs');
  assert.equal(addonScripts.image.src, 'node_modules/@xterm/addon-image/lib/addon-image.js');
  assert.equal(addonScripts.image.global, 'ImageAddon');
  assert.equal(addonClass({}, 'ImageAddon'), null, '미설치 시 안전하게 null 폴백');

  const { normalizeConfig, defaults } = await load('renderer/core/terminal-config.mjs');
  assert.equal(defaults.inlineImages, true);
  assert.equal(normalizeConfig({ inlineImages: false }).inlineImages, false);
  assert.equal(normalizeConfig({ inlineImages: 'invalid' }).inlineImages, true);

  const ricingCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles', 'ricing.css'), 'utf8');
  const phase4End = ricingCss.indexOf('/* ── 상태 움직임');
  const phase4Css = ricingCss.slice(ricingCss.indexOf('Ricing v2 Phase 4'), phase4End > 0 ? phase4End : undefined);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(phase4Css), false, 'ricing.css Phase 4 규칙에 hex 직접 기재 금지');
});

test('main/ipc/theme.cjs: user.css 저장/읽기 64KB 상한 및 배경 경로 트래버설 차단', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-theme-test-'));
  try {
    const themeIpc = require('../main/ipc/theme.cjs');
    const handlers = {};
    themeIpc({
      handle: (name, fn) => { handlers[name] = fn; },
      app: { getPath: () => tmpDir },
      dialog: {},
      shell: {},
      getWindow: () => null,
      send() {}
    });
    const big = 'x'.repeat(70 * 1024);
    const wr = handlers['theme:writeUserCss'](big);
    assert.equal(wr.ok, true);
    assert.equal(wr.bytes, 64 * 1024);
    assert.equal(wr.truncated, true);
    const rd = handlers['theme:readUserCss']();
    assert.equal(Buffer.byteLength(rd.text, 'utf8'), 64 * 1024);
    assert.equal(handlers['theme:readBackground']('../user.css'), null);
    assert.equal(handlers['theme:clearBackground']('../user.css'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
