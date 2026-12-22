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

// C8: 터미널에 끌어다 놓은 파일 경로를 셸 문법에 맞게 쓴다(입력만 하고 보내지 않는다).
// PowerShell은 작은따옴표('' 이스케이프), Git Bash는 '/c/…', WSL은 /mnt/c/…(필요할 때만 작은따옴표).
// 에이전트 CLI·cmd·사용자 정의 프로필은 예전처럼 필요할 때 큰따옴표(quotePath).
const bashQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const drivePath = value => /^([A-Za-z]):[\\/]?(.*)$/.exec(value);
const slashes = value => value.replace(/\\/g, '/');
export function dropPath(path, launcher) {
  const value = String(path ?? '');
  if (launcher === 'shell' || launcher === 'pwsh') return "'" + value.replace(/'/g, "''") + "'";
  if (launcher === 'gitbash') {
    const drive = drivePath(value);
    return bashQuote(drive ? '/' + drive[1].toLowerCase() + (drive[2] ? '/' + slashes(drive[2]) : '') : slashes(value));
  }
  if (launcher === 'wsl') {
    const drive = drivePath(value);
    // \\wsl$\<배포판>\… · \\wsl.localhost\<배포판>\…은 리눅스 안의 경로다.
    const inside = /^\\\\wsl(?:\$|\.localhost)\\[^\\]+(\\.*)?$/i.exec(value);
    const linux = drive ? '/mnt/' + drive[1].toLowerCase() + (drive[2] ? '/' + slashes(drive[2]) : '')
      : inside ? slashes(inside[1] ?? '/') : null;
    if (linux === null) return bashQuote(value);
    return /[^\w@%+=:,./-]/.test(linux) ? bashQuote(linux) : linux;
  }
  return quotePath(value);
}

// Markdown 노트 첫 비어 있지 않은 줄에서 서식 기호를 걷어 내 제목을 만든다.
export function extractNoteTitle(text, maxLength = 50) {
  const first = String(text ?? '').split(/\r?\n/).find(line => line.trim());
  if (!first) return '제목 없는 노트';
  let line = first.trim();
  let previous;
  do {
    previous = line;
    line = line
      .replace(/^>+\s*/, '')
      .replace(/^#+\s*/, '')
      .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s*/, '')
      .trim();
  } while (line !== previous);
  line = line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,!?;:])/g, '$1$2')
    .replace(/[*~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
  return line || '제목 없는 노트';
}

// 프로필의 짧은 이름: shortName 우선, 없으면 'Windows '와 소수 버전을 뗀다.
export function shortProfileName(profile, fallback = '') {
  if (profile?.shortName) return profile.shortName;
  const raw = String(profile?.name ?? fallback ?? '').trim();
  if (!raw) return '터미널';
  return raw.replace(/^Windows\s+/i, '').replace(/\s+\d+\.\d+$/, '').trim() || raw;
}

// 셸 탭 제목용 폴더 이름: 홈 폴더면 '~', 그 외에는 마지막 경로 이름.
export function folderBaseName(cwd, homeDir = '') {
  const clean = value => String(value ?? '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const dir = clean(cwd);
  if (!dir) return '';
  const home = clean(homeDir);
  if (home && dir.toLowerCase() === home.toLowerCase()) return '~';
  const segment = dir.split('\\').filter(Boolean).at(-1);
  return segment || dir;
}

// 같은 탭바에서 이름이 겹칠 때만 가장 작은 빈 번호를 붙인다(예: 'Claude', 'Claude 2').
// 이름이 같은 탭끼리 구별할 짧은 말. 상위 폴더 → 브랜치 → 에이전트 → 패널 순으로, 자기만 다른 첫 값을 쓴다.
// items: [{ label, folder, branch, agent, panel }]. 겹치지 않으면 ''.
export function tabHints(items) {
  const parentOf = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-2) ?? '';
  const groups = new Map();
  for (const item of items) groups.set(item.label, [...(groups.get(item.label) ?? []), item]);
  return items.map(item => {
    const peers = groups.get(item.label);
    if (peers.length < 2) return '';
    for (const read of [peer => parentOf(peer.folder), peer => peer.branch, peer => peer.agent, peer => peer.panel]) {
      const value = read(item);
      if (value && peers.every(peer => peer === item || read(peer) !== value)) return value;
    }
    return item.panel ?? '';
  });
}

export function uniqueTabTitle(base, existingNames = []) {
  const label = String(base ?? '').trim() || '터미널';
  const taken = new Set(existingNames);
  if (!taken.has(label)) return label;
  let number = 2;
  while (taken.has(label + ' ' + number)) number++;
  return label + ' ' + number;
}

// 서식 편집기를 거친 Markdown이 원문의 글자(문자·숫자)를 모두 담았는지. 목록 기호·강조 표시처럼 쓰는 방식만 바뀐 것은 괜찮고,
// 표처럼 편집기가 못 담아 내용이 빠지면 false. 글자를 순서대로 비교한다.
export function markdownKeepsText(original, converted) {
  const letters = text => String(text ?? '').normalize('NFC').match(/[\p{L}\p{N}]/gu)?.join('') ?? '';
  return letters(original) === letters(converted);
}

// Phase 6E: Scratch/note height-based compact collapse with 24px hysteresis (collapse <=260px, expand >=284px).
// Explicit user preference ('true' | 'false') always overrides height auto-collapse.
export const NOTE_COLLAPSE_PX = 260;
export const NOTE_HYSTERESIS_PX = 24;
export function computeNoteCompactState({ height = 0, currentCompact = false, userPref = null } = {}) {
  if (userPref === 'true' || userPref === true) return { compact: true, auto: false };
  if (userPref === 'false' || userPref === false) return { compact: false, auto: false };
  if (!Number.isFinite(height) || height <= 0) return { compact: Boolean(currentCompact), auto: Boolean(currentCompact) };
  if (!currentCompact && height <= NOTE_COLLAPSE_PX) return { compact: true, auto: true };
  if (currentCompact && height >= NOTE_COLLAPSE_PX + NOTE_HYSTERESIS_PX) return { compact: false, auto: false };
  return { compact: Boolean(currentCompact), auto: Boolean(currentCompact) };
}

if (typeof window !== 'undefined') {
  window.hermitTextUtils = { rankFiles, continueList, fileToken, quotePath, extractNoteTitle, shortProfileName, folderBaseName, uniqueTabTitle, tabHints, markdownKeepsText, NOTE_COLLAPSE_PX, NOTE_HYSTERESIS_PX, computeNoteCompactState };
}
