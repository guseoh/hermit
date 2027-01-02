// U6-A: 역할별 담당 정책(renderer/core/agent-policy.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'agent-policy.mjs')).href);
const usage = map => id => (id in map ? map[id] : null);

test('normalizePolicy: 기본값, 틀린 값 버림, 처음엔 기존 대체 순서로 시작', async () => {
  const { normalizePolicy, DEFAULT_POLICY } = await load();
  const fresh = normalizePolicy(null, { seedOrder: ['codex'] });
  assert.deepEqual(fresh.fallback, { enabled: true, order: ['codex', 'claude', 'agy'], reservePercent: 10 });
  assert.deepEqual(Object.keys(fresh.roles), Object.keys(DEFAULT_POLICY.roles));
  const odd = normalizePolicy({ version: 1, defaults: { provider: 'gpt', permission: 'bypassPermissions' },
    roles: { implement: { provider: 'codex', model: 'bad model!', effort: 'turbo', permission: 'danger-full-access', pinned: 'yes' }, 'Bad Id': { provider: 'claude' } },
    projects: { 'c:\\repo': { roles: { review: { provider: 'agy' } } } },
    fallback: { enabled: false, order: ['agy', 'nope'], reservePercent: 99 } });
  assert.deepEqual(odd.defaults, { provider: 'claude', permission: 'default' });
  assert.deepEqual(odd.roles, { implement: { provider: 'codex', model: null, effort: null, permission: null, pinned: false } });
  assert.equal(odd.projects['c:\\repo'].roles.review.provider, 'agy');
  assert.deepEqual(odd.fallback, { enabled: false, order: ['agy', 'claude', 'codex'], reservePercent: 50 });
});

test('resolveAssignment: 고정 > 프로젝트 역할 > 전역 역할 > 계획 제안 > 기본값', async () => {
  const { resolveAssignment, normalizePolicy } = await load();
  const policy = normalizePolicy({ version: 1, roles: { implement: { provider: 'claude', permission: 'acceptEdits', model: 'opus' } },
    projects: { p1: { roles: { implement: { provider: 'codex' } } } } });
  const pick = (node, extra = {}) => resolveAssignment(node, { policy, ...extra });
  assert.deepEqual(pick({ role: 'implement', provider: 'agy', pinned: true }), { provider: 'agy', model: null, effort: null, permission: 'acceptEdits', pinned: true, reason: 'pinned' });
  assert.equal(pick({ role: 'implement', provider: 'agy' }, { projectKey: 'p1' }).reason, 'project-role');
  assert.equal(pick({ role: 'implement', provider: 'agy' }, { projectKey: 'p1' }).provider, 'codex');
  assert.deepEqual(pick({ role: 'implement', provider: 'agy', model: 'x' }), { provider: 'claude', model: 'opus', effort: null, permission: 'acceptEdits', pinned: false, reason: 'role' }, 'D17: 역할 정책이 계획 제안보다 먼저');
  assert.deepEqual(pick({ role: 'docs', provider: 'codex', model: 'm' }), { provider: 'codex', model: 'm', effort: null, permission: 'default', pinned: false, reason: 'plan' });
  assert.equal(pick({ role: 'docs' }).reason, 'default');
  assert.equal(pick({ role: 'implement', provider: 'claude', model: 'plan-model' }).model, 'opus', '정책 모델이 먼저');
});

