const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppLog, redact } = require('../main/app-log.cjs');
const { createCrashRecovery } = require('../main/crash-recovery.cjs');
const { createTail, createModes, trackModes, replay } = require('../main/terminal-replay.cjs');

test('터미널 재생 버퍼는 순환 경계와 이모지 분할에서도 최근 24K 코드 단위를 보존한다', () => {
  const tail = createTail();
  const limit = 24 * 1024;
  let expected = '';
  assert.equal(tail.read(), expected);
  for (const chunk of ['x'.repeat(limit - 1), '😀한글', '\ud83d', '\ude80', 'a'.repeat(limit),
    '가'.repeat(limit + 5), ...Array(70).fill('\x1b[31m출력😀'.repeat(123))]) {
    tail.append(chunk);
    expected = (expected + chunk).slice(-limit);
    assert.equal(tail.read() === expected, true);
  }
});
const { buildReport } = require('../main/diagnostics.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-log-'));

test('로그에 적기 전에 토큰·이메일·홈 폴더를 가린다', () => {
  const home = 'C:\\Users\\hong.gd';
  const hide = text => redact(text, { home });
  assert.equal(hide('C:\\Users\\hong.gd\\repo\\a.js'), '~\\repo\\a.js');
  assert.equal(hide('file:///C:/Users/hong.gd/repo/a.js'), 'file:///~/repo/a.js');
  assert.equal(hide('{"p":"c:\\\\users\\\\Hong.gd\\\\x"}'), '{"p":"~\\\\x"}');
  assert.equal(hide('C:\\Users\\hong.gd2\\x'), 'C:\\Users\\hong.gd2\\x', '이름이 비슷한 다른 폴더는 그대로');
  assert.equal(redact('file:///C:/Users/%ED%99%8D/a', { home: 'C:\\Users\\홍' }), 'file:///~/a');
  for (const secret of ['ghp_' + 'a'.repeat(36), 'github_pat_' + 'b'.repeat(30), 'sk-ant-' + 'c'.repeat(30), 'AKIA' + 'D'.repeat(16)]) {
    assert.ok(!hide('x ' + secret + ' y').includes(secret), secret);
  }
  assert.ok(!hide('Authorization: Bearer abcdefghijkl').includes('abcdefghijkl'));
  assert.ok(!hide('https://me:pw123456@github.com/x').includes('pw123456'));
  assert.ok(!hide('OPENAI_API_KEY=abcdef123456').includes('abcdef123456'));
  assert.equal(hide('mail a.b@example.co.kr'), 'mail <이메일>');
  assert.equal(hide('작업 3개를 열었습니다'), '작업 3개를 열었습니다');
});

test('되풀이되는 오류는 묶고, 크기를 넘으면 돌린다', () => {
  const directory = path.join(temp(), 'logs');
  let at = 1000;
  const log = createAppLog({ directory, limit: 600, now: () => at });
  assert.equal(log.error('x', new Error('boom')), true);
  for (let i = 0; i < 50; i++) assert.equal(log.error('y', 'same'), i === 0);
  at += 11000;
  assert.equal(log.error('y', 'same'), true);
  assert.match(log.tail(), /same \(같은 내용 49번 생략\)/);
  for (let i = 0; i < 20; i++) { at += 1; log.info('fill', 'line ' + i + ' ' + '가'.repeat(30)); }
  assert.ok(fs.existsSync(log.file + '.1'));
  assert.ok(fs.statSync(log.file).size < 1200);
  assert.match(log.tail(), /line 19/);
  assert.ok(log.tail(200).length <= 200);
  assert.equal(createAppLog({ directory: path.join(log.file, 'nope') }).error('x', 'y'), false, '못 써도 던지지 않는다');
});

test('화면이 죽으면 다시 띄우되, 5분에 세 번을 넘으면 묻는다', () => {
  let at = 0;
  const recovery = createCrashRecovery({ now: () => at });
  assert.equal(recovery.decide('clean-exit'), 'ignore');
  assert.equal(recovery.decide('crashed', { quitting: true }), 'ignore');
  assert.deepEqual([1, 2, 3, 4].map(() => recovery.decide('oom')), ['reload', 'reload', 'reload', 'ask']);
  at += 6 * 60 * 1000;
  assert.equal(recovery.decide('crashed'), 'reload');
});

test('다시 붙을 때 앞에서 켠 터미널 모드를 되살린다', () => {
  const shell = createModes();
  trackModes(shell, 'a\x1b[?25l b\x1b[?25h\x1b[?2004h');
  assert.equal(replay(shell, 'PS> '), 'PS> \x1b[?2004h', '기본값으로 돌아온 모드는 보내지 않는다');

  const tui = createModes();
  trackModes(tui, 'x\x1b[?10'); trackModes(tui, '49h\x1b[?1002;1006h\x1b[?25l');
  assert.equal(replay(tui, 'shell\x1b[?1049hDRAW'), '\x1b[?1049h\x1b[2J\x1b[HDRAW\x1b[?1002h\x1b[?1006h\x1b[?25l');
  assert.equal(replay(tui, 'half;31mcut\nDRAW').includes('cut'), false, '앞이 잘린 줄은 버린다');
  trackModes(tui, '\x1b[?1049l\x1b[?1002;1006l\x1b[?25h');
  assert.equal(replay(tui, 'PS> '), 'PS> ');
});

test('진단 글에는 상태·로그가 들어가고 홈 폴더 이름은 빠진다', () => {
  const root = temp();
  fs.writeFileSync(path.join(root, 'control.json'), '{broken');
  const text = buildReport({ app: { version: '1.2.3', packaged: true }, state: { 터미널: '2개' }, dataRoot: root, log: 'at C:\\Users\\kim\\a.js', home: 'C:\\Users\\kim' });
  assert.match(text, /Hermit: 1\.2\.3 \(설치본\)/);
  assert.match(text, /control\.json: .*읽을 수 없는 JSON/);
  assert.match(text, /터미널: 2개/);
  assert.ok(!text.includes('kim'));
});
