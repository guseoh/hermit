const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-check-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const keep = path.join(base, 'hermit-ui-existing');
  fs.mkdirSync(keep);
  fs.writeFileSync(path.join(keep, 'notes.txt'), 'keep');
  const env = { ...process.env, TMPDIR: base, TMP: base, TEMP: base };
  delete env.NODE_TEST_CONTEXT;
  return { base, keep, env };
}

test('unit test workers clean their own temporary files on success and failure', t => {
  const { base, keep, env } = fixture(t);
  const file = path.join(base, 'sample.test.cjs');
  fs.writeFileSync(file, `
    const fs = require('node:fs');
    const path = require('node:path');
    const tmp = require('node:os').tmpdir();
    const profile = fs.mkdtempSync(path.join(tmp, 'hermit-ui-'));
    fs.writeFileSync(path.join(__dirname, 'created'), profile);
    fs.symlinkSync(path.join(__dirname, 'hermit-ui-existing'), path.join(profile, 'link'), 'junction');
    if (process.env.FAIL_SAMPLE) throw Error('expected sample failure');
  `);
  for (const fail of ['', '1']) {
    const result = spawnSync(process.execPath, ['--require', require.resolve('./temp-scope.cjs'), '--test', file],
      { env: { ...env, FAIL_SAMPLE: fail }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, fail ? 1 : 0, result.stdout + result.stderr);
    if (fail) assert.match(result.stdout + result.stderr, /expected sample failure/);
    const profile = fs.readFileSync(path.join(base, 'created'), 'utf8');
    assert.equal(fs.existsSync(path.dirname(profile)), false);
    assert.equal(fs.readFileSync(path.join(keep, 'notes.txt'), 'utf8'), 'keep');
  }
});

test('smoke cleanup leaves a replacement directory alone', t => {
  const { base, env } = fixture(t);
  const result = spawnSync(process.execPath, ['-e', `
    require(process.argv[1]).isolateTemp();
    const fs = require('node:fs');
    const root = require('node:os').tmpdir();
    fs.renameSync(root, root + '-moved');
    fs.mkdirSync(root);
    process.stdout.write(root);
  `, require.resolve('./temp-scope.cjs')], { cwd: base, env, encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /directory changed/);
  assert.ok(fs.existsSync(result.stdout));
});
