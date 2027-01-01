// 시작을 가볍게 유지하는 것들: 미리 푼 글꼴, 첫 그리기 준비, 처음 쓸 때 만드는 화면.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const fonts = require('../scripts/build-fonts.cjs');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

// 원본과 글자 77,742개·모든 표를 fontTools로 맞춰 본 결과의 해시다. 글꼴 파일을 바꾸면 다시 맞춰 보고 고친다.
const expected = {
  'D2Coding-Regular': 'efdab3f4b7ceff20f27307182bb88ebfc307c356a8a5b79dd10d3c5eaaacbf45', 'D2Coding-Bold': '28ab162594d83c6a6a22cde6661fb5d0898cf486bfeacb27e7c5857cd687c672', PretendardVariable: 'c2fa879b0cb5948cbc29fafbf9ffa13d0cd4e9d61266ec93fc332e2093b398eb', 'SymbolsNerdFontMono-Regular': 'f63fa285ab3f80fb40ca02830f9c398b701ca569680e9f3868d102a583db2f62'
};
test('글꼴 풀기: 네 글꼴이 확인해 둔 결과와 같고, 표의 자리와 검사합이 맞다', () => {
  assert.deepEqual(fonts.names, Object.keys(expected));
  for (const name of fonts.names) {
    const ttf = fonts.decompress(fs.readFileSync(path.join(root, 'assets', 'fonts', name + '.woff2')));
    assert.equal(createHash('sha256').update(ttf).digest('hex'), expected[name], name);
    assert.equal(ttf.length % 4, 0);
    let sum = 0;
    for (let at = 0; at < ttf.length; at += 4) sum = (sum + ttf.readUInt32BE(at)) >>> 0;
    assert.equal(sum, 0xb1b0afba, name + ' 전체 검사합');
    for (let i = 0; i < ttf.readUInt16BE(4); i++) assert.ok(ttf.readUInt32BE(12 + i * 16 + 8) + ttf.readUInt32BE(12 + i * 16 + 12) <= ttf.length);
  }
  assert.throws(() => fonts.decompress(Buffer.from('wOF2')), /WOFF2/);
});

test('화면은 푼 글꼴을 먼저, 없으면 원본을 읽는다. 설치본에는 푼 것만 넣는다', () => {
  const css = read('vendor/renderer/styles.css');
  for (const name of fonts.names) {
    assert.match(css, new RegExp(`fonts/${name}\\.ttf["']?\\) format\\(["']?truetype["']?\\), ?url\\(["']?[^)]*fonts/${name}\\.woff2`), name);
    assert.ok(pkg.build.files.includes(`!assets/fonts/${name}.woff2`), name);
  }
  assert.ok(!pkg.build.files.some(pattern => pattern.includes('Geist') || /^!vendor\/(?:\*|fonts)/.test(pattern)));
  // 포장하기 전에 늘 다시 만든다. 시험만 돌릴 때도 글꼴이 있어야 한다.
  for (const step of ['prepack', 'predist', 'prestart']) assert.equal(pkg.scripts[step], 'npm run build:renderer', step);
  assert.match(pkg.scripts.pretest, /build-fonts\.cjs/);
});

test('첫 그리기 준비: 글꼴 셋을 미리 부르고, 편집기의 복사 물음에는 배치 계산 없이 한 번만 답한다', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('renderer/core/first-paint.js') < html.indexOf('@xterm/xterm/lib/xterm.js'));
  const asked = [], loaded = [];
  class Document { queryCommandSupported(command) { asked.push(command); return command === 'paste'; } }
  const document = new Document();
  document.fonts = { load: font => { loaded.push(font); return Promise.resolve([]); } };
  const start = () => vm.runInNewContext(read('renderer/core/first-paint.js'), { document });
  start();
  assert.equal(loaded.length, 3);
  assert.equal(document.queryCommandSupported('copy'), true);
  assert.deepEqual(asked, []);
  assert.equal(document.queryCommandSupported('copy'), false, '다음부터는 브라우저의 답');
  start();
  assert.equal(document.queryCommandSupported('paste'), true, '다른 명령은 처음부터 브라우저에 묻는다');
  assert.deepEqual(asked, ['copy', 'paste']);
});

test('설정 화면은 처음 쓸 때 만들고, 여는 길은 모두 그 전에 만든다', () => {
  const hub = read('renderer/views/settings-hub.mjs');
  assert.doesNotMatch(hub, /^initSettingsHub\(\);/m);
  assert.match(hub, /selectPage: built\(selectPage\)/);
  assert.match(read('renderer/workspace/menus.js'), /function openAppSettings\(\) \{ window\.hermitSettingsHub\?\.ensure\(\);/);
  for (const file of ['renderer.js', 'panels.js', 'palette.js', 'workbench-tools.js', 'keybindings.js'])
    assert.doesNotMatch(read(file), /appSettings\.showModal|byId\('app-settings'\)\.showModal/, file);
});
