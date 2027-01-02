// U5: DAG 실행의 순수 로직.
// 계획 검증(validatePlan) → 실행 만들기(createDagRun) → 시작할 노드 고르기(nextRunnable) → 이벤트로 상태 바꾸기(applyNodeEvent).
// 실제 실행(worktree·merge·터미널)은 오케스트레이터와 main/dag-git.cjs가 하고, 여기는 결정만 한다.
// DOM 없이 node --test로 검증한다.
import efforts from './efforts.cjs';
import modelId from './model-id.cjs';
import { validGlob, scopesOverlap } from './scope-glob.mjs';
import { attemptId } from './ids.mjs';
import { normalizeGoals } from './goal-verification.mjs';

export const NODE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const DAG_PROVIDERS = Object.freeze(['claude', 'codex', 'agy']);
export const MAX_NODES = 12;
export const MAX_PARALLEL = 4;
export const DEFAULT_PARALLEL = 2;
// pending: 의존 대기 · ready: 시작 가능 · running: 준비·에이전트 작업 중 · verifying: 끝 검사·검증 중
// done · failed · blocked(blockedReason) · skipped(사용자가 건너뜀, 의존 노드는 이 노드 없이 진행)
export const NODE_STATUSES = Object.freeze(['pending', 'ready', 'running', 'verifying', 'done', 'failed', 'blocked', 'skipped']);
export const BLOCKED_REASONS = Object.freeze(['conflict', 'uncommitted', 'scope', 'provider-unavailable', 'gate']);
const ACTIVE = new Set(['running', 'verifying']);
const SETTLED = new Set(['done', 'skipped']);

// 대기 중인 단계에서 실제로 실패하거나 차단된 선행 단계까지만 거슬러 올라간다.
export function blockingSteps(nodes, id) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const seen = new Set(), result = [];
  function visit(key) {
    const n = byId.get(key);
    if (!n || seen.has(key) || SETTLED.has(n.status)) return;
    seen.add(key);
    if (n.status === 'failed' || n.status === 'blocked') result.push(n);
    else if (n.status === 'pending') for (const dep of n.dependsOn ?? []) visit(dep);
  }
  if (byId.get(id)?.status === 'pending') visit(id);
  return result;
}

const str = (value, max) => String(value ?? '').trim().slice(0, max);

// 계획의 노드 하나를 계약 칸으로 맞춘다(검사는 validatePlan이 한다).
export function normalizeNode(raw = {}) {
  const node = raw && typeof raw === 'object' ? raw : {};
  const write = Array.isArray(node.scope?.write) ? node.scope.write : [];
  const profile = node.verify && typeof node.verify === 'object' ? str(node.verify.profile, 80) : '';
  return {
    id: typeof node.id === 'string' ? node.id.trim() : '',
    title: str(node.title, 60) || (typeof node.id === 'string' ? node.id.trim().slice(0, 60) : ''),
    role: str(node.role, 40) || 'implement',
    provider: typeof node.provider === 'string' && node.provider.trim() ? node.provider.trim().toLowerCase() : null,
    model: typeof node.model === 'string' && node.model.trim() ? node.model.trim() : null,
    effort: typeof node.effort === 'string' && node.effort.trim() ? node.effort.trim() : null,
    instruction: str(node.instruction, 4000),
    scope: { write: write.map(glob => String(glob ?? '').trim()).slice(0, 21) },
    dependsOn: [...new Set((Array.isArray(node.dependsOn) ? node.dependsOn : []).map(id => String(id ?? '').trim()))],
    verify: node.verify?.required === true ? { profile, required: true } : profile ? { profile } : null,
    gate: node.gate === true,
    // 계획 카드에서 사용자가 고른 담당(U6 정책보다 먼저, 대체하지 않음). 리드가 낸 값은 카드가 지운다(D17).
    pinned: node.pinned === true,
    // U6-D: 리드 CLI가 `hermit spawn -Parent`로 더한 임시 노드. 쓰기 범위 제한·계약 없음(경고만).
    ...(node.kind === 'cli' ? { kind: 'cli' } : {})
  };
}

