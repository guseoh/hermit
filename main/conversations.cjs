// U3-C: 채팅 대화 영속 저장소(Conversation v1).
// userData\conversations\<id>.json에 대화 하나당 파일 하나로 원자 저장(tmp → rename)하며,
// 2MB 상한을 넘으면 오래된 턴의 도구 출력부터 '[잘림]'으로 줄이고 깨진 파일은 .broken으로 격리한다.
const fs = require('node:fs/promises');
const path = require('node:path');

const VERSION = 1;
const MAX_BYTES = 2 * 1024 * 1024;
const ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// 창을 다시 켜도 실행 탭이 같은 말을 하도록 남기는 칸(명세 6절 B-6). 있을 때만 적고, 모르는 모양은 버린다. 이전 판은 이 칸들을 읽지 않는다.
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const amount = value => (Number.isFinite(value) && value >= 0 ? value : null);
const listOf = (value, max, make) => (Array.isArray(value) ? value : []).slice(0, max).map(make).filter(Boolean);
const MARK_RE = /^[a-z]{1,16}$/;
function factOf(raw) {
  if (!isObject(raw) || !MARK_RE.test(raw.state) || !raw.text) return null;
  return { key: text(raw.key, 16), name: text(raw.name, 40), about: text(raw.about, 500), state: raw.state, text: text(raw.text, 200), detail: text(raw.detail, 1000) };
}
// 요청 하나의 기록. 모양은 renderer/core/talk-run.mjs의 runRecord가 정한다.
function runOf(raw) {
  if (!isObject(raw) || !isObject(raw.files)) return null;
  const report = factOf(raw.report), { files, todo, context } = raw;
  if (!report) return null;
  const items = listOf(todo?.items, 200, (item, i) => isObject(item) && MARK_RE.test(item.state) ? { key: 't' + i, text: text(item.text, 500), state: item.state, note: text(item.note, 40) } : null);
  return {
    over: raw.over === true,
    todo: items.length ? { done: items.filter(item => item.state === 'done').length, total: items.length, items } : null,
    files: { mayMiss: files.mayMiss === true, items: listOf(files.items, 500, file => isObject(file) && file.path ? { key: text(file.key, 500), path: text(file.path, 500), name: text(file.name, 260), verb: text(file.verb, 16),
      times: amount(file.times) ?? 1, added: amount(file.added), removed: amount(file.removed) } : null) },
    report, tests: factOf(raw.tests),
    context: isObject(context) && MARK_RE.test(context.level) ? { percent: amount(context.percent), level: context.level, text: text(context.text, 80) } : null
  };
}
// Hermit이 돌린 검사의 기록(renderer/core/check-report.mjs의 verificationRecord). 그때의 코드를 가리키는 값까지 남겨야 지금도 맞는지 다시 볼 수 있다.
const RESULTS = ['통과', '실패', '판정 불가'];
const CHECK_TEXT = { reason: 40, profile: 80, command: 500, runId: 64, worktree: 500, head: 64, headAfter: 64, branch: 260, tree: 64, treeAfter: 64, profileVersion: 64 };
function verificationOf(raw) {
  if (!isObject(raw) || !RESULTS.includes(raw.result)) return null;
  const out = { result: raw.result, output: text(raw.output, Infinity).slice(-20000), changed: raw.changed === true };
  for (const [name, max] of Object.entries(CHECK_TEXT)) if (typeof raw[name] === 'string' || raw[name] === null) out[name] = raw[name] === null ? null : raw[name].slice(0, max);
  for (const name of ['exitCode', 'duration', 'at', 'startedAt', 'endedAt']) if (Number.isFinite(raw[name]) || raw[name] === null) out[name] = raw[name];
  const countsOf = counts => isObject(counts) ? Object.fromEntries(['total', 'failed', 'skipped', 'ran'].map(name => [name, amount(counts[name]) ?? 0])) : null;
  if (raw.counts !== undefined) out.counts = countsOf(raw.counts);
  // 통과 옆의 "확인할 것"과 견줄 지난 통과(renderer/core/test-integrity.mjs)
  if (Array.isArray(raw.concerns)) out.concerns = raw.concerns.filter(isObject).slice(0, 20).map(item => ({ kind: text(item.kind, 20), file: text(item.file, 500), text: text(item.text, 200) }));
  for (const name of ['comparedTo', 'concernsNote']) if (typeof raw[name] === 'string') out[name] = raw[name].slice(0, 80);
  if (isObject(raw.passes)) out.passes = Object.fromEntries(Object.entries(raw.passes).filter(([, pass]) => isObject(pass)).slice(-20).map(([name, pass]) => [name.slice(0, 80),
    { profileVersion: text(pass.profileVersion, 64), counts: countsOf(pass.counts), head: text(pass.head, 64) || null, tree: text(pass.tree, 64) || null, at: amount(pass.at) ?? 0 }]));
  return out;
}

