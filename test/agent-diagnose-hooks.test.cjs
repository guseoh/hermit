const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict } = require('../main/agent-diagnose.cjs');

test('터미널 하나라도 알림이 끊겼으면 정상이라 하지 않고 그 이름을 적는다', () => {
  const row = { installed: true, hook: { connected: true, runs: 4, received: 3, troubled: [] }, auth: { ok: true } };
  assert.equal(verdict(row).label, '정상');
  const bad = verdict({ ...row, hook: { ...row.hook, troubled: [{ name: '로그인 고치기', why: '열쇠가 다름' }] } });
  assert.deepEqual([bad.state, bad.label, bad.detail], ['hook', '일부 터미널 알림 끊김', '로그인 고치기: 열쇠가 다름']);
});
