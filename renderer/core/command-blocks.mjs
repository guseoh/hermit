// C3·C4 셸 명령 블록 계산(순수 함수). renderer.js가 xterm 버퍼와 명령 기록(pane.records)에서 값을 읽어 넘긴다.
//  - unwrapRows: 터미널 폭 때문에 꺾인 행(isWrapped)을 앞 행에 이어 원래 줄로 되돌린다(긴 줄 보기).
//  - stickyBlock: 위로 올려 읽는 중 화면 맨 위 줄이 속한 블록(그 명령 줄은 이미 위로 지나감) → 고정 헤더.
//  - nextBlockLine: 화면 맨 위 줄 기준 위·아래 블록 시작 줄(명령 이동·실패 블록 이동).

// rows: [{ text, wrapped }]. text는 오른쪽 공백을 자르지 않은 행 전체, wrapped는 앞 행에서 이어진 행인지.
// 끝의 빈 줄은 뺀다(화면 아래쪽 빈 행).
export function unwrapRows(rows) {
  const lines = [];
  for (const row of rows ?? []) {
    const text = String(row?.text ?? '');
    if (row?.wrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  const trimmed = lines.map(line => line.trimEnd());
  while (trimmed.length && !trimmed.at(-1)) trimmed.pop();
  return trimmed;
}

// 뷰어 머리말에 쓰는 요약: 줄 수와 가장 긴 줄의 글자 수.
export function textStats(text) {
  const lines = String(text ?? '').split('\n');
  return { lines: lines.length, longest: lines.reduce((max, line) => Math.max(max, [...line].length), 0) };
}

// blocks: [{ start, end }] 시작 줄 오름차순. end는 블록이 끝나는 줄(다음 프롬프트 줄, 그 줄은 블록 밖)이고
// 아직 도는 명령이면 null(끝 없음). top: 화면 맨 위 줄. 블록 시작 줄이 화면 위로 지나갔고 top이 출력 안이면 그 블록.
export function stickyBlock(blocks, top) {
  for (let index = (blocks?.length ?? 0) - 1; index >= 0; index--) {
    const block = blocks[index];
    if (!(block?.start >= 0) || block.start >= top) continue;
    const end = Number.isFinite(block.end) && block.end >= 0 ? block.end : Infinity;
    return top < end ? block : null;
  }
  return null;
}

// lines: 블록 시작 줄들. direction < 0이면 top보다 위의 마지막, > 0이면 top보다 아래의 첫 줄. 없으면 undefined.
export function nextBlockLine(lines, top, direction) {
  const valid = (lines ?? []).filter(line => Number.isInteger(line) && line >= 0).sort((a, b) => a - b);
  return direction < 0 ? valid.filter(line => line < top).at(-1) : valid.find(line => line > top);
}

if (typeof window !== 'undefined') window.hermitCommandBlocks = { unwrapRows, textStats, stickyBlock, nextBlockLine };
