// 폴더 비교용 키(파이프라인 중복 실행 검사 등): 같은 폴더를 가리키는 다른 표기를 하나로 모은다.
// 문자열만 다듬으면 정션·심볼릭 링크·8.3 짧은 이름(C:\Users\RUNNER~1)·하위 폴더 별칭으로 같은 폴더를 다른 폴더로 본다.
// realpath.native(Windows GetFinalPathNameByHandle)로 실제 경로를 얻고, 대소문자·구분자·끝 구분자를 맞춘다.
// 폴더가 없으면(지워짐·오타) 문자열 기준으로만 맞춘다.
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

// fs/promises의 realpath에는 native가 없다(있는 것처럼 쓰면 늘 예외가 나 문자열 기준으로만 비교된다).
const realpathNative = promisify(fs.realpath.native);
const normalize = value => path.resolve(String(value)).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

async function folderKey(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { return normalize(await realpathNative(value)); }
  catch { return normalize(value); }
}

module.exports = ({ handle }) => {
  handle('folder-key', value => folderKey(value));
};
module.exports.folderKey = folderKey;
