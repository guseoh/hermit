const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/agent-detector.mjs')).href);
}

test('parseOscProgress: OSC 9;4 상태 및 진행률 파싱', async () => {
  const { parseOscProgress } = await load();
  assert.equal(parseOscProgress('plain output'), null);
  assert.deepEqual(parseOscProgress('\x1b]9;4;1;65\x07'), { state: 'normal', percent: 65 });
  assert.deepEqual(parseOscProgress('\x1b]9;4;3\x1b\\'), { state: 'indeterminate', percent: null });
  assert.deepEqual(parseOscProgress('\x1b]9;4;2;100\x07'), { state: 'error', percent: 100 });
  assert.deepEqual(parseOscProgress('\x1b]9;4;0\x07'), { state: 'none', percent: null });
});

test('detectScreenState: 권한 대기 > 실패 > 작업 중 우선순위 감지 및 ANSI 제거', async () => {
  const { detectScreenState } = await load();

  const waitHit = detectScreenState([
    '⠋ Working...',
    '\x1b[33mDo you want to proceed with npm test? (y/n)\x1b[0m'
  ], { agent: 'agy' });
  assert.equal(waitHit.state, 'waiting');
  assert.match(waitHit.summary, /Do you want to proceed/);

  const workHit = detectScreenState(['⠸ Analyzing codebase...'], { agent: 'agy' });
  assert.equal(workHit.state, 'working');

  const failHit = detectScreenState(['Error: Individual quota reached on model'], { agent: 'agy' });
  assert.equal(failHit.state, 'failed');

  const idleHit = detectScreenState(['Ready. Type a message.'], { agent: 'agy' });
  assert.equal(idleHit.state, null);
});
