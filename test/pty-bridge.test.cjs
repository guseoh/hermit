// 자동 제출 판정(renderer/core/pty-bridge.mjs의 submitDecision·submitTimeout): 붙여 넣은 글이 들어간 것을 확인한 뒤에만 Enter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'pty-bridge.mjs')).href);

test('붙여 넣은 뒤 출력이 오고 잠시 멈추면 보낸다. 출력이 이어지는 동안은 기다린다', async () => {
  const { submitDecision } = await load();
  const base = { pastedAt: 1000, timeoutMs: 4000, quietMs: 250 };
  assert.equal(submitDecision({ ...base, now: 1100, outputAfterPaste: false }), 'wait', '아직 출력 없음');
  assert.equal(submitDecision({ ...base, now: 1300, outputAfterPaste: true, lastOutputAt: 1200 }), 'wait', '출력 직후');
  assert.equal(submitDecision({ ...base, now: 1460, outputAfterPaste: true, lastOutputAt: 1200 }), 'submit');
});

test('확인하지 못하면 시간이 지나도 보내지 않고 사용자에게 맡긴다', async () => {
  const { submitDecision } = await load();
  const base = { pastedAt: 1000, timeoutMs: 4000, quietMs: 250 };
  assert.equal(submitDecision({ ...base, now: 5100, outputAfterPaste: false }), 'manual', '출력이 끝내 없음');
  assert.equal(submitDecision({ ...base, now: 5100, outputAfterPaste: true, lastOutputAt: 5000 }), 'manual', '계속 출력 중(작업 중인 에이전트)');
});

test('대상이 바뀌었거나 한글 조합 중이면 보내지 않는다', async () => {
  const { submitDecision } = await load();
  const ready = { pastedAt: 1000, now: 2000, outputAfterPaste: true, lastOutputAt: 1200, timeoutMs: 4000 };
  assert.equal(submitDecision({ ...ready, sameTarget: false }), 'manual', '닫힌 터미널');
  assert.equal(submitDecision({ ...ready, composing: true }), 'wait', '조합이 끝나길 기다린다');
  assert.equal(submitDecision({ ...ready, composing: true, now: 5100 }), 'manual', '조합이 끝나지 않으면 보내지 않는다');
  assert.equal(submitDecision({ ...ready }), 'submit');
});

test('긴 글은 확인 대기 시간을 늘린다(최대 10초)', async () => {
  const { submitTimeout } = await load();
  assert.equal(submitTimeout(10), 3500);
  assert.equal(submitTimeout(8000), 5000);
  assert.equal(submitTimeout(500000), 10000);
});
