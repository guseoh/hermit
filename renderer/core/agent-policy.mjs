// U6-A: 역할별 담당 정책.
// 노드(또는 파이프라인 단계)를 어느 CLI·모델·권한으로 돌릴지 정한다. 우선순위:
//   1 계획 카드에서 사용자가 고른 값(pinned) → 2 프로젝트 역할 정책 → 3 전역 역할 정책 → 4 계획의 provider 제안 → 5 defaults
// 고정한 담당은 바꾸지 않는다(못 쓰면 blocked). 고정하지 않은 담당만 fallback.order로 바꾸고 사유(from·reason)를 남긴다.
import efforts from './efforts.cjs';
import modelId from './model-id.cjs';

export const POLICY_KEY = 'hermit-agent-policy-v1';
export const POLICY_PROVIDERS = Object.freeze(['claude', 'codex', 'agy']);
// 정책·계획에서 올 수 있는 권한(CLI별 인수로는 6-B가 바꾼다). bypassPermissions·danger-full-access는 여기 없다.
export const POLICY_PERMISSIONS = Object.freeze(['default', 'plan', 'acceptEdits', 'auto']);
export const PERMISSION_LABELS = Object.freeze({ default: 'CLI 기본', plan: '읽기 전용', acceptEdits: '편집 허용', auto: '자동' });
const LABEL = { claude: 'Claude', codex: 'Codex', agy: 'agy' };
const ROLE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_RESERVE = 50;

export const DEFAULT_POLICY = Object.freeze({
  version: 1,
  defaults: { provider: 'claude', permission: 'default' },
  roles: {
    design: { provider: 'agy', model: null, effort: null, permission: 'plan', pinned: false },
    implement: { provider: 'claude', model: null, effort: null, permission: 'acceptEdits', pinned: false },
    review: { provider: 'codex', model: null, effort: null, permission: 'default', pinned: false }
  },
  projects: {},
  fallback: { enabled: true, order: ['claude', 'codex', 'agy'], reservePercent: 10 }
});

const provider = value => (POLICY_PROVIDERS.includes(value) ? value : null);
const permission = value => (POLICY_PERMISSIONS.includes(value) ? value : null);

// D4: 모델 순서(앞 모델의 한도가 소진되면 새로 위임하는 노드만 다음 모델로). 최대 5개, 첫 모델(model)과 겹치면 뺀다.
const MAX_CHAIN = 5;
function normalizeModels(list, first) {
  const raw = typeof list === 'string' ? list.split(/[,\s→>]+/) : Array.isArray(list) ? list : [];
  return [...new Set(raw.map(value => String(value ?? '').trim()).filter(value => modelId.isModelId(null, value) && value !== first))].slice(0, MAX_CHAIN);
}

function normalizeRule(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const model = modelId.isModelId(provider(raw.provider), raw.model) ? raw.model.trim() : null;
  const models = normalizeModels(raw.models, model);
  return {
    provider: provider(raw.provider),
    model,
    ...(models.length ? { models } : {}),
    effort: efforts.isEffort(provider(raw.provider), raw.effort) ? raw.effort : null,
    permission: permission(raw.permission),
    pinned: raw.pinned === true
  };
}

function normalizeRoles(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, rule] of Object.entries(raw).slice(0, 40)) {
    const clean = ROLE_ID_RE.test(id) ? normalizeRule(rule) : null;
    if (clean) out[id] = clean;
  }
  return out;
}

export function fullOrder(order) {
  return [...new Set([...(Array.isArray(order) ? order : []).filter(p => POLICY_PROVIDERS.includes(p)), ...POLICY_PROVIDERS])];
}

// seedOrder: 정책을 처음 만들 때 쓸 대체 순서(기존 한도 이어받기 설정의 fallbackOrder).
export function normalizePolicy(raw, { seedOrder = null } = {}) {
  const base = raw && typeof raw === 'object' && raw.version === 1 ? raw : null;
  const roles = base ? normalizeRoles(base.roles) : normalizeRoles(DEFAULT_POLICY.roles);
  const projects = {};
  if (base?.projects && typeof base.projects === 'object') {
    for (const [key, value] of Object.entries(base.projects).slice(0, 100)) {
      if (typeof key === 'string' && key && key.length <= 400) projects[key] = { roles: normalizeRoles(value?.roles) };
    }
  }
  const fallback = base?.fallback ?? {};
  const reserve = Number(fallback.reservePercent);
  return {
    version: 1,
    defaults: {
      provider: provider(base?.defaults?.provider) ?? DEFAULT_POLICY.defaults.provider,
      permission: permission(base?.defaults?.permission) ?? DEFAULT_POLICY.defaults.permission
    },
    roles,
    projects,
    fallback: {
      enabled: base ? fallback.enabled !== false : true,
      order: fullOrder(base ? fallback.order : (seedOrder ?? DEFAULT_POLICY.fallback.order)),
      reservePercent: Number.isFinite(reserve) ? Math.max(0, Math.min(MAX_RESERVE, Math.round(reserve))) : DEFAULT_POLICY.fallback.reservePercent
    }
  };
}

