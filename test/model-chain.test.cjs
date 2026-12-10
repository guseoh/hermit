// D4 역할별 모델 체인과 한도 폴백: 규칙의 모델 순서, 소진된 모델 건너뛰기(대체 실행), 모두 소진이면 CLI 대체(담당자 변경), 고정은 그대로.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const policyModule = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'agent-policy.mjs')).href);
const runnerModule = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'dag-runner.mjs')).href);

const policyWith = async (rule, extra = {}) => {
  const { normalizePolicy } = await policyModule();
  return normalizePolicy({ version: 1, roles: { implement: rule }, fallback: { enabled: true, order: ['claude', 'codex', 'agy'], reservePercent: 10 }, ...extra });
};

test('모델 순서: 정규화·setRoleRule(쉼표 글자)·modelChain', async () => {
  const { normalizePolicy, setRoleRule, modelChain } = await policyModule();
  const policy = normalizePolicy({ version: 1, roles: { implement: { provider: 'claude', model: 'opus', models: ['opus', 'sonnet', 'bad model', 'sonnet', 'haiku', 'a', 'b', 'c'] } } });
  assert.deepEqual(policy.roles.implement.models, ['sonnet', 'haiku', 'a', 'b', 'c'], '첫 모델·잘못된 값·중복을 빼고 5개까지');
  assert.deepEqual(modelChain(policy.roles.implement), ['opus', 'sonnet', 'haiku', 'a', 'b', 'c']);
  const edited = setRoleRule(policy, 'review', { models: 'gpt-5.4, gpt-5.4-mini' });
  assert.deepEqual(edited.roles.review.models, ['gpt-5.4', 'gpt-5.4-mini'], '모델만 적어도 규칙이 남는다');
  assert.equal('models' in normalizePolicy({ version: 1, roles: { design: { provider: 'agy' } } }).roles.design, false, '비면 칸을 두지 않는다');
});

test('resolveAssignment: 소진된 모델은 건너뛰고 대체 실행으로 남긴다', async () => {
  const { resolveAssignment, assignmentLabel, noteExhaustedModel } = await policyModule();
  const policy = await policyWith({ provider: 'claude', model: 'opus', models: ['sonnet', 'haiku'] });
  const node = { role: 'implement', provider: 'claude' };
  const fresh = resolveAssignment(node, { policy });
  assert.deepEqual([fresh.provider, fresh.model, fresh.substitution], ['claude', 'opus', undefined]);
  let exhausted = noteExhaustedModel([], 'claude', 'opus');
  const next = resolveAssignment(node, { policy, exhaustedModels: exhausted });
  assert.deepEqual([next.provider, next.model, next.reason], ['claude', 'sonnet', 'role']);
  assert.deepEqual(next.substitution, { from: 'opus', to: 'sonnet', reason: 'model-quota' });
  assert.equal(next.from, undefined, '담당자 변경이 아니다');
  assert.equal(assignmentLabel(next), 'Claude · sonnet (opus 한도로 대체 실행)');
  exhausted = noteExhaustedModel(noteExhaustedModel(exhausted, 'claude', 'sonnet'), 'claude', 'haiku');
  const changed = resolveAssignment(node, { policy, exhaustedModels: exhausted });
  assert.deepEqual([changed.provider, changed.reason, changed.from], ['codex', 'fallback:quota', 'claude'], '모두 소진이면 다음 CLI로 담당자 변경');
  assert.equal(changed.substitution, undefined);
  assert.equal(noteExhaustedModel(exhausted, 'claude', 'opus').length, exhausted.length, '같은 모델은 한 번만');
});

test('고정한 담당과 모델 없는 소진', async () => {
  const { resolveAssignment, noteExhaustedModel } = await policyModule();
  const pinnedPolicy = await policyWith({ provider: 'claude', model: 'opus', models: ['sonnet'], pinned: true });
  const pinned = resolveAssignment({ role: 'implement', provider: 'claude' }, { policy: pinnedPolicy, exhaustedModels: ['claude:opus'] });
  assert.deepEqual([pinned.provider, pinned.model, pinned.substitution], ['claude', 'opus', undefined], '규칙 고정은 모델도 바꾸지 않는다');
  const nodePinned = resolveAssignment({ role: 'implement', provider: 'claude', model: 'opus', pinned: true }, { policy: await policyWith({ provider: 'claude', models: ['sonnet'] }), exhaustedModels: ['claude:opus'] });
  assert.equal(nodePinned.model, 'opus');
  const plain = await policyWith({ provider: 'claude' });
  const whole = resolveAssignment({ role: 'implement' }, { policy: plain, exhaustedModels: noteExhaustedModel([], 'claude', null) });
  assert.deepEqual([whole.provider, whole.reason], ['codex', 'fallback:quota'], 'CLI 전체 소진(모델 모름)은 담당자 변경');
});

test('assignNode·buildReceipt: 새로 위임하는 노드만 다음 모델, Receipt에 대체 실행을 따로', async () => {
  const { assignNode, buildReceipt, normalizeSavedDagRun } = await runnerModule();
  const policy = await policyWith({ provider: 'claude', model: 'opus', models: ['sonnet'] });
  const running = { id: 'a', role: 'implement', provider: 'claude', status: 'running', attempt: 1 };
  running.assignment = assignNode(running, { policy });
  const exhaustedModels = ['claude:opus'];
  const fresh = { id: 'b', role: 'implement', provider: 'claude', status: 'done', attempt: 1 };
  fresh.assignment = assignNode(fresh, { policy, exhaustedModels });
  assert.equal(running.assignment.model, 'opus', '이미 도는 노드는 자기 모델을 유지(다시 정하지 않음)');
  assert.equal(fresh.assignment.model, 'sonnet');
  const receipt = buildReceipt({ id: 'pipe-1' }, fresh);
  assert.deepEqual(receipt.assignment.substitution, { from: 'opus', to: 'sonnet', reason: 'model-quota' });
  assert.equal(receipt.model, 'sonnet');
  assert.match(receipt.assignment.label, /대체 실행/);
  const saved = normalizeSavedDagRun({ kind: 'dag', id: 'pipe-x', goal: 'g', cwd: 'C:\\w', nodes: [{ id: 'a', title: 'A', role: 'implement' }], exhaustedModels: ['claude:opus', 'bad', 'codex:*'] });
  assert.deepEqual(saved.exhaustedModels, ['claude:opus', 'codex:*']);
});
