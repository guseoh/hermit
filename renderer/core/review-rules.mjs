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
// totals(main/change-totals.cjs)가 있으면 그 셈을 쓴다. 항목을 그냥 더하면 staged와 unstaged가 겹친 파일의 줄을 두 번 센다(F5).
export function summarizeDiffTotals(files, totals = null) {
  const list = Array.isArray(files) ? files : [];
  const uniqueNames = new Set();
  let added = 0;
  let removed = 0;
  for (const f of list) {
    if (f?.name) uniqueNames.add(f.name);
    if (Number.isFinite(f?.added)) added += f.added;
    if (Number.isFinite(f?.removed)) removed += f.removed;
  }
  if (totals) ({ added, removed } = totals);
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
// gitStatus 결과 → 프로젝트 요약과 같은 모양(main/ipc/git-extra.cjs의 gitProjectSummary와 같은 셈이다).
export function summaryOf({ totals, ahead, behind }) {
  return { dirty: totals.files, add: totals.added, del: totals.removed, binary: totals.binary, unknown: totals.unknown, ahead, behind };
}

// 줄 수 설명. 세지 못한 파일은 0줄로 치지 않고 몇 개인지 적는다.
export function lineCountText({ add = 0, del = 0, binary = 0, unknown = 0 } = {}) {
  return [`추가 ${add}줄 · 삭제 ${del}줄`, binary ? `바이너리 ${binary}개는 줄 수 없음` : '', unknown ? `${unknown}개는 줄 수를 세지 못함` : ''].filter(Boolean).join('\n');
}

if (typeof window !== 'undefined') window.hermitReviewRules = { summarizeDiffTotals, summaryOf, lineCountText };
