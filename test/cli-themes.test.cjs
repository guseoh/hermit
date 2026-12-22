const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createCliThemes } = require('../main/cli-themes.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'hermit-cli-theme-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return createCliThemes(home, {
    CODEX_HOME: path.join(home, 'custom-codex'),
    CLAUDE_CONFIG_DIR: path.join(home, 'custom-claude')
  });
}

for (const provider of ['claude', 'codex', 'agy']) {
  test(provider + ' 테마 저장·복원 및 외부 변경 보호', async t => {
    const themes = await fixture(t);
    const { file, fields, colors } = await themes.read(provider);
    assert.equal(colors, null);
    const values = Object.fromEntries(Object.keys(fields).map((k, i) => [k, '#' + String(i).padStart(6, '0')]));
    await themes.save(provider, values, null);
    assert.deepEqual((await themes.read(provider)).colors, values);
    const text = await fs.readFile(file, 'utf8');
    if (provider === 'codex') {
      assert.ok(file.endsWith(path.join('custom-codex', 'themes', 'hermit-studio.tmTheme')));
      assert.match(text, /<string>keyword, storage<\/string>/);
      assert.ok(text.includes(values.keyword));
    } else if (provider === 'claude') {
      assert.ok(file.endsWith(path.join('custom-claude', 'themes', 'hermit-studio.json')));
      assert.deepEqual(JSON.parse(text).overrides, values);
    } else {
      assert.ok(file.endsWith(path.join('.gemini', 'antigravity-cli', 'themes', 'hermit-studio.json')));
      const theme = JSON.parse(text);
      assert.equal(theme.colors.border, values.border);
      assert.equal(theme.code.func, values.func);
      assert.equal(theme.colors.keyword, undefined);
    }
    const changed = { ...values, [Object.keys(fields)[0]]: '#abcdef' };
    await themes.save(provider, changed, values);
    assert.deepEqual((await themes.read(provider)).colors, changed);
    await assert.rejects(themes.save(provider, values, values), /변경/);
    await fs.writeFile(file, 'external');
    await assert.rejects(themes.save(provider, changed, changed), /형식/);
    assert.equal(await fs.readFile(file, 'utf8'), 'external');
  });
}

test('CLI 경로와 색상 입력 제한', async t => {
  const themes = await fixture(t);
  await assert.rejects(themes.read('../outside'), /CLI/);
  await assert.rejects(themes.read('__proto__'), /CLI/);
  await assert.rejects(themes.save('codex', { foreground: '</string>' }, null), /RRGGBB/);
});
