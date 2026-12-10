const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

async function verify(version) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const name = `Hermit-Setup-${version}.exe`;
  const installer = path.join('dist', name);
  const manifest = yaml.load(fs.readFileSync('dist/latest.yml', 'utf8'));
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(installer)) hash.update(chunk);
  const digest = hash.digest('base64');
  assert.equal(manifest.version, version);
  assert.equal(manifest.path, name);
  assert.equal(manifest.sha512, digest);
  const entry = manifest.files.find(file => file.url === name);
  assert.ok(entry, 'Missing installer in latest.yml');
  assert.equal(entry.sha512, digest);
  assert.equal(entry.size, fs.statSync(installer).size);
  assert.ok(fs.statSync(installer + '.blockmap').size > 0, 'Empty blockmap');
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `Hermit ${version}\n\nSource: ${process.env.GITHUB_SHA}\n\nInstaller SHA-512 (base64): ${digest}\n`);
  }
}

verify(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
