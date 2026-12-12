// E2·E3 에이전트 공통 동작 표 순수 판정·재개 재시작 사전 조건·진단 상태 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const agents = require('../agents.js');
const { actionTableStatus } = require('../main/agent-diagnose.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'agent-actions.mjs')).href);

test('E2 resolveAgentAction: verified 없는 slash/key 방법은 절대 실행하지 않고 안전하게 대체한다', async () => {
  const { resolveAgentAction } = await load();

  // Claude: verified된 slash /model, /compact, /clear, key Esc는 실행 가능
  const claudeModel = resolveAgentAction('claude', 'model', { actions: agents.actions('claude') });
  assert.equal(claudeModel.method, 'slash');
  assert.equal(claudeModel.executable, true);
  assert.equal(claudeModel.verified, true);

  const claudeCompact = resolveAgentAction('claude', 'compact', { actions: agents.actions('claude') });
  assert.equal(claudeCompact.method, 'slash');
  assert.equal(claudeCompact.executable, true);

  // Codex: newSession은 slash /new지만 verified: null이므로 실행 금지(none)
  const codexNew = resolveAgentAction('codex', 'newSession', { actions: agents.actions('codex') });
  assert.equal(codexNew.declaredMethod, 'slash');
  assert.equal(codexNew.verified, false);
  assert.equal(codexNew.method, 'none');
  assert.equal(codexNew.executable, false);

  // agy: 모델 변경은 next-start, 중단은 none
  const agyModel = resolveAgentAction('agy', 'model', { actions: agents.actions('agy') });
  assert.equal(agyModel.method, 'next-start');
  assert.match(agyModel.reason, /다음 시작 때 적용/);

  const agyAbort = resolveAgentAction('agy', 'abort', { actions: agents.actions('agy') });
  assert.equal(agyAbort.method, 'none');
  assert.equal(agyAbort.executable, false);

  // 사용량은 CLI /usage가 아니라 ui(session-popover / statusbar-quota)
  assert.equal(resolveAgentAction('claude', 'usage', { actions: agents.actions('claude') }).method, 'ui');
  assert.equal(resolveAgentAction('codex', 'usage', { actions: agents.actions('codex') }).method, 'ui');
  assert.equal(resolveAgentAction('agy', 'usage', { actions: agents.actions('agy') }).method, 'ui');
});

test('E3 canRestartResume & resolveAgentAction: UUID 세션·기록·유휴·도구 미실행 4조건 모두 충족 시에만 restart-resume', async () => {
  const { resolveAgentAction, formatRestartConfirm } = await load();
  const validId = '11111111-2222-4333-8444-555555555555';
  const codexActions = agents.actions('codex');

  const ok = resolveAgentAction('codex', 'model', {
    actions: codexActions,
    sessionId: validId,
    hasTranscript: true,
    isIdle: true,
    hasRunningTool: false
  });
  assert.equal(ok.method, 'restart-resume');
  assert.equal(ok.canRestartNow, true);

  // 세션 ID 없으면 next-start로 폴백
  const noSid = resolveAgentAction('codex', 'model', {
    actions: codexActions,
    sessionId: 'not-a-uuid',
    hasTranscript: true,
    isIdle: true,
    hasRunningTool: false
  });
  assert.equal(noSid.method, 'next-start');
  assert.equal(noSid.canRestartNow, false);

  // 대화 기록 없거나 작업 중이거나 도구 실행 중이면 next-start
  assert.equal(resolveAgentAction('codex', 'model', { actions: codexActions, sessionId: validId, hasTranscript: false, isIdle: true }).method, 'next-start');
  assert.equal(resolveAgentAction('codex', 'model', { actions: codexActions, sessionId: validId, hasTranscript: true, isIdle: false }).method, 'next-start');
  assert.equal(resolveAgentAction('codex', 'model', { actions: codexActions, sessionId: validId, hasTranscript: true, isIdle: true, hasRunningTool: true }).method, 'next-start');

  // 확인 대화상자 문구(T-D11)
  const confirm = formatRestartConfirm({
    provider: 'codex',
    sessionId: validId,
    model: 'gpt-5.4',
    permission: 'plan',
    queueCount: 2
  });
  assert.match(confirm.cmd, /^codex resume 11111111… -m gpt-5\.4 --sandbox read-only$/);
  assert.match(confirm.message, /대기열 2건은 옮겨집니다/);
});

test('E2 actionTableStatus: 미확인 항목이나 CLI 주 버전 변경 시 "동작 표 확인 필요"를 보고한다', () => {
  const claudeOk = actionTableStatus('claude', '2.1.4');
  assert.equal(claudeOk.needsVerify, false);
  assert.equal(claudeOk.note, '확인됨');

  const claudeBumped = actionTableStatus('claude', '3.0.0');
  assert.equal(claudeBumped.needsVerify, true);
  assert.equal(claudeBumped.versionMismatch, true);
  assert.match(claudeBumped.note, /동작 표 확인 필요/);

  const codexStatus = actionTableStatus('codex', '0.9.1');
  assert.equal(codexStatus.needsVerify, true);
  assert.ok(codexStatus.unverified.includes('newSession'));
});
