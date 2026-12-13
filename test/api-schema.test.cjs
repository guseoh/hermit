// H1 공통 사건 형식·명령 스키마: 검사기 자체와 스키마 정의의 일관성.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../main/api-schema.cjs');
const protocol = require('../main/service/protocol.cjs');

test('검사기: 형식·필수·허용값·추가 키·배열·최솟값', () => {
  const s = { type: 'object', required: ['a'], additionalProperties: false, properties: { a: { type: 'integer', minimum: 1 }, b: { enum: ['x'] }, c: { type: 'array', items: { type: 'string' } } } };
  assert.deepEqual(schema.validate(s, { a: 2, b: 'x', c: ['q'] }), []);
  assert.ok(schema.validate(s, {}).some(p => p.includes('$.a: 없음')));
  assert.ok(schema.validate(s, { a: 0 }).some(p => p.includes('이상')));
  assert.ok(schema.validate(s, { a: 1, b: 'y' }).some(p => p.includes('허용값')));
  assert.ok(schema.validate(s, { a: 1, z: 1 }).some(p => p.includes('정의 안 된 키')));
  assert.ok(schema.validate(s, { a: 1, c: [1] }).some(p => p.includes('$.c[0]')));
  assert.deepEqual(schema.validate({ type: 'number' }, 3), [], '정수도 number');
});

test('공통 사건: makeEvent가 스키마를 통과하고, 모르는 종류·추가 키는 거절', () => {
  const ev = schema.makeEvent({ kind: 'pty', id: 'p1', seq: 3, type: 'output', data: { text: 'x' }, origin: 'service', at: 10 });
  assert.deepEqual(schema.validate(schema.event, ev), []);
  assert.ok(schema.validate(schema.event, { ...ev, kind: 'x' }).length);
  assert.ok(schema.validate(schema.event, { ...ev, extra: 1 }).length);
});

test('실패 응답은 오류표 모양: 모든 오류 코드가 exit를 갖고, v1 이름은 같은 뜻의 코드로', () => {
  for (const code of Object.keys(protocol.errors)) {
    const value = { ok: false, via: 'local', error: protocol.error(code) };
    assert.deepEqual(schema.checkResult('doctor', value), [], code);
    assert.ok(Number.isInteger(value.error.exit), code);
  }
  assert.equal(protocol.error('control-disabled').code, 'control-off');
  assert.equal(protocol.error('control-disabled').original, 'control-disabled');
  assert.equal(protocol.exitCode('control-disabled'), 5);
  assert.equal(protocol.exitCode('no-gui'), 4);
  assert.equal(protocol.exitCode('timeout'), 124);
  assert.equal(protocol.exitCode('uncertain'), 3);
  assert.equal(protocol.exitCode('busy'), 6);
  assert.equal(protocol.exitCode('whatever'), 1);
});

test('명령마다 요약·요청·결과 스키마가 있다', () => {
  for (const [op, spec] of Object.entries(schema.ops)) {
    assert.ok(spec.summary, op);
    assert.equal(spec.request.type, 'object', op);
    assert.ok(spec.result, op);
  }
});