test('resolveAssignment: 대체는 고정하지 않은 담당만, 사유와 출처를 남긴다', async () => {
  const { resolveAssignment, normalizePolicy, assignmentLabel, blockedLabel } = await load();
  const policy = normalizePolicy(null);
  const low = { remaining: usage({ claude: 8, codex: 60, agy: 90 }) };
  const swapped = resolveAssignment({ role: 'implement' }, { policy, ...low });
  assert.deepEqual([swapped.provider, swapped.reason, swapped.from, swapped.fromRemaining], ['codex', 'fallback:quota', 'claude', 8]);
  assert.equal(assignmentLabel(swapped), 'Codex (Claude 한도 8%로 대체)');
  // 고정: 여유가 적어도 그대로, 바닥이면 막힘(바꾸지 않음).
  const pinned = resolveAssignment({ role: 'implement', provider: 'claude', pinned: true }, { policy, ...low });
  assert.deepEqual([pinned.provider, pinned.blocked], ['claude', undefined]);
  const empty = resolveAssignment({ role: 'implement', provider: 'claude', pinned: true }, { policy, remaining: usage({ claude: 0, codex: 60 }) });
  assert.deepEqual([empty.provider, empty.blocked, empty.reason], ['claude', 'quota', 'pinned']);
  assert.equal(blockedLabel(empty), 'Claude 한도 소진');
  // 정책 역할의 pinned도 고정이다.
  const pinnedRole = normalizePolicy({ version: 1, roles: { implement: { provider: 'claude', pinned: true } } });
  assert.equal(resolveAssignment({ role: 'implement' }, { policy: pinnedRole, remaining: usage({ claude: 0 }) }).blocked, 'quota');
  // 설치 안 됨 → 대체, 실패했던 CLI → 대체.
  assert.equal(resolveAssignment({ role: 'implement' }, { policy, available: ['codex'] }).reason, 'fallback:unavailable');
  const failed = resolveAssignment({ role: 'implement' }, { policy, failed: ['claude'] });
  assert.deepEqual([failed.provider, failed.reason], ['codex', 'fallback:failed']);
  assert.equal(assignmentLabel(failed), 'Codex (Claude 실패로 대체)');
  // 대체 끔: 여유 적음은 그대로, 바닥이면 막힘.
  const off = normalizePolicy({ version: 1, roles: {}, fallback: { enabled: false } });
  assert.equal(resolveAssignment({ role: 'x' }, { policy: off, ...low }).provider, 'claude');
  assert.equal(resolveAssignment({ role: 'x' }, { policy: off, remaining: usage({ claude: 0 }) }).blocked, 'quota');
  // 바꿀 곳이 모두 바닥이면 막힘, 사용량을 모르면 바꾸지 않음.
  assert.equal(resolveAssignment({ role: 'implement' }, { policy, remaining: usage({ claude: 0, codex: 0, agy: 0 }) }).blocked, 'quota');
  assert.equal(resolveAssignment({ role: 'implement' }, { policy }).reason, 'role');
});

test('setRoleRule·stepFallback: 설정 표 편집과 단계형 파이프라인 대체 설정', async () => {
  const { setRoleRule, stepFallback, normalizePolicy, loadPolicy, savePolicy, POLICY_KEY } = await load();
  let policy = setRoleRule(normalizePolicy(null), 'implement', { provider: 'codex', pinned: true });
  assert.deepEqual(policy.roles.implement, { provider: 'codex', model: null, effort: null, permission: 'acceptEdits', pinned: true });
  policy = setRoleRule(policy, 'review', { provider: null, permission: null, pinned: false });
  assert.equal(policy.roles.review, undefined, '빈 규칙은 지운다');
  policy = setRoleRule(policy, 'implement', { provider: 'agy' }, 'p1');
  assert.equal(policy.projects.p1.roles.implement.provider, 'agy');
  policy = setRoleRule(policy, 'implement', { provider: null }, 'p1');
  assert.equal(policy.projects.p1, undefined);
  assert.deepEqual(stepFallback(normalizePolicy({ version: 1, fallback: { enabled: false, order: ['codex'], reservePercent: 5 } })),
    { allowFallback: false, fallbackOrder: ['codex', 'claude', 'agy'], reserve: 5 });
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(loadPolicy(storage, { seedOrder: ['agy'] }).fallback.order, ['agy', 'claude', 'codex']);
  savePolicy(storage, policy);
  assert.equal(JSON.parse(store.get(POLICY_KEY)).roles.implement.provider, 'codex');
  assert.deepEqual(loadPolicy(storage).roles.implement.pinned, true);
});

test('리뷰를 맡은 Codex는 권한을 따로 정하지 않았으면 읽기 전용으로 시작한다', async () => {
  const { resolveAssignment, normalizePolicy } = await load();
  const { cliValue } = require('../main/launch-permission.cjs');
  const given = (role, rule = {}) => resolveAssignment({ role }, { policy: normalizePolicy({ version: 1, roles: { [role]: { provider: 'codex', ...rule } } }) });
  assert.equal(given('review').permission, 'plan');
  assert.equal(cliValue('codex', given('review').permission), 'read-only');
  assert.equal(given('review', { permission: 'acceptEdits' }).permission, 'acceptEdits', '따로 정했으면 그것을 따른다');
  assert.equal(given('implement').permission, 'default');
  assert.equal(given('review', { provider: 'claude' }).permission, 'default', 'Claude의 계획 모드는 승인을 물으며 멈춘다');
  assert.equal(resolveAssignment({ role: 'review', provider: 'codex', pinned: true }, { policy: normalizePolicy(null) }).permission, 'plan');
});