// 저장소(localStorage 모양)에서 읽기·쓰기. 없으면 기존 이어받기 설정의 순서로 처음 정책을 만든다.
export function loadPolicy(storage, { seedOrder = null } = {}) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(POLICY_KEY) ?? 'null'); } catch {}
  return normalizePolicy(raw, { seedOrder });
}
export function savePolicy(storage, policy) {
  const clean = normalizePolicy(policy);
  storage?.setItem(POLICY_KEY, JSON.stringify(clean));
  return clean;
}

// D4: 규칙의 모델 순서 [model, ...models](비어 있으면 []).
export function modelChain(rule) {
  return [...new Set([rule?.model, ...(Array.isArray(rule?.models) ? rule.models : [])].filter(Boolean))];
}
const exhaustedKey = (providerId, model) => providerId + ':' + (model || '*');
// 한도가 소진된 모델 목록에 더한다(실행마다 들고 다닌다. 최근 20개). 반환: 새 목록.
export function noteExhaustedModel(list, providerId, model) {
  const key = exhaustedKey(providerId, model);
  return [...new Set([...(Array.isArray(list) ? list : []), key])].slice(-20);
}

// 단계형 파이프라인(orchestrator.mjs)이 읽는 대체 설정.
export function stepFallback(policy) {
  const p = normalizePolicy(policy);
  return { allowFallback: p.fallback.enabled, fallbackOrder: p.fallback.order, reserve: p.fallback.reservePercent };
}

// node: { role, provider, model, effort, pinned }
// remaining(provider) → 남은 사용량 %(모르면 null). available: 쓸 수 있는 CLI 목록(모르면 null). failed: 이 노드에서 실패한 CLI.
// 반환: { provider, model, effort, permission, pinned, reason, from?, fromRemaining?, blocked? }
//   reason: pinned | project-role | role | plan | default | fallback:quota | fallback:unavailable | fallback:failed
//   blocked: 'quota' | 'unavailable' — 고정한 담당(또는 대체할 곳이 없음)을 쓸 수 없다. 노드를 provider-unavailable로 막는다.
// exhaustedModels: ['claude:opus', ...] 이 실행에서 한도가 소진된 모델(D4). 규칙의 모델 순서에서 건너뛴다(고정한 담당은 바꾸지 않는다).
//   모델만 바꾸면 substitution(대체 실행) { from, to, reason: 'model-quota' }, CLI를 바꾸면 from·reason 'fallback:*'(담당자 변경)로 따로 남긴다.
/**
 * 리뷰를 맡은 Codex는 권한을 따로 정하지 않았으면 읽기 전용으로 시작한다(--sandbox read-only). 끝난 뒤의 범위 검사는 그대로 한다.
 * Claude는 계획 승인을 물으며 멈출 수 있어 넣지 않는다.
 */
