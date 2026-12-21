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
