// 지난 대화: 도구 묶기, 대화 안 찾기(순수 함수, node --test로 검사).
export const folderLabel = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

// 이어진 도구 실행을 한 줄로 묶는다. names: 많이 쓴 순서로 최대 네 가지.
export function foldItems(items) {
  const out = [];
  for (const item of items) {
    if (item.role !== 'tool') { out.push(item); continue; }
    const last = out.at(-1);
    if (last?.role === 'tools') last.tools.push(item);
    else out.push({ role: 'tools', tools: [item], at: item.at });
  }
  for (const group of out) {
    if (group.role !== 'tools') continue;
    const counts = new Map();
    for (const tool of group.tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    group.names = sorted.slice(0, 4).map(([name, n]) => (n > 1 ? name + ' ×' + n : name)).join(', ') + (sorted.length > 4 ? ' 외 ' + (sorted.length - 4) + '종' : '');
  }
  return out;
}

// 찾는 글이 든 항목의 번호. 도구는 입력과 출력까지 본다.
export function findMatches(items, query) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return [];
  const has = text => String(text ?? '').toLowerCase().includes(needle);
  const out = [];
  items.forEach((item, index) => { if (item.role === 'tools' ? item.tools.some(tool => has(tool.name) || has(tool.input) || has(tool.output)) : has(item.text)) out.push(index); });
  return out;
}
