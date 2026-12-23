// 커밋 전 비밀 값 검사(N4): 스테이지된 추가 줄에서 API 키·토큰·개인 키를 탐지한다(경고만, 차단하지 않음).
import rules from '../../main/secret-rules.cjs';

export const SECRET_PATTERNS = rules.SECRET_PATTERNS;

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
