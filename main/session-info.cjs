// U3-A: 터미널·채팅 세션 정보 리더(PaneSession).
// CLI가 남기는 대화 기록 JSONL(Claude ~/.claude/projects, Codex ~/.codex/sessions)을 증분 청크 읽기하여
// 모델·컨텍스트 토큰·턴 수·누적 입력/출력 토큰을 돌려준다. 파일마다 offset과 누적값만 보관한다.
const fs = require('node:fs/promises');
const path = require('node:path');
const agents = require('../agents.js');
const { DEFAULT_CHUNK_SIZE, readJsonlIncremental } = require('./jsonl-chunk-reader.cjs');
const { findClaudeTranscript, findCodexTranscript } = require('./handoff-context.cjs');
const { emptyWork, applyClaudeWork, applyCodexWork, snapshotWork } = require('./session-work.cjs');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRAILING_UUID_RE = /(?:^|[^0-9a-f])([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// Claude /model 출력에서 모델 이름만 뽑는다(renderer/core/agent-detector.mjs의 CLAUDE_SET_MODEL_RE와 같은 규칙).
// "Set model to `Sonnet 5.5` and saved as your default…"를 통째로 모델 이름으로 읽던 문제(B1)를 막는다.
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const CLAUDE_SET_MODEL_RE = /\bSet model to\s+(?:`([^`\r\n]{2,64})`|([A-Za-z0-9._\-[\] ]{2,48}?)(?=\s+and saved\b|\s*\(|\s*,|…|\.(?:\s|$)|\r|\n|$))/i;
function parseSetModel(text) {
  const m = CLAUDE_SET_MODEL_RE.exec(String(text ?? '').replace(ANSI_RE, ''));
  return m ? ((m[1] ?? m[2]).trim() || null) : null;
}

const nonNeg = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function emptyAccumulator() {
  return {
    model: null,
    modelAt: null, // 그 모델이 적힌 응답의 시각. 파일이 바뀐 시각(updatedAt)은 새 응답의 증거가 아니다
    effort: null,
    contextTokens: null,
    contextWindow: null,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    turns: 0,
    startedAt: null,
    lastModelSwitch: null,
    modelSwitches: [],
    work: emptyWork(),
    cwd: '',
    seenIds: new Set()
  };
}

function recordTimestamp(acc, ts) {
  if (acc.startedAt != null) return;
  const parsed = typeof ts === 'number' ? ts : Date.parse(String(ts ?? ''));
  if (Number.isFinite(parsed) && parsed > 0) acc.startedAt = Math.round(parsed);
}

function pushModelSwitch(acc, from, model, at, { updateLast = true } = {}) {
  const m = String(model ?? '').trim();
  if (!m) return;
  const ts = Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now();
  const prev = acc.modelSwitches.at(-1);
  if (prev && prev.model === m && Math.abs(ts - prev.at) < 2000) return;
  acc.modelSwitches.push({ from: from || null, model: m, at: ts });
  if (acc.modelSwitches.length > 50) acc.modelSwitches.shift();
  if (updateLast) acc.lastModelSwitch = { model: m, at: ts };
}

// Claude JSONL 한 줄을 누적기에 반영한다.
// 사용자 프롬프트(turns) 판정: type==='user' 중 isMeta가 아니고, tool_result 배열이나 <local-command-stdout>이 아닌 줄만 센다.
function applyClaudeLine(acc, text) {
  let rec;
  try { rec = JSON.parse(text); } catch { return; }
  if (!rec || typeof rec !== 'object') return;
  recordTimestamp(acc, rec.timestamp);
  if (acc.work) applyClaudeWork(acc.work, rec, { cwd: acc.cwd });

  if (rec.type === 'user') {
    const content = rec.message?.content;
    if (typeof content === 'string') {
      const m = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/i.exec(content);
      if (m) {
        const setModel = parseSetModel(m[1]);
        if (setModel) pushModelSwitch(acc, acc.model, setModel, Date.parse(rec.timestamp) || Date.now());
        return;
      }
      if (!rec.isMeta && content.trim()) acc.turns++;
      return;
    }
    if (Array.isArray(content)) {
      const hasToolResultOnly = content.length > 0 && content.every(b => b && b.type === 'tool_result');
      if (!rec.isMeta && !hasToolResultOnly && content.some(b => b && (b.type === 'text' || b.type === 'image'))) {
        acc.turns++;
      }
    }
    return;
  }

  if (rec.type === 'assistant' && rec.message) {
    // CLI가 만든 안내('<synthetic>')와 하위 에이전트의 모델은 이 대화의 모델이 아니다.
    if (typeof rec.message.model === 'string' && rec.message.model && rec.message.model !== '<synthetic>' && !rec.isSidechain) {
      if (acc.model && acc.model !== rec.message.model) {
        pushModelSwitch(acc, acc.model, rec.message.model, Date.parse(rec.timestamp) || Date.now(), { updateLast: false });
      }
      acc.model = rec.message.model;
      acc.modelAt = Date.parse(rec.timestamp) || null;
    }
    const usage = rec.message.usage;
    if (!usage) return;
    const input = nonNeg(usage.input_tokens);
    const output = nonNeg(usage.output_tokens);
    const cacheRead = nonNeg(usage.cache_read_input_tokens);
    const cacheWrite = nonNeg(usage.cache_creation_input_tokens);

    // 마지막 assistant usage의 input + cache_read + cache_creation = 현재 컨텍스트 사용량
    acc.contextTokens = input + cacheRead + cacheWrite;

    const id = String(rec.message.id || rec.requestId || rec.uuid || '');
    if (id) {
      if (acc.seenIds.has(id)) return;
      if (acc.seenIds.size < 4000) acc.seenIds.add(id);
    }
    acc.input += input;
    acc.output += output;
    acc.cacheRead += cacheRead;
    acc.cacheWrite += cacheWrite;
  }
}

// Codex JSONL 한 줄을 누적기에 반영한다(codex-cli 0.174.0 실제 기록 스키마 기준).
// - turn_context: payload.model, payload.effort
// - event_msg(type=token_count): payload.info.{total_token_usage, last_token_usage, model_context_window}
// - event_msg(type=user_message) 또는 turn_context: 턴 수
function applyCodexLine(acc, text) {
  let rec;
  try { rec = JSON.parse(text); } catch { return; }
  if (!rec || typeof rec !== 'object') return;
  const payload = rec.payload ?? rec;
  recordTimestamp(acc, rec.timestamp ?? payload?.timestamp);
  if (acc.work) applyCodexWork(acc.work, rec, { cwd: acc.cwd });

  if (rec.type === 'turn_context' && payload) {
    if (typeof payload.model === 'string' && payload.model) {
      if (acc.model && acc.model !== payload.model) {
        pushModelSwitch(acc, acc.model, payload.model, Date.parse(rec.timestamp ?? payload.timestamp) || Date.now());
      }
      acc.model = payload.model;
      acc.modelAt = Date.parse(rec.timestamp ?? payload.timestamp) || null;
    }
    if (typeof payload.effort === 'string' && payload.effort) acc.effort = payload.effort;
    const tid = payload.turn_id;
    if (typeof tid === 'string' && tid) {
      if (!acc.seenIds.has('turn:' + tid)) {
        if (acc.seenIds.size < 4000) acc.seenIds.add('turn:' + tid);
        acc.turns++;
      }
    }
    return;
  }

  if (rec.type === 'event_msg' && payload?.type === 'user_message' && typeof payload.message === 'string' && payload.message.trim()) {
    if (!acc.seenIds.has('has-turn-context')) acc.turns++;
    return;
  }

  if (rec.type === 'event_msg' && payload?.type === 'token_count' && payload.info) {
    const info = payload.info;
    if (Number.isFinite(info.model_context_window) && info.model_context_window > 0) {
      acc.contextWindow = Math.floor(info.model_context_window);
    }
    const last = info.last_token_usage;
    if (last && typeof last === 'object') {
      const ctx = nonNeg(last.input_tokens);
      if (ctx > 0) acc.contextTokens = ctx;
    }
    const total = info.total_token_usage;
    if (total && typeof total === 'object') {
      acc.input = nonNeg(total.input_tokens);
      acc.output = nonNeg(total.output_tokens);
      acc.cacheRead = nonNeg(total.cached_input_tokens);
      acc.cacheWrite = nonNeg(total.cache_write_input_tokens);
    }
  }
}

function createSessionInfoReader({ claudeDir = undefined, codexHome = undefined, chunkSize = DEFAULT_CHUNK_SIZE } = {}) {
  const cache = new Map(); // file -> { size, mtimeMs, offset, acc }

  async function resolveFile({ provider, sessionId, not, cwd, startedAt }) {
    const hasExactId = typeof sessionId === 'string' && UUID_RE.test(sessionId);
    let file = null;
    if (provider === 'claude') {
      file = await findClaudeTranscript(cwd, hasExactId ? sessionId : null, claudeDir);
    } else if (provider === 'codex') {
      file = await findCodexTranscript(cwd, hasExactId ? sessionId : null, codexHome, undefined, not);
    } else {
      return null;
    }
    if (!file) return null;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) return null;

    const exactMatch = hasExactId && path.basename(file).includes(sessionId);
    const sessionGuess = !exactMatch;
    // 세션 ID를 몰라 최근 파일로 추정할 때는, 그 파일의 mtime이 패인 시작 시각보다 앞서면 쓰지 않는다.
    if (sessionGuess && Number.isFinite(startedAt) && stat.mtimeMs < startedAt) return null;

    // B4: Codex 기록 파일 이름은 'rollout-<시각>-<uuid>.jsonl'이라 앞에 맞춘 UUID_RE로는 ID를 못 뽑았다.
    // 그래서 셸에서 친 Codex는 세션 ID가 비어 복원 카드에 '대화 재개'가 없었다. 이름 끝의 UUID를 읽는다.
    const inferredId = exactMatch
      ? sessionId
      : (TRAILING_UUID_RE.exec(path.basename(file, '.jsonl'))?.[1] ?? null);
    return { file, stat, sessionId: inferredId, sessionGuess };
  }

  /** not: 이 번호의 기록은 고르지 않는다(복사해 온 원래 대화). */
  async function read({ provider = undefined, sessionId = null, not = null, cwd = '', startedAt = null } = {}) {
    if (provider !== 'claude' && provider !== 'codex') return null;
    const found = await resolveFile({ provider, sessionId, not, cwd, startedAt });
    if (!found) return null;
    const { file, stat, sessionId: resolvedId, sessionGuess } = found;

    let entry = cache.get(file);
    const unchanged = entry && entry.size === stat.size && entry.mtimeMs === stat.mtimeMs;
    if (!unchanged) {
      const grow = Boolean(entry && stat.size > entry.size);
      const startOffset = grow ? entry.offset : 0;
      const acc = grow ? entry.acc : emptyAccumulator();
      acc.cwd = cwd || '';
      const applyLine = provider === 'claude' ? applyClaudeLine : applyCodexLine;
      const { offset } = await readJsonlIncremental({
        file,
        startOffset,
        fileSize: stat.size,
        chunkSize,
        onLineBuf: lineBuf => {
          const line = lineBuf.toString('utf8').trim();
          if (line) applyLine(acc, line);
        }
      });
      entry = { size: stat.size, mtimeMs: stat.mtimeMs, offset, acc };
      cache.set(file, entry);
      if (cache.size > 64) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
      }
    }

    const acc = entry.acc;
    let contextWindow = acc.contextWindow ?? agents.contextWindowFor(provider, acc.model);
    if (acc.contextWindow == null && contextWindow && acc.contextTokens != null && acc.contextTokens > contextWindow) {
      // 기록에 창 크기가 없고 실제 사용 토큰이 표의 기본값(예: 200k)을 넘으면(1M 컨텍스트 등) 추측 대신 null로 두고 토큰 수만 표시한다.
      contextWindow = null;
    }
    return {
      provider,
      sessionId: resolvedId,
      sessionGuess,
      file,
      model: acc.model,
      modelAt: acc.modelAt ?? null,
      effort: acc.effort,
      contextTokens: acc.contextTokens,
      contextWindow: contextWindow ?? null,
      input: acc.input,
      output: acc.output,
      cacheRead: acc.cacheRead,
      cacheWrite: acc.cacheWrite,
      turns: acc.turns,
      startedAt: acc.startedAt ?? Math.round(stat.birthtimeMs || stat.mtimeMs),
      lastModelSwitch: acc.lastModelSwitch,
      modelSwitches: acc.modelSwitches.slice(),
      work: snapshotWork(acc.work),
      updatedAt: Math.round(stat.mtimeMs),
      source: 'transcript'
    };
  }

  function clear(file) {
    if (file) cache.delete(file);
    else cache.clear();
  }

  return { read, resolveFile, clear, cacheSize: () => cache.size };
}

module.exports = { createSessionInfoReader, applyClaudeLine, applyCodexLine, parseSetModel };
