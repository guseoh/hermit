// 비밀 값 모양. 커밋 상자의 검사(renderer/git/commit-secrets.mjs)와 요청 저장(main/session-work.cjs)이 같은 표를 쓴다.
const SECRET_PATTERNS = [
  { kind: 'AWS 액세스 키', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'GitHub 토큰', regex: /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/ },
  { kind: 'API 키 (sk-)', regex: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/ },
  { kind: '개인 키 헤더', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ }
];

// 커밋 줄에서는 흔해서 알리지 않지만, 저장할 글에 있으면 남기지 않는 모양: "password=...", "Bearer ...", 주소 속 비밀번호.
const PRIVATE_TEXT = [
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\b["']?\s*[:=]\s*["']?[^\s"']{6,}/i,
  /(?:비밀번호|암호|토큰)\s*(?:는|은|:|=)\s*\S{6,}/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /\b(?:gh[osur]_|xox[abpr]-|glpat-|AIza)[A-Za-z0-9_-]{16,}/,
  /:\/\/[^\s/:@]+:[^\s/@]+@/
];

function hasSecret(text) {
  const value = String(text ?? '');
  return SECRET_PATTERNS.some(rule => rule.regex.test(value)) || PRIVATE_TEXT.some(regex => regex.test(value));
}

module.exports = { SECRET_PATTERNS, hasSecret };
