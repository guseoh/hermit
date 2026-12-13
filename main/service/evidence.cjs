// T23 §5.6: Git 변경 직후 장애 대조용 증거. 실행을 시작할 때 그 폴더의 HEAD와 변경 파일 목록 지문을 남기고,
// 복구할 때 지금 값과 비교해 다르면 '결과 미확인 · 변경 대조 필요'로 알린다. Git 저장소가 아니면 null.
// 시간 제한 3초, 실패는 조용히 null(증거가 없을 뿐 실행은 막지 않는다).
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');

function git(cwd, args) {
  return new Promise(resolve => {
    execFile('git', ['-C', cwd, ...args], { windowsHide: true, timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout));
  });
}

async function capture(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  const head = await git(cwd, ['rev-parse', 'HEAD']);
  if (head == null) return null;
  const status = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
  if (status == null) return null;
  return { head: head.trim(), status: createHash('sha1').update(status).digest('hex'), files: status.split('\0').filter(Boolean).length, at: Date.now() };
}

// 시작 때 증거와 지금 증거가 다른가. 비교할 수 없으면 null.
function changed(before, now) {
  if (!before || !now) return null;
  return before.head !== now.head || before.status !== now.status;
}

module.exports = { capture, changed };
