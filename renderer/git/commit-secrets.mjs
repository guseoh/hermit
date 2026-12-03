// 커밋 전 비밀 값 검사(N4): 스테이지된 추가 줄에서 API 키·토큰·개인 키를 탐지한다(경고만, 차단하지 않음).
export const SECRET_PATTERNS = [
  { kind: 'AWS 액세스 키', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'GitHub 토큰', regex: /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/ },
  { kind: 'API 키 (sk-)', regex: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/ },
  { kind: '개인 키 헤더', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ }
];

export function scanSecretLines(diffText, stagedFiles = []) {
  const findings = [];
  for (const file of stagedFiles) {
    if (/(?:^|\/)\.env(?:\.|$)/i.test(file) && !/\.example$|\.sample$|\.template$/i.test(file)) {
      findings.push({ kind: '.env 파일', detail: file });
    }
  }
  const lines = String(diffText ?? '').split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1);
    for (const rule of SECRET_PATTERNS) {
      if (rule.regex.test(body)) {
        findings.push({ kind: rule.kind, detail: body.trim().slice(0, 60) });
        break;
      }
    }
    if (findings.length >= 10) break;
  }
  return findings;
}

if (typeof window !== 'undefined') {
  window.hermitSecretScan = { scanSecretLines };
}
