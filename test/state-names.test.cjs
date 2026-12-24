// 상태 이름은 renderer/core/state-names.mjs에만 적는다(감사 G-01·F-05). 자리마다 같은 이름이 나오는지와, 옛 이름이 다시 흩어지지 않는지 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const load = name => import('../renderer/' + name);

test('기다림·유휴·완료·실패가 목록·아이콘·카드에서 같은 이름이다', async () => {
  const { workStateName } = await load('core/work-state.mjs');
  const { classify } = await load('core/terminal-model.mjs');
  const { stateDisplayLabel, glyphState } = await load('core/glyphs.mjs');
  for (const item of [{ tui: 'waiting', waitKind: 'permission' }, { tui: 'waiting', waitKind: 'auth' }, { tui: 'waiting', waitKind: 'question' }, { tui: 'waiting' }, { tui: 'working' }, { tui: 'done', unseen: true }, { tui: 'failed' }, { runStatus: 'running' }, { runStatus: 'running', agentStartElapsedMs: 0 }]) {
    const view = { ...item, ...classify({ agent: 'claude', ...item }) };
    assert.equal(view.text, workStateName(view), JSON.stringify(item));
    assert.equal(stateDisplayLabel(glyphState(view)), view.text, JSON.stringify(item));
  }
});

test('옛 상태 이름이 화면 코드에 다시 나타나지 않는다', () => {
  const old = /['"`](?:질문 대기|응답 대기|승인 필요|입력 필요|CLI 실행 중|대기 중|응답 필요 상태)['"`]/;
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name === 'state-names.mjs') continue;
      else if (/\.(?:mjs|js)$/.test(entry.name)) fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (old.test(line)) found.push(path.relative(root, file) + ':' + (i + 1) + ' ' + line.trim().slice(0, 120)); });
    }
  };
  walk(path.join(root, 'renderer'));
  for (const name of ['renderer.js', 'panels.js', 'workbench-tools.js']) fs.readFileSync(path.join(root, name), 'utf8').split('\n').forEach((line, i) => { if (old.test(line)) found.push(name + ':' + (i + 1) + ' ' + line.trim().slice(0, 120)); });
  assert.deepEqual(found, []);
});
