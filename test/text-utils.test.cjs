// 글 다루기 도우미(renderer/core/text-utils.mjs)와 터미널 붙여넣기 대상 고르기(renderer/core/pty-bridge.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', name)).href);

test('파일 후보는 이름이 검색어로 시작하는 것부터, 같으면 짧은 경로부터', async () => {
  const { rankFiles } = await load('text-utils.mjs');
  const files = ['src/app/main.js', 'main.js', 'docs/domain.md', 'test/main.test.js', 'lib/xmain.js'];
  assert.deepEqual(rankFiles(files, 'main'), ['main.js', 'src/app/main.js', 'test/main.test.js', 'lib/xmain.js', 'docs/domain.md']);
  assert.deepEqual(rankFiles(files, 'SRC\APP'), ['src/app/main.js'], '역슬래시·대소문자를 가리지 않는다');
  assert.deepEqual(rankFiles(files, 'dmd'), ['docs/domain.md'], '글자 순서대로 들어 있으면 후보');
  assert.equal(rankFiles(files, '', 2).length, 2);
});

test('Markdown 목록 이어 쓰기: 같은 기호·다음 번호, 빈 항목이면 기호를 지운다', async () => {
  const { continueList } = await load('text-utils.mjs');
  assert.deepEqual(continueList('- 하나', 4, 4), { start: 4, end: 4, text: '\n- ' });
  assert.deepEqual(continueList('  3. 셋', 6, 6), { start: 6, end: 6, text: '\n  4. ' });
  assert.deepEqual(continueList('a\n- ', 4, 4), { start: 2, end: 4, text: '' });
  assert.equal(continueList('그냥 글', 4, 4), null);
  assert.equal(continueList('- 하나', 1, 3), null, '범위 선택 중이면 건드리지 않는다');
});

test('@파일 토큰과 터미널용 경로 인용', async () => {
  const { fileToken, quotePath } = await load('text-utils.mjs');
  assert.deepEqual(fileToken('이것 좀 @src/ma'), { query: 'src/ma', start: 5, end: 12 });
  assert.equal(fileToken('mail@host'), null);
  assert.equal(quotePath('C:\work\a.png'), 'C:\work\a.png');
  assert.equal(quotePath('C:\My Files\a.png'), '"C:\My Files\a.png"');
  assert.equal(quotePath('a"b c'), '"a""b c"');
});

test('붙여 넣을 터미널: 포커스 > 최근 > 열린 것 중 마지막, 끝난 터미널은 건너뛴다', async () => {
  const { pickTarget, pasteText } = await load('pty-bridge.mjs');
  const live = name => ({ name, running: true });
  const ended = { name: 'ended', running: false, exited: true };
  assert.equal(pickTarget({ focused: live('f'), recent: live('r'), all: [] }).name, 'f');
  assert.equal(pickTarget({ focused: ended, recent: live('r'), all: [] }).name, 'r');
  assert.equal(pickTarget({ focused: null, recent: null, all: [live('a'), live('b'), ended] }).name, 'b');
  assert.equal(pickTarget({ all: [ended] }), null);
  assert.equal(pasteText('줄1\r\n줄2\n\n'), '줄1\n줄2', '끝 줄바꿈을 없애 Enter로 보내지지 않게 한다');
});

test('xterm 애드온 경로는 설치된 UMD 파일을 가리키고, 클래스는 window.<이름>.<이름>에서 꺼낸다', async () => {
  const fs = require('node:fs');
  const { addonScripts, addonClass } = await load('terminal-addons.mjs');
  for (const { src, global } of Object.values(addonScripts)) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', src)), src);
    const scope = {};
    require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', src), 'utf8'), Object.assign(scope, { self: scope, window: scope, queueMicrotask, setTimeout, clearTimeout }));
    assert.equal(typeof addonClass(scope, global), 'function', global);
  }
  assert.equal(addonClass({}, 'SearchAddon'), null);
  assert.equal(addonClass({ SearchAddon: {} }, 'SearchAddon'), null);
});
