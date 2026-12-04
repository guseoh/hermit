// Claude Code CLI 사용량: ~/.claude/projects/*/*.jsonl(또는 CLAUDE_CONFIG_DIR)의 대화 기록에서 assistant 메시지의 usage를 모은다.
// 채팅을 없앤 뒤로 Claude는 터미널(TUI)에서만 돌아서, 사용량은 이 기록 파일이 유일한 출처다.
//  - 최근 30일 안에 바뀐 파일만 고정 크기 청크로 읽는다. 파일마다 { size, mtimeMs, offset, entries }를 기억해 다음에는 늘어난 끝부분만 읽는다.
//  - 같은 응답이 블록마다 여러 줄로 기록되므로 message.id(없으면 requestId·uuid)로 한 번만 센다.
//  - 비용은 main/pricing.cjs의 estimateCost(모델별 단가)로 어림한다(실제 청구액과 다를 수 있다).
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { estimateCost } = require('./pricing.cjs');

const dayMs = 86400000;
const DEFAULT_CHUNK_SIZE = 256 * 1024; // 256KB 고정 크기 청크로 읽어 대용량 파일에서도 메모리 급증을 막는다.
const USAGE_MARKER = Buffer.from('"usage"');
const ASSISTANT_MARKER = Buffer.from('"assistant"');

function projectsDirectory(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

function parseUsageRecord(line) {
  let record;
  try { record = JSON.parse(line); } catch { return null; }
  if (record?.type !== 'assistant' || !record.message?.usage) return null;
  const usage = record.message.usage;
  const at = Date.parse(record.timestamp);
  if (!Number.isFinite(at)) return null;
  const count = value => Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  return {
    record,
    id: String(record.message.id || record.requestId || record.uuid || ''),
    at,
    model: String(record.message.model || ''),
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheWriteTokens: count(usage.cache_creation_input_tokens)
  };
}

// 기록 한 줄에서 사용량 하나. 쓸 수 없는 줄은 null.
function usageFromLine(line) {
  const parsed = parseUsageRecord(line);
  if (!parsed) return null;
  return {
    id: parsed.id,
    at: parsed.at,
    model: parsed.model,
    project: String(parsed.record.cwd || ''),
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    cacheReadTokens: parsed.cacheReadTokens,
    cacheWriteTokens: parsed.cacheWriteTokens
  };
}

// 스캐너 캐시 보관용: summarize에 쓰이지 않는 필드(project 등)는 보관하지 않는다.
function storedEntryFromLine(line, internModel) {
  const parsed = parseUsageRecord(line);
  if (!parsed) return null;
  return {
    id: parsed.id,
    at: parsed.at,
    model: internModel ? internModel(parsed.model) : parsed.model,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    cacheReadTokens: parsed.cacheReadTokens,
    cacheWriteTokens: parsed.cacheWriteTokens
  };
}

function emptyTotals() {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokens: 0, costUsd: 0 };
}

function add(totals, entry, costUsd) {
  totals.requests++;
  totals.inputTokens += entry.inputTokens;
  totals.outputTokens += entry.outputTokens;
  totals.cacheReadTokens += entry.cacheReadTokens;
  totals.cacheWriteTokens += entry.cacheWriteTokens;
  // 새로 쓴 토큰(입력·출력·캐시 쓰기). 캐시 읽기는 크기가 커서 따로 보인다.
  totals.tokens += entry.inputTokens + entry.outputTokens + entry.cacheWriteTokens;
  totals.costUsd += costUsd;
}

// 기간별 합계: 오늘(로컬 자정부터), 최근 5시간, 7일, 30일. 같은 응답은 한 번만.
function summarize(entries, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const todaySince = midnight.getTime();
  const last5hSince = now - 5 * 3600000;
  const last7dSince = now - 7 * dayMs;
  const last30dSince = now - 30 * dayMs;
  const maxAt = now + 60000;
  const today = emptyTotals();
  const last5h = emptyTotals();
  const last7d = emptyTotals();
  const last30d = emptyTotals();
  const seen = new Set();
  let latest = 0;
  for (const entry of entries) {
    if (entry.id) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
    }
    if (entry.at > latest) latest = entry.at;
    if (entry.at > maxAt) continue;
    const inToday = entry.at >= todaySince;
    const in5h = entry.at >= last5hSince;
    const in7d = entry.at >= last7dSince;
    const in30d = entry.at >= last30dSince;
    if (!inToday && !in5h && !in7d && !in30d) continue;
    const costUsd = estimateCost({ ...entry, provider: 'claude' }).costUsd;
    if (inToday) add(today, entry, costUsd);
    if (in5h) add(last5h, entry, costUsd);
    if (in7d) add(last7d, entry, costUsd);
    if (in30d) add(last30d, entry, costUsd);
  }
  for (const totals of [today, last5h, last7d, last30d]) totals.costUsd = Math.round(totals.costUsd * 10000) / 10000;
  return { today, last5h, last7d, last30d, latestAt: latest || null };
}