// 갈라서 견주는 대화의 묶음과 기준 커밋. 하나라도 틀리면 견줄 수 없으므로 통째로 버린다.
function compareOf(raw) {
  if (!isObject(raw) || !UUID_RE.test(raw.group) || !/^[a-f0-9]{40,64}$/.test(raw.base)) return null;
  if (![raw.path, raw.root].every(folder => typeof folder === 'string' && folder.length <= 500 && path.isAbsolute(folder))) return null;
  return { group: raw.group, base: raw.base, path: raw.path, root: raw.root, ...(typeof raw.branch === 'string' && raw.branch ? { branch: raw.branch.slice(0, 200) } : {}) };
}

function sanitizeTurn(turn) {
  if (!turn || typeof turn !== 'object') return null;
  const run = runOf(turn.run);
  const tools = Array.isArray(turn.tools)
    ? turn.tools.filter(t => t && typeof t === 'object').map(t => {
      const parentId = typeof t.parentId === 'string' && t.parentId.trim() ? t.parentId.trim().slice(0, 128) : null;
      return {
        id: String(t.id ?? ''),
        name: String(t.name ?? 'tool'),
        input: String(t.input ?? ''),
        output: String(t.output ?? ''),
        isError: Boolean(t.isError),
        done: Boolean(t.done),
        startedAt: Number.isFinite(t.startedAt) ? t.startedAt : null,
        endedAt: Number.isFinite(t.endedAt) ? t.endedAt : null,
        ...(parentId ? { parentId } : {})
      };
    })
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
    ...(Number.isFinite(turn.firstMs) ? { firstMs: turn.firstMs } : {}), // 첫 글이나 첫 도구가 오기까지. 모르면 적지 않는다
    ...(answerIdOf(turn.answerId) ? { answerId: turn.answerId } : {}), // CLI가 답에 붙인 번호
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
      ? { plan: { runId: String(turn.plan.runId), hash: String(turn.plan.hash ?? '').slice(0, 32) } } : {}),
    ...(run ? { run } : {})
  };
}

const answerIdOf = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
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
  return { autoFollowUp: raw.autoFollowUp === 'run-end' ? 'run-end' : 'off', cliControl: raw.cliControl === true, runIds: ids(raw.runIds), autoSent: ids(raw.autoSent) };
}

const PROVIDER_RE = /^[a-z][a-z0-9-]{0,47}$/; // main/provider-store.cjs의 이름 규칙과 같다
const SESSION_RE = /^[\w.:-]{1,200}$/; // 대화 번호. 모양은 에이전트마다 다르다
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
function issueOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const repoRaw = typeof raw.repo === 'string' ? raw.repo.trim() : (typeof raw.repository === 'string' ? raw.repository.trim() : '');
  if (!REPO_RE.test(repoRaw) || repoRaw.split('/').some(part => part === '.' || part === '..')) return null;
  const repo = repoRaw.toLowerCase();
  const number = raw.number;
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (url.toLowerCase() !== `https://github.com/${repo}/issues/${number}`) return null;
  if (typeof raw.fetchedAt !== 'number' || !Number.isFinite(raw.fetchedAt)) return null;
  return { repo, number, url, fetchedAt: raw.fetchedAt };
}

