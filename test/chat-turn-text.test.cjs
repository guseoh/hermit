// B9: Codex 채팅이 예고 문장만 남기고 최종 답을 버리던 문제.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('조각 없이 온 메시지 여러 개는 모두 이어 붙인다(Codex 예고 → 최종 답)', async () => {
  const { mergeMessageText } = await import('../renderer/core/chat-turn-text.mjs');
  let text = '';
  text = mergeMessageText(text, 'README.md만 읽고 한 줄로 요약하겠습니다.', false);
  text = mergeMessageText(text, '`agent-play`는 Hermit 점검을 위한 빈 폴더입니다.', false);
  assert.equal(text, 'README.md만 읽고 한 줄로 요약하겠습니다.\n\n`agent-play`는 Hermit 점검을 위한 빈 폴더입니다.');
});

test('조각을 받은 턴은 완성 메시지를 다시 붙이지 않는다(Claude)', async () => {
  const { mergeMessageText } = await import('../renderer/core/chat-turn-text.mjs');
  assert.equal(mergeMessageText('안녕하세요', '안녕하세요', true), '안녕하세요');
});

test('빈 메시지와 같은 메시지 반복은 무시한다', async () => {
  const { mergeMessageText } = await import('../renderer/core/chat-turn-text.mjs');
  assert.equal(mergeMessageText('답', '   ', false), '답');
  assert.equal(mergeMessageText('답', '답', false), '답');
  assert.equal(mergeMessageText('', '첫 답', false), '첫 답');
});

test('도구를 쓰고 나서 온 글은 새 문단으로 시작한다(제목·목록이 앞 문장에 붙지 않게)', async () => {
  const { appendDelta } = await import('../renderer/core/chat-turn-text.mjs');
  const { parseBlocks } = await import('../renderer/core/markdown.mjs');
  const joined = appendDelta('먼저 확인하겠습니다.', '## 원인', true);
  assert.deepEqual(joined, { text: '먼저 확인하겠습니다.\n\n## 원인', fresh: false });
  assert.deepEqual(parseBlocks(joined.text).map(block => block.type), ['paragraph', 'heading']);
  // 같은 메시지의 조각은 그대로 잇는다. 낱말 가운데서 끊겨 와도 줄을 넣지 않는다.
  assert.equal(appendDelta('확인하겠', '습니다.', false).text, '확인하겠습니다.');
  assert.equal(appendDelta('', '첫 글', true).text, '첫 글');
});

test('빈 조각이 먼저 와도 빈 줄은 한 번만 넣고, 목록의 들여쓰기는 지킨다', async () => {
  const { appendDelta } = await import('../renderer/core/chat-turn-text.mjs');
  const blank = appendDelta('앞 글\n', '\n\n', true);
  assert.deepEqual(blank, { text: '앞 글\n', fresh: true });
  assert.equal(appendDelta(blank.text, '\n  - 하위', blank.fresh).text, '앞 글\n\n  - 하위');
});
