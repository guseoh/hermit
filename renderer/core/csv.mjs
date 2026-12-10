// F7 CSV·TSV 파서(순수 함수). 따옴표 안의 구분자·줄바꿈과 "" 이스케이프, CRLF, BOM을 처리한다.
// maxRows를 넘으면 거기서 멈추고 truncated를 돌려준다(표는 처음 5,000행만 그린다).

export const MAX_TABLE_ROWS = 5000;

// 첫 줄(따옴표 밖)에서 가장 많이 나온 구분자. CSV는 쉼표가 기본이고, 쉼표가 없으면 세미콜론·탭을 본다.
export function detectDelimiter(text, fallback = ',') {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && Object.hasOwn(counts, char)) counts[char]++;
  }
  const [best, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return count > 0 ? best : fallback;
}

export function parseDelimited(input, options = {}) {
  const text = String(input ?? '').replace(/^﻿/, '');
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const maxRows = Number.isSafeInteger(options.maxRows) && options.maxRows > 0 ? options.maxRows : Infinity;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let index = 0;
  let truncated = false;
  const endRow = () => {
    row.push(field);
    field = '';
    rows.push(row);
    row = [];
  };
  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 2; continue; }
        quoted = false;
        index++;
        continue;
      }
      field += char;
      index++;
      continue;
    }
    if (char === '"' && field === '') { quoted = true; index++; continue; }
    if (char === delimiter) { row.push(field); field = ''; index++; continue; }
    if (char === '\r' || char === '\n') {
      endRow();
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
      if (rows.length >= maxRows) { truncated = index < text.length; break; }
      continue;
    }
    field += char;
    index++;
  }
  // 마지막 줄(끝에 줄바꿈이 없을 때). 빈 마지막 줄은 줄로 치지 않는다.
  if (!truncated && (field !== '' || row.length)) endRow();
  const columns = rows.reduce((max, item) => Math.max(max, item.length), 0);
  return { rows, columns, delimiter, truncated };
}

// 앞부분만 읽은 바이트의 끝에서 잘린 UTF-8 글자를 뺀다(엄격 디코딩이 그것 때문에 실패하지 않게).
export function trimPartialUtf8(bytes) {
  let index = bytes.length - 1;
  let continuation = 0;
  while (index >= 0 && continuation < 4 && (bytes[index] & 0xc0) === 0x80) { index--; continuation++; }
  if (index < 0) return bytes;
  const lead = bytes[index];
  const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return bytes.length - index < need ? bytes.subarray(0, index) : bytes;
}

// UTF-8(엄격)로 읽고 실패하면 CP949(Excel 한글 CSV)로 다시 읽는다.
export function decodeText(input) {
  const bytes = trimPartialUtf8(input instanceof Uint8Array ? input : new Uint8Array(input ?? []));
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' }; }
  catch {
    try { return { text: new TextDecoder('euc-kr').decode(bytes), encoding: 'CP949' }; }
    catch { return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8' }; }
  }
}

if (typeof window !== 'undefined') window.hermitCsv = { MAX_TABLE_ROWS, detectDelimiter, parseDelimited, decodeText, trimPartialUtf8 };
