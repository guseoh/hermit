// Phase 0B: Shared runtime contracts for execution identity, ordered events,
// idempotent commands, session display models, outcomes, and versioned state.
// Pure ESM with zero DOM/Node-only side effects so both renderer and service share one truth.

export const CONTRACT_SCHEMA_VERSION = 2;

export const EVENT_SOURCES = Object.freeze(['service', 'hook', 'osc', 'screen', 'process', 'ui']);
export const SOURCE_RANK = Object.freeze({
  service: 5,
  hook: 4,
  osc: 3,
  screen: 2,
  process: 1,
  ui: 0
});

export const SESSION_LIFECYCLES = Object.freeze(['starting', 'running', 'stopping', 'ended', 'failed', 'unknown']);
export const SESSION_ACTIVITIES = Object.freeze(['idle', 'working', 'waiting', 'verifying', 'unknown']);
export const SESSION_ATTENTIONS = Object.freeze(['none', 'input', 'approval', 'failure', 'done', 'disconnected', 'unknown']);
export const CONFIDENCE_LEVELS = Object.freeze(['authoritative', 'observed', 'inferred', 'unknown']);
export const COST_SOURCES = Object.freeze(['billed', 'api-estimated', 'reused-origin', 'unknown']);

const REDACTED_KEYS = new Set([
  'rawTerminal', 'terminalOutput', 'rawOutput', 'stdout', 'stderr',
  'env', 'environment', 'token', 'auth', 'authToken', 'secret', 'apiKey', 'password', 'cookie',
  'argv', 'fullArgs', 'commandArgs', 'prompt', 'rawPrompt', 'stdin'
]);

const SECRET_VALUE_RE = /(?:sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|Bearer\s+[A-Za-z0-9._-]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]+PRIVATE KEY-----)/g;

const ALLOWED_PAYLOAD_SCALARS = 240;

function cleanString(value, maxLen = ALLOWED_PAYLOAD_SCALARS) {
  if (typeof value !== 'string') return '';
  const stripped = value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(SECRET_VALUE_RE, '[redacted]')
    .trim();
  return stripped.length > maxLen ? stripped.slice(0, maxLen) : stripped;
}

// Deterministic FNV-1a 64-bit hex digest (no Node crypto dependency so browser & Node match).
export function stableHash(input) {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function normalizeExecutionIdentity(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Execution identity must be an object with projectKey, runId, attemptId, and generation.');
  }
  const projectKey = cleanString(String(raw.projectKey ?? ''), 260);
  const runId = cleanString(String(raw.runId ?? ''), 128);
  const nodeId = raw.nodeId == null || raw.nodeId === '' ? null : cleanString(String(raw.nodeId), 128);
  const attemptId = cleanString(String(raw.attemptId ?? ''), 128);
  const generation = cleanString(String(raw.generation ?? ''), 128);
  if (!projectKey || !runId || !attemptId || !generation) {
    throw new Error('Execution identity requires projectKey, runId, attemptId, and generation (terminalId alone is forbidden).');
  }
  return Object.freeze({ projectKey, runId, nodeId, attemptId, generation });
}

export function makeExecutionKey(raw) {
  const id = normalizeExecutionIdentity(raw);
  return [id.projectKey, id.runId, id.nodeId ?? '-', id.attemptId, id.generation].join('|');
}

export function sameExecution(a, b) {
  if (!a || !b) return false;
  try {
    return makeExecutionKey(a) === makeExecutionKey(b);
  } catch {
    return false;
  }
}

export function sanitizeSummaryPayload(payload, depth = 0) {
  if (payload == null) return {};
  if (typeof payload !== 'object') return { value: cleanString(String(payload)) };
  if (depth > 3) return {};
  const out = {};
  for (const [k, v] of Object.entries(payload)) {
    if (REDACTED_KEYS.has(k) || /(?:token|secret|password|apikey|auth|cookie|env|prompt|rawoutput|rawterminal)/i.test(k)) {
      continue;
    }
    if (v == null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
      out[k] = v;
    } else if (typeof v === 'string') {
      out[k] = cleanString(v);
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 20).map(item => (typeof item === 'string' ? cleanString(item, 120) : typeof item === 'number' || typeof item === 'boolean' ? item : null)).filter(x => x !== null);
    } else if (typeof v === 'object') {
      out[k] = sanitizeSummaryPayload(v, depth + 1);
    }
  }
  return out;
}

export function computeEventId({ execution, kind, revision, source, requestId = null, causeId = null }) {
  const execKey = makeExecutionKey(execution);
  return 'ev_' + stableHash(`${execKey}|${kind}|${revision}|${source}|${requestId ?? ''}|${causeId ?? ''}`);
}

