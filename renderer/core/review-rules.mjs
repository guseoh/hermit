// U4-D: 오른쪽 패널(결과 카드 "보내기" 텍스트·미리보기 줄·변경 묶음 나누기·diff 합계) 순수 함수.
// DOM 없이 node --test로 검증한다.

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_RE, '');
}

// 결과 카드 "보내기" 텍스트: 명령, 종료 코드, cwd, 출력 끝 40줄.
export function buildResultSendText(record, maxLines = 40) {
  const cmd = String(record?.command || record?.label || '(명령 없음)').trim();
  const exitCode = Number.isFinite(record?.exitCode)
    ? String(record.exitCode)
    : (record?.ok === false ? '실패' : record?.ok ? '0' : '알 수 없음');
  const cwd = String(record?.sourceCwd || record?.cwd || '').trim();
  const cleanOut = stripAnsi(record?.output ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
  const lines = cleanOut ? cleanOut.split('\n') : [];
  const clipped = lines.length > maxLines ? lines.slice(-maxLines) : lines;
  const header = [
    `명령: ${cmd}`,
    `종료 코드: ${exitCode}`,
    ...(cwd ? [`cwd: ${cwd}`] : [])
  ].join('\n');
  const body = clipped.length ? clipped.join('\n') : '(출력 없음)';
  const prefix = lines.length > maxLines ? `… (앞 ${lines.length - maxLines}줄 생략, 끝 ${maxLines}줄)\n` : '';
  return `${header}\n\n\`\`\`text\n${prefix}${body}\n\`\`\`\n`;
}

// 결과 카드 본문에 보일 3~6줄 미리보기. 실패면 출력 끝부분을, 성공이면 앞부분을 추린다.
export function extractCardPreviewLines(output, { failed = false, maxLines = 6 } = {}) {
  const clean = stripAnsi(output ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
  if (!clean) return '';
  const lines = clean.split('\n');
  if (lines.length <= maxLines) return lines.join('\n');
  if (failed) return lines.slice(-maxLines).join('\n');
  return lines.slice(0, maxLines).join('\n');
}

function normRelPath(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

// 변경 목록을 "이 세션이 바꾼 파일"과 "그 밖의 작업 트리"로 나눈다.
// sessionChangedPaths(Set 또는 Array)에 있는 파일 중 현재 작업 트리 목록에도 있는 것만 세션 묶음으로 뺀다.
export function splitChangesBySession(files, sessionChangedPaths) {
  const list = Array.isArray(files) ? files : [];
  const changedSet = sessionChangedPaths instanceof Set
    ? new Set([...sessionChangedPaths].map(normRelPath).filter(Boolean))
    : new Set((Array.isArray(sessionChangedPaths) ? sessionChangedPaths : []).map(normRelPath).filter(Boolean));
  if (!changedSet.size) {
    return { hasSessionGroup: false, sessionFiles: [], otherFiles: list };
  }
  const sessionFiles = [];
  const otherFiles = [];
  for (const entry of list) {
    const key = normRelPath(entry?.name);
    if (key && changedSet.has(key)) sessionFiles.push(entry);
    else otherFiles.push(entry);
  }
  return {
    hasSessionGroup: sessionFiles.length > 0,
    sessionFiles,
    otherFiles
  };
}

// 변경 탭 맨 위 요약(+n −n · 파일 N) 및 4px 추가/삭제 비율 막대 계산.
export function summarizeDiffTotals(files) {
  const list = Array.isArray(files) ? files : [];
  const uniqueNames = new Set();
  let added = 0;
  let removed = 0;
  for (const f of list) {
    if (f?.name) uniqueNames.add(f.name);
    if (Number.isFinite(f?.added)) added += f.added;
    if (Number.isFinite(f?.removed)) removed += f.removed;
  }
  const totalLines = added + removed;
  const addRatio = totalLines > 0 ? Math.round((added / totalLines) * 100) : 0;
  return {
    fileCount: uniqueNames.size,
    entryCount: list.length,
    added,
    removed,
    addRatio
  };
}
if (typeof window !== 'undefined') window.hermitReviewRules = { summarizeDiffTotals };
