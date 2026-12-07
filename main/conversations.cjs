// U3-C: 채팅 대화 영속 저장소(Conversation v1).
// userData\conversations\<id>.json에 대화 하나당 파일 하나로 원자 저장(tmp → rename)하며,
// 2MB 상한을 넘으면 오래된 턴의 도구 출력부터 '[잘림]'으로 줄이고 깨진 파일은 .broken으로 격리한다.
const fs = require('node:fs/promises');
const path = require('node:path');

const VERSION = 1;
const MAX_BYTES = 2 * 1024 * 1024;
const ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

function sanitizeTurn(turn) {
  if (!turn || typeof turn !== 'object') return null;
  const tools = Array.isArray(turn.tools)
    ? turn.tools.filter(t => t && typeof t === 'object').map(t => ({
      id: String(t.id ?? ''),
      name: String(t.name ?? 'tool'),
      input: String(t.input ?? ''),
      output: String(t.output ?? ''),
      isError: Boolean(t.isError),
      done: Boolean(t.done),
      startedAt: Number.isFinite(t.startedAt) ? t.startedAt : null,
      endedAt: Number.isFinite(t.endedAt) ? t.endedAt : null
    }))
    : [];
  return {
    id: String(turn.id ?? ''),
    userText: String(turn.userText ?? ''),
    attachments: Array.isArray(turn.attachments)
      ? turn.attachments.map(a => ({ name: String(a?.name ?? ''), path: String(a?.path ?? ''), kind: String(a?.kind ?? 'file') }))
      : [],
    at: Number.isFinite(turn.at) ? turn.at : (Number.isFinite(turn.startedAt) ? turn.startedAt : Date.now()),
    delivery: typeof turn.delivery === 'string' ? turn.delivery : null,
    checkpoint: turn.checkpoint?.ref ? { ref: String(turn.checkpoint.ref), at: turn.checkpoint.at ?? null } : null,
    assistantText: String(turn.assistantText ?? ''),
    tools,
    usage: turn.usage && typeof turn.usage === 'object' ? { ...turn.usage } : null,
    durationMs: Number.isFinite(turn.durationMs) ? turn.durationMs : 0,
    status: String(turn.status ?? 'done'),
    ...(turn.errorMessage ? { errorMessage: String(turn.errorMessage) } : {}),
    // U5-E 리드: 시스템 턴(노드 결과 보고, 모델에 보내지 않음)과 승인한 계획.
    ...(turn.role === 'system' ? {
      role: 'system',
      report: String(turn.report ?? '').slice(0, 4000),
      forwarded: Boolean(turn.forwarded),
      receiptRef: refOf(turn.receiptRef)
    } : {}),
    ...(turn.plan && typeof turn.plan === 'object' && RUN_ID_RE.test(String(turn.plan.runId ?? ''))
      ? { plan: { runId: String(turn.plan.runId), hash: String(turn.plan.hash ?? '').slice(0, 32) } } : {})
  };
}

const RUN_ID_RE = /^pipe-[\w-]{1,60}$/;
const NODE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
function refOf(ref) {
  if (!ref || typeof ref !== 'object' || !RUN_ID_RE.test(String(ref.runId ?? ''))) return null;
  return {
    runId: String(ref.runId),
    nodeId: NODE_ID_RE.test(String(ref.nodeId ?? '')) ? String(ref.nodeId) : null,
    attempt: Number.isInteger(ref.attempt) && ref.attempt >= 0 ? ref.attempt : 0
  };
}

function leadOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ids = list => (Array.isArray(list) ? [...new Set(list.map(String).filter(id => RUN_ID_RE.test(id)))].slice(-50) : []);
  return { autoFollowUp: raw.autoFollowUp === 'run-end' ? 'run-end' : 'off', runIds: ids(raw.runIds), autoSent: ids(raw.autoSent) };
}

