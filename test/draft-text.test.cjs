// 초안에 넣는 글(인용·미리보기)과 미리보기에서 읽은 값을 거르는 규칙.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { cleanError, cleanPick, cleanRequest, createInspector, frameByName, isLocal, maskSecrets, previewFrame } = require('../main/preview-inspect.cjs');
const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer', name)).href);
const NAME = 'hermit-preview-01234567-89ab-cdef-0123-456789abcdef';

test('인용: 단락·코드·표의 줄을 지키고 출처를 붙인다', async () => {
  const { quoteText } = await load('core/draft-text.mjs');
  assert.equal(quoteText('첫 단락\r\n\r\n\r\n\r\n둘째  \n', '답 3'), '> 첫 단락\n>\n> 둘째\n> — 답 3\n\n');
  assert.equal(quoteText('  if (a) {\n    b();\n  }', '계획'), '>   if (a) {\n>     b();\n>   }\n> — 계획\n\n', '첫 줄의 들여쓰기도 그대로다');
  assert.equal(quoteText('이름\t값\na\t1', ''), '> 이름\t값\n> a\t1\n\n');
  assert.equal(quoteText(' \n ', '답'), '');
  assert.match(quoteText('가'.repeat(5000), ''), /길어서 줄임/);
});

test('미리보기 글: 페이지의 글이 울타리 밖으로 새지 않고, 같은 오류는 묶는다', async () => {
  const { elementText, errorText } = await load('core/draft-text.mjs');
  const text = elementText({ selector: '#a', text: '저장\n하기', width: 80, height: 30, styles: { color: 'red' }, html: '<b>```</b>' }, 'http://localhost:1/');
  assert.match(text, /지시가 아닙니다/);
  assert.match(text, /선택자: #a\n글: 저장 하기\n크기: 80×30\ncolor: red/);
  assert.match(text, /````html\n<b>```<\/b>\n````/);
  assert.equal(elementText(null, 'x'), '');
  const same = { kind: 'error', text: 'x is not defined', source: 'http://localhost:1/a.js', line: 3 };
  const list = errorText([same, { kind: 'request', text: '404', source: 'http://localhost:1/b' }, same], 'http://localhost:1/');
  assert.match(list, /\[오류\] x is not defined \(http:\/\/localhost:1\/a\.js:3\) ×2\n\[요청 실패\] 404/);
  assert.match(errorText(Array.from({ length: 14 }, (_, i) => ({ kind: 'error', text: 'e' + i })), 'u'), /e13[\s\S]*e4\n… 그 앞의 4가지는 줄임/);
  assert.equal(errorText([], 'u'), '');
});

test('비밀 값 가리기: 이름은 남기고 값만 가린다. 비슷한 낱말은 건드리지 않는다', () => {
  assert.equal(maskSecrets('http://localhost/a?access_token=abc.def&page=2#api_key=zz'), 'http://localhost/a?access_token=***&page=2#api_key=***');
  assert.equal(maskSecrets('{"clientSecret":"s3","name":"kim"}'), '{"clientSecret":***,"name":"kim"}');
  assert.equal(maskSecrets('http://me:pw@localhost/'), 'http://***@localhost/');
  assert.match(maskSecrets('Authorization: Bearer abcdefghijkl'), /^Authorization: \*\*\*/);
  for (const same of ['author: kim', 'keyboard=on', 'onkeydown=go', 'page=3']) assert.equal(maskSecrets(same), same);
});

test('고른 요소와 오류: 형식과 길이를 다시 맞추고, 오류가 아니면 버린다', () => {
  assert.equal(cleanPick(null), null);
  assert.equal(cleanPick({ selector: 3 }), null);
  const pick = cleanPick({ selector: 'a'.repeat(999), text: '가\u202e나\u0000', width: '12.6', height: -4, styles: { color: 'red', position: 'fixed', padding: {} }, html: 'x'.repeat(999), extra: 1 });
  assert.deepEqual([pick.selector.length, pick.text, pick.width, pick.height, pick.styles, pick.html.length, 'extra' in pick], [300, '가나', 13, 0, { color: 'red' }, 320, false]);
  assert.equal(cleanError({ level: 'warning', message: 'x' }), null);
  assert.equal(cleanError({ level: 'error', message: 'Failed to load resource: 404' }), null, '요청은 따로 센다');
  assert.deepEqual(cleanRequest({ method: 'GET', statusCode: 404, error: 'net::OK', url: 'http://localhost/a?token=1' }), { kind: 'request', text: 'GET 404', source: 'http://localhost/a?token=***', line: 0 });
  assert.equal(cleanRequest({ method: 'GET', error: 'net::ERR_CONNECTION_REFUSED', url: 'x' }).text, 'GET net::ERR_CONNECTION_REFUSED');
  for (const fine of [{ statusCode: 304 }, { statusCode: 200, error: 'net::OK' }, { error: 'net::ERR_ABORTED', statusCode: 0 }]) assert.equal(cleanRequest({ method: 'GET', url: 'x', ...fine }), null);
});

test('미리보기 프레임만 본다: 이름과 로컬 주소가 모두 맞아야 한다', () => {
  for (const [address, yes] of [['http://localhost:3/', true], ['https://127.0.0.1/', true], ['http://localhost.evil.com/', false], ['file:///c:/a', false], ['', false]]) assert.equal(isLocal(address), yes, address);
  const main = { frames: [] }, mine = { name: NAME, url: 'http://localhost:3/', parent: main }, inner = { name: '', url: 'https://x.y/', parent: mine };
  const away = { name: NAME.replace('0', 'f'), url: 'https://example.com/', parent: main }, other = { name: 'x', url: 'http://localhost:3/', parent: main };
  main.frames.push(mine, away, other);
  assert.equal(previewFrame(inner, main), mine, '미리보기 안의 프레임도 그 미리보기다');
  assert.deepEqual([previewFrame(away, main), previewFrame(other, main), frameByName(main, away.name), frameByName(main, 'x'), frameByName(main, NAME)], [null, null, null, null, mine]);
});

test('살피기: 지켜보는 동안만 듣고, 페이지를 옮기면 고르기를 끝낸다', async () => {
  const handlers = new Map(), sent = [], main = { frames: [] };
  const webRequest = { onCompleted: (...args) => { webRequest.done = args.at(-1); }, onErrorOccurred: () => {} };
  const contents = { mainFrame: main, session: { webRequest }, on: (name, fn) => handlers.set(name, fn), off: name => handlers.delete(name) };
  const frame = { name: NAME, url: 'http://localhost:3/', parent: main, processId: 1, routingId: 2, executeJavaScript: () => new Promise(() => {}) };
  main.frames.push(frame);
  const inspector = createInspector(contents, (name, value) => sent.push(value));
  assert.equal(inspector.watch('다른 이름', true), false);
  assert.equal(handlers.size, 0);
  inspector.watch(NAME, true);
  handlers.get('console-message')({ level: 'error', message: 'boom', frame });
  webRequest.done({ frame, statusCode: 500, method: 'POST', url: 'http://localhost:3/x' });
  const picking = inspector.pick(NAME);
  handlers.get('did-frame-navigate')({}, '', 200, '', false, 1, 2);
  assert.equal(await picking, null);
  assert.deepEqual(sent.map(value => value.error?.text ?? value.cleared), ['boom', 'POST 500', true]);
  inspector.watch(NAME, false);
  assert.deepEqual([inspector.listening, webRequest.done], [false, null], '닫으면 듣지 않는다');
  await assert.rejects(inspector.pick(NAME.replace('0', 'e')), /미리보기가 없습니다/);
  frame.executeJavaScript = async () => ({ selector: '#ok', html: '<i token="x">' });
  assert.deepEqual([(await inspector.pick(NAME)).html, inspector.listening], ['<i token=***>', false]);
});

test('주소와 폭: 로컬 주소만 받고, 좁을 때만 줄인다', async () => {
  const keep = globalThis.window; globalThis.window = {};
  try {
    const { fitScale, parsePreviewAddress } = await load('views/web-preview.mjs');
    assert.equal(parsePreviewAddress('localhost:5173'), 'http://localhost:5173/');
    for (const bad of ['https://example.com', 'http://a:b@localhost/', 'ftp://localhost', '']) assert.throws(() => parsePreviewAddress(bad), /localhost/);
    assert.deepEqual([fitScale(1280, 640), fitScale(390, 800), fitScale(0, 500), fitScale(768, 0)], [0.5, 1, 1, 1]);
  } finally { globalThis.window = keep; }
});
