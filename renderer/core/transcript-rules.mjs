// 6단계 지난 대화: 목록 거르기, 도구 묶기, 대화 안 찾기(순수 함수, node --test로 검사).
const norm = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export const folderLabel = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

// folder: 그 폴더와 하위 폴더(worktree 포함). query: 띄어 쓴 낱말이 모두 제목·첫 질문·폴더 어딘가에 있어야 한다.
export function filterConversations(list, { provider = '', folder = null, query = '' } = {}) {
  const root = folder ? norm(folder) : '';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(item => {
    if (provider && item.provider !== provider) return false;
    if (root) { const cwd = norm(item.cwd); if (cwd !== root && !cwd.startsWith(root + '\\')) return false; }
    if (!words.length) return true;
    const text = (item.title + '\n' + item.prompt + '\n' + item.cwd).toLowerCase();
    return words.every(word => text.includes(word));
  });
}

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
