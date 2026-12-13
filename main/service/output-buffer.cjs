// T22 출력 기록 상한(설계 §4.4): 실행마다 오프셋을 단 고리 버퍼. 오프셋은 JS 문자열 길이(UTF-16) 단위로,
// 렌더러의 ack(흐름 제어)와 같은 단위다. 앞쪽이 잘렸는데 그 앞부터 읽으면 gap {from,to}를 함께 돌려준다.
function createOutputBuffer({ perExecution = 2 * 1024 * 1024, total = 64 * 1024 * 1024 } = {}) {
  const items = new Map();
  let used = 0;

  function item(id) {
    let entry = items.get(id);
    if (!entry) { entry = { chunks: [], start: 0, end: 0, size: 0, touched: 0 }; items.set(id, entry); }
    return entry;
  }
  function trimFront(entry, limit) {
    while (entry.size > limit && entry.chunks.length) {
      const first = entry.chunks[0];
      const extra = entry.size - limit;
      if (first.text.length <= extra) {
        entry.chunks.shift();
        entry.size -= first.text.length; used -= first.text.length;
        entry.start = entry.chunks[0]?.from ?? entry.end;
      } else {
        first.text = first.text.slice(extra);
        first.from += extra;
        entry.size -= extra; used -= extra;
        entry.start = first.from;
      }
    }
  }
  let clock = 0;
  function append(id, text) {
    const entry = item(id);
    const from = entry.end;
    if (!text) return { from, to: from };
    entry.chunks.push({ from, text });
    entry.end += text.length;
    entry.size += text.length; used += text.length;
    entry.touched = ++clock;
    trimFront(entry, perExecution);
    // 전체 상한: 가장 오래 조용했던 실행부터 절반씩 줄인다.
    while (used > total) {
      let victim = null;
      for (const other of items.values()) if (other.size && (!victim || other.touched < victim.touched)) victim = other;
      if (!victim) break;
      trimFront(victim, Math.floor(victim.size / 2));
    }
    return { from, to: entry.end };
  }
  // after부터 읽는다. 남아 있는 가장 앞보다 앞이면 gap을 붙인다. limit은 돌려줄 최대 길이.
  function read(id, after = 0, limit = Infinity) {
    const entry = items.get(id);
    if (!entry) return { from: after, to: after, data: '', gap: null, end: 0 };
    let from = Math.max(0, Math.min(after, entry.end));
    const gap = from < entry.start ? { from, to: entry.start } : null;
    if (gap) from = entry.start;
    let data = '';
    for (const chunk of entry.chunks) {
      const chunkEnd = chunk.from + chunk.text.length;
      if (chunkEnd <= from) continue;
      data += chunk.text.slice(Math.max(0, from - chunk.from));
      if (data.length >= limit) break;
    }
    if (data.length > limit) data = data.slice(0, limit);
    return { from, to: from + data.length, data, gap, end: entry.end };
  }
  return {
    append, read,
    end: id => items.get(id)?.end ?? 0,
    start: id => items.get(id)?.start ?? 0,
    drop(id) { const entry = items.get(id); if (entry) { used -= entry.size; items.delete(id); } },
    stats: () => ({ used, items: items.size })
  };
}
module.exports = { createOutputBuffer };