export function resolveAssignment(node, options = {}) {
  const given = pickAssignment(node, options);
  return node?.role === 'review' && given.provider === 'codex' && given.permission === 'default' ? { ...given, permission: 'plan' } : given;
}
function pickAssignment(node, { policy = undefined, projectKey = '', remaining = () => null, available = null, failed = [], exhaustedModels = [] } = {}) {
  const p = normalizePolicy(policy);
  const role = String(node?.role ?? '');
  const projectRule = p.projects[projectKey]?.roles?.[role] ?? null;
  const globalRule = p.roles[role] ?? null;
  const rule = projectRule?.provider ? projectRule : globalRule?.provider ? globalRule : null;
  const nodeProvider = provider(node?.provider);
  let base;
  const once = provider(node?.once?.provider);
  if (once) { // 사용자가 이번 시도에만 고른 담당. 다른 CLI로 바꾸지 않는다
    base = { provider: once, model: node.once.model ?? null, effort: node.once.effort ?? null, permission: rule?.permission ?? p.defaults.permission, pinned: true, reason: 'once' };
  } else if (node?.pinned === true && nodeProvider) {
    base = { provider: nodeProvider, model: node.model ?? null, effort: node.effort ?? null, permission: rule?.permission ?? p.defaults.permission, pinned: true, reason: 'pinned' };
  } else if (rule) {
    const same = rule.provider === nodeProvider;
    base = {
      provider: rule.provider,
      model: rule.model ?? (same ? node?.model ?? null : null),
      effort: rule.effort ?? (same ? node?.effort ?? null : null),
      permission: rule.permission ?? p.defaults.permission,
      pinned: rule.pinned,
      reason: rule === projectRule ? 'project-role' : 'role'
    };
  } else if (nodeProvider) {
    base = { provider: nodeProvider, model: node.model ?? null, effort: node.effort ?? null, permission: p.defaults.permission, pinned: false, reason: 'plan' };
  } else {
    base = { provider: p.defaults.provider, model: null, effort: null, permission: p.defaults.permission, pinned: false, reason: 'default' };
  }

  // D4: 규칙에서 온 담당이면 모델 순서에서 한도가 소진되지 않은 첫 모델을 쓴다. 모두 소진이면 CLI 대체로 넘긴다.
  const exhausted = new Set(Array.isArray(exhaustedModels) ? exhaustedModels : []);
  let chainSpent = false;
  if (!base.pinned && rule && (base.reason === 'role' || base.reason === 'project-role')) {
    const chain = modelChain(rule);
    if (chain.length) {
      const usable = chain.find(model => !exhausted.has(exhaustedKey(base.provider, model)));
      if (!usable) chainSpent = true;
      else base = usable === chain[0] ? { ...base, model: usable } : { ...base, model: usable, substitution: { from: chain[0], to: usable, reason: 'model-quota' } };
    }
  }
  if (exhausted.has(exhaustedKey(base.provider, null))) chainSpent = true;

  const left = id => { const value = remaining(id); return Number.isFinite(value) ? value : null; };
  const reserve = p.fallback.reservePercent;
  const failedSet = new Set(Array.isArray(failed) ? failed : []);
  // 쓸 수 없음(설치 안 됨·한도 바닥)과 피하고 싶음(한도 여유 없음·이 노드에서 실패).
  const hardProblem = id => (Array.isArray(available) && !available.includes(id) ? 'unavailable' : left(id) !== null && left(id) <= 0 ? 'quota' : null);
  const softProblem = id => hardProblem(id) ?? (failedSet.has(id) ? 'failed' : left(id) !== null && left(id) <= reserve ? 'quota' : null);

  const problem = chainSpent && !base.pinned ? 'quota' : softProblem(base.provider);
  if (!problem) return base;
  const hard = hardProblem(base.provider) ?? (chainSpent ? 'quota' : null);
  if (base.pinned) return hard ? { ...base, blocked: hard } : base;
  if (p.fallback.enabled) {
    const candidate = p.fallback.order.find(id => id !== base.provider && !softProblem(id) && !exhausted.has(exhaustedKey(id, null)));
    if (candidate) {
      return {
        provider: candidate, model: null, effort: null, permission: base.permission, pinned: false,
        reason: 'fallback:' + problem, from: base.provider, fromRemaining: left(base.provider)
      };
    }
  }
  // 바꿀 곳이 없다: 아예 못 쓰면 막고, 여유가 적거나 실패했던 것뿐이면 그대로 쓴다.
  return hard ? { ...base, blocked: hard } : base;
}

// 카드·배너·Receipt에 보이는 한 줄: "Codex (Claude 한도 8%로 대체)", "Claude · opus · 고정".
export function assignmentLabel(assignment) {
  if (!assignment?.provider) return '정책';
  const name = LABEL[assignment.provider] ?? assignment.provider;
  const model = assignment.model ? ' · ' + assignment.model : '';
  // D4: 같은 CLI 안에서 모델만 바꾼 것은 '대체 실행', CLI를 바꾼 것은 '담당자 변경'으로 따로 보인다.
  const substituted = assignment.substitution?.from ? ` (${assignment.substitution.from} 한도로 대체 실행)` : '';
  if (String(assignment.reason ?? '').startsWith('fallback:') && assignment.from) {
    const why = assignment.reason === 'fallback:quota'
      ? `한도 ${assignment.fromRemaining ?? '?'}%`
      : assignment.reason === 'fallback:failed' ? '실패' : '사용 불가';
    return `${name}${model} (${LABEL[assignment.from] ?? assignment.from} ${why}로 대체)`;
  }
  if (assignment.reason === 'once') return `이번만 ${name}${model}`;
  return `${name}${model}${assignment.pinned ? ' · 고정' : ''}${substituted}`;
}

export function blockedLabel(assignment) {
  if (!assignment?.blocked) return '';
  const name = LABEL[assignment.provider] ?? assignment.provider;
  return assignment.blocked === 'quota' ? `${name} 한도 소진` : `${name} 사용 불가`;
}

// 설정 표에서 한 역할을 바꾼다(프로젝트 키를 주면 그 프로젝트 덮어쓰기).
export function setRoleRule(policy, roleId, patch, projectKey = '') {
  const p = normalizePolicy(policy);
  if (!ROLE_ID_RE.test(roleId)) return p;
  const target = projectKey ? (p.projects[projectKey] ??= { roles: {} }).roles : p.roles;
  const next = normalizeRule({ ...(target[roleId] ?? {}), ...patch });
  if (next && (next.provider || next.model || next.models?.length || next.effort || next.permission || next.pinned)) target[roleId] = next;
  else delete target[roleId];
  if (projectKey && !Object.keys(p.projects[projectKey].roles).length) delete p.projects[projectKey];
  return p;
}
