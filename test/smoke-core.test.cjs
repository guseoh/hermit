// 핵심 스모크 선택과, PR 검사·릴리스가 같은 목록을 쓰는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CORE, selectScenarios } = require('./smoke-core.cjs');

const files = fs.readdirSync(path.join(__dirname, 'smoke'));

test('selectScenarios: 비면 전부, core는 핵심 목록만, 그 밖에는 접두어', () => {
  assert.equal(selectScenarios(files, undefined).length, files.filter(f => f.endsWith('.cjs')).length);
  assert.deepEqual(selectScenarios(files, 'core'), CORE.map(name => name + '.cjs').sort());
  assert.deepEqual(selectScenarios(['a1.cjs', 'a2.cjs', 'b.cjs', 'note.md'], 'a, b'), ['a1.cjs', 'a2.cjs', 'b.cjs']);
  assert.throws(() => selectScenarios(['a1.cjs'], 'core'), /없습니다/);
});

test('PR 검사와 릴리스가 같은 핵심 스모크를 돌린다', () => {
  for (const name of ['ci.yml', 'release.yml']) {
    const text = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name), 'utf8');
    assert.match(text, /HERMIT_SMOKE_ONLY: core\r?\n/, name);
    assert.match(text, /run: node test\/ui-smoke\.cjs/, name);
  }
});
