const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = () => import('../renderer/core/time-format.mjs');

test('S12 걸린 시간: 106.5초는 1분 46초, 59초와 60초 경계, 모르는 값은 빈 글', async () => {
  const { durationText, minutesText, spanText } = await load();
  assert.equal(durationText(106500), '1분 46초');
  assert.equal(durationText(59999), '59초');
  assert.equal(durationText(60000), '1분');
  assert.equal(durationText(3599999), '59분 59초');
  assert.equal(durationText(3900000), '1시간 5분');
  assert.equal(durationText(2340, { precise: true }), '2.3초');
  assert.equal(durationText(2340), '2초');
  assert.equal(durationText(106500, { precise: true }), '1분 46초');
  for (const bad of [NaN, undefined, null, -1, Infinity]) assert.deepEqual([durationText(bad), minutesText(bad), spanText(bad)], ['', '', '']);
  assert.deepEqual([59999, 60000, 3600000, 90000000].map(ms => minutesText(ms)), ['1분 미만', '1분', '1시간', '1일']);
});

test('S12 얼마 전: 숫자와 ISO 시각이 같은 글이고 앞선 시각은 방금이다', async () => {
  const { agoText } = await load();
  const now = Date.parse('2026-12-23T12:00:00Z');
  const ago = ms => agoText(now - ms, now);
  assert.deepEqual([59999, 60000, 3599999, 3600000, 86399999, 86400000, 60 * 86400000, 400 * 86400000].map(ago),
    ['방금', '1분 전', '59분 전', '1시간 전', '23시간 전', '1일 전', '2달 전', '1년 전']);
  assert.equal(agoText('2026-12-23T11:38:00Z', now), '22분 전');
  assert.equal(agoText(now + 5000, now), '방금');
  for (const bad of [null, undefined, '', 'x', 0]) assert.equal(agoText(bad, now), '');
});

// 하단 사용량 바의 글(초기화까지 남은 시간)은 사용자가 정한 표기라 그대로 둔다.
test('S12 시간 글을 만드는 코드는 한 파일에만 있다', () => {
  const root = path.join(__dirname, '..');
  const files = ['renderer.js', 'panels.js', 'workbench-tools.js'];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const name = dir + '/' + entry.name;
      if (entry.isDirectory()) walk(name); else if (/\.m?js$/.test(name)) files.push(name);
    }
  })('renderer');
  const own = /['"`}] ?(?:분|시간|일|초) 전['"`]|toFixed\(1\)\}?\s*\+?\s*['"`]?(?:초|s['"`])/;
  const found = files.filter(name => name !== 'renderer/core/time-format.mjs')
    .flatMap(name => fs.readFileSync(path.join(root, name), 'utf8').split('\n').filter(line => own.test(line)).map(line => name + ': ' + line.trim().slice(0, 90)))
    .filter(line => !line.startsWith('renderer/views/agent-usage.mjs'));
  assert.deepEqual(found, []);
});