export function normalizeEvent(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Event must be an object.');
  const execution = normalizeExecutionIdentity(raw.execution ?? raw);
  const kind = cleanString(String(raw.kind ?? ''), 64);
  if (!kind) throw new Error('Event kind is required.');
  const source = EVENT_SOURCES.includes(raw.source) ? raw.source : 'ui';
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  const occurredAt = typeof raw.occurredAt === 'number' && Number.isFinite(raw.occurredAt) ? raw.occurredAt : 0;
  const requestId = raw.requestId ? cleanString(String(raw.requestId), 128) : null;
  const causeId = raw.causeId ? cleanString(String(raw.causeId), 128) : null;
  const payload = sanitizeSummaryPayload(raw.payload);
  const eventId = raw.eventId
    ? cleanString(String(raw.eventId), 128)
    : computeEventId({ execution, kind, revision, source, requestId, causeId });
  return Object.freeze({
    eventId,
    kind,
    occurredAt,
    source,
    execution,
    revision,
    requestId,
    causeId,
    payload: Object.freeze(payload)
  });
}

export function canOverrideAuthoritative(existingSource, incomingSource) {
  const cur = SOURCE_RANK[existingSource] ?? 0;
  const next = SOURCE_RANK[incomingSource] ?? 0;
  // Renderer-side observations (osc/screen/process/ui) cannot overwrite authoritative service verdicts.
  if (existingSource === 'service' && incomingSource !== 'service') return false;
  return next >= cur;
}

export function createEventLedger({ projectKey, maxEvents = 5000 } = {}) {
  const seenIds = new Set();
  const revisionsByRun = new Map();
  const authoritativeByRun = new Map();
  const events = [];

  function ingest(raw) {
    const ev = normalizeEvent(raw);
    if (projectKey && ev.execution.projectKey !== projectKey) {
      return { ok: false, reason: 'project-mismatch', event: ev };
    }
    if (seenIds.has(ev.eventId)) {
      return { ok: false, reason: 'duplicate', event: ev };
    }
    const runKey = `${ev.execution.projectKey}|${ev.execution.runId}|${ev.execution.nodeId ?? '-'}`;
    const lastRev = revisionsByRun.get(runKey) ?? -1;
    if (ev.revision < lastRev) {
      return { ok: false, reason: 'out-of-order', expectedMinRevision: lastRev, event: ev };
    }
    const lastAuth = authoritativeByRun.get(runKey);
    if (lastAuth && ev.revision === lastRev && !canOverrideAuthoritative(lastAuth, ev.source)) {
      return { ok: false, reason: 'lower-authority', event: ev };
    }
    seenIds.add(ev.eventId);
    revisionsByRun.set(runKey, ev.revision);
    if (ev.source === 'service') authoritativeByRun.set(runKey, 'service');
    events.push(ev);
    if (events.length > maxEvents) events.shift();
    return { ok: true, event: ev };
  }

  return {
    ingest,
    list: () => events.slice(),
    revisionOf: (execution) => {
      const id = normalizeExecutionIdentity(execution);
      return revisionsByRun.get(`${id.projectKey}|${id.runId}|${id.nodeId ?? '-'}`) ?? -1;
    }
  };
}

export function normalizeCommand(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Command must be an object.');
  const commandId = cleanString(String(raw.commandId ?? ''), 128);
  const action = cleanString(String(raw.action ?? ''), 64);
  if (!commandId || !action) throw new Error('Command requires commandId and action.');
  const scope = raw.scope && typeof raw.scope === 'object' ? sanitizeSummaryPayload(raw.scope) : {};
  const expectedRevision = Number.isInteger(raw.expectedRevision) ? raw.expectedRevision : null;
  const generation = raw.generation ? cleanString(String(raw.generation), 128) : null;
  const requestId = raw.requestId ? cleanString(String(raw.requestId), 128) : null;
  return Object.freeze({ commandId, action, scope, expectedRevision, generation, requestId });
}

export function createCommandGate({ maxCache = 512 } = {}) {
  const results = new Map();

  function execute(rawCmd, context, handler) {
    const cmd = normalizeCommand(rawCmd);
    if (results.has(cmd.commandId)) {
      return { ...results.get(cmd.commandId), deduplicated: true };
    }
    if (cmd.expectedRevision !== null && typeof context?.revision === 'number' && cmd.expectedRevision !== context.revision) {
      return { ok: false, code: 'revision-conflict', latestRevision: context.revision };
    }
    if (cmd.generation && context?.generation && cmd.generation !== context.generation) {
      return { ok: false, code: 'stale-generation', currentGeneration: context.generation };
    }
    if (cmd.requestId && context?.requestId && cmd.requestId !== context.requestId) {
      return { ok: false, code: 'request-mismatch', currentRequestId: context.requestId };
    }
    const outcome = handler(cmd);
    results.set(cmd.commandId, outcome);
    if (results.size > maxCache) {
      const oldest = results.keys().next().value;
      results.delete(oldest);
    }
    return outcome;
  }

  return { execute, has: id => results.has(id) };
}

