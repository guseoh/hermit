const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntime } = require('../main/execution-runtime.cjs');
test('종료된 실행은 재사용한 ID를 변경할 수 없다', () => {
  const service = createRuntime(), events = [];
  const off = service.subscribe(event => events.push(event));
  const first = service.reserve('pty','A');
  assert.throws(() => service.reserve('pty','A'));
  first.start(40);
  first.finish();
  const second = service.reserve('pty','A');
  first.finish();
  assert.equal(first.current(),false);
  assert.equal(service.inspect().executions.length,1);
  assert.notEqual(events[0].generation,events.at(-1).generation);
  assert.deepEqual(events.map(e=>e.seq),[1,2,3,4]);
  off();
  second.finish();
});
