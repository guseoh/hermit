// 외부 채팅과 오가기(renderer/core/chat-bridge.mjs): 묶음, 비밀값 가리기, 출력 줄이기, 코드 블록, 채팅 주소.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'chat-bridge.mjs')).href);

test('비밀값으로 보이는 것을 가리고 개수를 센다', async () => {
  const { maskSecrets } = await load();
  const { text, masked } = maskSecrets([
    'token ghp_' + 'a'.repeat(36),
    'OPENAI_API_KEY=sk-' + 'b'.repeat(30),
    'export DB_PASSWORD="hunter2hunter2"',
    'Authorization: Bearer ' + 'c'.repeat(24),
    '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    'npm test passed (KEY_COUNT=3 is fine)'
  ].join('\n'));
  assert.doesNotMatch(text, /ghp_a|sk-b|hunter2|cccccccc|\nabc\n/);
  assert.match(text, /DB_PASSWORD="\[가림\]"/);
  assert.match(text, /Bearer \[가림\]/);
  assert.match(text, /KEY_COUNT=3 is fine/, '짧은 값은 그대로');
  assert.ok(masked >= 5);
  // 오류 메시지가 명령줄을 되풀이하며 값만 다시 보여도 가린다.
  const echoed = maskSecrets("Write-Output 'API_TOKEN=abcdefghijkl1234'\n+ ... abcdefghijkl1234'; Get-Item nope");
  assert.doesNotMatch(echoed.text, /abcdefghijkl1234/);
});

test('긴 출력은 앞부분과 끝부분만 남긴다', async () => {
  const { trimOutput } = await load();
  const long = Array.from({ length: 500 }, (_, index) => 'line ' + index).join('\n');
  const trimmed = trimOutput(long).split('\n');
  assert.equal(trimmed[0], 'line 0');
  assert.equal(trimmed.at(-1), 'line 499');
  assert.match(trimmed[40], /340줄 생략/);
  assert.equal(trimOutput('짧은 출력\n\n'), '짧은 출력');
});

test('묶음: 프로젝트·브랜치·명령·결과와 출력 블록, 본문의 ```도 깨지지 않는다', async () => {
  const { chatBundle, codeBlocks } = await load();
  const text = chatBundle({ title: '명령 실패', project: 'csforge', cwd: 'C:\\csforge', branch: 'fix/session', command: 'npm test',
    ok: false, exitCode: 1, duration: 12300, body: 'FAIL\n```\ninner\n```' });
  assert.match(text, /^## 명령 실패\n- 프로젝트: csforge `C:\\csforge`\n- 브랜치: `fix\/session`\n- 명령: `npm test`\n- 결과: 실패 · 종료 코드 1 · 12초\n/);
  assert.match(text, /\n````text\nFAIL\n```\ninner\n```\n````\n$/);
  assert.equal(codeBlocks(text)[0].code, 'FAIL\n```\ninner\n```');
});

test('답에서 코드 블록을 꺼낸다', async () => {
  const { codeBlocks } = await load();
  const answer = '먼저 설치하세요.\n\n```powershell\nnpm install\n```\n\n그다음:\n\n~~~\nnpm test -- --watch\n~~~\n';
  assert.deepEqual(codeBlocks(answer), [{ lang: 'powershell', code: 'npm install' }, { lang: '', code: 'npm test -- --watch' }]);
  assert.deepEqual(codeBlocks('코드 없음'), []);
});

test('채팅 주소와 설정', async () => {
  const { isChatUrl, addChatLink, normalizeSettings } = await load();
  assert.equal(isChatUrl('https://chatgpt.com/c/abc-123'), true);
  assert.equal(isChatUrl('https://gemini.google.com/app/1f2e'), true);
  assert.equal(isChatUrl('https://example.com/c/1'), false);
  assert.equal(isChatUrl('https://chat.example.dev/x', 'https://chat.example.dev/'), true, '사용자 지정 채팅');
  assert.equal(isChatUrl('javascript:alert(1)'), false);
  assert.equal(isChatUrl('https://user:pw@chatgpt.com/'), false);
  const links = addChatLink(addChatLink([], 'https://chatgpt.com/c/1', 1), 'https://chatgpt.com/c/2', 2);
  assert.deepEqual(addChatLink(links, 'https://chatgpt.com/c/1', 3).map(link => link.url), ['https://chatgpt.com/c/1', 'https://chatgpt.com/c/2']);
  assert.deepEqual(normalizeSettings({ target: 'x', customUrl: 'file:///c', openAfterCopy: 'yes' }), { target: 'chatgpt', customUrl: '', openAfterCopy: false, detectLinks: true });
});
