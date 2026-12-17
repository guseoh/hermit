// 꾸미기 분석 C7(테마 내보내기·가져오기, 외부 스킴 가져오기)을 지키는 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

// Windows Terminal이 공개하는 형식 그대로(magenta는 purple, 커서는 cursorColor).
const dracula = {
  name: 'Dracula', background: '#282A36', foreground: '#F8F8F2', cursorColor: '#F8F8F2', selectionBackground: '#44475A',
  black: '#21222C', red: '#FF5555', green: '#50FA7B', yellow: '#F1FA8C', blue: '#BD93F9', purple: '#FF79C6', cyan: '#8BE9FD', white: '#F8F8F2',
  brightBlack: '#6272A4', brightRed: '#FF6E6E', brightGreen: '#69FF94', brightYellow: '#FFFFA5', brightBlue: '#D6ACFF', brightPurple: '#FF92DF',
  brightCyan: '#A4FFFF', brightWhite: '#FFFFFF'
};

test('Windows Terminal 스킴: 하나·배열·settings.json(주석 포함)을 읽고 purple을 magenta로 옮긴다', async () => {
  const { parseWindowsTerminalSchemes, colorKeys } = await load('renderer/core/terminal-schemes.mjs');
  const one = parseWindowsTerminalSchemes(JSON.stringify(dracula));
  assert.deepEqual(Object.keys(one), ['custom-dracula']);
  const scheme = one['custom-dracula'];
  assert.equal(scheme.name, 'Dracula');
  assert.equal(scheme.dark, true);
  assert.equal(scheme.colors.magenta, '#ff79c6');
  assert.equal(scheme.colors.brightMagenta, '#ff92df');
  assert.equal(scheme.colors.cursor, '#f8f8f2');
  assert.deepEqual(Object.keys(scheme.colors).sort(), [...colorKeys].sort());

  const light = { ...dracula, name: 'Paper 밝게', background: '#FAFAFA', foreground: '#222222' };
  delete light.selectionBackground;
  const settings = '{\n  // 내 설정\n  "profiles": {},\n  "schemes": [' + JSON.stringify(dracula) + ',' + JSON.stringify(light) + '] // 끝\n}';
  const many = parseWindowsTerminalSchemes(settings);
  assert.deepEqual(Object.keys(many), ['custom-dracula', 'custom-paper']);
  assert.equal(many['custom-paper'].dark, false);
  assert.match(many['custom-paper'].colors.selectionBackground, /^#[0-9a-f]{6}$/, '선택 색이 없으면 만든다');

  assert.throws(() => parseWindowsTerminalSchemes('not json'), /JSON/);
  assert.throws(() => parseWindowsTerminalSchemes(JSON.stringify({ name: 'x', background: '#000000' })), /스킴을 찾지 못했습니다/);
});

test('사용자 스킴: 내장 ID를 덮지 못하고, 같은 ID는 바꾸며, 30개를 넘으면 오래된 것부터 뺀다', async () => {
  const { normalizeCustomSchemes, mergeCustomSchemes, parseWindowsTerminalSchemes, customSchemeLimit, setCustomSchemes, schemes, builtinSchemeIds } = await load('renderer/core/terminal-schemes.mjs');
  const one = parseWindowsTerminalSchemes(JSON.stringify(dracula))['custom-dracula'];
  assert.deepEqual(Object.keys(normalizeCustomSchemes({ 'tokyo-night': one, 'custom-ok': one, 'custom-BAD': one, 'custom-broken': { name: 'x', colors: {} } })), ['custom-ok']);
  const changed = mergeCustomSchemes({ 'custom-a': one, 'custom-b': one }, { 'custom-a': { ...one, name: '새 A' } });
  assert.deepEqual(Object.keys(changed), ['custom-b', 'custom-a']);
  assert.equal(changed['custom-a'].name, '새 A');
  const lots = Object.fromEntries(Array.from({ length: customSchemeLimit + 5 }, (_, i) => ['custom-s' + i, one]));
  const capped = mergeCustomSchemes(lots, { 'custom-new': one });
  assert.equal(Object.keys(capped).length, customSchemeLimit);
  assert.ok(capped['custom-new'] && !capped['custom-s0']);

  // 등록하면 같은 schemes 표에 보이고, 다시 등록하면 이전 사용자 스킴은 빠진다(내장은 그대로).
  setCustomSchemes({ 'custom-ok': one });
  assert.equal(schemes['custom-ok'].name, 'Dracula');
  setCustomSchemes({});
  assert.equal(schemes['custom-ok'], undefined);
  assert.deepEqual(Object.keys(schemes), builtinSchemeIds);
});

test('터미널 설정: 사용자 스킴을 함께 저장하고, 그 스킴만 고를 수 있다', async () => {
  const { normalizeConfig } = await load('renderer/core/terminal-config.mjs');
  const { parseWindowsTerminalSchemes } = await load('renderer/core/terminal-schemes.mjs');
  const customSchemes = parseWindowsTerminalSchemes(JSON.stringify(dracula));
  assert.equal(normalizeConfig({ scheme: 'custom-dracula', customSchemes }).scheme, 'custom-dracula');
  assert.equal(normalizeConfig({ scheme: 'custom-dracula' }).scheme, 'auto', '정의가 없는 사용자 스킴은 고를 수 없다');
});

test('테마 묶음: 꾸미기 전부와 터미널 모양만 담고, 사용자 스킴은 정의까지 담는다', async () => {
  const { buildTheme, themeTerminalKeys } = await load('renderer/core/theme-bundle.mjs');
  const { parseWindowsTerminalSchemes } = await load('renderer/core/terminal-schemes.mjs');
  const customSchemes = parseWindowsTerminalSchemes(JSON.stringify(dracula));
  const bundle = buildTheme({ ricing: { palette: 'ocean', statusbarStyle: 'powerline' },
    terminal: { scheme: 'custom-dracula', customSchemes, fontSize: 15, scrollback: 50000, copyOnSelect: true }, now: Date.UTC(2026, 11, 17) });
  assert.equal(bundle.format, 'hermit-theme');
  assert.equal(bundle.version, 1);
  assert.equal(bundle.name, '오션 · Dracula');
  assert.equal(bundle.ricing.statusbarStyle, 'powerline');
  assert.deepEqual(Object.keys(bundle.terminal), themeTerminalKeys);
  assert.equal(bundle.terminal.fontSize, 15);
  assert.ok(!('scrollback' in bundle.terminal) && !('copyOnSelect' in bundle.terminal), '동작 설정은 담지 않는다');
  assert.deepEqual(Object.keys(bundle.schemes), ['custom-dracula']);
  assert.equal(buildTheme({ terminal: { scheme: 'tokyo-night' } }).schemes, undefined, '내장 스킴은 정의를 담지 않는다');
});

test('테마 가져오기: 받는 쪽의 동작 설정과 다른 사용자 스킴은 두고, 묶음의 모양만 바꾼다', async () => {
  const { buildTheme, parseTheme } = await load('renderer/core/theme-bundle.mjs');
  const { parseWindowsTerminalSchemes } = await load('renderer/core/terminal-schemes.mjs');
  const theirs = parseWindowsTerminalSchemes(JSON.stringify(dracula));
  const text = JSON.stringify(buildTheme({ ricing: { palette: 'rose', promptTheme: 'powerline' }, terminal: { scheme: 'custom-dracula', customSchemes: theirs, overrides: { red: '#ff0000' }, fontSize: 16 } }));
  const mine = parseWindowsTerminalSchemes(JSON.stringify({ ...dracula, name: 'Mine' }));
  const result = parseTheme(text, { ricing: { palette: 'nacre', uiZoom: 110 }, terminal: { scrollback: 50000, copyOnSelect: true, customSchemes: mine, overrides: { blue: '#0000ff' } } });
  assert.equal(result.ricing.palette, 'rose');
  assert.equal(result.ricing.promptTheme, 'powerline');
  assert.equal(result.terminal.scheme, 'custom-dracula');
  assert.equal(result.terminal.fontSize, 16);
  assert.deepEqual(result.terminal.overrides, { red: '#ff0000' }, '덮어쓴 색은 묶음 것으로 바꾼다(합치지 않음)');
  assert.equal(result.terminal.scrollback, 50000);
  assert.equal(result.terminal.copyOnSelect, true);
  assert.deepEqual(Object.keys(result.terminal.customSchemes), ['custom-mine', 'custom-dracula']);
  assert.equal(result.addedSchemes, 1);
  assert.equal(result.schemeMissing, false);

  assert.throws(() => parseTheme('{"format":"hermit-presets","version":1}', {}), /Hermit 테마 묶음이 아닙니다/);
  assert.throws(() => parseTheme('{"format":"hermit-theme","version":2}', {}), /버전/);
  assert.throws(() => parseTheme('{', {}), /JSON/);
  // 정의 없는 사용자 스킴을 가리키면 앱 테마를 따르고 알려 준다.
  const missing = parseTheme(JSON.stringify({ format: 'hermit-theme', version: 1, ricing: {}, terminal: { scheme: 'custom-nowhere' } }), {});
  assert.deepEqual([missing.terminal.scheme, missing.schemeMissing], ['auto', true]);
});

test('파일 IPC와 설정 화면이 테마 묶음을 연결한다', () => {
  const ipc = read('main/ipc/presets.cjs');
  assert.match(ipc, /handle\('theme-export'/);
  assert.match(ipc, /handle\('theme-import'/);
  const preload = read('preload.cjs');
  assert.match(preload, /themeExport: \(text, name\) => ipcRenderer\.invoke\('theme-export', text, name\)/);
  assert.match(preload, /themeImport: \(\) => ipcRenderer\.invoke\('theme-import'\)/);
  const hub = read('renderer/views/settings-hub.mjs');
  for (const label of ['파일로 저장…', '파일 열기…', "'복사'", '붙여넣기…', '스킴 가져오기…', '이 사용자 스킴 지우기', "label: '되돌리기'"]) assert.ok(hub.includes(label), label);
});
