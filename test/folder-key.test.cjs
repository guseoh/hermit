// 폴더 비교 키(main/ipc/folder-key.cjs): 정션·대소문자·구분자가 달라도 같은 폴더면 같은 키.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { folderKey } = require('../main/ipc/folder-key.cjs');

test('같은 폴더의 다른 표기(정션·대소문자·구분자·끝 구분자)는 같은 키', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-folder-key-'));
  try {
    const real = path.join(root, 'Repo');
    fs.mkdirSync(real);
    const link = path.join(root, 'alias');
    fs.symlinkSync(real, link, 'junction');
    const key = await folderKey(real);
    assert.ok(key);
    assert.equal(await folderKey(link), key, '정션');
    assert.equal(await folderKey(real.toUpperCase() + '\\'), key, '대소문자·끝 구분자');
    assert.equal(await folderKey(real.replace(/\\/g, '/')), key, '구분자');
    assert.notEqual(await folderKey(path.join(root, 'other')), key, '다른 폴더');
    assert.equal(await folderKey(path.join(root, 'missing') + '\\'), path.join(root, 'missing').toLowerCase().replace(/\//g, '\\'), '없는 폴더는 문자열 기준');
    assert.equal(await folderKey(''), '');
    assert.equal(await folderKey(null), '');
  } finally {
    fs.rmSync(path.join(root, 'alias'), { force: true, recursive: false });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
