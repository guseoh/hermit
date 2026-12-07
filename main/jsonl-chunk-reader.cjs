// 고정 크기 청크(기본 256KB)로 JSONL 파일을 증분 읽기하는 공용 리더.
// claude-usage-scanner.cjs와 session-info.cjs가 함께 쓰며, 멀티바이트 UTF-8 분할과 끊긴 마지막 줄을 안전하게 보존한다.
const fs = require('node:fs/promises');

const DEFAULT_CHUNK_SIZE = 256 * 1024;

// startOffset부터 fileSize까지 개행(\n)으로 끝나는 완전한 줄만 onLineBuf(Buffer)에 넘기고 새 offset을 돌려준다.
async function readJsonlIncremental({ file, startOffset = 0, fileSize, chunkSize = DEFAULT_CHUNK_SIZE, chunkBuf = null, onLineBuf }) {
  let offset = startOffset;
  if (!(fileSize > startOffset)) return { offset };

  const effectiveSize = Number.isInteger(chunkSize) && chunkSize > 0 ? chunkSize : DEFAULT_CHUNK_SIZE;
  const buf = chunkBuf || Buffer.allocUnsafe(effectiveSize);
  const handle = await fs.open(file, 'r');
  try {
    let pos = startOffset;
    let carryChunks = [];
    let carryLength = 0;

    while (pos < fileSize) {
      const toRead = Math.min(buf.length, fileSize - pos);
      const { bytesRead } = await handle.read(buf, 0, toRead, pos);
      if (bytesRead <= 0) break;
      pos += bytesRead;

      const view = buf.subarray(0, bytesRead);
      let lineStart = 0;
      while (lineStart < bytesRead) {
        const nl = view.indexOf(0x0a, lineStart);
        if (nl === -1) {
          // 청크 끝에 개행이 없으면 원본 바이트 그대로 이어 붙여 멀티바이트 UTF-8(한글 등) 분할을 안전하게 복원한다.
          const piece = Buffer.from(view.subarray(lineStart, bytesRead));
          carryChunks.push(piece);
          carryLength += piece.length;
          break;
        }
        if (carryLength > 0) {
          if (nl > lineStart) {
            carryChunks.push(view.subarray(lineStart, nl));
            carryLength += nl - lineStart;
          }
          const joined = Buffer.concat(carryChunks, carryLength);
          carryChunks = [];
          carryLength = 0;
          offset += joined.length + 1;
          onLineBuf(joined);
        } else {
          offset += (nl - lineStart) + 1;
          onLineBuf(view.subarray(lineStart, nl));
        }
        lineStart = nl + 1;
      }
    }
    // 파일 끝에 개행(\n) 없이 남은 조각은 불완전한 줄이므로 처리하지 않고 offset도 유지한다.
  } finally {
    await handle.close();
  }
  return { offset };
}

module.exports = { DEFAULT_CHUNK_SIZE, readJsonlIncremental };
