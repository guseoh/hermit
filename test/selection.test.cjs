// T07: 현재 화면·입력 대상·마지막 터미널·고정 리뷰 분리(renderer/core/selection.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'selection.mjs')).href);

test('문서·채팅 탭이 앞이면 터미널 강조 0, 마지막 터미널은 남는다', async () => {
  const { computeSelection, highlightConsistent } = await load();
  const shell = { id: 'p1' };
  const terminalTab = { name: '셸', panes: [shell] };
  let s = computeSelection({ viewTab: terminalTab, pane: shell });
  assert.deepEqual([s.view.kind, s.currentTerminal, s.input, s.lastTerminal], ['terminal', 'p1', { kind: 'terminal', paneId: 'p1' }, 'p1']);
  assert.ok(highlightConsistent(s, ['p1']));
  s = computeSelection({ viewTab: { name: 'Claude 채팅', chat: true }, pane: null, focus: { kind: 'chat' }, previous: s });
  assert.deepEqual([s.view.kind, s.currentTerminal, s.input.kind, s.lastTerminal], ['chat', null, 'chat', 'p1']);
  assert.ok(highlightConsistent(s, []));
  assert.equal(highlightConsistent(s, ['p1']), false, '채팅이 앞인데 터미널도 현재로 보이면 불일치');
  s = computeSelection({ viewTab: { name: '노트' }, focus: { kind: 'editor' }, previous: s });
  assert.deepEqual([s.view.kind, s.input.kind, s.lastTerminal], ['document', 'editor', 'p1']);
});

test('분할 패인: 초점이 있는 패인이 입력 대상, 고정 리뷰는 선택과 무관', async () => {
  const { computeSelection } = await load();
  const a = { id: 'a' }, b = { id: 'b' };
  const tab = { name: '분할', panes: [a, b] };
  const s = computeSelection({ viewTab: tab, pane: b, focus: { kind: 'terminal', paneId: 'b' }, pinnedPaneId: 'a' });
  assert.deepEqual([s.currentTerminal, s.input.paneId, s.pinned], ['b', 'b', 'a']);
  const none = computeSelection({});
  assert.deepEqual([none.view, none.currentTerminal, none.input.kind, none.lastTerminal], [null, null, null, null]);
});
