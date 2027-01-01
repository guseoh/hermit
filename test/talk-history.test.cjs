const test = require('node:test');
const assert = require('node:assert/strict');

let receive;
async function setup(t) {
  const kept = { window: globalThis.window, document: globalThis.document, api: globalThis.api };
  t.after(() => Object.assign(globalThis, kept));
  globalThis.window = { workbench: { onTalkEvent(fn) { receive = fn; } } };
  globalThis.document = { dispatchEvent() {} };
  globalThis.api = { talkClose: async () => ({ value: true }) };
  const { createTalk } = await import('../renderer/views/talk-link.mjs');
  return createTalk;
}

test('보낸 요청은 서비스 시계가 앞선 시각을 찍어도 같은 줄에서 끝난다', async t => {
  const createTalk = await setup(t);
  const chat = { chatId: 'clock', provider: 'agy', turns: [], view: { scheduleTurnRender() {}, talk: { drawAsks() {}, close() {} } } };
  const link = createTalk(chat, { changed() {}, settle(turn, status) { turn.status = status; } });
  t.after(() => link.close());
  globalThis.api.talkSend = async () => ({ value: {} });
  for (const seq of [1, 2]) {
    const at = seq * 100;
    const turn = chat.currentTurn = { status: 'streaming', startedAt: at + 3, userText: '답' };
    chat.turns.push(turn);
    await link.send('답');
    receive({ id: chat.chatId, seq, events: [
      { type: 'prompt', at, promptId: seq, text: '답' },
      { type: 'delta', text: String(seq) },
      { type: 'done', promptId: seq, reason: 'end', at: at + 2 }
    ] });
    assert.equal(turn.status, 'done');
    assert.equal(turn.startedAt, at);
    assert.equal(turn.assistantText, String(seq));
    assert.equal(chat.turns.length, seq);
  }
});

test('한 연결의 줄은 최신 상태를 공유하고 연결을 끊은 뒤에도 자기 답을 지킨다', async t => {
  const createTalk = await setup(t);
  const turns = [];
  const link = createTalk({ chatId: 'c', turns, view: { scheduleTurnRender() {}, talk: { drawAsks() {}, close() {} } } },
    { changed() {}, settle(turn, status) { turn.status = status; } });
  const send = (seq, text, at = seq * 2) => receive({ id: 'c', seq, events: [
    { type: 'prompt', at, promptId: seq, text },
    { type: 'delta', text: text + ' 답' },
    { type: 'done', promptId: seq, reason: 'end', at: at + 1 }
  ] });
  for (let i = 1; i <= 50; i++) {
    send(i, String(i));
    assert.equal(turns.at(-1).assistantText, i + ' 답');
  }
  assert.equal(new Set(turns.map(turn => turn.talk.state)).size, 1);
  const tools = turns[0].tools;
  receive({ id: 'c', seq: 51, events: [{ type: 'delta', text: ' 추가' }] });
  assert.equal(turns.at(-1).assistantText, '50 답 추가');
  assert.equal(turns[0].tools, tools, '변하지 않은 줄은 다시 만들지 않는다');
  await link.disconnect();
  send(1, '새', 102);
  assert.equal(turns.length, 51);
  assert.equal(turns[0].assistantText, '1 답');
  assert.equal(turns[0].talk.state.items.length, 100);
  assert.equal(turns.at(-1).assistantText, '새 답');
  link.close();
});