// 위상 정렬(Kahn). 계획 순서를 지킨다. 순환이면 cycle에 남은 id.
function topoOrder(nodes) {
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const indegree = new Map(nodes.map(node => [node.id, node.dependsOn.filter(dep => index.has(dep)).length]));
  const order = [];
  const done = new Set();
  while (order.length < nodes.length) {
    const next = nodes.find(node => !done.has(node.id) && indegree.get(node.id) === 0);
    if (!next) break;
    order.push(next.id);
    done.add(next.id);
    for (const node of nodes) if (node.dependsOn.includes(next.id)) indegree.set(node.id, indegree.get(node.id) - 1);
  }
  return { order, cycle: nodes.filter(node => !done.has(node.id)).map(node => node.id) };
}

// id → 그 노드가 (간접으로라도) 기대는 노드 id 집합.
function ancestorsOf(nodes) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const memo = new Map();
  const visit = (id, trail = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    const out = new Set();
    if (trail.has(id)) return out;
    trail.add(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!byId.has(dep)) continue;
      out.add(dep);
      for (const up of visit(dep, trail)) out.add(up);
    }
    trail.delete(id);
    memo.set(id, out);
    return out;
  };
  return new Map(nodes.map(node => [node.id, visit(node.id)]));
}

// ctx: { providers?: 쓸 수 있는 CLI(없으면 셋 다), capabilities?: { [provider]: caps }, profiles?: 실행 프로필 이름(없으면 검사 안 함) }
// 반환: { ok, errors: [{ nodeId?, text }], warnings: [...], nodes, order, levels: [[id]], exclusive: [[a, b]] }
export function validatePlan(plan, ctx = {}) {
  const errors = [];
  const warnings = [];
  const rawNodes = Array.isArray(plan?.nodes) ? plan.nodes : [];
  const nodes = rawNodes.map(normalizeNode);
  const providers = Array.isArray(ctx.providers) ? ctx.providers : DAG_PROVIDERS;
  const fail = (text, nodeId) => errors.push(nodeId ? { nodeId, text } : { text });
  const warn = (text, nodeId) => warnings.push(nodeId ? { nodeId, text } : { text });

  if (!nodes.length) fail('노드가 없습니다.');
  if (nodes.length > MAX_NODES) fail(`노드는 ${MAX_NODES}개까지입니다(${nodes.length}개).`);
  const seen = new Set();
  for (const node of nodes) {
    const id = node.id || '(id 없음)';
    if (!NODE_ID_RE.test(node.id)) fail(`id '${id.slice(0, 40)}'는 소문자·숫자·하이픈 40자 이내여야 합니다.`, node.id || undefined);
    else if (seen.has(node.id)) fail(`id '${node.id}'가 겹칩니다.`, node.id);
    seen.add(node.id);
    if (!node.instruction) fail('지시(instruction)가 없습니다.', node.id);
    if (node.provider && !DAG_PROVIDERS.includes(node.provider)) fail(`알 수 없는 CLI '${node.provider.slice(0, 20)}'입니다.`, node.id);
    else if (node.provider && !providers.includes(node.provider)) fail(`${node.provider}를 쓸 수 없습니다(설치·로그인 확인).`, node.id);
    if (node.model && !modelId.isModelId(node.provider, node.model)) fail('모델 이름 형식이 올바르지 않습니다.', node.id);
    if (node.effort) {
      const allowed = node.provider && Array.isArray(ctx.capabilities?.[node.provider]?.effort?.values) && ctx.capabilities[node.provider].effort.values.length
        ? ctx.capabilities[node.provider].effort.values
        : efforts.effortLevels(node.provider);
      if (!allowed.includes(node.effort)) fail(`추론 수준 '${node.effort.slice(0, 20)}'는 쓸 수 없습니다.`, node.id);
    }
    if (node.scope.write.length > 20) fail('쓰기 범위는 20개까지입니다.', node.id);
    const badGlob = node.scope.write.find(glob => !validGlob(glob));
    if (badGlob !== undefined) fail(`쓰기 범위 '${String(badGlob).slice(0, 60)}'는 저장소 기준 상대 경로여야 합니다.`, node.id);
    if (!node.scope.write.length) warn('쓰기 범위가 없습니다(제한 없음).', node.id);
    for (const dep of node.dependsOn) {
      if (dep === node.id) fail('자기 자신에 의존할 수 없습니다.', node.id);
      else if (!nodes.some(other => other.id === dep)) fail(`의존 노드 '${dep.slice(0, 40)}'가 없습니다.`, node.id);
    }
    if (node.verify?.required && !node.verify.profile) fail('필수 검증 프로필 이름이 없습니다.', node.id);
    if (node.verify && Array.isArray(ctx.profiles) && !ctx.profiles.includes(node.verify.profile)) {
      if (node.verify.required) fail('필수 검증 프로필을 찾을 수 없습니다: ' + node.verify.profile, node.id);
      else warn(`실행 프로필 '${node.verify.profile}'가 이 폴더에 없어 검증 없이 진행합니다.`, node.id);
    }
  }

  const { order, cycle } = topoOrder(nodes);
  if (cycle.length) fail('의존 관계에 순환이 있습니다: ' + cycle.join(', '));

  // 단(level): 의존 노드 중 가장 깊은 단 + 1.
  const levels = [];
  const depth = new Map();
  for (const id of order) {
    const node = nodes.find(item => item.id === id);
    const level = node.dependsOn.reduce((max, dep) => Math.max(max, (depth.get(dep) ?? -1) + 1), 0);
    depth.set(id, level);
    (levels[level] ??= []).push(id);
  }

  // 의존 경로가 없는 두 노드의 쓰기 범위가 겹치면 동시에 돌리지 않는다.
  const exclusive = [];
  if (!cycle.length) {
    const ancestors = ancestorsOf(nodes);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        if (ancestors.get(a.id)?.has(b.id) || ancestors.get(b.id)?.has(a.id)) continue;
        if (!scopesOverlap(a.scope.write, b.scope.write)) continue;
        exclusive.push([a.id, b.id]);
        warn(`'${a.id}'와 '${b.id}'의 쓰기 범위가 겹쳐 동시에 돌리지 않습니다.`);
      }
    }
  }
  // Phase 8C: 목표 조건 정규화 및 허용 종류 검증(임의 셸 문자열 거부).
  const goalCheck = normalizeGoals(plan?.goals);
  for (const err of goalCheck.errors) fail(err);
  if (Array.isArray(ctx.profiles)) {
    for (const g of goalCheck.goals) {
      if (g.type === 'profilePassed' && g.required && !ctx.profiles.includes(g.profile)) {
        fail(`필수 목표 프로필 '${g.profile}'이 등록되어 있지 않습니다.`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, nodes, order, levels, exclusive, goals: goalCheck.goals };
}

// 승인한 계획으로 실행을 만든다. 검증에 실패한 계획이면 던진다.
export function createDagRun({ plan, hash = '', cwd = '', baseSha = '', baseBranch = '', parentConversationId = null, maxParallel, autoAdvance = true, integrate = true, ctx = {}, now = Date.now(), rand = Math.random } = {}) {
  const checked = validatePlan(plan, ctx);
  if (!checked.ok) throw new Error('계획이 올바르지 않습니다: ' + checked.errors.map(e => e.text).join(' '));
  const wanted = Number.isInteger(maxParallel) ? maxParallel : (Number.isInteger(plan?.maxParallel) ? plan.maxParallel : DEFAULT_PARALLEL);
  const id = 'pipe-' + now + '-' + rand().toString(36).slice(2, 7).padEnd(5, '0');
  return {
    version: 3,
    kind: 'dag',
    id,
    goal: str(plan.goal, 2000),
    cwd: String(cwd ?? '').trim(),
    baseSha: String(baseSha ?? ''),
    baseBranch: String(baseBranch ?? ''),
    parentConversationId: typeof parentConversationId === 'string' && parentConversationId ? parentConversationId : null,
    planHash: String(hash ?? ''),
    maxParallel: Math.max(1, Math.min(MAX_PARALLEL, wanted)),
    autoAdvance: autoAdvance !== false,
    integrate: integrate !== false,
    order: checked.order,
    levels: checked.levels,
    exclusive: checked.exclusive,
    ...(checked.goals?.length ? { goals: checked.goals } : {}),
    status: 'running',
    integration: null,
    owner: 'hermit',
    createdAt: now,
    updatedAt: now,
    events: [],
    nodes: checked.nodes.map(node => ({
      ...node,
      ...freshRunFields()
    }))
  };
}

function freshRunFields() {
  return {
    status: 'pending',
    blockedReason: null,
    gateApproved: false,
    acceptScope: false,
    attempt: 0,
    taskId: null,
    branch: '',
    worktreePath: '',
    startSha: '',
    headSha: '',
    changed: [],
    diffstat: null,
    conflictFiles: [],
    scopeViolations: [],
    assignment: null,
    error: '',
    summaryLine: ''
  };
}

// U6-D: 리드 CLI의 임시 노드(kind 'cli')를 실행에 더한다. 의존 없이 바로 시작 후보가 되고,
// 범위 제한이 없으니 다른 노드와 함께 돌지 않게 모든 노드와 배타로 둔다. 통합을 시작했거나 끝난 실행에는 더하지 않는다.
export function addCliNode(run, { provider, title = '', instruction = '' } = {}) {
  if (!run || run.kind !== 'dag') return { ok: false, error: 'not-dag' };
  if (['aborted', 'completed', 'failed', 'integrating'].includes(run.status) || run.integration) return { ok: false, error: 'run-finished' };
  if (run.nodes.length >= MAX_NODES) return { ok: false, error: 'too-many-nodes' };
  const who = String(provider ?? '').trim().toLowerCase();
  if (!DAG_PROVIDERS.includes(who)) return { ok: false, error: 'invalid-provider' };
  const text = str(instruction, 4000);
  if (!text) return { ok: false, error: 'empty-instruction' };
  let n = 1;
  while (run.nodes.some(node => node.id === 'cli-' + n)) n++;
  const id = 'cli-' + n;
  const node = { ...normalizeNode({ id, title: str(title, 60) || '리드 CLI ' + n, role: 'implement', provider: who, instruction: text, kind: 'cli', pinned: true }), ...freshRunFields() };
  run.exclusive = [...(run.exclusive ?? []), ...run.nodes.map(other => [other.id, id])];
  run.nodes.push(node);
  run.order = [...(run.order ?? []), id];
  run.levels = [...(run.levels ?? []), [id]];
  run.status = deriveRunStatus(run);
  return { ok: true, node, actions: ['schedule'] };
}

const nodeOf = (run, id) => run?.nodes?.find(node => node.id === id) ?? null;

// 노드 상태로 실행 상태를 정한다. 통합 이후(integrating 뒤 completed 등)는 호출하는 쪽이 정한다.
export function deriveRunStatus(run) {
  if (['aborted', 'completed', 'failed'].includes(run.status)) return run.status;
  const nodes = run.nodes ?? [];
  if (nodes.some(node => ACTIVE.has(node.status))) return 'running';
  if (nodes.length && nodes.every(node => SETTLED.has(node.status))) return run.integrate === false ? 'completed' : 'integrating';
  if (nodes.some(node => node.status === 'ready')) return 'running';
  if (nodes.some(node => node.status === 'blocked' || node.status === 'failed')) return 'blocked';
  return 'running';
}

// 시작할 노드를 고른다. pending→ready, gate가 걸린 ready→blocked(gate)로 바꾸고, 시작할 id 목록을 돌려준다.
// 의존 노드가 done·skipped여야 ready가 된다. 실행 중인 노드와 쓰기 범위가 겹치는 노드, maxParallel을 넘는 노드는 미룬다.
export function nextRunnable(run) {
  if (!run || run.kind !== 'dag' || ['aborted', 'completed', 'failed'].includes(run.status)) return [];
  const nowTs = Date.now();
  for (const node of run.nodes) {
    if (node.status !== 'pending') continue;
    if (node.dependsOn.every(dep => SETTLED.has(nodeOf(run, dep)?.status))) {
      node.status = 'ready';
      node.readyAt = nowTs;
    }
  }
  // gate: 노드에 gate가 있거나, 자동 진행을 끈 실행의 의존 노드(계획 승인이 곧 첫 노드들의 승인이다).
  for (const node of run.nodes) {
    const gated = node.gate || (!run.autoAdvance && node.dependsOn.length > 0);
    if (node.status === 'ready' && gated && !node.gateApproved) {
      node.status = 'blocked';
      node.blockedReason = 'gate';
      node.gateBlockedAt = nowTs;
    }
  }
  if (run.paused) { run.status = deriveRunStatus(run); return []; } // 사용자가 새 단계 시작을 멈췄다. 도는 단계는 끝까지 간다
  const active = run.nodes.filter(node => ACTIVE.has(node.status)).map(node => node.id);
  const start = [];
  const clashes = id => (run.exclusive ?? []).some(([a, b]) => (a === id && [...active, ...start].includes(b)) || (b === id && [...active, ...start].includes(a)));
  for (const id of run.order ?? run.nodes.map(node => node.id)) {
    if (active.length + start.length >= run.maxParallel) break;
    const node = nodeOf(run, id);
    if (node?.status !== 'ready' || clashes(id)) continue;
    start.push(id);
  }
  run.status = deriveRunStatus(run);
  return start;
}

const resetRunFields = node => {
  node.blockedReason = null;
  node.error = '';
  node.startSha = '';
  node.headSha = '';
  node.branch = '';
  node.worktreePath = '';
  node.taskId = null;
  node.changed = [];
  node.diffstat = null;
  node.conflictFiles = [];
  node.scopeViolations = [];
  node.acceptScope = false;
  node.verifyResult = null;
  node.summaryLine = '';
};

// 이벤트로 노드 상태를 바꾼다. 반환: { ok, ignored?, attempt?, actions: [...] }
// actions: 'prepare:<id>'(worktree 준비) · 'launch:<id>'(에이전트 시작) · 'check:<id>'(끝 검사) · 'verify:<id>'
//          · 'report:<id>'(리드·Receipt 보고) · 'schedule'(nextRunnable 다시)
export function applyNodeEvent(run, event = {}) {
  const node = nodeOf(run, event.nodeId);
  if (!node || run.kind !== 'dag' || run.status === 'aborted' ||
      (event.attempt != null && event.attempt !== node.attempt)) return { ok: false, ignored: true, actions: [] };
  const finishRun = actions => {
    const entry=node.history?.at(-1);
    if (entry && entry.attempt===node.attempt && !entry.endedAt) {
      entry.status=node.status;
      if (['done','failed','skipped'].includes(node.status)) {
        entry.endedAt=event.at ?? Date.now();
        entry.result=event.type==='aborted'?'aborted':node.status;
        entry.headSha=node.headSha ?? null;
      }
    }
    run.status = deriveRunStatus(run); run.updatedAt = event.at ?? Date.now(); return { ok: true, attempt: node.attempt, actions }; };

  // 구형 조작에는 시도 번호가 없을 수 있다.
  switch (event.type) {
    case 'start': {
      if (node.status !== 'ready') return { ok: false, ignored: true, actions: [] };
      if (!node.dependsOn.every(id=>SETTLED.has(nodeOf(run,id)?.status))) return { ok:false, ignored:true, actions:[] };
      node.attempt += 1;
      resetRunFields(node);
      node.attemptId = attemptId(run.id, node.id, node.attempt);
      node.inputAttempts = Object.fromEntries(node.dependsOn.map(id=>[id,nodeOf(run,id).attempt]));
      const startedAt = event.at ?? Date.now();
      const readyAt = Number.isFinite(node.readyAt) ? node.readyAt : startedAt;
      const slotWaitMs = Math.max(0, startedAt - readyAt);
      const gateWaitMs = Number.isFinite(node.gateWaitMs) ? node.gateWaitMs : 0;
      node.history = [...(node.history ?? []), {
        attempt: node.attempt,
        attemptId: node.attemptId,
        inputAttempts: { ...node.inputAttempts },
        readyAt,
        startedAt,
        slotWaitMs,
        gateWaitMs
      }].slice(-32);
      node.gateWaitMs = 0;
      node.status = 'running';
      return finishRun(['prepare:' + node.id]);
    }
    case 'approve-gate': {
      if ((event.attemptId && event.attemptId !== attemptId(run.id, node.id, node.attempt + 1)) || node.blockedReason !== 'gate') return { ok: false, ignored: true, actions: [] };
      const nowAt = event.at ?? Date.now();
      if (Number.isFinite(node.gateBlockedAt)) {
        node.gateWaitMs = (node.gateWaitMs || 0) + Math.max(0, nowAt - node.gateBlockedAt);
        node.gateBlockedAt = null;
      }
      node.gateApproved = true;
      node.status = 'ready';
      node.readyAt = nowAt;
      node.blockedReason = null;
      return finishRun(['schedule']);
    }
    case 'skip': {
      if (node.verify?.required) return { ok:false, ignored:true, actions:[] };
      if (ACTIVE.has(node.status) || SETTLED.has(node.status)) return { ok: false, ignored: true, actions: [] };
      node.status = 'skipped';
      node.blockedReason = null;
      return finishRun(['report:' + node.id, 'schedule']);
    }
    default:
  }

  // 시도에 묶인 이벤트: 지난 시도에서 늦게 온 것은 버린다.
  if (event.attempt !== node.attempt) return { ok: false, ignored: true, actions: [] };
  switch (event.type) {
    case 'prepared': {
      if (node.status !== 'running') return { ok: false, ignored: true, actions: [] };
      node.branch = String(event.branch ?? '');
      node.worktreePath = String(event.worktreePath ?? '');
      node.startSha = String(event.startSha ?? '');
      if (event.conflict) {
        node.status = 'blocked';
        node.blockedReason = 'conflict';
        node.conflictFiles = Array.isArray(event.files) ? event.files.slice(0, 200).map(String) : [];
        return finishRun(['report:' + node.id, 'schedule']);
      }
      return finishRun(['launch:' + node.id]);
    }
    case 'launched': {
      node.taskId = typeof event.taskId === 'string' ? event.taskId : node.taskId;
      return finishRun([]);
    }
    case 'agent-done': {
      if (node.status !== 'running') return { ok: false, ignored: true, actions: [] };
      const entry = node.history?.at(-1);
      if (entry && entry.attempt === node.attempt) entry.verifyStartedAt = event.at ?? Date.now();
      node.status = 'verifying';
      return finishRun(['check:' + node.id]);
    }
    // U6: 담당 CLI를 쓸 수 없다(고정했는데 한도 바닥·미설치, 또는 대체할 곳 없음). worktree를 만들기 전에 막는다.
    case 'provider-unavailable': {
      if (node.status !== 'running' || node.worktreePath) return { ok: false, ignored: true, actions: [] };
      node.status = 'blocked';
      node.blockedReason = 'provider-unavailable';
      node.error = str(event.error, 300);
      return finishRun(['report:' + node.id, 'schedule']);
    }
    case 'agent-failed':
    case 'aborted': {
      if (!ACTIVE.has(node.status)) return { ok: false, ignored: true, actions: [] };
      node.status = 'failed';
      node.error = str(event.error, 1000) || (event.type === 'aborted' ? '중단됨' : '에이전트 실행 실패');
      return finishRun(['report:' + node.id, 'schedule']);
    }
    case 'checked': {
      if (node.status !== 'verifying') return { ok: false, ignored: true, actions: [] };
      node.headSha = String(event.headSha ?? '');
      node.changed = Array.isArray(event.changed) ? event.changed.slice(0, 500).map(String) : [];
      node.diffstat = event.diffstat && typeof event.diffstat === 'object' ? { add: event.diffstat.add | 0, del: event.diffstat.del | 0, files: event.diffstat.files | 0 } : null;
      if (event.dirty) {
        node.status = 'blocked';
        node.blockedReason = 'uncommitted';
        return finishRun(['report:' + node.id, 'schedule']);
      }
      const violations = Array.isArray(event.violations) ? event.violations.slice(0, 200).map(String) : [];
      if (violations.length && !node.acceptScope) {
        node.status = 'blocked';
        node.blockedReason = 'scope';
        node.scopeViolations = violations;
        return finishRun(['report:' + node.id, 'schedule']);
      }
      node.scopeViolations = violations;
      if (node.verify && (node.verify.required || !event.skipVerify)) return finishRun(['verify:' + node.id]);
      node.status = 'done';
      return finishRun(['report:' + node.id, 'schedule']);
    }
    case 'verify-result': {
      if (node.status !== 'verifying') return { ok: false, ignored: true, actions: [] };
      const at = event.at ?? Date.now();
      const entry = node.history?.at(-1);
      if (entry && entry.attempt === node.attempt && Number.isFinite(entry.verifyStartedAt)) {
        entry.verifyMs = Math.max(0, at - entry.verifyStartedAt);
      }
      node.verifyResult = {
        profile: event.profile ?? node.verify?.profile ?? '',
        verdict: event.verdict ?? '실패',
        headSha: event.headSha ?? node.headSha ?? null,
        treeHash: event.treeHash ?? null,
        at,
        stale: false,
        ...(typeof event.reason === 'string' && event.reason ? { reason: event.reason.slice(0, 40) } : {}),
        ...(Number.isFinite(event.durationMs) ? { durationMs: event.durationMs } : {}),
        ...(event.counts ? { counts: event.counts } : {}),
        ...(event.concerns?.length ? { concerns: event.concerns.slice(0, 20) } : {}),
        ...(event.simulated ? { simulated: true } : {})
      };
      // 선택 검사는 돌리지 않았어도 진행한다. 판정은 '건너뜀'으로 남는다(통과로 바꾸지 않는다).
      if (event.verdict === '통과' || (event.verdict === '건너뜀' && !node.verify?.required)) node.status = 'done';
      else { node.status = 'failed'; node.error = str(event.error, 1000) || `검증 ${event.verdict ?? '실패'}`; }
      return finishRun(['report:' + node.id, 'schedule']);
    }
    // 막힘 풀기: 충돌을 직접 해결함(startSha 다시) · 커밋함 · 범위 밖 변경을 받아들임.
    case 'resolved-conflict': {
      if (node.blockedReason !== 'conflict') return { ok: false, ignored: true, actions: [] };
      node.status = 'running';
      node.blockedReason = null;
      node.conflictFiles = [];
      if (event.startSha) node.startSha = String(event.startSha);
      return finishRun(['launch:' + node.id]);
    }
    case 'committed': {
      if (node.blockedReason !== 'uncommitted') return { ok: false, ignored: true, actions: [] };
      node.status = 'verifying';
      node.blockedReason = null;
      return finishRun(['check:' + node.id]);
    }
    case 'accept-scope': {
      if (node.blockedReason !== 'scope') return { ok: false, ignored: true, actions: [] };
      node.acceptScope = true;
      node.status = 'verifying';
      node.blockedReason = null;
      return finishRun(['check:' + node.id]);
    }
    default:
      return { ok: false, ignored: true, actions: [] };
  }
}

// id에 (간접으로라도) 기대는 노드 id들.
export function dependentsOf(run, id) {
  const out = new Set();
  const walk = target => {
    for (const node of run.nodes) {
      if (node.dependsOn.includes(target) && !out.has(node.id)) { out.add(node.id); walk(node.id); }
    }
  };
  walk(id);
  return [...out];
}

// 다시 실행: 노드(와 withDependents면 뒤 노드)를 pending으로 되돌린다. 시도 번호는 이어진다(새 worktree·브랜치).
// 이미 done인 노드에 기대는 노드가 결과를 썼으면(done·blocked·failed) withDependents 없이는 하지 않고 묻는다.
/** 새 단계를 시작하지 않게 멈추거나 이어 간다. 도는 단계는 건드리지 않는다. */
export function setPaused(run, on, at = Date.now()) {
  if (!run || ['aborted', 'completed', 'failed'].includes(run.status) || Boolean(run.paused) === Boolean(on)) return false;
  if (on) run.paused = { at };
  else delete run.paused;
  return true;
}
export const activeCount = run => (run?.nodes ?? []).filter(node => ACTIVE.has(node.status)).length;

/** 이번 시도에만 쓸 담당. 계획의 담당은 바꾸지 않는다. 틀리면 null. */
export function onceOf(raw) {
  const text = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null);
  return ['claude', 'codex', 'agy'].includes(raw?.provider) ? { provider: raw.provider, model: text(raw.model), effort: text(raw.effort) } : null;
}

// once: 이 단계의 다음 시도에만 쓸 { provider, model, effort }.
export function rerunNode(run, id, { withDependents = false, once = null } = {}) {
  const node = nodeOf(run, id);
  if (!node) return { ok: false, error: 'unknown-node' };
  if (ACTIVE.has(node.status)) return { ok: false, error: 'running' };
  if (node.status === 'pending' || node.status === 'ready') return { ok: false, error: 'not-started' };
  const dependents = dependentsOf(run, id);
  if (dependents.some(dep => ACTIVE.has(nodeOf(run, dep).status))) return { ok: false, error: 'running-dependents', dependents };
  const touched = dependents.filter(dep => !['pending', 'ready'].includes(nodeOf(run, dep).status));
  if (node.status === 'done' && touched.length && !withDependents) return { ok: false, needsConfirm: true, dependents: touched };
  const targets = withDependents ? [id, ...touched] : [id];
  for (const target of targets) {
    const item = nodeOf(run, target);
    resetRunFields(item);
    item.status = 'pending';
    item.gateApproved = false;
  }
  // A ready or approval-blocked descendant may still point to the superseded result.
  for(const dep of dependents){
    const child=nodeOf(run,dep);
    if(child.status==='ready'||(child.status==='blocked'&&child.blockedReason==='gate')){
      child.status='pending';
      child.blockedReason=null;
      child.gateApproved=false;
    }
  }
  node.once = onceOf(once);
  if (['failed', 'completed'].includes(run.status)) run.status = 'running';
  run.status = deriveRunStatus(run);
  return { ok: true, reset: targets };
}

// 노드 worktree에 합칠 의존 노드 브랜치(위상 순서, done만).
export function dependencyBranches(run, id) {
  const node = nodeOf(run, id);
  if (!node) return [];
  return (run.order ?? []).filter(dep => node.dependsOn.includes(dep))
    .map(dep => nodeOf(run, dep))
    .filter(dep => dep?.status === 'done' && dep.branch)
    .map(dep => ({ nodeId: dep.id, branch: dep.branch }));
}

// 통합 브랜치에 합칠 브랜치(위상 순서, done 전부. 이미 들어간 것은 merge가 아무것도 하지 않는다).
export function integrationBranches(run) {
  return (run.order ?? []).map(id => nodeOf(run, id))
    .filter(node => node?.status === 'done' && node.branch)
    .map(node => ({ nodeId: node.id, branch: node.branch }));
}

// 왼쪽 줄·리드 머리에 쓰는 진행 요약.
export function dagProgress(run) {
  const nodes = run?.nodes ?? [];
  const count = status => nodes.filter(node => node.status === status).length;
  const done = count('done') + count('skipped');
  const active = nodes.filter(node => ACTIVE.has(node.status)).length;
  const blocked = count('blocked');
  const failed = count('failed');
  const parts = [`노드 ${done}/${nodes.length}`];
  if (active) parts.push(`실행 ${active}`);
  if (blocked) parts.push(`막힘 ${blocked}`);
  if (failed) parts.push(`실패 ${failed}`);
  return { total: nodes.length, done, active, blocked, failed, text: parts.join(' · ') };
}

// Insert a gated prerequisite. Preserve completed siblings and never reuse the failed worktree.
export function addRepair(run, id, instruction) {
  const target = run.nodes.find(n => n.id === id);
  const text = String(instruction ?? '').trim();
  if (!target || target.status !== 'failed' || target.kind === 'cli' ||
      run.status !== 'blocked' || run.integration || !text || text.length > 3000 ||
      run.nodes.length >= MAX_NODES || run.nodes.some(n => ACTIVE.has(n.status)) ||
      !target.scope.write.length || target.role === 'review') return false;
  if (dependentsOf(run,id).some(dep => nodeOf(run,dep).status !== 'pending')) return false;
  let i = 1;
  while (nodeOf(run,'repair-'+i)) i++;
  const repair = normalizeNode({
    id:'repair-'+i,title:'복구 · '+target.title, instruction:text,
    scope:target.scope, dependsOn:target.dependsOn, gate:true,
    provider:target.provider, model:target.model, effort:target.effort
  });
  const dependsOn=[...target.dependsOn,repair.id];
  const plan = validatePlan({nodes:[...run.nodes.map(n=>n===target?{...n,dependsOn}:n),repair]});
  if(!plan.ok) return false;
  const entry=target.history?.at(-1);
  if(entry && entry.attempt===target.attempt) entry.failure=String(target.error||'').slice(0,350);
  resetRunFields(target);
  Object.assign(target,{dependsOn,status:'pending',gateApproved:false,gate:true,assignment:null});
  run.nodes.push({...repair,...freshRunFields()});
  run.order=plan.order;
  run.levels=plan.levels;
  run.exclusive=[...run.exclusive,...run.nodes.filter(n=>n.id!==repair.id).map(n=>[n.id,repair.id])];
  return true;
}