function createClaudeUsageScanner({ directory = projectsDirectory(), maxAgeDays = 30, chunkSize = DEFAULT_CHUNK_SIZE } = {}) {
  const files = new Map(); // 경로 → { size, mtimeMs, offset, entries, latestAt }
  const modelPool = new Map(); // 반복되는 모델명 문자열 공유
  let running = null;
  const effectiveChunkSize = Number.isInteger(chunkSize) && chunkSize > 0 ? chunkSize : DEFAULT_CHUNK_SIZE;

  function internModel(name) {
    if (!name) return '';
    let pooled = modelPool.get(name);
    if (pooled !== undefined) return pooled;
    if (modelPool.size < 64) modelPool.set(name, name);
    return name;
  }

  async function scanFile(file, stat, cutoff, getChunkBuf) {
    const cached = files.get(file);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return;
    // 파일이 줄었으면(다시 쓴 경우) 처음부터, 늘었으면 이전 끝에서부터 읽는다. 줄 중간에서 끊긴 끝은 다음에 다시 읽는다.
    const grow = !!(cached && stat.size > cached.size);
    const start = grow ? cached.offset : 0;
    const entries = grow ? cached.entries.filter(entry => entry.at >= cutoff) : [];
    const seenIds = new Set();
    if (grow) {
      for (const entry of entries) if (entry.id) seenIds.add(entry.id);
    }
    let fileLatestAt = grow ? (cached.latestAt || 0) : 0;
    let offset = start;

    if (stat.size > start) {
      const chunkBuf = getChunkBuf();
      const handle = await fs.open(file, 'r');
      try {
        let pos = start;
        let carryChunks = [];
        let carryLength = 0;

        const handleLine = lineBuf => {
          // UTF-8에서 ASCII 마커 바이트 검사를 먼저 수행해 무관한 줄의 문자열 변환·JSON 파싱을 피한다.
          if (lineBuf.indexOf(USAGE_MARKER) === -1 || lineBuf.indexOf(ASSISTANT_MARKER) === -1) return;
          const entry = storedEntryFromLine(lineBuf.toString('utf8'), internModel);
          if (!entry) return;
          // 같은 파일 안의 중복 응답 ID는 summarize에서 어차피 첫 항목만 쓰므로 보관 단계에서 정리한다.
          if (entry.id) {
            if (seenIds.has(entry.id)) return;
            seenIds.add(entry.id);
          }
          if (entry.at > fileLatestAt) fileLatestAt = entry.at;
          if (entry.at >= cutoff) entries.push(entry);
        };

        while (pos < stat.size) {
          const toRead = Math.min(chunkBuf.length, stat.size - pos);
          const { bytesRead } = await handle.read(chunkBuf, 0, toRead, pos);
          if (bytesRead <= 0) break;
          pos += bytesRead;

          const view = chunkBuf.subarray(0, bytesRead);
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
              handleLine(joined);
            } else {
              offset += (nl - lineStart) + 1;
              handleLine(view.subarray(lineStart, nl));
            }
            lineStart = nl + 1;
          }
        }
        // 파일 끝에 개행(\n) 없이 남은 조각은 불완전한 줄이므로 처리하지 않고 offset도 유지한다.
      } finally {
        await handle.close();
      }
    }

    files.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, offset, entries, latestAt: fileLatestAt });
  }

  async function scanAll(now = Date.now()) {
    const cutoff = now - maxAgeDays * dayMs;
    const folders = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    const present = new Set();
    let chunkBuf = null;
    const getChunkBuf = () => (chunkBuf ??= Buffer.allocUnsafe(effectiveChunkSize));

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
        await scanFile(file, stat, cutoff, getChunkBuf).catch(() => {});
      }
    }
    for (const file of files.keys()) if (!present.has(file)) files.delete(file);
    // 시간이 지나 30일을 넘긴 캐시 항목 정리
    for (const cached of files.values()) {
      if (cached.entries.length && cached.entries.some(entry => entry.at < cutoff)) {
        cached.entries = cached.entries.filter(entry => entry.at >= cutoff);
      }
    }
    const summary = summarize((function* () {
      for (const cached of files.values()) {
        for (const entry of cached.entries) yield entry;
      }
    })(), now);
    let maxLatest = summary.latestAt || 0;
    for (const cached of files.values()) if (cached.latestAt > maxLatest) maxLatest = cached.latestAt;
    if (maxLatest) summary.latestAt = maxLatest;
    return summary;
  }

  // 동시에 여러 번 불려도 한 번만 읽는다.
  function scan(now) {
    running ??= scanAll(now).finally(() => { running = null; });
    return running;
  }

  return { scan, files };
}

module.exports = { createClaudeUsageScanner, usageFromLine, summarize, projectsDirectory };
