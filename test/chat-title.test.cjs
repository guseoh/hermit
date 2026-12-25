// 채팅 이름: 사용자가 붙인 이름 → 첫 요청 → '새 채팅'. 앱이 지었던 옛 이름은 이름으로 치지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('제목은 시스템 글이 아닌 첫 요청의 첫 줄이다(D10)', async () => {
  const { requestTitle } = await import('../renderer/core/chat-title.mjs');
  const turns = [{ role: 'system', userText: '스레드 결과 1건' }, { userText: '  중복 가입 막기  \n자세히' }, { userText: '다음' }];
  assert.equal(requestTitle(turns), '중복 가입 막기');
  assert.equal(requestTitle([{ userText: '가'.repeat(80) }]).length, 60);
  assert.equal(requestTitle(turns, true), '중복 가입 막기 복사본', '복사한 대화는 원래 대화와 구별된다');
  assert.equal(requestTitle([], true), '');
  for (const none of [[], null, [{ role: 'system', userText: '안내' }], [{ userText: '  ' }]]) assert.equal(requestTitle(none), '');
});

test('저장된 이름: 앱이 지은 것은 버리고 사용자가 붙인 것만 남긴다', async () => {
  const { ownTitle } = await import('../renderer/core/chat-title.mjs');
  const claude = { label: 'Claude Code' };
  for (const auto of ['Claude Code 채팅 · hermit', 'Claude Code 채팅', 'Claude Code TUI · my app', '리드 · #12', '새 채팅', '새 대화', '', null]) assert.equal(ownTitle(auto, claude), '', String(auto));
  for (const own of ['가입 고치기', 'Codex 채팅 비교', 'Claude Code 채팅방 만들기']) assert.equal(ownTitle(own, claude), own);
  const turns = [{ role: 'system', userText: '스레드 결과 1건\n…' }, { userText: '다음 할 일' }];
  assert.equal(ownTitle('스레드 결과 1건', { ...claude, turns }), '', '시스템 글에서 잘못 딴 제목');
  assert.equal(ownTitle('다음 할 일 복사본', { ...claude, turns, copied: true }), '');
  assert.equal(ownTitle('다음 할 일 복사본', { ...claude, turns }), '다음 할 일 복사본');
  assert.equal(ownTitle('다음 할 일', { ...claude, turns }), '', '첫 요청과 같으면 따로 붙인 이름이 아니다');
});
