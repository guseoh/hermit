// Claude Code CLI 사용량: ~/.claude/projects/*/*.jsonl(또는 CLAUDE_CONFIG_DIR)의 대화 기록에서 assistant 메시지의 usage를 모은다.
// 채팅을 없앤 뒤로 Claude는 터미널(TUI)에서만 돌아서, 사용량은 이 기록 파일이 유일한 출처다.
//  - 최근 30일 안에 바뀐 파일만 읽는다. 파일마다 { size, offset, entries }를 기억해 다음에는 늘어난 끝부분만 읽는다.
//  - 같은 응답이 블록마다 여러 줄로 기록되므로 message.id(없으면 requestId·uuid)로 한 번만 센다.
//  - 비용은 main/observability.cjs의 estimateCost(모델별 단가)로 어림한다(실제 청구액과 다를 수 있다).
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { estimateCost } = require('./observability.cjs');

const dayMs = 86400000;

function projectsDirectory(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

// 기록 한 줄에서 사용량 하나. 쓸 수 없는 줄은 null.
function usageFromLine(line) {
  let record;
  try { record = JSON.parse(line); } catch { return null; }
  if (record?.type !== 'assistant' || !record.message?.usage) return null;
  const usage = record.message.usage;
  const at = Date.parse(record.timestamp);
  if (!Number.isFinite(at)) return null;
  const count = value => Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  return {
    id: String(record.message.id || record.requestId || record.uuid || ''),
    at,
    model: String(record.message.model || ''),
    project: String(record.cwd || ''),
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheWriteTokens: count(usage.cache_creation_input_tokens)
  };
}

function emptyTotals() {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokens: 0, costUsd: 0 };
}

function add(totals, entry) {
  totals.requests++;
  totals.inputTokens += entry.inputTokens;
  totals.outputTokens += entry.outputTokens;
  totals.cacheReadTokens += entry.cacheReadTokens;
  totals.cacheWriteTokens += entry.cacheWriteTokens;
  // 새로 쓴 토큰(입력·출력·캐시 쓰기). 캐시 읽기는 크기가 커서 따로 보인다.
  totals.tokens += entry.inputTokens + entry.outputTokens + entry.cacheWriteTokens;
  totals.costUsd += estimateCost({ ...entry, provider: 'claude' }).costUsd;
}

// 기간별 합계: 오늘(로컬 자정부터), 최근 5시간, 7일, 30일. 같은 응답은 한 번만.
function summarize(entries, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const windows = { today: midnight.getTime(), last5h: now - 5 * 3600000, last7d: now - 7 * dayMs, last30d: now - 30 * dayMs };
  const result = Object.fromEntries(Object.keys(windows).map(key => [key, emptyTotals()]));
  const seen = new Set();
  let latest = 0;
  for (const entry of entries) {
    if (entry.id) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
    }
    latest = Math.max(latest, entry.at);
    for (const [key, since] of Object.entries(windows)) if (entry.at >= since && entry.at <= now + 60000) add(result[key], entry);
  }
  for (const totals of Object.values(result)) totals.costUsd = Math.round(totals.costUsd * 10000) / 10000;
  return { ...result, latestAt: latest || null };
}

function createClaudeUsageScanner({ directory = projectsDirectory(), maxAgeDays = 30 } = {}) {
  const files = new Map(); // 경로 → { size, mtimeMs, entries }
  let running = null;

  async function readTail(file, start, end) {
    const handle = await fs.open(file, 'r');
    try {
      const length = end - start;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, start);
      return buffer.toString('utf8');
    } finally { await handle.close(); }
  }

  async function scanFile(file, stat) {
    const cached = files.get(file);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return;
    // 파일이 줄었으면(다시 쓴 경우) 처음부터, 늘었으면 이전 끝에서부터 읽는다. 줄 중간에서 끊긴 끝은 다음에 다시 읽는다.
    const grow = cached && stat.size > cached.size;
    const start = grow ? cached.offset : 0;
    const text = await readTail(file, start, stat.size);
    const lastBreak = text.lastIndexOf('\n');
    const complete = lastBreak >= 0 ? text.slice(0, lastBreak) : '';
    const entries = grow ? [...cached.entries] : [];
    for (const line of complete.split('\n')) {
      if (!line.includes('"usage"')) continue;
      const entry = usageFromLine(line);
      if (entry) entries.push(entry);
    }
    files.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, offset: start + (lastBreak >= 0 ? Buffer.byteLength(text.slice(0, lastBreak + 1)) : 0), entries });
  }

  async function scanAll(now = Date.now()) {
    const cutoff = now - maxAgeDays * dayMs;
    const folders = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    const present = new Set();
    for (const folder of folders) {
      if (!folder.isDirectory()) continue;
      const base = path.join(directory, folder.name);
      const names = await fs.readdir(base).catch(() => []);
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(base, name);
        const stat = await fs.stat(file).catch(() => null);
        if (!stat?.isFile() || stat.mtimeMs < cutoff) continue;
        present.add(file);
        await scanFile(file, stat).catch(() => {});
      }
    }
    for (const file of files.keys()) if (!present.has(file)) files.delete(file);
    return summarize([...files.values()].flatMap(entry => entry.entries), now);
  }

  // 동시에 여러 번 불려도 한 번만 읽는다.
  function scan(now) {
    running ??= scanAll(now).finally(() => { running = null; });
    return running;
  }

  // 관측성 원장 형식의 기록(같은 응답은 한 번만). 마지막 scan() 결과 기준.
  function records() {
    const seen = new Set();
    const list = [];
    for (const { entries } of files.values()) {
      for (const entry of entries) {
        if (entry.id) {
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
        }
        list.push({ ...entry, id: entry.id ? 'claude-cli:' + entry.id : '', provider: 'claude' });
      }
    }
    return list;
  }

  return { scan, records, files };
}

module.exports = { createClaudeUsageScanner, usageFromLine, summarize, projectsDirectory };
