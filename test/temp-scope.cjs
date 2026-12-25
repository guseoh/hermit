const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 이 프로세스가 만든 폴더만 소유한다. 기존 임시 폴더를 이름으로 검색하지 않는다.
function isolateTemp() {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'ht-'));
  const original = fs.lstatSync(root, { bigint: true });
  process.once('exit', () => {
    try {
      const current = fs.lstatSync(root, { bigint: true, throwIfNoEntry: false });
      if (!current) return;
      if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino ||
          fs.realpathSync.native(root) !== root) {
        console.warn('Test temp directory changed, keeping:', path.basename(root));
        return;
      }
      // Windows에서 Electron과 Git의 파일 핸들이 늦게 닫힐 수 있다.
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      console.warn('Test temp cleanup skipped:', path.basename(root), error.code ?? error.name); // 개인 경로는 찍지 않는다
    }
  });
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = root;
}

// --require는 테스트 러너와 자식에도 전달될 수 있다. 테스트 파일마다 한 번만 격리한다.
if (process.env.NODE_TEST_CONTEXT && process.argv[1]?.endsWith('.test.cjs')) isolateTemp();
module.exports = { isolateTemp };
