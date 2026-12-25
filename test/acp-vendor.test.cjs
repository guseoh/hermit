const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const folder = path.join(__dirname, '..', 'vendor', 'acp');
const read = name => fs.readFileSync(path.join(folder, name));

test('어댑터 파일은 적어 둔 판 그대로다(줄 끝도 바뀌지 않는다)', () => {
  const source = JSON.parse(read('source.json').toString('utf8'));
  for (const item of source.files) assert.equal(crypto.createHash('sha256').update(read(item.file)).digest('hex'), item.sha256, item.file);
  assert.match(read('codex-acp.mjs').toString('utf8'), new RegExp(`version: "${source.files[0].version.replace(/\./g, '\\.')}"`), '적은 판과 파일 안의 판이 같다');
  assert.match(fs.readFileSync(path.join(__dirname, '..', '.gitattributes'), 'utf8'), /^vendor\/acp\/\*\* -text$/m);
});

test('어댑터에 묶인 패키지마다 라이선스를 싣는다', () => {
  const bundled = new Set([...read('codex-acp.mjs').toString('utf8').matchAll(/^\/\/ (?:\.\.\/)*node_modules\/((?:@[^/\n]+\/)?[^/\n]+)\//gm)].map(match => match[1]));
  const listed = new Set([...read('LICENSES.txt').toString('utf8').matchAll(/^== (\S+?)@\d\S* \(/gm)].map(match => match[1]));
  assert.ok(bundled.size > 10, '묶인 패키지를 읽지 못했다');
  assert.deepEqual([...bundled].filter(name => !listed.has(name)), []);
  assert.ok(listed.has('@agentclientprotocol/codex-acp'));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'THIRD_PARTY_NOTICES.txt'), 'utf8'), /vendor\/acp\/LICENSES\.txt/);
});
