// 테마 정규화·해석(renderer/core/theme.mjs) 단위 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const loadTheme = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'theme.mjs')).href);

test('테마 설정은 dark·light·system만 허용하고 system은 OS 다크 설정을 따른다', async () => {
  const { normalizeTheme, resolveTheme } = await loadTheme();
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('system'), 'system');
  assert.equal(normalizeTheme('unknown'), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});
