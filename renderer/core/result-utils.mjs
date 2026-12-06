// 명령 결과 분석 유틸리티: 실패 로그에서 핵심 에러 구간만 발췌(extractErrorSummary) 및 두 결과 줄 단위 비교(simpleLineDiff).
// 순수 함수로 분리해 DOM 없이 node --test로 검증한다.

const ERROR_LINE_RE = /(?:error\b|err!|fail(?:ed|ure)?\b|exception\b|traceback|assertionerror|syntaxerror|typeerror|referenceerror|panic:|fatal:|enoent|eacces|exit code [1-9]|not ok \d+|✗|✕|^\s+at\s+\S+:\d+)/i;

export function extractErrorSummary(output, { context = 2, maxLines = 40 } = {}) {
  const clean = String(output ?? '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  const lines = clean.split('\n');
  if (lines.length <= maxLines) return clean;
  const hitIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_LINE_RE.test(lines[i])) hitIndices.push(i);
  }
  if (!hitIndices.length) {
    return lines.slice(-maxLines).join('\n');
  }
  const keep = new Set();
  for (const idx of hitIndices) {
    for (let j = Math.max(0, idx - context); j <= Math.min(lines.length - 1, idx + context); j++) {
      keep.add(j);
    }
  }
  const sorted = [...keep].sort((a, b) => a - b).slice(0, maxLines);
  const out = [];
  let prev = -1;
  for (const idx of sorted) {
    if (prev >= 0 && idx > prev + 1) out.push('…');
    out.push(lines[idx]);
    prev = idx;
  }
  return out.join('\n');
}

export function simpleLineDiff(beforeText, afterText, maxLines = 400) {
  const a = String(beforeText ?? '').replace(/\r\n/g, '\n').split('\n').slice(0, maxLines);
  const b = String(afterText ?? '').replace(/\r\n/g, '\n').split('\n').slice(0, maxLines);
  const n = a.length;
  const m = b.length;
  // 긴 출력은 메모리 보호를 위해 공통 접두/접미 제거 후 비교한다.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const ma = a.slice(prefix, n - suffix);
  const mb = b.slice(prefix, m - suffix);
  const rows = [];
  for (let i = 0; i < prefix; i++) rows.push({ kind: 'same', text: a[i] });
  if (ma.length * mb.length <= 25000) {
    const dp = Array.from({ length: ma.length + 1 }, () => new Uint16Array(mb.length + 1));
    for (let i = ma.length - 1; i >= 0; i--) {
      for (let j = mb.length - 1; j >= 0; j--) {
        dp[i][j] = ma[i] === mb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < ma.length && j < mb.length) {
      if (ma[i] === mb[j]) { rows.push({ kind: 'same', text: ma[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ kind: 'del', text: ma[i++] }); }
      else { rows.push({ kind: 'add', text: mb[j++] }); }
    }
    while (i < ma.length) rows.push({ kind: 'del', text: ma[i++] });
    while (j < mb.length) rows.push({ kind: 'add', text: mb[j++] });
  } else {
    for (const line of ma) rows.push({ kind: 'del', text: line });
    for (const line of mb) rows.push({ kind: 'add', text: line });
  }
  for (let i = n - suffix; i < n; i++) rows.push({ kind: 'same', text: a[i] });
  return rows;
}

if (typeof window !== 'undefined') {
  window.hermitResultUtils = { extractErrorSummary, simpleLineDiff };
}
