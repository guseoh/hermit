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

// G4c 헝크·줄 단위 스테이징용 patch. content는 파일 하나의 git diff 전체(머리 포함), selected는 고른 줄의 위치
// (content를 줄로 나눈 순서, 검토 패널의 줄 index와 같다). 고르지 않은 변경은 적용하는 쪽에 맞게 바꾼다:
// - 앞으로 적용(스테이지, reverse=false): 고르지 않은 '-'는 문맥(' ')으로 남기고, 고르지 않은 '+'는 뺀다.
// - 거꾸로 적용(스테이지 취소·버리기, reverse=true): 고르지 않은 '+'를 문맥으로 남기고, 고르지 않은 '-'는 뺀다.
// 헝크 머리의 줄 수는 다시 세고, 시작 줄은 적용 대상 쪽 원래 값을 두고 반대쪽을 앞 헝크들의 늘고 준 만큼 옮긴다.
// 바이너리·새 파일·지운 파일·이름 변경·모드 변경 diff, 고른 변경이 없을 때는 null.
const unsupportedHeader = /^(Binary files |GIT binary patch|new file mode|deleted file mode|old mode|new mode|rename from|rename to|copy from|copy to|similarity index|dissimilarity index)/;

export function selectionPatch(content, selected, { reverse = false } = {}) {
  const lines = String(content ?? '').split('\n');
  const chosen = selected instanceof Set ? selected : new Set(selected ?? []);
  let index = 0;
  const header = [];
  while (index < lines.length && !lines[index].startsWith('@@ ')) header.push(lines[index++]);
  if (!header.some(line => line.startsWith('--- ')) || !header.some(line => line.startsWith('+++ '))) return null;
  if (header.some(line => unsupportedHeader.test(line))) return null;
  const output = header.filter(line => line !== '');
  let delta = 0;
  let any = false;
  while (index < lines.length) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(lines[index]);
    index++;
    if (!head) continue;
    const body = [];
    let oldCount = 0;
    let newCount = 0;
    let changed = false;
    let lastKept = false;
    for (; index < lines.length && !lines[index].startsWith('@@ '); index++) {
      const line = lines[index];
      const code = line[0];
      if (line === '') continue; // 끝 줄바꿈 뒤의 빈 조각. 빈 문맥 줄은 ' '로 시작한다.
      if (code === '\\') { if (lastKept) body.push(line); continue; } // "\ No newline at end of file"은 앞 줄을 따라간다.
      const take = chosen.has(index);
      lastKept = true;
      if (code === ' ') { body.push(line); oldCount++; newCount++; }
      else if (code === '-' && take) { body.push(line); oldCount++; changed = true; }
      else if (code === '+' && take) { body.push(line); newCount++; changed = true; }
      else if ((code === '-' && !reverse) || (code === '+' && reverse)) { body.push(' ' + line.slice(1)); oldCount++; newCount++; }
      else lastKept = false;
    }
    if (!changed) continue;
    any = true;
    const oldStart = reverse ? Math.max(0, Number(head[3]) - delta) : Number(head[1]);
    const newStart = reverse ? Number(head[3]) : Math.max(0, Number(head[1]) + delta);
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${head[5]}`, ...body);
    delta += newCount - oldCount;
  }
  return any ? output.join('\n') + '\n' : null;
}

// 헝크 머리 줄(위치)에 딸린 변경 줄('+'·'-')의 위치들.
export function hunkChangeIndexes(content, hunkIndex) {
  const lines = String(content ?? '').split('\n');
  const result = [];
  if (!lines[hunkIndex]?.startsWith('@@ ')) return result;
  for (let index = hunkIndex + 1; index < lines.length && !lines[index].startsWith('@@ '); index++) {
    if (lines[index][0] === '+' || lines[index][0] === '-') result.push(index);
  }
  return result;
}

if (typeof window !== 'undefined') window.diffView = { parsePatch, sideBySide, tokenize, wordDiff, annotateWords, splitByRanges, selectionPatch, hunkChangeIndexes };
