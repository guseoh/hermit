// T22 출력 기록 상한: 오프셋 연속, 실행별·전체 상한, 잘린 구간은 gap으로.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOutputBuffer } = require('../main/service/output-buffer.cjs');

test('오프셋이 이어지고, 중간부터 읽을 수 있다', () => {
  const buffer = createOutputBuffer();
  assert.deepEqual(buffer.append('a', 'hello '), { from: 0, to: 6 });
  assert.deepEqual(buffer.append('a', 'world'), { from: 6, to: 11 });
  assert.deepEqual(buffer.read('a', 3), { from: 3, to: 11, data: 'lo world', gap: null, end: 11 });
  assert.equal(buffer.read('a', 11).data, '');
  assert.equal(buffer.read('none', 5).data, '');
});

test('실행별 상한을 넘으면 앞을 버리고, 그 앞부터 읽으면 gap을 알린다', () => {
  const buffer = createOutputBuffer({ perExecution: 10 });
  buffer.append('a', '0123456789');
  buffer.append('a', 'abcde');
  assert.equal(buffer.start('a'), 5);
  const read = buffer.read('a', 0);
  assert.deepEqual(read.gap, { from: 0, to: 5 });
  assert.equal(read.data, '56789abcde');
  assert.equal(read.from, 5);
  assert.equal(buffer.stats().used, 10);
});

test('전체 상한: 가장 오래 조용했던 실행부터 줄인다', () => {
  const buffer = createOutputBuffer({ perExecution: 100, total: 30 });
  buffer.append('old', 'x'.repeat(20));
  buffer.append('new', 'y'.repeat(20));
  assert.ok(buffer.stats().used <= 30);
  assert.ok(buffer.start('old') > 0, '오래된 실행이 잘림');
  assert.equal(buffer.start('new'), 0, '최근 실행은 그대로');
});

test('limit만큼만 돌려주고, drop하면 사용량이 줄어든다', () => {
  const buffer = createOutputBuffer();
  buffer.append('a', 'abc'); buffer.append('a', 'def');
  assert.deepEqual(buffer.read('a', 1, 3), { from: 1, to: 4, data: 'bcd', gap: null, end: 6 });
  buffer.drop('a');
  assert.equal(buffer.stats().used, 0);
});
