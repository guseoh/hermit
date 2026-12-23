const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('space-meta.groupBySpace는 프로젝트별 패인을 묶고, 상태와 상관없이 고정 → 이름 순으로 놓는다', async () => {
  const { groupBySpace, sortSpaces, normalizeSpaceMeta, normalizeSidebarMode } = await load('renderer/core/space-meta.mjs');
  const groups = groupBySpace([
    { id: '1', project: 'alpha', projectFolder: 'C:\\repo\\alpha', state: 'idle' },
    { id: '2', project: 'beta', projectFolder: 'C:\\repo\\beta', state: 'waiting' },
    { id: '3', project: 'beta', projectFolder: 'C:\\repo\\beta', state: 'working' },
    { id: '4', project: 'gamma', projectFolder: 'C:\\repo\\gamma', state: 'failed' }
  ]);
  assert.deepEqual(groups.map(g => g.project), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(groups[1].counts, { waiting: 1, working: 1 });
  assert.equal(groups[1].items.length, 2);
  assert.deepEqual(sortSpaces([...groups], g => g.project === 'gamma').map(g => g.project), ['gamma', 'alpha', 'beta']);

  assert.deepEqual(normalizeSpaceMeta({ k1: { icon: 'rocket', color: '#4ADE80' }, bad: { color: 'red' } }), {
    k1: { icon: 'rocket', color: '#4ade80' }
  });
  assert.deepEqual(normalizeSidebarMode({ view: 'spaces', rail: 'compact' }), { view: 'spaces', rail: 'compact' });
  assert.deepEqual(normalizeSidebarMode({ view: 'priority', rail: 'hidden' }), { view: 'priority', rail: 'hidden' });
  assert.deepEqual(normalizeSidebarMode({ view: 'bad', rail: 'bad' }), { view: 'spaces', rail: 'expanded' });
});
