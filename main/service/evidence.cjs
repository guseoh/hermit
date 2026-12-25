// T23 §5.6: Git 변경 직후 장애 대조용 증거. 실행을 시작할 때 그 폴더의 HEAD와 변경 파일 목록 지문을 남기고,
// 복구할 때 지금 값과 비교해 다르면 '결과 미확인 · 변경 대조 필요'로 알린다. Git 저장소가 아니면 null.
// Git이 답하지 않으면(큰 저장소, 바쁜 PC) null이 아니라 { unknown: true }다. null로 두면 '변경 없음'처럼 아무 알림도 뜨지 않는다.
// 실행과 따로 도는 일이라 실행을 막지 않는다. 제한 시간은 멈춘 Git을 끝내려는 것이다.
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');

const LIMIT_MS = 10000;

function git(run, cwd, args) {
  return new Promise(resolve => {
    run('git', ['-C', cwd, ...args], { windowsHide: true, timeout: LIMIT_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve({ error, stdout }));
  });
}

async function capture(cwd, { run = execFile } = {}) {
  if (typeof cwd !== 'string' || !cwd) return null;
  const head = await git(run, cwd, ['rev-parse', 'HEAD']);
  // 128: 저장소가 아니거나 커밋이 없다. ENOENT: Git이 없다.
  if (head.error) return [128, 'ENOENT'].includes(head.error.code) ? null : { unknown: true };
  const status = await git(run, cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
  if (status.error) return { unknown: true };
  return { head: head.stdout.trim(), status: createHash('sha1').update(status.stdout).digest('hex'), files: status.stdout.split('\0').filter(Boolean).length, at: Date.now() };
}

// 시작 때 증거와 지금 증거가 다른가. 저장소가 아니면 null, 저장소인데 한쪽을 읽지 못했으면 'unknown'.
function changed(before, now) {
  if (!before || (before.unknown && !now)) return null;
  if (before.unknown || !now || now.unknown) return 'unknown';
  return before.head !== now.head || before.status !== now.status;
}

module.exports = { capture, changed };
