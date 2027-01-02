// 여러 조각으로 나뉜 글에서 찾는다. 조각은 [{ text, block }]이고, block이 다르면 이어진 글이 아니다. DOM 없음.
export const MAX_FOUND = 2000;
// 글자 수가 바뀌는 소문자(İ 등)가 있으면 자리가 어긋나므로 그대로 둔다.
const lower = text => { const small = text.toLowerCase(); return small.length === text.length ? small : text; };

/** @returns {{ from: [number, number], to: [number, number] }[]} 조각 번호와 그 안의 자리 */
export function findInPieces(pieces, query) {
  const needle = lower(String(query ?? ''));
  if (!needle.trim()) return [];
  const starts = [], found = [];
  let whole = '';
  pieces.forEach((piece, i) => {
    if (i && piece.block !== pieces[i - 1].block) whole += '\u0000'; // 찾는 글에 들 수 없는 글자
    starts.push(whole.length);
    whole += lower(piece.text);
  });
  let at = 0; // 찾은 자리는 앞에서 뒤로만 가므로 조각도 앞에서 뒤로만 센다
  const place = (offset, end) => {
    while (at + 1 < starts.length && (end ? starts[at + 1] < offset : starts[at + 1] <= offset)) at++;
    return /** @type {[number, number]} */ ([at, offset - starts[at]]);
  };
  for (let i = whole.indexOf(needle); i !== -1 && found.length < MAX_FOUND; i = whole.indexOf(needle, i + needle.length)) found.push({ from: place(i, false), to: place(i + needle.length, true) });
  return found;
}