function normalizeConversation(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('대화 내용이 올바르지 않습니다.');
  const id = String(raw.id ?? '').trim();
  if (!ID_RE.test(id)) throw new Error('잘못된 대화 ID입니다.');
  const now = Date.now();
  const issue = issueOf(raw.issue), verification = verificationOf(raw.verification);
  return {
    version: VERSION,
    id,
    title: String(raw.title ?? '').trim().slice(0, 160) || '새 대화',
    provider: PROVIDER_RE.test(raw.provider) ? raw.provider : 'claude', // 등록한 외부 공급자의 이름도 그대로 남긴다. 바꾸면 다시 열 때 다른 에이전트로 이어진다
    ...(raw.tui === true ? { tui: true } : {}),
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 64) : null,
    effort: typeof raw.effort === 'string' && raw.effort.trim() ? raw.effort.trim().slice(0, 32) : null,
    permission: typeof raw.permission === 'string' ? raw.permission.slice(0, 32) : 'default',
    cwd: typeof raw.cwd === 'string' ? raw.cwd.slice(0, 500) : '',
    worktree: Boolean(raw.worktree),
    ...(typeof raw.worktreeRoot === 'string' && raw.worktreeRoot ? { worktreeRoot: raw.worktreeRoot.slice(0, 500) } : {}), // 이 worktree를 만든 원래 폴더
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId && raw.sessionId.length <= 200 ? raw.sessionId : null,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
    ...(raw.lead ? { lead: leadOf(raw.lead) } : {}),
    ...(issue ? { issue } : {}),
    ...(typeof raw.forkedFrom === 'string' && SESSION_RE.test(raw.forkedFrom) ? { forkedFrom: raw.forkedFrom } : {}), // 복사해 온 원래 대화의 번호. sessionId가 없으면 아직 복사하지 못한 것이다
    ...(typeof raw.forkedFrom === 'string' && SESSION_RE.test(raw.forkedFrom) && answerIdOf(raw.forkedAt) ? { forkedAt: raw.forkedAt } : {}), // 그 대화의 이 답까지만
    ...(verification ? { verification } : {}),
    ...(compareOf(raw.compare) ? { compare: compareOf(raw.compare) } : {}),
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

// Windows는 다른 곳(대화 불러오기·목록)이 파일을 읽는 동안 그 위로 rename하면 EPERM·EBUSY를 낸다.
// 잠깐 기다렸다 다시 하고, 끝내 안 되면 임시 파일을 지우고 던진다(전에는 저장이 조용히 사라졌다).
async function renameWithRetry(from, to, { tries = 8, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.rename(from, to); return; }
    catch (error) {
      if (attempt >= tries || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) {
        await fs.rm(from, { force: true }).catch(() => {});
        throw error;
      }
      await wait(15 * (attempt + 1));
    }
  }
}

function createConversationStore({ folder = '', maxBytes = MAX_BYTES } = {}) {
  // 파일마다 읽기·쓰기를 한 줄로 세운다(같은 프로세스 안의 읽기가 rename을 막지 않게). writes: 대기 중인 저장 수.
  const lanes = new Map();
  const writes = new Map();
  let broken = [];
  function lane(file, work) {
    const next = (lanes.get(file) ?? Promise.resolve()).catch(() => {}).then(work);
    lanes.set(file, next);
    next.catch(() => {}).finally(() => { if (lanes.get(file) === next) lanes.delete(file); });
    return next;
  }

  const fileOf = id => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('잘못된 대화 ID입니다.');
    return path.join(folder, id + '.json');
  };

  async function save(raw) {
    const conv = normalizeConversation(raw);
    const file = fileOf(conv.id);
    const text = fitWithinLimit(conv, maxBytes);
    writes.set(file, (writes.get(file) ?? 0) + 1);
    try {
      await lane(file, async () => {
        await fs.mkdir(folder, { recursive: true });
        const tmp = file + '.' + process.pid + '.tmp';
        await fs.writeFile(tmp, text, 'utf8');
        await renameWithRetry(tmp, file);
      });
    } finally {
      const left = (writes.get(file) ?? 1) - 1;
      if (left > 0) writes.set(file, left); else writes.delete(file);
    }
    return { ok: true, id: conv.id, bytes: Buffer.byteLength(text, 'utf8') };
  }

  async function quarantine(file, name) {
    if (writes.has(file)) return;
    await lane(file, () => fs.rename(file, file + '.broken')).catch(() => {});
    if (!broken.includes(name)) broken.push(name);
  }

  async function load(id) {
    const file = fileOf(id);
    let raw;
    try { raw = await lane(file, () => fs.readFile(file, 'utf8')); } catch (err) {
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
      try { data = JSON.parse(await lane(file, () => fs.readFile(file, 'utf8'))); } catch {}
      if (data?.version === VERSION && data.id === id && Array.isArray(data.turns)) {
        const issue = issueOf(data.issue);
        out.push({
          id: data.id,
          title: data.title || '새 대화',
          provider: data.provider || 'claude',
          ...(data.tui === true ? { tui: true } : {}),
          cwd: data.cwd || '',
          updatedAt: Number.isFinite(data.updatedAt) ? data.updatedAt : 0,
          ...(issue ? { issue } : {})
        });
        continue;
      }
      await quarantine(file, name);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function remove(id) {
    const file = fileOf(id);
    await lane(file, () => fs.rm(file, { force: true }));
    return true;
  }

  function problems() {
    const names = broken;
    broken = [];
    return names;
  }

  return { save, load, list, remove, problems };
}

module.exports = { renameWithRetry, createConversationStore, fitWithinLimit, normalizeConversation, VERSION, MAX_BYTES };
