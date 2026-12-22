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
  assert.deepEqual(rankFiles(files, 'SRC\\APP'), ['src/app/main.js'], '역슬래시·대소문자를 가리지 않는다');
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
  assert.equal(quotePath('C:\\work\\a.png'), 'C:\\work\\a.png');
  assert.equal(quotePath('C:\\My Files\\a.png'), '"C:\\My Files\\a.png"');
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
    require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', src), 'utf8'), Object.assign(scope, { self: scope, window: scope, queueMicrotask, setTimeout, clearTimeout, atob, btoa }));
    assert.equal(typeof addonClass(scope, global), 'function', global);
  }
  assert.equal(addonClass({}, 'SearchAddon'), null);
  assert.equal(addonClass({ SearchAddon: {} }, 'SearchAddon'), null);
});

test('Markdown 노트 제목 추출: 목록·체크박스·인용·링크·인라인 서식을 걷어 낸다', async () => {
  const { extractNoteTitle } = await load('text-utils.mjs');
  assert.equal(extractNoteTitle('# 회의 메모\n본문'), '회의 메모');
  assert.equal(extractNoteTitle('- 할 일 하나'), '할 일 하나');
  assert.equal(extractNoteTitle('> - [ ] **중요** [문서](https://example.com) `코드`'), '중요 문서 코드');
  assert.equal(extractNoteTitle('1. 첫째 항목'), '첫째 항목');
  assert.equal(extractNoteTitle('\n\n   \n* _기울임_ ~~취소~~'), '기울임 취소');
  assert.equal(extractNoteTitle('my_var_name 테스트'), 'my_var_name 테스트');
  assert.equal(extractNoteTitle('   \n#   \n'), '제목 없는 노트');
});

test('탭 이름 계산: 짧은 이름, 폴더 이름(~), 겹칠 때만 가장 작은 빈 번호', async () => {
  const { shortProfileName, folderBaseName, uniqueTabTitle } = await load('text-utils.mjs');
  assert.equal(shortProfileName({ name: 'Windows PowerShell 5.1', shortName: 'PowerShell' }), 'PowerShell');
  assert.equal(shortProfileName({ name: 'Windows PowerShell 5.1' }), 'PowerShell');
  assert.equal(shortProfileName({ name: 'PowerShell 7' }), 'PowerShell 7');
  assert.equal(folderBaseName('C:\\Users\\guseo', 'C:\\Users\\guseo'), '~');
  assert.equal(folderBaseName('C:\\Users\\guseo\\IdeaProjects\\Hermit\\', 'C:\\Users\\guseo'), 'Hermit');
  assert.equal(uniqueTabTitle('Claude', []), 'Claude');
  assert.equal(uniqueTabTitle('Claude', ['Claude']), 'Claude 2');
  assert.equal(uniqueTabTitle('Claude', ['Claude', 'Claude 3']), 'Claude 2');
  assert.equal(uniqueTabTitle('Claude', ['Claude', 'Claude 2', 'Claude 3']), 'Claude 4');
});

test('서식 편집기를 거친 Markdown이 원문 글자를 모두 담았는지 본다(표가 빠지면 false)', async () => {
  const { markdownKeepsText } = await load('text-utils.mjs');
  assert.equal(markdownKeepsText('* 하나\n* __둘__\n', '- 하나\n- **둘**\n'), true, '쓰는 방식만 바뀐 것은 괜찮다');
  assert.equal(markdownKeepsText('# 제목\n\n| 열 | 값 |\n| --- | --- |\n| 가 | 1 |\n', '# 제목\n'), false, '표가 빠졌다');
  assert.equal(markdownKeepsText('', ''), true);
});

test('6E computeNoteCompactState: 260px 자동 접기, 24px 여유(284px) 자동 펼침, 명시 설정 우선', async () => {
  const { computeNoteCompactState } = await load('text-utils.mjs');
  assert.deepEqual(computeNoteCompactState({ height: 250, currentCompact: false, userPref: null }), { compact: true, auto: true });
  assert.deepEqual(computeNoteCompactState({ height: 270, currentCompact: true, userPref: null }), { compact: true, auto: true });
  assert.deepEqual(computeNoteCompactState({ height: 270, currentCompact: false, userPref: null }), { compact: false, auto: false });
  assert.deepEqual(computeNoteCompactState({ height: 284, currentCompact: true, userPref: null }), { compact: false, auto: false });
  assert.deepEqual(computeNoteCompactState({ height: 220, currentCompact: false, userPref: 'false' }), { compact: false, auto: false });
  assert.deepEqual(computeNoteCompactState({ height: 420, currentCompact: false, userPref: 'true' }), { compact: true, auto: false });
});

test('tabHints: 이름이 겹치는 탭만 상위 폴더 → 브랜치 → 에이전트 → 패널 순으로 구별한다', async () => {
  const { tabHints } = await load('text-utils.mjs');
  const tab = (label, folder, agent, panel, branch = '') => ({ label, folder, agent, panel, branch });
  assert.deepEqual(tabHints([tab('api', 'C:/a/api', 'PowerShell', '패널 1'), tab('web', 'C:/a/web', 'PowerShell', '패널 2')]), ['', '']);
  assert.deepEqual(tabHints([tab('api', 'C:/shop/api', 'PowerShell', '패널 1'), tab('api', 'D:\\blog\\api\\', 'PowerShell', '패널 1')]), ['shop', 'blog']);
  assert.deepEqual(tabHints([tab('api', 'C:/a/api', 'Codex', '패널 1'), tab('api', 'C:/a/api', 'Claude Code', '패널 1')]), ['Codex', 'Claude Code']);
  assert.deepEqual(tabHints([tab('로그인', 'C:/a', 'Codex', '패널 1', 'fix-1'), tab('로그인', 'C:/a', 'Codex', '패널 1', 'fix-2')]), ['fix-1', 'fix-2']);
  assert.deepEqual(tabHints([tab('api', 'C:/a/api', 'PowerShell', '패널 1'), tab('api', 'C:/a/api', 'PowerShell', '패널 2')]), ['패널 1', '패널 2']);
});
