// 참고 자료(v3 3.2 H2): 프로젝트에 연결한 문서 폴더(받아 둔 GitHub 위키 등)에서 요청과 관련된 문서를 찾는다.
// 읽기만 하고 네트워크를 쓰지 않는다. 무엇을 왜 골랐는지(맞은 낱말)와 버전(커밋)을 함께 준다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const MAX_FILES = 2000;
const MAX_DEPTH = 8;
const HEAD_BYTES = 8 * 1024;
const LANES = 8;
const STOP = new Set(['그리고', '하지만', '해줘', '해주세요', '있는', '없는', '에서', '으로', 'the', 'and', 'for', 'with', 'this', 'that', 'from']);

/** 요청 → 찾을 낱말. 두 글자 이상, 겹치지 않게, 앞에서부터 24개. */
function wordsOf(query) {
  const words = String(query ?? '').toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [];
  return [...new Set(words.filter(word => !STOP.has(word) && !/^\d+$/.test(word)))].slice(0, 24);
}
// 한국어는 조사가 붙으므로("환불을") 문서 쪽 낱말로도 요청을 찾아야 한다. 뒤 한두 글자를 뗀 꼴도 같은 낱말로 본다.
const stems = word => (/[가-힣]$/.test(word) && word.length > 2 ? [word, word.slice(0, -1), ...(word.length > 3 ? [word.slice(0, -2)] : [])] : [word]);
const hit = (text, word) => stems(word).some(stem => text.includes(stem));

function describe(text, file) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const field = name => new RegExp('^' + name + ':\\s*["\']?(.+?)["\']?\\s*$', 'mi').exec(front)?.[1]?.trim() ?? '';
  const headings = [...text.matchAll(/^#{1,3}\s+(.+)$/gm)].map(match => match[1].trim());
  return { title: (field('title') || headings[0] || path.basename(file, path.extname(file))).slice(0, 120), headings: headings.join('\n'),
    replaced: /superseded|deprecated|archived|폐기|대체/i.test(field('status')) || Boolean(field('superseded_by')) };
}

async function listDocs(root) {
  const out = [];
  let full = false;
  async function visit(folder, depth) {
    const entries = await fs.readdir(folder, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_FILES) { full = true; return; }
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (depth < MAX_DEPTH) await visit(file, depth + 1).catch(() => {}); }
      else if (entry.isFile() && /\.(?:md|mdx|markdown)$/i.test(entry.name)) out.push(file);
    }
  }
  await visit(root, 0);
  return { files: out, full };
}
const version = root => new Promise(resolve => {
  execFile('git', ['-C', root, 'log', '-1', '--format=%h %ct'], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
    const found = /^([0-9a-f]{4,40}) (\d+)/.exec(String(stdout ?? ''));
    resolve(error || !found ? null : { sha: found[1], at: Number(found[2]) * 1000 });
  });
});

/** @param {any} spec { folder, query, limit } */
async function searchKnowledge({ folder, query, limit = 6 } = {}) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('참고 자료 폴더가 올바르지 않습니다.');
  const stat = await fs.stat(folder).catch(() => null);
  if (!stat?.isDirectory()) throw new Error('참고 자료 폴더를 열 수 없습니다: ' + folder);
  const [{ files, full }, commit] = await Promise.all([listDocs(folder), version(folder)]);
  const words = wordsOf(query), docs = [];
  let next = 0, unread = 0;
  if (words.length) await Promise.all(Array.from({ length: LANES }, async () => {
    while (next < files.length) {
      const file = files[next++];
      try {
        const handle = await fs.open(file, 'r');
        let text, size, mtimeMs;
        try {
          ({ size, mtimeMs } = await handle.stat());
          const buffer = Buffer.alloc(Math.min(size, HEAD_BYTES));
          await handle.read(buffer, 0, buffer.length, 0);
          text = buffer.toString('utf8');
        } finally { await handle.close(); }
        const relative = path.relative(folder, file).replace(/\\/g, '/'), about = describe(text, file);
        const name = (relative + '\n' + about.title).toLowerCase(), heads = about.headings.toLowerCase(), body = text.toLowerCase();
        const matched = [];
        let score = 0;
        for (const word of words) {
          const points = hit(name, word) ? 5 : hit(heads, word) ? 3 : hit(body, word) ? 1 : 0;
          if (points) { score += points; matched.push(word); }
        }
        // 본문에 낱말 하나만 스친 문서는 관련이 있다고 하지 않는다.
        if (score >= 3) docs.push({ path: file, relative, title: about.title, replaced: about.replaced, size, updatedAt: Math.round(mtimeMs), matched, score: about.replaced ? score - 4 : score });
      } catch { unread++; }
    }
  }));
  docs.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  return { folder, version: commit, total: files.length, full, unread, docs: docs.slice(0, Math.max(1, Math.min(20, limit))) };
}

module.exports = { searchKnowledge, wordsOf };
