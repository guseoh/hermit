// T01: IPC·저장 키·단축키·훅 의존 관계 지도가 코드와 맞는지, preload와 메인 처리기가 서로 빠짐없이 연결됐는지.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const map = require('../scripts/call-map.cjs');

test('preload의 invoke 채널마다 메인 처리기가 있고, 처리기마다 preload 노출이 있다', () => {
  const { channels } = map.collect();
  assert.ok(channels.length > 150, '채널을 읽지 못했습니다: ' + channels.length);
  const noHandler = channels.filter(entry => entry.kind.has('invoke') && !entry.handlers.size).map(entry => entry.name);
  const hidden = channels.filter(entry => entry.handlers.size && !entry.api.size).map(entry => entry.name);
  assert.deepEqual(noHandler, [], '처리기 없는 채널');
  assert.deepEqual(hidden, [], 'preload에 노출되지 않은 처리기');
});

test('단축키·훅·셸 표지를 빠짐없이 읽는다', () => {
  const { keys, hooks, markers, storage } = map.collect();
  assert.ok(keys.some(key => key.id === 'palette.open' && key.keys === 'Ctrl+Shift+P'));
  assert.ok(new Set(keys.map(key => key.id)).size === keys.length, '단축키 ID 중복');
  assert.deepEqual(hooks.map(hook => hook.event).sort(), ['agy-error', 'agy-quota', 'agy-start', 'agy-stop', 'claude-notification', 'claude-prompt', 'claude-stop', 'codex-turn']);
  assert.deepEqual(markers, ['workbench-agent', 'workbench-directory', 'workbench-prompt']);
  assert.ok(storage.has('hermit-agent-queue-v2'));
});

test('문서의 자동 생성 구역이 최신이다(다르면 node scripts/call-map.cjs)', () => {
  const text = fs.readFileSync(map.doc, 'utf8');
  const start = text.indexOf(map.BEGIN), end = text.indexOf(map.END);
  assert.ok(start >= 0 && end > start, '표지 없음');
  const current = text.slice(start, end + map.END.length).replace(/\r\n/g, '\n');
  assert.equal(current, map.render(), 'docs/design/hermit-call-map.md가 낡았습니다. node scripts/call-map.cjs를 실행하세요.');
});
