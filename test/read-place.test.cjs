const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/read-place.mjs');

test('자리: 맨 위에 걸친 차례와 그 안의 비율을 남기고, 폭이 바뀌어도 같은 차례로 돌아온다', async () => {
  const { placeAt, placeTop } = await load();
  const wide = [{ id: 'a', top: 0, height: 100 }, { id: 'b', top: 110, height: 400 }, { id: 'c', top: 520, height: 80 }];
  const place = placeAt(wide, 210);
  assert.deepEqual(place, { turn: 'b', at: 0.25 });
  assert.equal(placeTop(wide, place), 210);
  assert.equal(placeTop([{ id: 'a', top: 0, height: 200 }, { id: 'b', top: 210, height: 800 }], place), 410, '좁아져 길어져도 같은 차례의 같은 쯤');
  assert.deepEqual(placeAt(wide, 104), { turn: 'b', at: 0 }, '차례 사이의 틈은 다음 차례의 처음');
  assert.equal(placeTop([{ id: 'a', top: 0, height: 100 }], place), null, '사라졌으면 맨 끝으로 간다');
  assert.equal(placeAt([], 0), null);
});

test('저장: 최근 100개만, 맨 끝을 보면 지우고, 글은 남기지 않는다', async () => {
  const { keepPlace, placeOf, readPlaces, MAX_PLACES } = await load();
  let rows = [];
  for (let i = 0; i < 130; i++) rows = keepPlace(rows, 'chat-' + i, { turn: 't-1', at: 0.5 });
  assert.equal(rows.length, MAX_PLACES);
  assert.equal(placeOf(rows, 'chat-0'), null);
  assert.deepEqual(placeOf(rows, 'chat-129'), { turn: 't-1', at: 0.5 });
  rows = keepPlace(rows, 'chat-60', { turn: 't-9', at: 0 });
  assert.equal(rows[0][0], 'chat-60');
  assert.equal(rows.filter(row => row[0] === 'chat-60').length, 1);
  assert.equal(placeOf(keepPlace(rows, 'chat-60', null), 'chat-60'), null);
  assert.deepEqual(readPlaces(JSON.stringify(rows)), rows, '두 번 읽어도 같다');
  for (const broken of ['', null, '{', '{}', '[1,["a"],["a","b","c"],["a","b",7]]']) assert.deepEqual(readPlaces(broken), []);
});

test('아래로 단추: 관찰한 것만 말한다. 소식이 없는 것은 실패가 아니다', async () => {
  const { nowLine } = await load();
  const now = 1_000_000_000, min = 60000;
  assert.equal(nowLine({ busy: true, doing: 'npm test 실행 중', doingAt: now - 2 * min, now }), 'npm test 실행 중 · 2분');
  assert.equal(nowLine({ busy: true, doing: 'npm test 실행 중', doingAt: now - 9 * min, lastAt: now - 9 * min, now }), 'npm test 실행 중 · 9분', '도구가 도는 동안은 소식이 없는 것이 아니다');
  assert.equal(nowLine({ busy: true, startedAt: now - 9 * min, lastAt: now - 3 * min, now }), '3분째 소식 없음');
  assert.equal(nowLine({ busy: true, startedAt: now - 5 * min, lastAt: now - 1000, now }), '작업 중 · 5분');
  assert.equal(nowLine({ busy: true, startedAt: now - 1000, now }), '작업 중');
  assert.equal(nowLine({ end: { status: 'done', ms: 252000 }, now }), '완료 · 4분 12초');
  assert.equal(nowLine({ end: { status: 'error', ms: 0 }, now }), '실패');
  assert.equal(nowLine({ end: { status: 'aborted', ms: 3000 }, now }), '중단됨 · 3초');
  assert.equal(nowLine({ end: { status: '처음 보는 말', ms: 3000 }, now }), '새 내용');
  assert.equal(nowLine({ asking: true, busy: true, doing: 'x', now }), '답할 것이 있습니다');
});
