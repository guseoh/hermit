// 대화가 띄운 하위 에이전트의 목록. Claude Code가 대화 기록 옆 subagents 폴더에 에이전트마다 남기는 파일을 읽기만 한다.
// 끝났는지는 CLI가 적은 finished로만 안다. 파일이 더 자라지 않는다는 것만으로 끝났다고 하지 않는다.
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_SHOWN = 50, HEAD = 64 * 1024, MAX_META = 64 * 1024;
const NAME_RE = /^agent-([\w-]{1,80})(\.meta\.json|\.jsonl)$/;
const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

async function readMeta(file) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > MAX_META) return null;
  try { const meta = JSON.parse(await fs.readFile(file, 'utf8')); return meta && typeof meta === 'object' ? meta : null; } catch { return null; } // 쓰는 중이면 다음에 읽는다
}
// 첫 줄의 시각. 첫 줄에는 시킨 일이 통째로 들어 길 수 있어 앞부분에서 시각만 찾는다.
async function firstAt(file) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD), 0, HEAD, 0);
    return Date.parse(/"timestamp":"([^"]{10,40})"/.exec(buffer.toString('utf8', 0, bytesRead))?.[1] ?? '') || null;
  } finally { await handle.close(); }
}

/**
 * recorded=false면 이 CLI의 것은 읽을 줄 모른다. agents: 나중에 움직인 것부터. state는 done(CLI가 끝났다고 적음) 아니면 unknown.
 * @param {any} spec { provider, id }
 * @param {{ locate: (spec: any) => Promise<string | null> }} tools
 */
async function listSubagents({ provider, id }, { locate }) {
  const none = { recorded: provider === 'claude', conversation: false, agents: [], more: 0 };
  if (provider !== 'claude' || !id) return none;
  const file = await locate({ provider, id });
  if (!file) return none;
  const folder = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
  const names = await fs.readdir(folder).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const ids = [...new Set(names.map(name => NAME_RE.exec(name)?.[1]).filter(Boolean))];
  const found = await Promise.all(ids.map(async key => {
    const base = path.join(folder, 'agent-' + key), stat = await fs.stat(base + '.jsonl').catch(() => null);
    return { key, base, lastAt: stat ? Math.round(stat.mtimeMs) : null };
  }));
  found.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
  const agents = await Promise.all(found.slice(0, MAX_SHOWN).map(async ({ key, base, lastAt }) => {
    const meta = await readMeta(base + '.meta.json');
    return { id: key, name: text(meta?.name, 80) || text(meta?.description, 120), type: text(meta?.agentType, 60), model: text(meta?.model, 80), background: meta?.requestShape === 'background',
      startedAt: lastAt === null ? null : await firstAt(base + '.jsonl'), lastAt, state: meta?.finished === true ? 'done' : 'unknown' };
  }));
  return { recorded: true, conversation: true, agents, more: Math.max(0, found.length - MAX_SHOWN) };
}

module.exports = { listSubagents };