function normalizeConversation(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('대화 내용이 올바르지 않습니다.');
  const id = String(raw.id ?? '').trim();
  if (!ID_RE.test(id)) throw new Error('잘못된 대화 ID입니다.');
  const now = Date.now();
  return {
    version: VERSION,
    id,
    title: String(raw.title ?? '').trim().slice(0, 160) || '새 대화',
    provider: ['claude', 'codex'].includes(raw.provider) ? raw.provider : 'claude',
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 64) : null,
    effort: typeof raw.effort === 'string' && raw.effort.trim() ? raw.effort.trim().slice(0, 32) : null,
    permission: typeof raw.permission === 'string' ? raw.permission.slice(0, 32) : 'default',
    cwd: typeof raw.cwd === 'string' ? raw.cwd.slice(0, 500) : '',
    worktree: Boolean(raw.worktree),
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId.slice(0, 80) : null,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
    ...(raw.lead ? { lead: leadOf(raw.lead) } : {}),
    turns: (Array.isArray(raw.turns) ? raw.turns : []).map(sanitizeTurn).filter(Boolean)
  };
}

// 2MB 초과 시 오래된 턴의 도구 출력부터 '[잘림]'으로 줄인다.
function fitWithinLimit(conv, maxBytes = MAX_BYTES) {
  let text = JSON.stringify(conv);
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;

  const copy = JSON.parse(text);
  // 1단계: 오래된 턴부터 tool.output → '[잘림]'
  for (const turn of copy.turns) {
    for (const tool of turn.tools) {
      if (tool.output && tool.output !== '[잘림]') {
        tool.output = '[잘림]';
      }
    }
    text = JSON.stringify(copy);
    if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  }
  // 2단계: 오래된 턴부터 tool.input → '[잘림]'
  for (const turn of copy.turns) {
    for (const tool of turn.tools) {
      if (tool.input && tool.input !== '[잘림]') {
        tool.input = '[잘림]';
      }
    }
    text = JSON.stringify(copy);
    if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  }
  // 3단계: 그래도 넘으면 오래된 턴의 assistantText를 축약
  for (const turn of copy.turns) {
    if (turn.assistantText && turn.assistantText.length > 500) {
      turn.assistantText = turn.assistantText.slice(0, 500) + '\n…[잘림]';
    }
    text = JSON.stringify(copy);
    if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  }
  return text;
}

function createConversationStore({ folder, maxBytes = MAX_BYTES } = {}) {
  const writing = new Map();
  let broken = [];

  const fileOf = id => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('잘못된 대화 ID입니다.');
    return path.join(folder, id + '.json');
  };

  async function save(raw) {
    const conv = normalizeConversation(raw);
    const file = fileOf(conv.id);
    const text = fitWithinLimit(conv, maxBytes);
    const prev = writing.get(file) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      await fs.mkdir(folder, { recursive: true });
      const tmp = file + '.' + process.pid + '.tmp';
      await fs.writeFile(tmp, text, 'utf8');
      await fs.rename(tmp, file);
    });
    writing.set(file, next);
    try { await next; } finally { if (writing.get(file) === next) writing.delete(file); }
    return { ok: true, id: conv.id, bytes: Buffer.byteLength(text, 'utf8') };
  }

  async function quarantine(file, name) {
    if (writing.has(file)) return;
    await fs.rename(file, file + '.broken').catch(() => {});
    if (!broken.includes(name)) broken.push(name);
  }

  async function load(id) {
    const file = fileOf(id);
    let raw;
    try { raw = await fs.readFile(file, 'utf8'); } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
    try {
      const data = JSON.parse(raw);
      if (data?.version === VERSION && data.id === id && Array.isArray(data.turns)) return data;
    } catch {}
    await quarantine(file, id + '.json');
    return null;
  }

  async function list() {
    const names = await fs.readdir(folder).catch(() => []);
    const out = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!ID_RE.test(id)) continue;
      const file = path.join(folder, name);
      let data = null;
      try { data = JSON.parse(await fs.readFile(file, 'utf8')); } catch {}
      if (data?.version === VERSION && data.id === id && Array.isArray(data.turns)) {
        out.push({
          id: data.id,
          title: data.title || '새 대화',
          provider: data.provider || 'claude',
          cwd: data.cwd || '',
          updatedAt: Number.isFinite(data.updatedAt) ? data.updatedAt : 0
        });
        continue;
      }
      await quarantine(file, name);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function remove(id) {
    await fs.rm(fileOf(id), { force: true });
    return true;
  }

  function problems() {
    const names = broken;
    broken = [];
    return names;
  }

  return { save, load, list, remove, problems };
}

module.exports = { createConversationStore, fitWithinLimit, normalizeConversation, VERSION, MAX_BYTES };
