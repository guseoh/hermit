// git diff 텍스트를 줄 단위로 해석하고(Unified), 좌우 비교(Side-by-Side) 짝으로 바꾼다. DOM에 의존하지 않는다.

// rows: { type: 'hunk' | 'add' | 'remove' | 'context', oldNumber, newNumber, text, header }
export function parsePatch(content, limit = 2500) {
  const lines = String(content ?? '').split(/\r?\n/);
  const rows = [];
  let oldLine;
  let newLine;
  let index = 0;
  for (const text of lines) {
    if (rows.length >= limit) return { rows, truncated: true };
    const position = index++;
    if (text === '') continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ type: 'hunk', index: position, text, header: hunk[3].trim() || '변경 구간 ' + hunk[2] + '행부터', oldNumber: '', newNumber: '' });
      continue;
    }
    // "diff --git", "index", "---", "+++" 머리는 제목과 같으므로 건너뛴다. "\ No newline at end of file"도 줄이 아니다.
    if (oldLine === undefined || text.startsWith('\\')) continue;
    const code = text[0];
    if (code === '-') rows.push({ type: 'remove', index: position, text, oldNumber: oldLine++, newNumber: '' });
    else if (code === '+') rows.push({ type: 'add', index: position, text, oldNumber: '', newNumber: newLine++ });
    else if (code === ' ') rows.push({ type: 'context', index: position, text, oldNumber: oldLine++, newNumber: newLine++ });
  }
  return { rows, truncated: false };
}

// 좌우 비교: 이어진 삭제 줄과 추가 줄을 순서대로 짝짓고, 남는 쪽은 빈칸으로 둔다.
export function sideBySide(rows) {
  const pairs = [];
  let removed = [];
  let added = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) pairs.push({ left: removed[i] ?? null, right: added[i] ?? null });
    removed = [];
    added = [];
  };
  for (const row of rows) {
    if (row.type === 'remove') { if (added.length) flush(); removed.push(row); }
    else if (row.type === 'add') added.push(row);
    else {
      flush();
      pairs.push(row.type === 'hunk' ? { hunk: row } : { left: row, right: row });
    }
  }
  flush();
  return pairs;
}

// G4a 단어 단위 강조. 토큰은 단어(글자·숫자·밑줄·결합 부호가 이어진 것), 공백 덩어리, 그 밖의 한 글자(코드 포인트)다.
// 한글 음절과 서로게이트 쌍은 한 토큰 안에서만 나뉘지 않으므로 강조가 글자 경계를 깨지 않는다.
export const wordLimits = { chars: 500, tokens: 200 };

export function tokenize(text) {
  const tokens = [];
  for (const match of String(text ?? '').matchAll(/[\p{L}\p{N}\p{M}_]+|\s+|[\s\S]/gu)) tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  return tokens;
}

// 두 줄의 바뀐 부분: { old: [[start, end], …], new: [[start, end], …] }(UTF-16 위치). 너무 길거나 공통 부분이 없으면 null.
export function wordDiff(before, after, limits = wordLimits) {
  before = String(before ?? '');
  after = String(after ?? '');
  if (before.length > limits.chars || after.length > limits.chars || before === after) return null;
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length > limits.tokens || b.length > limits.tokens) return null;
  // LCS 길이 표(뒤에서부터). 크기는 최대 201×201.
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i].text === b[j].text ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const keepA = new Uint8Array(a.length);
  const keepB = new Uint8Array(b.length);
  let shared = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i].text === b[j].text) {
      keepA[i] = keepB[j] = 1;
      if (/\S/.test(a[i].text)) shared++;
      i++; j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  if (!shared) return null; // 줄 전체가 바뀌었으면 줄 배경만으로 충분하다.
  // 바뀐 토큰을 범위로 모은다. 사이에 공백만 있으면 한 덩어리로 잇는다.
  const ranges = (tokens, keep, text) => {
    const result = [];
    for (const [index, token] of tokens.entries()) {
      if (keep[index]) continue;
      const last = result.at(-1);
      if (last && /^\s*$/.test(text.slice(last[1], token.start))) last[1] = token.end;
      else result.push([token.start, token.end]);
    }
    return result;
  };
  return { old: ranges(a, keepA, before), new: ranges(b, keepB, after) };
}

// 이어진 삭제 줄과 추가 줄을 sideBySide와 같은 순서로 짝짓고, 짝마다 row.words(앞 글자 +/- 뺀 본문 기준 범위)를 단다.
export function annotateWords(rows, limits = wordLimits) {
  let removed = [];
  let added = [];
  const flush = () => {
    for (let i = 0; i < Math.min(removed.length, added.length); i++) {
      const words = wordDiff(removed[i].text.slice(1), added[i].text.slice(1), limits);
      if (words) { removed[i].words = words.old; added[i].words = words.new; }
    }
    removed = [];
    added = [];
  };
  for (const row of rows) {
    if (row.type === 'remove') { if (added.length) flush(); removed.push(row); }
    else if (row.type === 'add') added.push(row);
    else flush();
  }
  flush();
  return rows;
}

// text(전체 본문 중 offset부터의 조각)를 강조 범위 경계에서 나눈다: [{ text, marked }].
export function splitByRanges(text, offset, ranges) {
  const parts = [];
  let position = 0;
  for (const [start, end] of ranges ?? []) {
    const from = Math.max(start - offset, position);
    const to = Math.min(end - offset, text.length);
    if (to <= from) continue;
    if (from > position) parts.push({ text: text.slice(position, from), marked: false });
    parts.push({ text: text.slice(from, to), marked: true });
    position = to;
  }
  if (position < text.length || !parts.length) parts.push({ text: text.slice(position), marked: false });
  return parts;
}

if (typeof window !== 'undefined') window.diffView = { parsePatch, sideBySide, tokenize, wordDiff, annotateWords, splitByRanges };