export function normalizeSessionDisplay(raw = {}) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const pick = (val, allowed, fallback = 'unknown') => (allowed.includes(val) ? val : fallback);
  return Object.freeze({
    lifecycle: pick(obj.lifecycle, SESSION_LIFECYCLES),
    activity: pick(obj.activity, SESSION_ACTIVITIES),
    attention: pick(obj.attention, SESSION_ATTENTIONS),
    confidence: pick(obj.confidence, CONFIDENCE_LEVELS),
    lastSignalAt: typeof obj.lastSignalAt === 'number' && Number.isFinite(obj.lastSignalAt) ? obj.lastSignalAt : null,
    displayTitle: typeof obj.displayTitle === 'string' && obj.displayTitle.trim() ? cleanString(obj.displayTitle, 140) : null,
    currentModel: obj.currentModel && typeof obj.currentModel === 'object'
      ? Object.freeze({
          id: obj.currentModel.id ? cleanString(String(obj.currentModel.id), 120) : null,
          effort: obj.currentModel.effort ? cleanString(String(obj.currentModel.effort), 40) : null,
          source: obj.currentModel.source ? cleanString(String(obj.currentModel.source), 40) : 'unknown'
        })
      : Object.freeze({ id: null, effort: null, source: 'unknown' }),
    nextModel: obj.nextModel && typeof obj.nextModel === 'object'
      ? Object.freeze({
          id: obj.nextModel.id ? cleanString(String(obj.nextModel.id), 120) : null,
          effort: obj.nextModel.effort ? cleanString(String(obj.nextModel.effort), 40) : null,
          applyMode: obj.nextModel.applyMode ? cleanString(String(obj.nextModel.applyMode), 40) : 'next-run'
        })
      : null
  });
}

export function normalizeOutcome(raw = {}) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return Object.freeze({
    baseSha: typeof obj.baseSha === 'string' && obj.baseSha ? cleanString(obj.baseSha, 64) : null,
    resultSha: typeof obj.resultSha === 'string' && obj.resultSha ? cleanString(obj.resultSha, 64) : null,
    artifactDigest: typeof obj.artifactDigest === 'string' && obj.artifactDigest ? cleanString(obj.artifactDigest, 128) : null,
    attempt: Number.isInteger(obj.attempt) && obj.attempt >= 1 ? obj.attempt : 1,
    verifyProfileFingerprint: typeof obj.verifyProfileFingerprint === 'string' && obj.verifyProfileFingerprint ? cleanString(obj.verifyProfileFingerprint, 128) : null,
    verifyVerdict: ['passed', 'failed', 'skipped', 'stale', 'unknown'].includes(obj.verifyVerdict) ? obj.verifyVerdict : 'unknown',
    originRunRef: obj.originRunRef && typeof obj.originRunRef === 'object'
      ? Object.freeze({
          runId: cleanString(String(obj.originRunRef.runId ?? ''), 128) || null,
          nodeId: obj.originRunRef.nodeId ? cleanString(String(obj.originRunRef.nodeId), 128) : null,
          attempt: Number.isInteger(obj.originRunRef.attempt) ? obj.originRunRef.attempt : null
        })
      : null,
    costSource: COST_SOURCES.includes(obj.costSource) ? obj.costSource : 'unknown'
  });
}

export function readVersionedState(doc) {
  if (!doc || typeof doc !== 'object') {
    return { version: CONTRACT_SCHEMA_VERSION, readOnly: false, migratedFrom: null, sessions: {}, runs: {} };
  }
  const version = Number.isInteger(doc.version) ? doc.version : 1;
  if (version > CONTRACT_SCHEMA_VERSION) {
    return {
      version,
      readOnly: true,
      unknownVersion: true,
      raw: doc
    };
  }
  const sessions = {};
  const rawSessions = doc.sessions && typeof doc.sessions === 'object' ? doc.sessions : {};
  for (const [key, val] of Object.entries(rawSessions)) {
    sessions[key] = normalizeSessionDisplay(val);
  }
  const runs = {};
  const rawRuns = doc.runs && typeof doc.runs === 'object' ? doc.runs : {};
  for (const [key, val] of Object.entries(rawRuns)) {
    runs[key] = {
      ...val,
      outcome: val?.outcome ? normalizeOutcome(val.outcome) : normalizeOutcome({})
    };
  }
  return {
    version: CONTRACT_SCHEMA_VERSION,
    readOnly: false,
    migratedFrom: version < CONTRACT_SCHEMA_VERSION ? version : null,
    sessions,
    runs
  };
}

export function serializeVersionedState(state) {
  if (state?.readOnly) {
    throw new Error('Cannot overwrite read-only state from a newer schema version.');
  }
  return JSON.stringify({
    version: CONTRACT_SCHEMA_VERSION,
    sessions: state?.sessions ?? {},
    runs: state?.runs ?? {}
  });
}
