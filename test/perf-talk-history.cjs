// 대화 연결에 같은 요청을 순서대로 또는 한 번에 보낸다. DOM·IPC를 뺀 줄 연결과 저장·표시 모델의 비용이다.
// node --expose-gc test/perf-talk-history.cjs [1000] [--batch] (HERMIT_PERF_REPO로 기준 코드 지정)
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const repo = path.resolve(process.env.HERMIT_PERF_REPO || path.join(__dirname, '..'));
const load = file => import(pathToFileURL(path.join(repo, 'renderer', file)));
const count = Number(process.argv[2] || 1000);
const batch = process.argv.includes('--batch');
const events = n => [
  { type: 'prompt', at: 2 * n, promptId: n, text: 'q' + n },
  { type: 'delta', text: 'answer ' + n },
  { type: 'done', promptId: n, reason: 'end', at: 2 * n + 1 }
];

async function measure() {
  assert.ok(global.gc && Number.isSafeInteger(count) && count > 0, '--expose-gc와 양의 턴 수가 필요합니다.');
  let receive;
  globalThis.window = { workbench: { onTalkEvent(fn) { receive = fn; } } };
  globalThis.document = { dispatchEvent() {} };
  const { createTalk } = await load('views/talk-link.mjs');
  const { turnPieces } = await load('core/talk-model.mjs');
  const turns = [];
  const link = createTalk({ chatId: 'test', turns, view: { scheduleTurnRender() {}, talk: { drawAsks() {}, close() {} } } },
    { changed() {}, settle(turn, status) { turn.status = status; } });
  global.gc();
  const heap = process.memoryUsage().heapUsed, start = performance.now();
  if (batch) receive({ id: 'test', seq: 1, events: Array.from({ length: count }, (_, i) => events(i + 1)).flat() });
  else for (let i = 1; i <= count; i++) {
    receive({ id: 'test', seq: i, events: events(i) });
    assert.equal(turns.at(-1).assistantText, 'answer ' + i);
  }
  assert.equal(turns.length, count);
  for (const [i, turn] of turns.entries()) {
    assert.equal(turn.status, 'done');
    assert.equal(turn.assistantText, 'answer ' + (i + 1));
    assert.equal(turnPieces(turn.talk.state, turn.talk.n)[0].text, turn.assistantText);
  }
  const ms = Math.round(performance.now() - start);
  global.gc();
  const heapMiB = +((process.memoryUsage().heapUsed - heap) / 1048576).toFixed(2);
  console.log(JSON.stringify({ count, batch, ms, heapMiB, states: new Set(turns.map(turn => turn.talk.state)).size }));
  link.close();
}

measure().catch(error => { console.error(error); process.exitCode = 1; });
