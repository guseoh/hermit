// H2 제어 감사 기록: 창이 아닌 곳(CLI·MCP·범위 토큰·예전 상태 파이프)이 터미널을 건드린 일을 한 파일에 남긴다.
// 파일: userData/runs/control-audit.jsonl(1 MB에서 .1로 돌림). 입력한 글 같은 내용은 남기지 않는다.
// 줄 모양: {at, origin, token, op, target, project, ok, code, via}
const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 1024 * 1024;
function file(root) { return path.join(root, 'runs', 'control-audit.jsonl'); }

function append(root, entry, { now = Date.now } = {}) {
  try {
    const target = file(root);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try { if (fs.statSync(target).size > LIMIT) fs.renameSync(target, target + '.1'); } catch {}
    const line = {
      at: Number.isSafeInteger(entry.at) ? entry.at : now(),
      origin: String(entry.origin ?? 'cli').slice(0, 20),
      token: entry.token ? String(entry.token).slice(0, 40) : null,
      op: String(entry.op ?? '').slice(0, 40),
      target: entry.target != null ? String(entry.target).slice(0, 200) : null,
      project: entry.project != null ? String(entry.project).slice(0, 400) : null,
      ok: entry.ok === true,
      code: entry.ok ? null : entry.code != null ? String(entry.code).slice(0, 40) : null,
      ...(entry.via ? { via: String(entry.via).slice(0, 20) } : {})
    };
    fs.appendFileSync(target, JSON.stringify(line) + '\n', { mode: 0o600 });
    return true;
  } catch { return false; }
}

// 최근 last줄(돌린 .1 파일까지 거슬러). origin·op로 거를 수 있다. 깨진 줄은 건너뛴다.
function read(root, { last = 50, origin = null, op = null } = {}) {
  const target = file(root);
  const lines = [];
  for (const f of [target + '.1', target]) {
    try { lines.push(...fs.readFileSync(f, 'utf8').split('\n')); } catch {}
  }
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (origin && e.origin !== origin) continue;
      if (op && e.op !== op) continue;
      out.push(e);
    } catch {}
  }
  return out.slice(-Math.max(1, Math.min(1000, last)));
}

module.exports = { append, read, file };
