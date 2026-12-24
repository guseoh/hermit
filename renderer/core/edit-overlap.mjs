// 두 세션이 짧은 시간 안에 같은 파일을 고쳤는지(v3 6.3). 같은 '물리 파일'만 본다.
// 전체 경로로 비교하므로 다른 worktree의 같은 상대 경로는 겹치지 않는다.
// 명령으로 고친 것은 파일을 확실히 알 수 없어 추정(sure: false)으로 표시한다.
export const OVERLAP_MS = 10 * 60 * 1000;

const keyOf = file => String(file ?? '').replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase();
const isAbsolute = file => /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(file);
const WRITES = /(?:^|[\s;|&(])(?:sed\s+(?:-\w+\s+)*-i|perl\s+-\w*i|Set-Content|Add-Content|Out-File|tee|Remove-Item|Move-Item|Copy-Item|rm|mv|cp|git\s+(?:checkout|restore|apply))(?=\s)|(?<![0-9&=-])>{1,2}(?!&)/i;

/** 명령이 고쳤을 수 있는 파일. 파일처럼 생긴 낱말(확장자가 있는 것)만 고른다. */
export function guessWrites(command, cwd) {
  const text = String(command ?? '');
  if (!WRITES.test(text)) return [];
  const words = text.match(/"[^"]+"|'[^']+'|[^\s"'|;&<>()]+/g) ?? [];
  return [...new Set(words.map(word => word.replace(/^["']|["']$/g, '')).filter(word => /^[\w.\-/\\:~ ]*[\w-]\.[a-z][\w]{0,7}$/i.test(word) && !word.startsWith('-') && !word.includes('://')))]
    .map(word => (isAbsolute(word) ? word : cwd ? joinPath(cwd, word) : null)).filter(Boolean);
}
function joinPath(cwd, file) {
  const parts = String(cwd).replace(/[\\/]+$/, '').split(/[\\/]/);
  for (const part of file.split(/[\\/]/)) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); }
  return parts.join('\\');
}

/** 한 세션이 고친 파일 → { at, sure, file }. 확실한 근거가 있으면 추정을 덮는다. */
function editsOf(run, cwd, since) {
  const found = new Map();
  const put = (file, at, sure) => {
    if (!(at >= since)) return;
    const key = keyOf(file), before = found.get(key);
    if (!before || (sure && !before.sure) || (sure === before.sure && at > before.at)) found.set(key, { at, sure, file });
  };
  for (const edit of run.edits ?? []) put(edit.path, edit.at, true);
  for (const tool of run.tools ?? []) if (tool.command && tool.isError !== true) for (const file of guessWrites(tool.command, cwd)) put(file, tool.endedAt ?? tool.startedAt, false);
  return found;
}

/**
 * @param sessions [{ id, cwd, run }]
 * @returns Map<id, [{ file, others: [id], at, sure }]> 겹친 세션만 들어 있다.
 */
export function editOverlaps(sessions, { now = Date.now(), windowMs = OVERLAP_MS } = {}) {
  const byFile = new Map();
  for (const { id, cwd, run } of sessions) {
    if (!run) continue;
    for (const [key, edit] of editsOf(run, cwd, now - windowMs)) byFile.set(key, [...(byFile.get(key) ?? []), { id, ...edit }]);
  }
  const out = new Map();
  for (const edits of byFile.values()) {
    if (new Set(edits.map(edit => edit.id)).size < 2) continue;
    for (const edit of edits) {
      const near = edits.filter(other => other.id !== edit.id && Math.abs(other.at - edit.at) <= windowMs);
      // 둘 다 추정이면 알리지 않는다. 적어도 한쪽은 고친 것이 확실해야 한다.
      if (!near.length || (!edit.sure && !near.some(other => other.sure))) continue;
      const others = edit.sure ? near : near.filter(other => other.sure);
      out.set(edit.id, [...(out.get(edit.id) ?? []), { file: edit.file, others: others.map(other => other.id), at: Math.max(edit.at, ...others.map(other => other.at)), sure: edit.sure && others.some(other => other.sure) }]);
    }
  }
  return out;
}
