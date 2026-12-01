// 터미널 설정(renderer/core/terminal-config.mjs)과 컬러 스킴(renderer/core/terminal-schemes.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', name)).href);

test('컬러 스킴 10종은 바탕·글자·커서·선택과 ANSI 16색을 모두 #rrggbb로 갖는다', async () => {
  const { schemes, colorKeys, colorPattern } = await load('terminal-schemes.mjs');
  assert.equal(Object.keys(schemes).length, 10);
  for (const [id, scheme] of Object.entries(schemes)) {
    assert.ok(scheme.name, id);
    assert.deepEqual(Object.keys(scheme.colors).sort(), [...colorKeys].sort(), id);
    for (const key of colorKeys) assert.match(scheme.colors[key], colorPattern, id + '.' + key);
  }
});

test('auto는 앱 테마를 따르고, 덮어쓴 색은 올바른 값만 반영한다', async () => {
  const { schemeTheme, resolveScheme } = await load('terminal-schemes.mjs');
  assert.equal(resolveScheme('auto', 'light').id, 'hermit-light');
  assert.equal(resolveScheme('auto', 'dark').id, 'hermit-dark');
  assert.equal(resolveScheme('없는 스킴', 'dark').id, 'hermit-dark');
  assert.equal(resolveScheme('dracula', 'light').id, 'dracula', '프리셋은 앱 테마와 무관하다');
  const theme = schemeTheme('dracula', 'dark', { red: '#ABCDEF', green: 'red', unknown: '#000000' });
  assert.equal(theme.red, '#abcdef');
  assert.equal(theme.green, '#50fa7b');
  assert.equal(theme.unknown, undefined);
});

test('설정 정규화: 모르는 키는 버리고, 숫자는 범위 안으로, 잘못된 선택지는 기본값', async () => {
  const { normalizeConfig, defaults } = await load('terminal-config.mjs');
  assert.deepEqual(normalizeConfig(null), { ...defaults, overrides: {} });
  const config = normalizeConfig({ fontSize: 99, lineHeight: 1.234, letterSpacing: -5, scrollback: 123, cursorStyle: 'blink', padding: 'relaxed',
    scheme: 'tokyo-night', overrides: { red: '#FF0000', blue: 'x' }, webgl: 'yes', copyOnSelect: true, rightClick: 'paste', bell: 'notify',
    fontFamily: 'JetBrains Mono, "D2Coding"', fallbackFamily: 'x; } body { color: red', evil: 1 });
  assert.equal(config.fontSize, 28);
  assert.equal(config.lineHeight, 1.25);
  assert.equal(config.letterSpacing, -1);
  assert.equal(config.scrollback, 5000);
  assert.equal(config.cursorStyle, 'block');
  assert.equal(config.padding, 'relaxed');
  assert.equal(config.scheme, 'tokyo-night');
  assert.deepEqual(config.overrides, { red: '#ff0000' });
  assert.equal(config.webgl, true, '불리언이 아니면 기본값');
  assert.deepEqual([config.copyOnSelect, config.rightClick, config.bell], [true, 'paste', 'notify']);
  assert.equal(config.fontFamily, 'JetBrains Mono, "D2Coding"');
  assert.equal(config.fallbackFamily, '', 'CSS를 깨는 글자가 든 글꼴 이름은 버린다');
  assert.equal('evil' in config, false);
});

test('글꼴 목록은 사용자 글꼴 → 기본 글꼴 → 한글 폴백 → monospace 순서이고 같은 이름은 한 번만', async () => {
  const { fontStack, normalizeConfig } = await load('terminal-config.mjs');
  assert.equal(fontStack(normalizeConfig({ fontFamily: 'Fira Code', fallbackFamily: 'D2Coding' }), "'Cascadia Mono', 'D2Coding', monospace"),
    "Fira Code, 'Cascadia Mono', 'D2Coding', monospace");
  assert.equal(fontStack(normalizeConfig({}), "'MesloLGS Nerd Font', Consolas, monospace"),
    "'MesloLGS Nerd Font', Consolas, 'D2Coding', 'Sarasa Mono K', 'NanumGothicCoding', monospace");
  assert.equal(fontStack(normalizeConfig({}), 'Consolas'), "Consolas, 'D2Coding', 'Sarasa Mono K', 'NanumGothicCoding', monospace");
});

test('xterm 옵션: 프로필 스킴이 있으면 설정 스킴과 덮어쓴 색보다 앞선다', async () => {
  const { terminalOptions, normalizeConfig } = await load('terminal-config.mjs');
  const config = normalizeConfig({ scheme: 'dracula', overrides: { background: '#000000' }, cursorStyle: 'bar', fontSize: 16 });
  const options = terminalOptions(config, { appTheme: 'dark', baseFont: 'monospace' });
  assert.deepEqual([options.fontSize, options.cursorStyle, options.theme.background, options.theme.red], [16, 'bar', '#000000', '#ff5555']);
  assert.equal(terminalOptions(config, { scheme: 'gruvbox-dark' }).theme.background, '#282828');
});

test('글자 크기 줌은 10~28 안에서, 0은 기본 크기', async () => {
  const { zoomedSize } = await load('terminal-config.mjs');
  assert.deepEqual([zoomedSize(14, 1), zoomedSize(28, 1), zoomedSize(10, -1), zoomedSize(20, 0)], [15, 28, 10, 14]);
});

test('터미널 줄의 파일 링크: 경로:줄(:칸)과 경로(줄,칸)만, 주소는 건너뛴다', async () => {
  const { findFileLinks } = await load('terminal-config.mjs');
  const pick = text => findFileLinks(text).map(({ path, line, column }) => [path, line, column]);
  assert.deepEqual(pick('error at src/app/main.ts:12:5 and lib\\util.js:3'), [['src/app/main.ts', 12, 5], ['lib\\util.js', 3, 1]]);
  assert.deepEqual(pick('C:\\repo\\Program.cs(42,7): error CS1002'), [['C:\\repo\\Program.cs', 42, 7]]);
  assert.deepEqual(pick('see https://example.com/a.js:10 and ./b.py:2'), [['./b.py', 2, 1]]);
  assert.deepEqual(pick('version 1.2.3 at 10:30 package.json'), [], '줄 번호 없는 이름과 시각은 링크가 아니다');
});

test('링크 경로는 터미널 폴더 기준 상대 경로로, 폴더 밖이면 null', async () => {
  const { relativeTo } = await load('terminal-config.mjs');
  assert.equal(relativeTo('C:\\repo', 'src/a.ts'), 'src/a.ts');
  assert.equal(relativeTo('C:\\repo\\', 'C:\\Repo\\src\\a.ts'), 'src/a.ts');
  assert.equal(relativeTo('C:\\repo', './lib/../src/b.ts'), 'src/b.ts');
  assert.equal(relativeTo('C:\\repo', '../other/x.ts'), null);
  assert.equal(relativeTo('C:\\repo', 'D:\\x\\y.ts'), null);
});
