// 글 다루기 도우미(순수 함수): 파일 이름 퍼지 순위, Markdown 목록 이어 쓰기, 커서 앞 @파일 토큰.
// 파일 빠른 열기(Ctrl+P), Markdown 노트, 스니펫 팔레트가 함께 쓴다. 렌더러에서는 window.hermitTextUtils로 쓴다.

// 파일 후보: 파일 이름이 검색어로 시작 > 파일 이름에 포함 > 경로에 포함 > 글자 순서대로 포함. 같은 점수면 짧은 경로.
export function rankFiles(files, query, limit = 8) {
  const needle = String(query ?? '').toLowerCase().replace(/\\/g, '/');
  const scored = [];
  for (const file of files ?? []) {
    const path = String(file).toLowerCase();
    const name = path.slice(path.lastIndexOf('/') + 1);
    let score;
    if (!needle) score = 4;
    else if (name.startsWith(needle)) score = 0;
    else if (name.includes(needle)) score = 1;
    else if (path.includes(needle)) score = 2;
    else if (subsequence(path, needle)) score = 3;
    else continue;
    scored.push([score, file.length, file]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]));
  return scored.slice(0, limit).map(entry => entry[2]);
}

function subsequence(text, needle) {
  let index = 0;
  for (const character of text) if (character === needle[index]) index++;
  return index === needle.length;
}

// Enter로 Markdown 목록을 이어 쓴다. 빈 항목에서 Enter면 목록 기호를 지운다. 바꿀 것이 없으면 null.
export function continueList(text, start, end) {
  if (start !== end) return null;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = text.indexOf('\n', start);
  const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
  const match = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(.*)$/.exec(line);
  if (!match || start < lineStart + match[1].length + match[2].length + match[3].length) return null;
  const [, indent, marker, space, body] = match;
  if (!body.trim()) return { start: lineStart, end: lineStart + line.length, text: indent };
  const nextMarker = /^\d/.test(marker) ? String(Number.parseInt(marker, 10) + 1) + marker.at(-1) : marker;
  return { start, end, text: '\n' + indent + nextMarker + space };
}

// 커서 바로 앞의 @파일 토큰(공백 뒤 또는 처음). 없으면 null.
export function fileToken(text, caret = text.length) {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return match ? { query: match[2], start: caret - match[2].length - 1, end: caret } : null;
}

// 터미널에 넣을 경로: 공백·따옴표가 있으면 큰따옴표로 감싼다(PowerShell·bash·에이전트 CLI 모두 읽는 형태).
export function quotePath(path) {
  const value = String(path ?? '');
  return /[\s'"&()[\]{};,`$]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
}

if (typeof window !== 'undefined') window.hermitTextUtils = { rankFiles, continueList, fileToken, quotePath };
