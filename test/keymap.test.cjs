// 단축키 표기·재지정(renderer/core/keymap.mjs)과 단축키 목록(keybindings.js) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'keymap.mjs')).href);

test('표기를 정규화한다: 수식키 순서·대소문자·기호 키, 잘못된 표기는 null, 빈 값은 끔', async () => {
  const { canonical } = await load();
  assert.equal(canonical('shift+ctrl+d'), 'Ctrl+Shift+D');
  assert.equal(canonical('ctrl+`'), 'Ctrl+`');
  assert.equal(canonical('Ctrl+='), 'Ctrl+=');
  assert.equal(canonical('alt+arrowup'), 'Alt+ArrowUp');
  assert.equal(canonical('F1'), 'F1');
  assert.equal(canonical('Ctrl+'), null);
  assert.equal(canonical('Hyper+D'), null);
  assert.equal(canonical('Ctrl+Shift'), null);
  assert.equal(canonical(''), '');
});

test('키 이벤트를 표기로, 표기를 비교값으로 바꾼다', async () => {
  const { fromEvent, toMatch } = await load();
  assert.equal(fromEvent({ code: 'KeyD', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+D');
  assert.equal(fromEvent({ code: 'Backquote', ctrlKey: true }), 'Ctrl+`');
  assert.equal(fromEvent({ code: 'Digit3', ctrlKey: true }), 'Ctrl+3');
  assert.equal(fromEvent({ code: 'ShiftLeft', shiftKey: true }), null, '수식키만 누르면 아직 아니다');
  assert.deepEqual(toMatch('Ctrl+,'), { ctrl: true, alt: false, shift: false, code: 'Comma' });
  assert.deepEqual(toMatch('Ctrl+Shift+Tab'), { ctrl: true, alt: false, shift: true, code: 'Tab' });
});

test('재지정: 바꾼 키는 그대로, 빈 값은 끔, 잘못된 값은 기본 키. 같은 키를 둘이 쓰면 충돌', async () => {
  const { resolveBindings, conflicts } = await load();
  const actions = [{ id: 'a', keys: 'Ctrl+T' }, { id: 'b', keys: 'Ctrl+N' }, { id: 'c', keys: 'Ctrl+K' }, { id: 'd', keys: 'F1' }];
  const resolved = resolveBindings(actions, { a: 'Ctrl+Shift+T', b: '', c: 'nonsense+', d: 'ctrl+shift+t' });
  assert.deepEqual(resolved.map(binding => [binding.id, binding.keys, binding.customized]), [
    ['a', 'Ctrl+Shift+T', true], ['b', '', true], ['c', 'Ctrl+K', false], ['d', 'Ctrl+Shift+T', true]]);
  assert.equal(resolved[1].match, null);
  assert.deepEqual([...conflicts(resolved)], [['Ctrl+Shift+T', ['a', 'd']]]);
});

test('저장된 재지정은 올바른 id·표기만 읽는다', async () => {
  const { loadOverrides } = await load();
  const storage = value => ({ getItem: () => value });
  assert.deepEqual(loadOverrides(storage(JSON.stringify({ 'tab.close': 'Ctrl+Shift+Q', 'bad id!': 'Ctrl+A', x: 'Hyper+A', y: '' }))), { 'tab.close': 'Ctrl+Shift+Q', y: '' });
  assert.deepEqual(loadOverrides(storage('{ 깨짐')), {});
  assert.deepEqual(loadOverrides(storage('[]')), {});
});

test('앱 단축키 목록: id가 겹치지 않고, 기본 키끼리 충돌하지 않으며, 모든 키가 올바른 표기다', async () => {
  const { canonical, resolveBindings, conflicts } = await load();
  const source = fs.readFileSync(path.join(__dirname, '..', 'keybindings.js'), 'utf8');
  const entries = [...source.matchAll(/\{ id: '([^']+)'[^\n]*?keys: '([^']+)'/g)].map(match => ({ id: match[1], keys: match[2] }));
  assert.ok(entries.length >= 25, '목록을 읽었다');
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length, 'id 중복 없음');
  for (const entry of entries) assert.notEqual(canonical(entry.keys), null, entry.keys);
  assert.deepEqual([...conflicts(resolveBindings(entries))], []);
});
