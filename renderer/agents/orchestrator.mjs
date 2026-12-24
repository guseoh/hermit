import { actionCommand, claim, restoreCommands } from './run-command.mjs';
import {bindAttempt,captureAttempt} from '../core/workflow-cost.mjs';
// 다단계 에이전트 오케스트레이션 파이프라인(설계 §7, §14 5단계).
// 단계 종류:
//  - agent: 에이전트 하나가 새 터미널에서 지시를 받는다. 끝나면 훅(done/failed)으로 다음으로 간다.
//  - verify: 에이전트 대신 프로젝트 실행 프로필(테스트 명령)을 돌려 통과·실패로 판정한다.
//    실패하면 실패 출력을 붙여 앞의 agent 단계로 되돌린다(자동 재시도는 검증 실패에만, 기본 1회). 그 밖의 실패는 멈추고 묻는다.
//  - parallel: 같은 목표를 두 에이전트가 각자 worktree에서 맡고, 끝나면 비교 화면에서 골라 계속한다.
// 실행은 main(runs\pipelines\)에 저장해 앱을 다시 켜도 단계·게이트를 복원한다. 단계 사이 인계는 구조화 계약(handoff-contract.mjs).
// 순수 함수는 DOM에 의존하지 않아 node 단위 시험에서 직접 검증한다.
import { PROVIDERS, pickFallbackProvider, providerRemainingPercent } from './quota-watch.mjs';
import { buildContract, formatContract, contractRequest } from './handoff-contract.mjs';
import { loadPolicy, stepFallback } from '../core/agent-policy.mjs';
import { noteLateResult, normalizeLateResults, verifyResult } from './verify-result.mjs';
import { CHECK_REASONS, countText } from '../core/check-report.mjs';
import { attemptId } from '../core/ids.mjs';
import { agentOutcome } from '../core/step-end.mjs';
import { STEP_NAMES, stepName } from '../core/state-names.mjs';
import { canDismiss, pruneDismissed, runDismissKey } from '../core/run-attention.mjs';
import { durationText } from '../core/time-format.mjs';

export const STEP_KINDS = ['agent', 'verify', 'parallel'];
const RUN_STATUSES = ['pending', 'running', 'awaiting_gate', 'awaiting_choice', 'interrupted', 'completed', 'failed', 'aborted'];
const STEP_STATUSES = ['pending', 'running', 'choosing', 'completed', 'failed', 'skipped'];
export const FINISHED = ['completed', 'failed', 'aborted'];
// 전체 중단할 것이 남아 있지 않은 상태. 실패는 다시 실행할 수 있으므로 여기에 넣지 않는다.
const CLOSED = ['completed', 'aborted'];

// 재사용 역할 템플릿(단계 하나의 틀). 사용자가 만든 역할은 같은 저장소(presetStoreKey)의 roles에 더한다.
export const ROLE_TEMPLATES = [
  { id: 'design', title: '설계', kind: 'agent', provider: 'agy', instruction: '코드를 수정하지 말고 목표를 달성하기 위한 변경 계획, 수정 대상 파일, 주의할 엣지 케이스를 간결하게 설계하세요.' },
  { id: 'implement', title: '구현', kind: 'agent', provider: 'claude', instruction: '목표를 달성하도록 코드를 구현하고 필요한 단위 테스트를 추가·실행하세요.' },
  { id: 'review', title: '리뷰·보완', kind: 'agent', provider: 'codex', instruction: '앞선 구현의 git diff와 테스트를 검토해 버그·경계 조건 누락·회귀 위험을 찾고, 필요한 보완을 직접 적용한 뒤 테스트로 검증하세요.' },
  { id: 'verify', title: '검증', kind: 'verify', instruction: '' },
  { id: 'parallel-implement', title: '병렬 구현', kind: 'parallel', providers: ['claude', 'codex'], instruction: '목표를 구현하고 테스트를 추가·실행하세요. 다른 에이전트도 다른 worktree에서 같은 목표를 맡고 있으니, 이 worktree 안에서만 작업하세요.' }
];

const role = id => ROLE_TEMPLATES.find(item => item.id === id);
const fromRole = (id, extra = {}) => { const { id: _, ...rest } = role(id); return { id, ...rest, ...extra }; };

export const PIPELINE_PRESETS = [
  {
    id: 'implement-review',
    name: '구현 → 다른 에이전트 리뷰',
    description: '한 에이전트가 구현하고 다른 에이전트가 같은 폴더에서 변경 사항을 검토·보완합니다.',
    steps: [
      fromRole('implement', { instruction: '목표를 달성하도록 코드를 구현하고 필요한 단위 테스트를 추가·실행하세요. 완료 시 변경 요약과 남은 확인 사항을 정리하세요.' }),
      fromRole('review')
    ]
  },
  {
    id: 'design-implement-review',
    name: '설계 → 구현 → 리뷰',
    description: '설계 계획을 먼저 세운 뒤 구현과 교차 리뷰까지 순서대로 진행합니다.',
    steps: [
      fromRole('design'),
      fromRole('implement', { instruction: '앞선 설계를 바탕으로 코드를 구현하고 단위 테스트를 작성·실행하세요.' }),
      fromRole('review', { title: '리뷰', instruction: '현재 변경 사항과 테스트를 검토해 결함·누락을 보완하고 최종 검증 결과를 요약하세요.' })
    ]
  },
  {
    id: 'implement-review-verify',
    name: '구현 → 리뷰 → 테스트 검증',
    description: '구현과 교차 리뷰 뒤 실행 프로필(테스트 명령)로 검증합니다. 실패하면 출력을 붙여 리뷰 단계로 한 번 되돌립니다.',
    steps: [
      fromRole('implement', { instruction: '목표 기능을 구현하고 관련 테스트를 작성하세요.' }),
      fromRole('review', { title: '리뷰', instruction: '현재 변경 사항을 비판적으로 검토해 결함이나 누락된 경계 조건을 수정하세요.' }),
      fromRole('verify')
    ]
  },
  {
    id: 'parallel-compare-verify',
    name: '병렬 구현(두 worktree) → 비교 → 검증',
    description: '같은 목표를 두 에이전트가 각자 worktree에서 구현하고, 비교 화면에서 고른 뒤 테스트로 검증합니다.',
    steps: [fromRole('parallel-implement'), fromRole('verify')]
  }
];

const label = id => globalThis.hermitAgents?.short?.(id) || { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }[id] || id;
const text = (value, max = 4000) => String(value ?? '').slice(0, max);
const tail = (value, max = 4000) => { const s = String(value ?? ''); return s.length > max ? '…' + s.slice(-max) : s; };
// 검증 출력은 끝(실패 요약·종료 코드)이 중요하다. changes.cjs의 verifyProfile도 마지막 8000자를 남긴다. 그 밖의 출력은 앞부분.
const keepOutput = (step, value) => (step?.kind === 'verify' ? tail(value, 6000) : text(value, 6000));

// 병렬 단계에서 비교 화면으로 실제로 합친 파일(선별 병합 결과). 고르기를 끝낼 때 이 기록을 근거로 요약한다.
function normalizeApplied(raw = {}) {
  const files = list => (Array.isArray(list) ? list.filter(item => typeof item === 'string').map(item => item.slice(0, 260)).slice(-50) : []);
  const count = Number.isInteger(raw.count) && raw.count >= 0 ? raw.count : 0;
  return { copied: files(raw.copied), deleted: files(raw.deleted), count, at: Number.isFinite(raw.at) ? raw.at : 0 };
}
export function noteAppliedMerge(run, { copied = [], deleted = [], at = Date.now() } = {}) {
  if (!run || run.status !== 'awaiting_choice') return false;
  const step = run.steps?.[run.currentIndex];
  if (!step || step.kind !== 'parallel') return false;
  const prev = normalizeApplied(step.applied);
  const added = (Array.isArray(copied) ? copied.length : 0) + (Array.isArray(deleted) ? deleted.length : 0);
  if (!added) return false;
  step.applied = normalizeApplied({ copied: [...prev.copied, ...copied], deleted: [...prev.deleted, ...deleted], count: prev.count + added, at });
  return true;
}
// 고르기를 끝낼 때의 요약: 합친 기록이 있으면 파일을 적고, 없으면 반영했다고 쓰지 않는다.
// changed: 병렬 단계 시작 때와 지금 작업 폴더의 작업 트리 지문이 다른가(true·false, 모르면 null). 후보 기준 커밋이 다르면 적는다.
export function choiceSummary(run, { changed = null } = {}) {
  const step = run.steps[run.currentIndex];
  const finished = (step.lanes ?? []).filter(lane => lane.status === 'done').map(lane => label(lane.provider)).join(', ');
  const applied = step.applied;
  const bases = [...new Set((step.lanes ?? []).filter(lane => lane.status === 'done' && lane.base).map(lane => lane.base))];
  const baseNote = bases.length > 1
    ? ' 후보의 기준 커밋이 서로 다릅니다(' + step.lanes.filter(lane => lane.base).map(lane => `${label(lane.provider)} ${lane.base.slice(0, 7)}`).join(', ') + ').'
    : '';
  const folderNote = changed === true ? ' 작업 폴더의 파일이 병렬 단계 시작 때와 달라진 것을 확인했습니다.'
    : changed === false ? ' 작업 폴더의 파일은 병렬 단계 시작 때와 같습니다.' : '';
  if (applied?.count) {
    const names = [...applied.copied, ...applied.deleted.map(file => file + '(삭제)')];
    const shown = names.slice(-12).join(', ');
    return `병렬 단계(${finished})의 결과 중 파일 ${applied.count}개를 비교 화면에서 ${run.cwd}에 합쳤습니다: ${shown}${applied.count > 12 ? ' 외' : ''}.${folderNote}${baseNote}`;
  }
  if (changed === true) return `병렬 단계(${finished})의 결과를 비교 화면에서 합친 기록은 없지만 ${run.cwd}의 파일이 병렬 단계 시작 때와 달라졌습니다(다른 방법으로 반영한 것으로 봅니다).${baseNote}`;
  return `병렬 단계(${finished})의 결과를 비교 화면에서 ${run.cwd}에 합친 기록이 없습니다. 사용자가 확인하고 다음 단계로 넘겼습니다(실제 반영은 git 상태로 확인하세요).${folderNote}${baseNote}`;
}

// 작업 근거(인계 근거·검증 유효성): main/ipc/work-evidence.cjs가 돌려주는 { head, branch, tree, at }.
// tree는 작업 폴더 전체(추적·새 파일, .gitignore 제외)의 지문이다. 같으면 파일 내용이 같다.
const shaPattern = /^[0-9a-f]{40,64}$/i;
export function normalizeEvidence(raw) {
  if (!raw || typeof raw !== 'object' || !shaPattern.test(raw.tree ?? '')) return null;
  return {
    head: shaPattern.test(raw.head ?? '') ? raw.head.toLowerCase() : null,
    branch: text(raw.branch, 200),
    tree: raw.tree.toLowerCase(),
    at: Number.isFinite(raw.at) ? raw.at : 0
  };
}
export function formatEvidence(evidence) {
  if (!evidence) return '';
  const time = evidence.at ? new Date(evidence.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
  return [evidence.branch && '브랜치 ' + evidence.branch, evidence.head ? 'HEAD ' + evidence.head.slice(0, 7) : 'HEAD 없음',
    '작업 트리 ' + evidence.tree.slice(0, 7), time].filter(Boolean).join(' · ');
}
// 검증 뒤 작업 트리가 바뀌었으면 그 검증은 '이전 상태의 검증'이다. 새로 이전 상태가 된 검증 단계를 돌려준다.
export function markStaleVerifications(run, current) {
  const now = normalizeEvidence(current);
  if (!now) return [];
  const fresh = [];
  for (const step of run.steps) {
    if (step.kind !== 'verify' || !step.evidence?.tree) continue;
    const was = step.evidence.stale === true;
    step.evidence.stale = step.evidence.tree !== now.tree;
    if (step.evidence.stale && !was) fresh.push(step);
  }
  return fresh;
}
// 시도 기록(재시도와 이전 실행의 관계): 시작·끝의 작업 트리 지문을 남겨, 그 시도가 파일을 바꿨는지 본다. 최근 10개.
export function noteAttemptStart(step, { provider = '', evidence = null, at = Date.now(), workflowId = null } = {}) {
  const entry = { attempt: step.attempts, attemptId: attemptId(workflowId, step.id, step.attempts), provider: text(provider, 20), startedAt: at, endedAt: 0, before: normalizeEvidence(evidence)?.tree ?? null, after: null, result: '' };
  step.history = [...(Array.isArray(step.history) ? step.history : []), entry].slice(-10);
  return entry;
}
export function noteAttemptEnd(step, { result = '', evidence = null, at = Date.now() } = {}) {
  const entry = Array.isArray(step.history) ? step.history.at(-1) : null;
  if (!entry || entry.result) return null;
  entry.result = text(result, 20) || 'ended';
  entry.endedAt = at;
  entry.after = normalizeEvidence(evidence)?.tree ?? null;
  return entry;
}
// 그 시도에서 작업 폴더 파일이 바뀌었는가(true·false, 지문이 없으면 null).
export const attemptChanged = entry => (entry?.before && entry?.after ? entry.before !== entry.after : null);
function normalizeHistory(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-10).filter(item => item && typeof item === 'object').map(item => ({
    attempt: Number.isInteger(item.attempt) ? item.attempt : 0,
    attemptId: typeof item.attemptId === 'string' && item.attemptId.length <= 200 ? item.attemptId : null,
    provider: text(item.provider, 20),
    startedAt: Number.isFinite(item.startedAt) ? item.startedAt : 0,
    endedAt: Number.isFinite(item.endedAt) ? item.endedAt : 0,
    before: shaPattern.test(item.before ?? '') ? item.before : null,
    after: shaPattern.test(item.after ?? '') ? item.after : null,
    result: text(item.result, 20),
    ...(item.usage ? {usage:item.usage,resources:item.resources,promptMs:item.promptMs,promptChars:item.promptChars,baseline:item.baseline} : {})
  }));
}
function normalizeVerifyEvidence(raw) {
  const base = normalizeEvidence(raw);
  if (!base) return null;
  return {
    ...base,
    command: text(raw.command, 500),
    verdict: ['통과', '실패', '판정 불가', '건너뜀'].includes(raw.verdict) ? raw.verdict : '판정 불가',
    duration: Number.isFinite(raw.duration) ? raw.duration : 0,
    changedDuringRun: raw.changedDuringRun === true,
    ...(typeof raw.reason === 'string' && Object.hasOwn(CHECK_REASONS, raw.reason) ? { reason: raw.reason } : {}),
    ...(raw.counts && ['total', 'failed', 'skipped', 'ran'].every(key => Number.isInteger(raw.counts[key])) ? { counts: { total: raw.counts.total, failed: raw.counts.failed, skipped: raw.counts.skipped, ran: raw.counts.ran } } : {}),
    ...(Number.isInteger(raw.exitCode) ? { exitCode: raw.exitCode } : {}),
    stale: raw.stale === true
  };
}

// 단계 틀(프리셋·역할)을 실행용 단계로. 실행 상태 칸은 비운다.
// 모델 ID와 추론 수준은 CLI 인자로 넘어가므로 글자를 좁게 허용한다(셸을 거치지 않아도 이상한 값은 받지 않는다).
const modelPattern = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]{0,79}$/;
const effortPattern = /^[a-z]{2,12}$/;
export function stepModelFor(step) {
  if (step?.kind !== 'agent' || (step.modelFor ?? step.provider) !== step.provider) return { model: null, effort: null };
  return { model: step.model ?? null, effort: step.effort ?? null };
}

export function normalizeStep(step = {}, index = 0) {
  const kind = STEP_KINDS.includes(step.kind) ? step.kind : 'agent';
  const provider = PROVIDERS.includes(step.provider) ? step.provider : 'claude';
  const providers = [...new Set((Array.isArray(step.providers) ? step.providers : []).filter(p => PROVIDERS.includes(p)))];
  while (kind === 'parallel' && providers.length < 2) providers.push(PROVIDERS.find(p => !providers.includes(p)));
  return {
    id: String(step.id || 'step-' + (index + 1)).slice(0, 60),
    title: text(step.title || (kind === 'verify' ? '검증' : '단계 ' + (index + 1)), 60),
    kind,
    provider,
    ...(kind === 'parallel' ? { providers: providers.slice(0, 2) } : {}),
    instruction: text(step.instruction, 4000),
    gate: typeof step.gate === 'boolean' ? step.gate : null,
    // O5: 단계마다 모델·추론(에이전트 단계만). 모델을 고른 에이전트(modelFor)와 실제로 시작하는 에이전트가 다르면 쓰지 않는다.
    ...(kind === 'agent' && modelPattern.test(String(step.model ?? '')) ? { model: String(step.model) } : {}),
    ...(kind === 'agent' && effortPattern.test(String(step.effort ?? '')) ? { effort: String(step.effort) } : {}),
    ...(kind === 'agent' && (step.model || step.effort) ? { modelFor: PROVIDERS.includes(step.modelFor) ? step.modelFor : provider } : {}),
    ...(kind === 'verify' ? { command: text(step.command, 500), profileName: text(step.profileName, 80) } : {})
  };
}

function freshStep(step, index) {
  const base = normalizeStep(step, index);
  return {
    ...base,
    status: 'pending', // pending | running | choosing(병렬: 고르는 중) | completed | failed | skipped
    taskId: null,
    triedProviders: [],
    attempts: 0,
    history: [],
    summary: '',
    contract: null,
    output: '',
    error: '',
    ...(base.kind === 'parallel' ? { lanes: base.providers.map(provider => ({ provider, taskId: null, status: 'pending', cwd: '' })) } : {})
  };
}

export function createPipelineRun({
  presetId,
  presetName,
  goal = '',
  cwd = '',
  steps,
  autoAdvance = false,
  allowFallback = true,
  fallbackOrder = PROVIDERS,
  maxRetries = 1,
  now = Date.now()
} = {}) {
  const custom = Array.isArray(steps) && steps.length;
  // 단계를 직접 주면 프리셋 이름을 지어내지 않는다(presetId를 같이 준 경우만 그 이름).
  const preset = PIPELINE_PRESETS.find(item => item.id === presetId) ?? (custom ? null : PIPELINE_PRESETS[0]);
  const sourceSteps = custom ? steps : preset.steps;
  const order = [...new Set([...(Array.isArray(fallbackOrder) ? fallbackOrder : PROVIDERS), ...PROVIDERS])]
    .filter(p => PROVIDERS.includes(p));
  const id = 'pipe-' + now + '-' + Math.random().toString(36).slice(2, 7);
  return {
    version: 2,
    id,
    handoffGroup: id,
    presetId: preset?.id ?? String(presetId ?? 'custom'),
    presetName: text(presetName ?? preset?.name ?? '사용자 파이프라인', 80),
    goal: String(goal ?? '').trim().slice(0, 8000),
    cwd: String(cwd ?? '').trim(),
    autoAdvance: autoAdvance === true,
    allowFallback: allowFallback !== false,
    fallbackOrder: order,
    maxRetries: Math.max(0, Math.min(3, Number.isInteger(maxRetries) ? maxRetries : 1)),
    retries: 0,
    retry: null, // { stepIndex, fromIndex, command, output, attempt }
    status: 'pending', // RUN_STATUSES
    currentIndex: 0,
    createdAt: now,
    updatedAt: now,
    steps: sourceSteps.map(freshStep)
  };
}

// 저장했던 실행을 다시 읽는다(모양이 틀리면 null). 실행 상태 칸은 그대로 둔다.
export function normalizeSavedRun(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^pipe-/.test(raw.id) || !Array.isArray(raw.steps) || !raw.steps.length) return null;
  const steps = raw.steps.slice(0, 12).map((step, index) => {
    const fresh = freshStep(step, index);
    const lanes = fresh.lanes && Array.isArray(step.lanes)
      ? fresh.lanes.map((lane, i) => ({ ...lane, ...(step.lanes[i]?.metrics ? {metrics:step.lanes[i].metrics} : {}), taskId: typeof step.lanes[i]?.taskId === 'string' ? step.lanes[i].taskId : null,
        ...(shaPattern.test(step.lanes[i]?.base ?? '') ? { base: step.lanes[i].base } : {}),
        status: ['pending', 'running', 'done', 'failed'].includes(step.lanes[i]?.status) ? step.lanes[i].status : 'pending', cwd: text(step.lanes[i]?.cwd, 400) }))
      : fresh.lanes;
    return {
      ...fresh,
      status: STEP_STATUSES.includes(step.status) ? step.status : 'pending',
      taskId: typeof step.taskId === 'string' ? step.taskId : null,
      triedProviders: Array.isArray(step.triedProviders) ? step.triedProviders.filter(p => PROVIDERS.includes(p)) : [],
      attempts: Number.isInteger(step.attempts) ? step.attempts : 0,
      summary: text(step.summary, 6000),
      contract: step.contract && typeof step.contract === 'object' ? step.contract : null,
      output: text(step.output, 6000),
      error: text(step.error, 1000),
      ...(lanes ? { lanes } : {}),
      ...(lanes && step.applied && typeof step.applied === 'object' ? { applied: normalizeApplied(step.applied) } : {}),
      ...(lanes && normalizeEvidence(step.baseEvidence) ? { baseEvidence: normalizeEvidence(step.baseEvidence) } : {}),
      ...(fresh.kind === 'verify' && normalizeVerifyEvidence(step.evidence) ? { evidence: normalizeVerifyEvidence(step.evidence) } : {}),
      history: normalizeHistory(step.history),
      ...(step.skippedReason === 'no-profile' ? { skippedReason: 'no-profile' } : {}),
      ...(Array.isArray(step.lateResults) && step.lateResults.length ? { lateResults: normalizeLateResults(step.lateResults) } : {})
    };
  });
  const currentIndex = Math.min(Math.max(0, Number(raw.currentIndex) || 0), steps.length - 1);
  return {
    version: 2,
    id: raw.id,
    commandVersion:Number.isSafeInteger(raw.commandVersion)?raw.commandVersion:0,
    commands: restoreCommands(raw.commands),
    handoffGroup: typeof raw.handoffGroup === 'string' ? raw.handoffGroup : raw.id,
    presetId: text(raw.presetId, 80),
    presetName: text(raw.presetName, 80),
    goal: text(raw.goal, 8000),
    cwd: text(raw.cwd, 400),
    autoAdvance: raw.autoAdvance === true,
    allowFallback: raw.allowFallback !== false,
    fallbackOrder: Array.isArray(raw.fallbackOrder) ? raw.fallbackOrder.filter(p => PROVIDERS.includes(p)) : [...PROVIDERS],
    maxRetries: Number.isInteger(raw.maxRetries) ? Math.max(0, Math.min(3, raw.maxRetries)) : 1,
    retries: Number.isInteger(raw.retries) ? raw.retries : 0,
    retry: raw.retry && typeof raw.retry === 'object' ? raw.retry : null,
    status: RUN_STATUSES.includes(raw.status) ? raw.status : 'interrupted',
    ...(typeof raw.dismissed === 'string' ? { dismissed: raw.dismissed.slice(0, 120) } : {}),
    currentIndex,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    events: normalizeEvents(raw.events),
    steps
  };
}

// 앞의 인계 칸을 쓸 단계: 바로 앞에서부터 거슬러 결과가 있는 단계.
function previousStepWithResult(run, stepIndex) {
  for (let index = stepIndex - 1; index >= 0; index--) {
    const step = run.steps[index];
    if (step.contract?.structured || step.summary) return step;
  }
  return null;
}

// options.lane: 병렬 단계에서 이 에이전트가 맡은 worktree(작업 폴더는 그 worktree다).
export function buildPipelineStepPrompt(run, stepIndex, previousContext = null, { lane = null } = {}) {
  const step = run?.steps?.[stepIndex];
  if (!step) return '';
  const prevStep = stepIndex > 0 ? run.steps[stepIndex - 1] : null;
  const withResult = previousStepWithResult(run, stepIndex) ?? prevStep;
  const contract = withResult?.contract?.structured ? withResult.contract.fields : null;
  const prevSummary = contract ? '' : (previousContext?.lastAssistantSummary || withResult?.summary || '').trim().slice(0, 3500);
  const branch = previousContext?.git?.branch || '';
  const shortstat = previousContext?.git?.shortstat || '';
  const commits = Array.isArray(previousContext?.git?.commits) ? previousContext.git.commits.slice(0, 10) : [];
  const statusFiles = Array.isArray(previousContext?.git?.statusFiles) ? previousContext.git.statusFiles.slice(0, 50) : [];
  const retry = run.retry && run.retry.stepIndex === stepIndex ? run.retry : null;

  const parts = [
    `[다단계 오케스트레이션 · 단계 ${stepIndex + 1}/${run.steps.length}: ${step.title}]`,
    lane ? '이 단계는 두 에이전트가 각자 다른 worktree에서 같은 목표를 맡습니다. 지금 폴더(이 worktree) 안에서만 작업하세요.' : run.cwd && `작업 폴더: ${run.cwd}`,
    branch && !lane && `브랜치: ${branch}${shortstat ? ` (${shortstat})` : ''}`,
    run.goal && `## 전체 목표\n${run.goal.slice(0, 2000)}`,
    step.instruction && `## 이번 단계 지시\n${step.instruction}`,
    retry && `## 검증 실패 — 고쳐 주세요 (재시도 ${retry.attempt}/${run.maxRetries})\n검증 명령: ${retry.command}${retry.evidence ? `\n검증한 상태: ${retry.evidence}` : ''}\n\`\`\`\n${tail(retry.output, 3000)}\n\`\`\``,
    contract && `## 이전 단계(${withResult.title}) 인계\n${formatContract(contract, { heading: '###' })}`,
    prevSummary && `## 이전 단계(${withResult?.title ?? '이전'}) 결과 요약\n${prevSummary}`,
    commits.length && `## 최근 커밋\n${commits.map(c => '- ' + c).join('\n')}`,
    statusFiles.length && !contract?.changed && `## 현재 변경 파일\n${statusFiles.map(f => '- ' + f).join('\n')}`,
    contractRequest()
  ];
  return parts.filter(Boolean).join('\n\n');
}

function nextOrGate(run) {
  if (run.currentIndex + 1 >= run.steps.length) {
    run.status = 'completed';
    return { action: 'done', stepIndex: run.currentIndex };
  }
  run.currentIndex += 1;
  const nextStep = run.steps[run.currentIndex];
  nextStep.status = 'pending';
  const gated = nextStep.gate ?? !run.autoAdvance;
  run.status = gated ? 'awaiting_gate' : 'running';
  return { action: gated ? 'gate' : 'next', stepIndex: run.currentIndex, provider: nextStep.provider };
}

// outcome: { ok, summary?, contract?, error?, verdict?('통과'|'실패'|'판정 불가'), output?, usageData?, agyExhausted? }
// 반환: { action: 'next' | 'gate' | 'retry' | 'fallback' | 'done' | 'failed', stepIndex, provider?, error? }
export function advancePipelineStep(run, outcome = {}) {
  if (!run || FINISHED.includes(run.status)) {
    return { action: run?.status === 'completed' ? 'done' : 'failed', stepIndex: run?.currentIndex ?? 0 };
  }
  const step = run.steps[run.currentIndex];
  if (!step) {
    run.status = 'completed';
    return { action: 'done', stepIndex: run.currentIndex };
  }
  if (step.kind === 'agent' && !step.triedProviders.includes(step.provider)) step.triedProviders.push(step.provider);

  // D2: 검증 단계에 실행 프로필이 없으면 실패가 아니라 '건너뜀(프로필 없음)'으로 두고 다음으로 간다.
  if (outcome.ok && outcome.skipped && step.kind === 'verify') {
    step.status = 'skipped';
    step.skippedReason = 'no-profile';
    step.summary = String(outcome.summary ?? '').trim().slice(0, 6000);
    step.error = '';
    return nextOrGate(run);
  }
  if (outcome.ok) {
    step.status = 'completed';
    step.summary = String(outcome.summary ?? '').trim().slice(0, 6000);
    step.contract = outcome.contract ?? null;
    step.output = keepOutput(step, outcome.output);
    step.error = '';
    // 재시도로 되돌아온 단계가 끝나면 실패 출력은 다 쓴 것이다.
    if (run.retry && run.retry.stepIndex === run.currentIndex) run.retry = null;
    return nextOrGate(run);
  }

  step.error = String(outcome.error ?? '단계 실행에 실패했습니다.').slice(0, 1000);
  step.output = keepOutput(step, outcome.output);

  if (step.kind === 'verify') {
    // 자동 재시도는 '실패'(테스트가 졌다)에만. '판정 불가'(명령 오류·시간 초과)는 멈추고 묻는다.
    let target = -1;
    for (let index = run.currentIndex - 1; index >= 0; index--) if (run.steps[index].kind === 'agent') { target = index; break; }
    if (outcome.verdict === '실패' && target >= 0 && run.retries < run.maxRetries) {
      run.retries += 1;
      run.retry = { stepIndex: target, fromIndex: run.currentIndex, command: step.command, output: tail(outcome.output, 4000), attempt: run.retries,
        evidence: step.evidence ? formatEvidence(step.evidence) : '' };
      step.status = 'pending';
      for (let index = target; index < run.currentIndex; index++) run.steps[index].status = 'pending';
      run.currentIndex = target;
      run.status = 'running';
      return { action: 'retry', stepIndex: target, provider: run.steps[target].provider };
    }
    step.status = 'failed';
    run.status = 'failed';
    return { action: 'failed', stepIndex: run.currentIndex, error: step.error };
  }

  // CLI가 끝나거나 터미널이 닫힌 것은 한도 문제가 아니므로 다른 에이전트로 저절로 넘기지 않고 사용자에게 묻는다.
  if (step.kind === 'agent' && !step.model && run.allowFallback && !outcome.gone) {
    const remainingOrder = run.fallbackOrder.filter(p => !step.triedProviders.includes(p));
    if (remainingOrder.length) {
      const { recommended, hasAvailable } = pickFallbackProvider(step.provider, {
        fallbackOrder: remainingOrder,
        usageData: outcome.usageData,
        agyExhausted: outcome.agyExhausted
      });
      const candidate = hasAvailable && recommended && !step.triedProviders.includes(recommended)
        ? recommended
        : remainingOrder[0];
      if (candidate) {
        step.provider = candidate;
        step.status = 'running';
        run.status = 'running';
        return { action: 'fallback', stepIndex: run.currentIndex, provider: candidate };
      }
    }
  }

  step.status = 'failed';
  run.status = 'failed';
  return { action: 'failed', stepIndex: run.currentIndex, error: step.error };
}

// 병렬 단계의 한 갈래가 끝났다. 모두 끝나면 하나라도 성공했는지에 따라 고르기 또는 실패.
// 반환: { allDone, anyOk }
export function settleParallelLane(run, stepIndex, laneIndex, ok) {
  const step = run.steps[stepIndex];
  const lane = step?.lanes?.[laneIndex];
  if (!lane || lane.status !== 'running') return { allDone: false, anyOk: false, ignored: true };
  lane.status = ok ? 'done' : 'failed';
  const allDone = step.lanes.every(item => item.status === 'done' || item.status === 'failed');
  const anyOk = step.lanes.some(item => item.status === 'done');
  if (allDone && anyOk && run.currentIndex === stepIndex) {
    step.status = 'choosing';
    run.status = 'awaiting_choice';
  }
  return { allDone, anyOk };
}

// 실패·중단(앱 재시작으로 끊김) 뒤 현재 단계를 다시 돌릴 수 있게 되돌린다.
export function resetCurrentStep(run) {
  const step = run?.steps?.[run.currentIndex];
  if (!step || run.status === 'completed') return false;
  step.status = 'pending';
  step.error = '';
  if (step.lanes) for (const lane of step.lanes) { lane.status = 'pending'; lane.taskId = null; lane.cwd = ''; }
  run.status = 'awaiting_gate';
  return true;
}

// 한도 인지(설계 §7.2): agent 단계를 시작하기 전에 남은 사용량(5시간·주간 중 적은 쪽)이 reserve% 이하인 에이전트는
// 대체 순서에서 여유 있는 에이전트로 바꾼다. 사용량을 모르면(조회 전·미설치) 바꾸지 않는다. 대체를 끈 실행은 그대로.
export function providerForStart(run, step, { usageData = null, agyExhausted = null, reserve = 10 } = {}) {
  const current = step?.provider;
  const remaining = providerRemainingPercent(current, usageData, agyExhausted);
  if (step?.kind !== 'agent' || step.model || !run?.allowFallback || remaining === null || remaining > reserve) return { provider: current, switched: false, remaining };
  for (const candidate of run.fallbackOrder.filter(p => p !== current)) {
    const left = providerRemainingPercent(candidate, usageData, agyExhausted);
    if (left !== null && left > reserve) return { provider: candidate, switched: true, remaining, from: current, left };
  }
  return { provider: current, switched: false, remaining };
}

export function pipelineProgress(run) {
  const total = run?.steps?.length ?? 0;
  const done = (run?.steps ?? []).filter(s => s.status === 'completed').length;
  const current = run?.steps?.[run.currentIndex] ?? null;
  return { done, total, current, status: run?.status ?? 'pending' };
}

// 사람이 읽는 상태(왼쪽 목록 묶음 머리줄·현황판·탭).
// ── 실행 타임라인(Phase 4, OR-14·F20) ─────────────────────────────
// 알릴 때마다 직전 상태(실행 상태·단계 상태)와 비교해 바뀐 것을 run.events에 남긴다(최근 80개). 단계 코드 곳곳에
// 기록 호출을 넣지 않아도 시작·완료·실패·승인 대기·고르기·끊김·중단이 같은 모양으로 남는다.
const maxEvents = 80;
export function stateOf(run) {
  return { status: run?.status ?? '', steps: (run?.steps ?? []).map(step => step.status) };
}

export function diffEvents(previous, run, at = Date.now()) {
  if (!run) return [];
  const events = [];
  const steps = run.steps ?? [];
  steps.forEach((step, index) => {
    const before = previous?.steps?.[index] ?? 'pending';
    if (before === step.status) return;
    const who = step.kind === 'verify' ? (step.profileName || '테스트') : step.kind === 'parallel' ? (step.providers ?? []).join('·') : (step.provider ?? '');
    const name = `${index + 1}.${step.title}`;
    const line = {
      running: `${name} 시작(${who})${step.attempts > 1 ? ` · ${step.attempts}회째` : ''}`,
      choosing: `${name} 결과 고르기`,
      completed: `${name} 완료` + (step.kind === 'verify' && step.evidence ? ` · ${formatEvidence(step.evidence)}` : ''),
      failed: `${name} 실패` + (step.error ? ` · ${step.error.split(/\r?\n/, 1)[0].slice(0, 120)}` : ''),
      skipped: `${name} 건너뜀` + (step.skippedReason === 'no-profile' ? '(프로필 없음)' : ''),
      pending: `${name} 대기로 되돌림`
    }[step.status];
    if (line) events.push({ at, step: index, kind: step.status, text: line });
  });
  if (previous && previous.status !== run.status) {
    const line = { awaiting_gate: '승인 대기', awaiting_choice: '결과 고르기 대기', interrupted: '끊김(재개·다시 실행 가능)', completed: '파이프라인 완료',
      failed: '파이프라인 실패', aborted: '전체 중단', running: previous.status === 'pending' ? '파이프라인 시작' : '진행 재개' }[run.status];
    if (line) events.push({ at, step: run.currentIndex ?? null, kind: 'run-' + run.status, text: line });
  }
  return events;
}

export function noteEvents(run, previous, at = Date.now()) {
  const events = diffEvents(previous, run, at);
  if (events.length) run.events = [...(Array.isArray(run.events) ? run.events : []), ...events].slice(-maxEvents);
  return events;
}

export function normalizeEvents(list) {
  return (Array.isArray(list) ? list : []).filter(item => item && Number.isFinite(item.at) && typeof item.text === 'string').slice(-maxEvents)
    .map(item => ({ at: item.at, step: Number.isInteger(item.step) ? item.step : null, kind: text(item.kind, 30), text: text(item.text, 300) }));
}

// 타임라인 줄: 시각 · 지난 시간(시작부터) · 내용. 단계 걸린 시간은 시작~끝 사건으로 센다.
export function timelineRows(run) {
  const events = normalizeEvents(run?.events);
  const start = events[0]?.at ?? run?.createdAt ?? 0;
  const startedAt = new Map();
  return events.map(event => {
    let duration = null;
    if (event.kind === 'running' && event.step !== null) startedAt.set(event.step, event.at);
    if (['completed', 'failed', 'choosing'].includes(event.kind) && startedAt.has(event.step)) duration = event.at - startedAt.get(event.step);
    return { ...event, offset: event.at - start, duration };
  });
}

export function pipelineStatusText(run) {
  const { done, total, current } = pipelineProgress(run);
  const word = {
    ...STEP_NAMES, running: current ? current.title + ' 진행 중' : '진행 중', awaiting_choice: '결과 고르기',
    interrupted: '끊김(재개·다시 실행)'
  }[run?.status] ?? '';
  return `${Math.min(done + (run?.status === 'completed' ? 0 : 1), total)}/${total} · ${word}`;
}

// ── 사용자 프리셋·역할(설계 §7.2 '사용자 프리셋', 5단계 '재사용 역할 템플릿') ──
// localStorage(상태 파일로 함께 저장) { version, presets: [{ id, name, description, scope: 'global'|<프로젝트 키>, steps }], roles: [...] }
export const presetStoreKey = 'hermit-pipeline-presets-v1';
const templateStep = (step, index) => {
  const { id, title, kind, provider, providers, instruction, gate, profileName } = normalizeStep(step, index);
  return { id, title, kind, provider, ...(providers ? { providers } : {}), instruction, gate, ...(kind === 'verify' ? { profileName } : {}) };
};

export function normalizePresetStore(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const presets = (Array.isArray(source.presets) ? source.presets : []).filter(p => p && Array.isArray(p.steps) && p.steps.length).slice(0, 50)
    .map(p => ({
      id: /^user-[\w-]{1,40}$/.test(p.id) ? p.id : 'user-' + Math.random().toString(36).slice(2, 10),
      name: text(p.name || '내 파이프라인', 80),
      description: text(p.description, 300),
      scope: typeof p.scope === 'string' && p.scope ? p.scope.slice(0, 400) : 'global',
      steps: p.steps.slice(0, 12).map(templateStep)
    }));
  const roles = (Array.isArray(source.roles) ? source.roles : []).filter(r => r && typeof r === 'object').slice(0, 50)
    .map((r, index) => ({ ...templateStep(r, index), id: /^role-[\w-]{1,40}$/.test(r.id) ? r.id : 'role-' + Math.random().toString(36).slice(2, 10) }));
  return { version: 1, presets, roles };
}

// 이 프로젝트에서 고를 수 있는 프리셋: 기본 + 전역 + 이 프로젝트 것.
export function presetsFor(store, projectKey = '') {
  const own = normalizePresetStore(store).presets.filter(p => p.scope === 'global' || (projectKey && p.scope === projectKey));
  return [...PIPELINE_PRESETS.map(p => ({ ...p, builtin: true, scope: 'builtin' })), ...own];
}

export function rolesFor(store) {
  return [...ROLE_TEMPLATES.map(r => ({ ...r, builtin: true })), ...normalizePresetStore(store).roles];
}

export function upsertPreset(store, preset) {
  const next = normalizePresetStore(store);
  const [clean] = normalizePresetStore({ presets: [preset] }).presets;
  if (!clean) return next;
  const index = next.presets.findIndex(p => p.id === clean.id);
  if (index >= 0) next.presets[index] = clean; else next.presets.push(clean);
  return next;
}

export function removePreset(store, id) {
  const next = normalizePresetStore(store);
  next.presets = next.presets.filter(p => p.id !== id);
  return next;
}

export function upsertRole(store, roleValue) {
  const next = normalizePresetStore(store);
  const [clean] = normalizePresetStore({ roles: [roleValue] }).roles;
  if (!clean) return next;
  const index = next.roles.findIndex(r => r.id === clean.id);
  if (index >= 0) next.roles[index] = clean; else next.roles.push(clean);
  return next;
}

// ── 병렬 단계 전 환경 충돌 점검(5단계 'Worktree별 테스트 환경 충돌') ──
// setup: 이 저장소의 worktree 설정 { share, dirs, postCreate }, profiles: 실행 프로필 [{ name, command }]
export function parallelEnvironmentWarnings({ setup = {}, profiles = [] } = {}) {
  const warnings = [];
  const dirs = Array.isArray(setup.dirs) ? setup.dirs : [];
  if (setup.share && dirs.length) {
    warnings.push(`공유 폴더(${dirs.join(', ')})는 정션이라, 한 worktree에서 설치·빌드하면 원본과 다른 worktree도 함께 바뀝니다.`);
    if (/\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|ci|add)\b|\bpip\s+install\b/i.test(setup.postCreate ?? '')) {
      warnings.push(`만든 뒤 명령(${setup.postCreate})이 공유 폴더에 설치합니다. 두 worktree가 동시에 돌면 서로 덮어씁니다.`);
    }
  }
  const ports = new Map();
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    const match = /(?:--port[ =]|(?:^|\s)-p\s+|\bPORT\s*=\s*|localhost:|127\.0\.0\.1:)(\d{2,5})\b/i.exec(profile?.command ?? '');
    if (match) ports.set(profile.name || profile.command, match[1]);
  }
  for (const [name, port] of ports) warnings.push(`실행 프로필 '${name}'이 포트 ${port}를 고정해 두 worktree에서 동시에 띄우면 충돌합니다.`);
  return warnings;
}

export { buildContract };

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const records = new Map(); // runId -> { run, banners: Map<pane, HTMLElement>, timer, countdownLabel, launching }
  const earlyGone = []; // 단계를 시작하는 사이에 온 hermit-agent-gone
  const taskToRun = new Map(); // taskId -> { runId, stepIndex, lane? }
  const shortGoal = run => run.goal.split(/\r?\n/, 1)[0].slice(0, 28) || run.presetName;
  // U6: 대체 여부·순서·여유 기준은 역할 정책(agent-policy.mjs)에서 읽는다. 정책이 아직 없으면 이어받기 설정의 순서로 시작한다.
  const policyFallback = (seedOrder = window.hermitQuotaWatch?.getPrefs?.()?.fallbackOrder ?? null) => stepFallback(loadPolicy(localStorage, { seedOrder }));

  // 폴더 비교 키(main/ipc/folder-key.cjs). main을 못 부르면 문자열로만 맞춘다.
  const plainKey = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  const keyOf = value => (api.folderKey ? api.folderKey(String(value ?? '')).catch(() => plainKey(value)) : Promise.resolve(plainKey(value)));
  // 작업 폴더의 근거(HEAD·작업 트리 지문). Git 폴더가 아니거나 실패하면 null(근거 없이 진행하고 그렇게 적는다).
  const evidenceOf = cwd => (api.workEvidence ? api.workEvidence(String(cwd ?? '')).then(normalizeEvidence, () => null) : Promise.resolve(null));

  // 저장 실패는 콘솔에만 남기지 않고 알린다(실행마다 한 번, 다시 저장되면 풀린다). 저장하지 못하면 앱을 다시 켰을 때
  // 이 실행을 복원하지 못한다.
  // 같은 실행의 저장은 차례로 한다: 저장은 run.json.tmp를 쓰고 이름을 바꾸므로, 겹치면 앞의 이름 바꾸기가 뒤의 임시 파일을
  // 가져가 ENOENT가 난다. 목록에서 지운 실행은 더 저장하지 않는다(지운 뒤 저장이 끝나 다시 살아나지 않게).
  function save(record) {
    if (!api.pipelineSave || record.removed) return;
    const snapshot = structuredClone(record.run);
    record.saveChain = (record.saveChain ?? Promise.resolve()).then(() => record.removed ? undefined : api.pipelineSave(snapshot).then(() => {
      if (record.saveFailed) { record.saveFailed = false; window.toast?.(`'${shortGoal(record.run)}' 파이프라인 상태를 다시 저장했습니다.`, { kind: 'info', timeout: 3000 }); }
    }, error => {
      console.warn('pipeline save', error);
      if (record.saveFailed || record.removed) return;
      record.saveFailed = true;
      window.toast?.(`'${shortGoal(record.run)}' 파이프라인 상태를 저장하지 못했습니다: ${window.ipcMessage?.(error) ?? error?.message ?? error}. 앱을 다시 켜면 이 실행을 복원하지 못할 수 있습니다.`, { kind: 'error', timeout: 9000 });
    }));
  }

  function notify(record, { save: persist = true } = {}) {
    record.run.updatedAt = Date.now();
    pruneDismissed(record.run);
    // 타임라인: 직전 알림 뒤 바뀐 실행·단계 상태를 사건으로 남긴다.
    noteEvents(record.run, record.lastState, record.run.updatedAt);
    record.lastState = stateOf(record.run);
    if (persist) save(record);
    renderRunBanners(record);
    document.dispatchEvent(new CustomEvent('hermit-pipeline-change', { detail: { runId: record.run.id } }));
    window.scheduleSidebarRuns?.();
    window.scheduleAgentsBoard?.();
  }

  function indexTasks(record) {
    record.run.steps.forEach((step, stepIndex) => {
      if (step.taskId) taskToRun.set(step.taskId, { runId: record.run.id, stepIndex });
      step.lanes?.forEach((lane, laneIndex) => { if (lane.taskId) taskToRun.set(lane.taskId, { runId: record.run.id, stepIndex, lane: laneIndex }); });
    });
  }

  function stopAutoTimer(record) {
    if (record?.timer) {
      clearInterval(record.timer);
      record.timer = 0;
    }
  }

  function makeButton(textValue, className, onclick) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.textContent = textValue;
    node.onclick = onclick;
    return node;
  }

  // 실행 상태에 맞는 동작 목록(배너·오케스트레이션 카드·현황판이 같이 쓴다).
  // { label, primary, action, run } 또는 { countdown }. 주 동작(primary)은 많아야 하나다.
  function runActionSpecs(record) {
    const { run } = record;
    const specs = [];
    const step = run.steps[run.currentIndex];
    const spec = (labelText, primary, action, fn) => specs.push({ label: labelText, primary, action, run: fn });
    if (run.status === 'awaiting_gate' && step) {
      spec(`다음: ${step.title}${step.kind === 'agent' ? '(' + label(step.provider) + ')' : ''} 시작`, true, 'approve', approvalAction(run));
    } else if (run.status === 'awaiting_choice') {
      spec('고른 결과로 계속', true, 'choose', () => choose(run.id));
      spec('비교 화면 열기', false, 'open-choice', () => openChoice(run.id));
    } else if (run.status === 'interrupted') {
      const resumable = step?.kind === 'agent' && step.taskId;
      if (resumable) spec('재개(같은 세션)', true, 'resume', () => resume(run.id));
      spec('이 단계 다시 실행', !resumable, 'rerun', () => rerun(run.id));
    } else if (run.status === 'failed') {
      spec('이 단계 다시 실행', true, 'rerun', () => rerun(run.id));
      if (step?.kind === 'agent') spec('다른 에이전트로', false, 'rerun-other', event => pickOtherAgent(run.id, event));
    } else if (run.status === 'running' && record.countdownLabel) {
      specs.push({ countdown: record.countdownLabel });
      spec('일시정지', false, 'pause', () => {
        stopAutoTimer(record);
        record.countdownLabel = '';
        run.status = 'awaiting_gate';
        notify(record);
      });
    } else if (run.status === 'running' && step?.kind === 'agent') {
      spec(run.currentIndex + 1 < run.steps.length ? '다음 단계로' : '완료 처리', false, 'advance', () => handleStepCompletion(record, { ok: true }).catch(window.report));
    }
    // 단계 중단(이 단계만 멈추고 재개·다시 실행할 수 있게)과 전체 중단(파이프라인 끝, 확인 후)을 나눈다.
    if (run.status === 'running' && step) spec('이 단계 중단', false, 'stop-step', () => stopStep(run.id));
    if (!CLOSED.includes(run.status)) spec('전체 중단', false, 'abort', () => confirmAbort(run.id).catch(window.report));
    return specs;
  }

  function runActions(record) {
    return runActionSpecs(record).map(item => {
      if (item.countdown) {
        const countdown = document.createElement('span');
        countdown.className = 'pane-pipeline-countdown';
        countdown.textContent = item.countdown;
        return countdown;
      }
      const node = makeButton(item.label, item.primary ? 'primary' : 'ghost', item.run);
      node.dataset.action = item.action;
      return node;
    });
  }

  // 단계 상태 그림: 문자 기호 대신 왼쪽 목록·탭과 같은 아이콘을 쓴다.
  function stepMark(run, step, index) {
    const state = step.status === 'completed' ? 'done' : step.status === 'failed' ? 'failed' : index === run.currentIndex && !FINISHED.includes(run.status) ? 'working' : 'idle';
    return window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? '';
  }

  function stepChip(run, step, index) {
    const chip = document.createElement('span');
    chip.className = 'pane-pipeline-chip';
    chip.dataset.state = step.status;
    const who = step.kind === 'verify' ? (step.profileName || '테스트') : step.kind === 'parallel' ? step.providers.map(label).join('·') : label(step.provider);
    const stale = step.kind === 'verify' && step.evidence?.stale;
    chip.textContent = `${index + 1}.${step.title}(${who})${stale ? ' · 이전 상태' : ''}`;
    chip.prepend(stepMark(run, step, index));
    if (stale) chip.dataset.stale = 'true';
    const tips = [step.error,
      step.evidence && `검증 근거: ${formatEvidence(step.evidence)}${step.evidence.changedDuringRun ? ' · 실행 중 파일이 바뀜' : ''}${stale ? '\n이 검증 뒤 파일이 바뀌어 지금 상태의 근거가 아닙니다.' : ''}`,
      step.history?.length > 1 && `시도 ${step.history.length}회: ` + step.history.map(item => `${item.attempt}회(${label(item.provider)}, ${item.result || '진행 중'}${attemptChanged(item) === false ? ', 파일 변화 없음' : ''})`).join(' → ')
    ].filter(Boolean);
    if (tips.length) chip.title = tips.join('\n');
    return chip;
  }

  function renderRunBanners(record) {
    const { run, banners } = record;
    const doneSteps = run.steps.filter(s => s.status === 'completed' || s.status === 'skipped').length;
    for (const [pane, banner] of [...banners.entries()]) {
      if (!pane.host?.isConnected) {
        banner.remove();
        banners.delete(pane);
        continue;
      }
      const expanded = banner.dataset.expanded === 'true';
      banner.classList.add('pane-workflow-ribbon');
      banner.replaceChildren();

      const headRow = document.createElement('div');
      headRow.className = 'pane-workflow-head';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'pane-workflow-toggle';
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.title = expanded ? '단계 카드 접기' : '전체 단계 카드 펼치기';
      const chev = document.createElement('span');
      chev.className = 'pane-workflow-chev';
      chev.setAttribute('aria-hidden', 'true');
      window.setPanelIconSvg?.(chev, 'chevron');
      const prog = document.createElement('span');
      prog.className = 'pane-workflow-progress';
      prog.textContent = `${doneSteps}/${run.steps.length}`;
      toggle.append(chev, prog);
      toggle.onclick = () => {
        banner.dataset.expanded = String(!expanded);
        renderRunBanners(record);
        window.scheduleFit?.();
      };

      const stepsWrap = document.createElement('div');
      stepsWrap.className = 'pane-pipeline-steps';
      stepsWrap.append(toggle);
      run.steps.forEach((step, index) => stepsWrap.append(stepChip(run, step, index)));
      const actions = document.createElement('div');
      actions.className = 'pane-pipeline-actions';
      const state = document.createElement('span');
      state.className = 'pane-pipeline-status';
      state.textContent = pipelineStatusText(run);
      actions.append(state, ...runActions(record));
      if (FINISHED.includes(run.status)) {
        const closeBtn = makeButton('', 'icon-button', () => { banner.remove(); banners.delete(pane); window.scheduleFit?.(); window.hermitRecapBar?.syncPane?.(pane); });
        closeBtn.title = '배너 닫기';
        closeBtn.setAttribute('aria-label', '배너 닫기');
        if (typeof window.setPanelIcon === 'function') window.setPanelIcon(closeBtn, 'close'); else closeBtn.textContent = '×';
        actions.append(closeBtn);
      }
      headRow.append(stepsWrap, actions);
      banner.append(headRow);

      if (expanded) {
        const cards = document.createElement('div');
        cards.className = 'pane-workflow-cards';
        run.steps.forEach((step, index) => {
          const card = document.createElement('div');
          card.className = 'pane-step-card';
          card.dataset.status = step.status === 'completed' ? 'done' : step.status;
          if (index === run.currentIndex && !FINISHED.includes(run.status)) card.dataset.current = 'true';
          const btnEl = document.createElement('button');
          btnEl.type = 'button';
          btnEl.className = 'pane-step-card-main';
          btnEl.onclick = () => {
            if (step.taskId) {
              const info = window.taskSessionInfo?.(step.taskId);
              if (info?.tab) window.activateWorkAreaTab?.(info.tab);
            }
          };
          const top = document.createElement('div');
          top.className = 'pane-step-card-top';
          const glyph = document.createElement('span');
          glyph.className = 'pane-step-card-glyph';
          glyph.append(stepMark(run, step, index));
          const ttl = document.createElement('strong');
          ttl.className = 'pane-step-card-title';
          ttl.textContent = `${index + 1}. ${step.title}`;
          const chip = document.createElement('span');
          chip.className = 'pane-step-card-chip';
          chip.textContent = step.kind === 'verify' ? (step.profileName || '검증') : step.kind === 'parallel' ? step.providers.map(label).join('·') : label(step.provider);
          top.append(glyph, ttl, chip);
          const sub = document.createElement('span');
          sub.className = 'pane-step-card-sub';
          sub.textContent = step.error || stepName(step.status);
          btnEl.append(top, sub);
          card.append(btnEl);
          cards.append(card);
        });
        banner.append(cards);
      }
      window.hermitRecapBar?.syncPane?.(pane);
    }
  }

  function attachBanner(record, pane) {
    if (!pane?.host) return;
    if (!record.banners.has(pane)) {
      const banner = document.createElement('div');
      banner.className = 'pane-pipeline-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', '오케스트레이션 파이프라인');
      pane.host.before(banner);
      record.banners.set(pane, banner);
      window.scheduleFit?.();
    }
    renderRunBanners(record);
  }

  async function contextFor(run, step) {
    const task = step?.taskId ? window.findTaskById?.(step.taskId) : null;
    return api.handoffContext?.({
      cwd: task?.cwd || run.cwd,
      provider: step?.kind === 'agent' ? step.provider : '',
      sessionId: task?.sessionId ?? '',
      threadId: task?.threadId ?? '',
      baseBranch: task?.worktree?.base ?? ''
    }).catch(() => null);
  }

  async function collectPrevContext(record) {
    const { run } = record;
    for (let index = run.currentIndex - 1; index >= 0; index--) {
      const step = run.steps[index];
      if (step.kind === 'agent') return contextFor(run, step);
    }
    return api.handoffContext?.({ cwd: run.cwd, provider: '' }).catch(() => null);
  }

  // 지금 단계를 시작한다. 중복 방지: 시작 중이거나, 이 단계 터미널에서 에이전트가 턴을 돌고 있으면 다시 시작하지 않는다.
  async function launchCurrentStep(record, overrideContext = null) {
    const { run } = record;
    const step = run.steps[run.currentIndex];
    if (!step || record.launching) return null;
    const info = step.taskId ? window.taskSessionInfo?.(step.taskId) : null;
    if (info?.busy) {
      window.toast?.(`'${step.title}' 단계 터미널이 아직 작업 중입니다. 끝난 뒤 다시 시도하세요.`, { kind: 'warn', timeout: 5000 });
      if (info.tab) window.activateWorkAreaTab?.(info.tab);
      return null;
    }
    record.launching = true;
    stopAutoTimer(record);
    record.countdownLabel = '';
    try {
      run.status = 'running';
      step.status = 'running';
      step.error = '';
      step.attempts += 1;
      if (step.kind === 'agent') noteAttemptStart(step, { provider: step.provider, evidence: await evidenceOf(run.cwd), workflowId: run.id });
      notify(record);
      await record.saveChain;
      if (record.removed || run.status !== 'running' || step !== run.steps[run.currentIndex]) return null;
      if (record.saveFailed) throw new Error('저장에 실패하여 다음 단계를 시작하지 않았습니다.');
      if (step.kind === 'verify') { runVerifyStep(record).catch(window.report); return null; }
      const context = overrideContext ?? await collectPrevContext(record);
      if (run.status!=='running' || run.steps[run.currentIndex]!==step || step.status!=='running') return null;
      if (step.kind === 'parallel') return await launchParallel(record, context);

      // 재시도: 같은 에이전트 터미널이 살아 있으면 그 세션에 이어서 보낸다(맥락 유지).
      const reuse = run.retry?.stepIndex === run.currentIndex && info?.alive && step.triedProviders.at(-1) === step.provider;
      const chosen = record.chosen;
      record.chosen = false;
      if (!reuse && !chosen) {
        const usage = window.hermitAgentUsage?.state ?? {};
        const pick = providerForStart(run, step, { usageData: usage.data, agyExhausted: usage.agyExhausted, reserve: policyFallback().reserve });
        if (pick.switched) {
          window.toast?.(`${label(pick.from)} 사용량이 ${pick.remaining}%만 남아 '${step.title}' 단계를 ${label(pick.provider)}(남은 ${pick.left}%)로 시작합니다.`, { kind: 'warn', timeout: 7000 });
          step.provider = pick.provider;
          notify(record);
        }
      }
      const prompt = buildPipelineStepPrompt(run, run.currentIndex, context);
      const prior=reuse ? window.hermitSessions?.get?.(info.pane?.id) ?? {} : null;
      const launched = reuse
        ? await window.resumeTaskSession?.(step.taskId, { prompt, area: record.area })
        : await window.createPipelineTaskSession?.({
          name: `${shortGoal(run)} · ${run.currentIndex + 1}.${step.title}`,
          provider: step.provider,
          cwd: run.cwd,
          handoffGroup: run.handoffGroup,
          pipelineId: run.id,
          area: record.area,
          ...stepModelFor(step),
          prompt
        });
      if (!launched?.task) throw new Error('단계 터미널을 열지 못했습니다.');
      // 다시 실행은 같은 자리를 쓴다(F-27): 이미 끝난 앞 시도의 터미널은 치운다. 대화와 화면 기록은 남아 있어 '최근'에서 다시 열 수 있다.
      if (!reuse && step.taskId && step.taskId !== launched.task.id && info?.tab && !info.alive && window.hermitUi?.isNext()) Promise.resolve(window.closeWorkTab?.(info.task)).catch(window.report);
      step.taskId = launched.task.id;
      taskToRun.set(launched.task.id, { runId: run.id, stepIndex: run.currentIndex });
      const pane = launched.tab?.activePane;
      bindAttempt(step.history?.at(-1),pane,prompt,prior);
      if (pane) attachBanner(record, pane);
      notify(record);
      return launched;
    } catch (error) {
      step.status = 'failed';
      step.error = String(error?.message ?? error);
      run.status = 'failed';
      notify(record);
      window.toast?.(`파이프라인 단계를 시작하지 못했습니다: ${step.error}`, { kind: 'error', timeout: 6000 });
      return null;
    } finally {
      record.launching = false;
      earlyGone.splice(0).forEach(onAgentGone);
    }
  }

  async function runVerifyStep(record) {
    const { run } = record;
    const step = run.steps[run.currentIndex];
    const index = run.currentIndex;
    const attempt = step.attempts;
    if (!step.command) {
      await handleStepCompletion(record, { ok: true, skipped: true, verdict: '건너뜀', summary: '검증 건너뜀(프로필 없음): 실행 프로필을 추가하면 다음 실행부터 검사합니다.' });
      return;
    }
    // 검증 근거: 실행 직전 상태(HEAD·작업 트리 지문)를 남기고, 실행 중 파일이 바뀌었는지도 본다.
    const before = await evidenceOf(run.cwd);
    if (run.status!=='running' || run.currentIndex!==index || step.attempts!==attempt) return;
    let result;
    try { result = await api.verifyProfile(run.cwd, step.command, undefined, { needs: window.runProfileNeeds?.(run.cwd, step.command) }); }
    catch (error) { result = { result: '판정 불가', output: window.ipcMessage?.(error) ?? String(error?.message ?? error) }; }
    // 그 사이 중단·다시 실행되었으면 지금 상태는 바꾸지 않고 이력에만 붙인다(D2: 늦게 도착한 이전 시도 결과).
    if (run.currentIndex !== index || run.status !== 'running' || step.status !== 'running' || step.attempts !== attempt) {
      noteLateResult(step, { attempt, attemptId: attemptId(run.id, step.id, attempt), verdict: result.result, at: Date.now() });
      notify(record);
      return;
    }
    const after = await evidenceOf(run.cwd);
    if (run.currentIndex!==index || run.status!=='running' || step.status!=='running' || step.attempts!==attempt) {
      noteLateResult(step,{attempt,attemptId:attemptId(run.id,step.id,attempt),verdict:result.result});
      notify(record);
      return;
    }
    const seconds = Number.isFinite(result.duration) ? ' (' + durationText(result.duration, { precise: true }) + ')' : '';
    const name = step.profileName || step.command;
    step.evidence = before ? normalizeVerifyEvidence({
      ...before, command: step.command, verdict: result.result, duration: result.duration,
      changedDuringRun: result.changed === true || !!(after && after.tree !== before.tree), reason: result.reason, counts: result.counts, exitCode: result.exitCode
    }) : null;
    const why = [CHECK_REASONS[result.reason], countText(result.counts)].filter(Boolean).map(part => ' · ' + part).join('');
    const proof = step.evidence ? ` · ${formatEvidence(step.evidence)}` : ' · 검증 근거를 남기지 못함(Git 폴더가 아님)';
    await handleStepCompletion(record, {
      ok: result.result === '통과',
      verdict: result.result,
      output: result.output,
      summary: `${name}: ${result.result}${seconds}${why}${proof}`,
      error: result.result === '통과' ? '' : `${name}: ${result.result}${why}`
    });
  }

  async function launchParallel(record, context) {
    const { run } = record;
    const step = run.steps[run.currentIndex];
    const stepIndex = run.currentIndex;
    const warnings = environmentWarnings(run.cwd);
    if (warnings.length) window.toast?.('병렬 단계 주의: ' + warnings.join(' '), { kind: 'warn', timeout: 9000 });
    const compareGroup = run.id + ':' + stepIndex;
    // 병렬 단계 시작 때 작업 폴더 상태: 고르기를 끝낼 때 실제로 반영됐는지(파일이 바뀌었는지) 비교한다.
    if (!step.baseEvidence) step.baseEvidence = await evidenceOf(run.cwd);
    let first = null;
    for (const [laneIndex, lane] of step.lanes.entries()) {
      if (lane.status === 'running' || lane.status === 'done') continue;
      const prompt = buildPipelineStepPrompt(run, stepIndex, context, { lane });
      if (run.status!=='running' || run.currentIndex!==stepIndex || step.status!=='running') return null;
      const launched = await window.createPipelineTaskSession?.({
        name: `${shortGoal(run)} · ${stepIndex + 1}.${step.title} · ${label(lane.provider)}`,
        provider: lane.provider,
        cwd: run.cwd,
        handoffGroup: run.handoffGroup,
        pipelineId: run.id,
        area: record.area,
        prompt,
        worktree: true,
        compareGroup,
        comparePrompt: run.goal,
        activate: laneIndex === 0
      });
      if (!launched?.task) throw new Error(label(lane.provider) + ' worktree를 만들지 못했습니다.');
      lane.taskId = launched.task.id;
      lane.metrics={attemptId:attemptId(run.id,step.id+'-'+laneIndex,step.attempts)};
      bindAttempt(lane.metrics,launched.tab?.activePane,prompt);
      lane.cwd = launched.task.cwd;
      if (shaPattern.test(launched.task.worktree?.head ?? '')) lane.base = launched.task.worktree.head;
      lane.status = 'running';
      taskToRun.set(lane.taskId, { runId: run.id, stepIndex, lane: laneIndex });
      if (launched.tab?.activePane) attachBanner(record, launched.tab.activePane);
      first ??= launched;
      notify(record);
    }
    return first;
  }

  function environmentWarnings(cwd) {
    try {
      // projectKey 등은 클래식 스크립트의 전역 선언이다(모듈에서도 이름으로 보인다).
      /* global projectKey, loadToolSettings, terminalFolderKey */
      const key = typeof projectKey === 'function' ? projectKey(cwd) : cwd;
      const setupAll = JSON.parse(localStorage.getItem('agent-worktree-setup-v1') || '{}');
      const profiles = (typeof loadToolSettings === 'function' ? loadToolSettings('workbench-run-profiles-v1') : {})[terminalFolderKey(cwd)] ?? [];
      return parallelEnvironmentWarnings({ setup: setupAll[key] ?? {}, profiles });
    } catch { return []; }
  }

  // 에이전트 단계의 끝 처리는 근거를 모으느라 잠깐 걸린다. 그 사이의 종료 신호가 결과를 뒤집지 않게 처리 중임을 적어 둔다.
  async function handleStepCompletion(record, outcome = {}) {
    record.settling = (record.settling ?? 0) + 1;
    try { await settleStep(record, outcome); }
    finally { record.settling -= 1; }
  }

  async function settleStep(record, outcome) {
    const { run } = record;
    if (run.status !== 'running') return;
    const step = run.steps[run.currentIndex];
    let context = null;
    let attempt = null;
    if (step?.kind === 'agent') {
      const number=step.attempts;
      context = await contextFor(run, step);
      const evidence=await evidenceOf(run.cwd);
      if (run.status!=='running' || run.steps[run.currentIndex]!==step || step.attempts!==number || step.history?.at(-1)?.result) {
        noteLateResult(step,{attempt:number,attemptId:attemptId(run.id,step.id,number),kind:'agent',verdict:outcome.ok?'ok':'failed'});
        notify(record);
        return;
      }
      const contract = buildContract({ answer: context?.lastAssistantSummary ?? '', files: context?.git?.statusFiles ?? [] });
      outcome = { summary: context?.lastAssistantSummary ?? '', contract, ...outcome };
      captureAttempt(step.history?.at(-1),step.taskId);
      attempt = noteAttemptEnd(step, { result: outcome.ok ? 'ok' : 'failed', evidence });
      // 재시도한 시도가 파일을 하나도 바꾸지 않았으면 적어 둔다(같은 검증이 다시 질 가능성이 크다).
      if (outcome.ok && run.retry?.stepIndex === run.currentIndex && attemptChanged(attempt) === false) {
        outcome = { ...outcome, summary: (outcome.summary ? outcome.summary + '\n' : '') + '(이번 재시도에서 작업 폴더의 파일이 바뀌지 않았습니다)' };
        window.toast?.(`'${step.title}' 재시도에서 파일이 바뀌지 않았습니다. 검증이 다시 실패할 수 있습니다.`, { kind: 'warn', timeout: 7000 });
      }
    }
    const usage = window.hermitAgentUsage?.state ?? {};
    const decision = advancePipelineStep(run, { usageData: usage.data, agyExhausted: usage.agyExhausted, ...outcome });
    notify(record);

    if (decision.action === 'done') {
      // 검증 뒤에 파일이 바뀌었으면(마지막 단계가 에이전트였거나 사용자가 고침) 그 검증은 지금 상태의 근거가 아니다.
      const stale = markStaleVerifications(run, await evidenceOf(run.cwd));
      if (stale.length) notify(record);
      // D2: 완료 알림에도 검사 결과(통과·건너뜀 등)를 함께 보인다.
      const checked = verifyResult(run);
      window.toast?.(`파이프라인 완료: ${shortGoal(run)}` + (checked.check !== 'none' ? ` · ${checked.checkLabel}` : '') + (stale.length ? ` · 검증(${stale.map(item => item.title).join(', ')}) 뒤에 파일이 바뀌어 지금 상태는 검증되지 않았습니다` : ''),
        { kind: stale.length ? 'warn' : 'info', timeout: stale.length ? 9000 : 5000 });
      return;
    }
    if (decision.action === 'gate') {
      const next = run.steps[decision.stepIndex];
      window.toast?.(`단계 완료 · 다음 단계(${next.title}) 승인 대기`, { kind: 'info', timeout: 5000, action: { label: '시작', run: approvalAction(run) } });
      return;
    }
    if (decision.action === 'retry') {
      const target = run.steps[decision.stepIndex];
      window.toast?.(`검증 실패 → '${target.title}' 단계로 되돌려 고칩니다 (재시도 ${run.retries}/${run.maxRetries})`, { kind: 'warn', timeout: 6000 });
      await launchCurrentStep(record);
      return;
    }
    if (decision.action === 'next') {
      const next = run.steps[decision.stepIndex];
      let left = 5;
      const labelText = () => `${left}초 후 ${next.title} 자동 시작`;
      record.countdownLabel = labelText();
      renderRunBanners(record);
      record.timer = setInterval(() => {
        left -= 1;
        if (left > 0) {
          record.countdownLabel = labelText();
          renderRunBanners(record);
          return;
        }
        stopAutoTimer(record);
        record.countdownLabel = '';
        launchCurrentStep(record, next.kind === 'agent' ? context : null).catch(window.report);
      }, 1000);
      return;
    }
    if (decision.action === 'fallback') {
      window.toast?.(`폴백: ${label(decision.provider)}로 현재 단계를 이어갑니다.`, { kind: 'warn', timeout: 5000 });
      await launchCurrentStep(record, await collectPrevContext(record));
      return;
    }
    window.toast?.(`파이프라인 멈춤: ${decision.error || '단계를 완료하지 못했습니다.'}`, { kind: 'error', timeout: 7000, action: { label: '오케스트레이션', run: () => window.openOrchestration?.() } });
  }

  function recordOf(runId) {
    return records.get(runId) ?? null;
  }

  function approvalAction(run) {
    const expected = run.currentIndex + '/' + run.steps[run.currentIndex]?.attempts;
    const command=actionCommand(run,'approve',expected);
    return () => approve(run.id, expected,command);
  }

  function approve(runId, expected, command) {
    const record = recordOf(runId);
    if (!record || record.run.status !== 'awaiting_gate') return;
    const {run}=record;
    const current=run.currentIndex + '/' + run.steps[run.currentIndex]?.attempts;
    const receipt=claim(run,command ?? actionCommand(run,'approve',expected??current),current);
    if(!receipt)return;
    const step=run.steps[run.currentIndex];
    receipt.attemptId=attemptId(run.id,step.id,step.attempts+1);
    receipt.state='approved';
    launchCurrentStep(record).catch(window.report);
  }

  function abortRun(runId,command) {
    const record = recordOf(runId);
    if (!record || CLOSED.includes(record.run.status)) return;
    const {run}=record;
    const receipt=claim(run,command ?? actionCommand(run,'abort',run.status),run.status);
    if (!receipt) return;
    receipt.state='accepted';
    noteAttemptEnd(run.steps[run.currentIndex],{result:'aborted'});
    stopAutoTimer(record);
    record.countdownLabel = '';
    record.run.status = 'aborted';
    notify(record);
  }

  // 전체 중단은 되돌리기 어렵다(다시 실행만 가능): 확인한 뒤 끝낸다. 단계 터미널은 닫지 않는다.
  async function confirmAbort(runId) {
    const record = recordOf(runId);
    if (!record || CLOSED.includes(record.run.status)) return false;
    const step = record.run.steps[record.run.currentIndex];
    const command=actionCommand(record.run,'abort',record.run.status);
    const ok = await window.confirmAction?.({
      title: '파이프라인 전체 중단',
      details: [['파이프라인', shortGoal(record.run)], ['현재 단계', step ? `${record.run.currentIndex + 1}. ${step.title}` : '-']],
      note: '남은 단계를 진행하지 않습니다. 단계 터미널은 그대로 두며, 에이전트 작업을 멈추려면 그 터미널에서 직접 멈추세요. 이 단계만 멈추려면 "이 단계 중단"을 쓰세요.',
      confirmLabel: '전체 중단'
    });
    if (ok !== true) return false;
    abortRun(runId,command);
    return record.run.status==='aborted';
  }

  // 이 단계만 멈춘다: 끊김 상태로 두어 재개(같은 세션)·다시 실행을 고를 수 있다. 늦게 온 완료 신호는 무시된다
  // (handleStepCompletion은 진행 중일 때만 받는다). 진행 중이던 검증 명령의 결과도 버린다.
  function stopStep(runId) {
    const record = recordOf(runId);
    if (!record || record.run.status !== 'running') return false;
    const step = record.run.steps[record.run.currentIndex];
    stopAutoTimer(record);
    record.countdownLabel = '';
    if (step) {
      step.status = 'pending';
      step.error = '사용자가 이 단계를 중단했습니다.';
      if (step.kind === 'agent') noteAttemptEnd(step, { result: 'stopped' });
    }
    record.run.status = 'interrupted';
    notify(record);
    window.toast?.(`'${step?.title ?? '단계'}' 단계를 중단했습니다. 단계 터미널은 그대로 두었습니다(에이전트 작업은 그 터미널에서 멈추세요).`, { kind: 'info', timeout: 6000 });
    return true;
  }

  // 실패한 단계를 맡길 다른 에이전트를 고른다(남은 한도가 있는 쪽 먼저).
  function pickOtherAgent(runId, event) {
    const record = recordOf(runId);
    const step = record?.run.steps[record.run.currentIndex];
    if (!step || step.kind !== 'agent') return;
    const usage = window.hermitAgentUsage?.state ?? {};
    const { candidates } = pickFallbackProvider(step.provider, { fallbackOrder: record.run.fallbackOrder, usageData: usage.data, agyExhausted: usage.agyExhausted });
    const box = event?.currentTarget?.getBoundingClientRect?.();
    const at = box?.width ? { x: box.left, y: box.bottom + 2 } : { x: innerWidth / 2, y: innerHeight / 2 };
    window.showContextMenu(candidates.map(item => [
      label(item.id) + (item.exhausted ? ' · 한도 소진' : item.remaining === null ? '' : ` · ${Math.round(item.remaining)}% 남음`),
      () => rerun(runId, { provider: item.id })
    ]), at.x, at.y, '이 단계를 맡길 에이전트');
  }

  function rerun(runId,options={}) {
    const record = recordOf(runId);
    if (!record || !['failed', 'interrupted', 'aborted'].includes(record.run.status)) return;
    const {run}=record;
    const current=run.currentIndex+'/'+run.steps[run.currentIndex]?.attempts;
    const receipt=claim(run,actionCommand(run,'retry',current,options),current);
    if (!receipt) return;
    receipt.state='accepted';
    resetCurrentStep(record.run);
    const step = run.steps[run.currentIndex];
    if (options.provider && step?.kind === 'agent' && options.provider !== step.provider) {
      // 모델은 에이전트마다 다르므로 고정한 모델을 풀고, 사용자가 고른 에이전트를 한도 때문에 다시 바꾸지 않는다.
      Object.assign(step, { provider: options.provider, model: null, effort: null });
      record.chosen = true;
    }
    launchCurrentStep(record).catch(window.report);
  }

  // 끊긴 agent 단계: 같은 작업 세션을 다시 연다(에이전트가 세션을 이어서 시작). 끝나면 훅이 다음으로 넘긴다.
  async function resume(runId) {
    const record = recordOf(runId);
    const step = record?.run.steps[record.run.currentIndex];
    if (!record || record.run.status !== 'interrupted' || !step?.taskId) return;
    const opened = await window.resumeTaskSession?.(step.taskId, { area: record.area });
    if (!opened?.tab) { window.toast?.('단계 터미널을 다시 열지 못했습니다. 다시 실행하세요.', { kind: 'warn' }); return; }
    record.run.status = 'running';
    step.status = 'running';
    if (opened.tab.activePane) attachBanner(record, opened.tab.activePane);
    notify(record);
  }

  function openChoice(runId) {
    const record = recordOf(runId);
    const step = record?.run.steps[record.run.currentIndex];
    const lane = step?.lanes?.find(item => item.status === 'done' && item.taskId);
    if (lane) window.openCompareForTask?.(lane.taskId);
  }

  // 고른 결과로 계속: 비교 화면에서 합친 기록(step.applied)이 없으면 한 번 묻는다. 요약은 실제 기록대로 쓴다
  // (예전에는 아무것도 합치지 않아도 '반영했습니다'로 적고 다음 단계로 넘어갔다).
  async function choose(runId) {
    const record = recordOf(runId);
    if (!record || record.run.status !== 'awaiting_choice') return;
    const step = record.run.steps[record.run.currentIndex];
    // 실제 반영 확인: 병렬 단계 시작 때와 지금 작업 폴더의 지문을 비교한다(모르면 null).
    const now = await evidenceOf(record.run.cwd);
    const changed = step.baseEvidence && now ? step.baseEvidence.tree !== now.tree : null;
    const ask = !step.applied?.count && changed !== true
      ? { title: '합친 결과 없이 계속', merged: '없음',
        note: '비교 화면의 "선택한 파일 합치기"로 고른 결과를 이 폴더에 합치지 않았고, 폴더의 파일도 병렬 단계 시작 때와 같습니다(확인하지 못했을 수도 있음). 다른 방법으로 반영했으면 계속하세요. 다음 단계는 지금 폴더 상태에서 시작합니다.' }
      : step.applied?.count && changed === false
        ? { title: '반영 결과를 확인하지 못함', merged: step.applied.count + '개',
          note: '비교 화면에서 파일을 합친 기록은 있지만 작업 폴더의 내용이 병렬 단계 시작 때와 같습니다(같은 내용이었거나 되돌렸을 수 있음). 확인한 뒤 계속하세요.' }
        : null;
    if (ask) {
      const ok = await window.confirmAction?.({
        title: ask.title,
        details: [['작업 폴더', record.run.cwd], ['비교 화면에서 합친 파일', ask.merged], ['작업 폴더 변화', changed === null ? '확인하지 못함' : changed ? '있음' : '없음']],
        note: ask.note,
        confirmLabel: '그래도 계속'
      });
      if (ok !== true) return;
      if (record.run.status !== 'awaiting_choice') return;
    }
    record.run.status = 'running';
    handleStepCompletion(record, { ok: true, summary: choiceSummary(record.run, { changed }) }).catch(window.report);
  }

  // 비교 화면에서 선택한 파일을 합치면(renderer/workspace) 고르기를 기다리는 같은 폴더의 실행에 적는다.
  document.addEventListener('hermit-compare-merged', event => {
    const detail = event.detail ?? {};
    (async () => {
      const target = await keyOf(detail.targetCwd);
      for (const record of records.values()) {
        if (record.run.status !== 'awaiting_choice') continue;
        if (await keyOf(record.run.cwd) !== target) continue;
        if (noteAppliedMerge(record.run, detail)) notify(record);
      }
    })().catch(window.report);
  });

  function newRecord(run, area) {
    const record = { run, area: area ?? window.workAreaFor?.(), banners: new Map(), timer: 0, countdownLabel: '', launching: false, lastState: stateOf(run) };
    records.set(run.id, record);
    indexTasks(record);
    return record;
  }

  async function startRun(options = {}) {
    const prefs = window.hermitQuotaWatch?.getPrefs?.() ?? {};
    // 같은 폴더에서 진행 중인 파이프라인이 있으면 새로 시작하지 않는다(같은 파일을 두 실행이 고치지 않게).
    // 정션·8.3 짧은 이름·대소문자로 같은 폴더를 다른 폴더로 보지 않도록 main에서 실제 경로로 맞춘 키를 비교한다.
    const target = await keyOf(options.cwd);
    let clash = null;
    for (const r of records.values()) {
      if (!FINISHED.includes(r.run.status) && await keyOf(r.run.cwd) === target) { clash = r; break; }
    }
    if (clash) {
      window.toast?.(`이 폴더에서 '${shortGoal(clash.run)}' 파이프라인이 진행 중입니다. 끝내거나 중단한 뒤 시작하세요.`,
        { kind: 'warn', timeout: 7000, action: { label: '오케스트레이션', run: () => window.openOrchestration?.() } });
      return null;
    }
    const fallback = policyFallback(prefs.fallbackOrder ?? null);
    const run = createPipelineRun({ allowFallback: fallback.allowFallback, fallbackOrder: fallback.fallbackOrder, ...options });
    const record = newRecord(run, options.area);
    record.lastState = { status: 'pending', steps: [] };
    await launchCurrentStep(record);
    return run;
  }

  // 앱을 다시 켜면: 저장한 실행을 읽고, 진행 중이던 단계의 터미널이 다시 열렸는지 본다(배치 복원 뒤).
  async function restoreRuns() {
    let saved = [];
    try { saved = await api.pipelineList?.() ?? []; }
    catch (error) { window.toast?.('저장한 파이프라인 목록을 읽지 못했습니다: ' + (window.ipcMessage?.(error) ?? error?.message ?? error), { kind: 'error', timeout: 9000 }); }
    // 읽지 못한 기록 파일(깨진 JSON 등)은 main이 .broken으로 옮겨 둔다. 조용히 사라지지 않게 알린다.
    const broken = await api.pipelineProblems?.().catch(() => []) ?? [];
    if (broken.length) window.toast?.(`파이프라인 기록 ${broken.length}개를 읽지 못해 복원하지 않았습니다(${broken.slice(0, 2).join(', ')}${broken.length > 2 ? ' 외' : ''}). 파일은 .broken으로 남겨 두었습니다.`, { kind: 'warn', timeout: 9000 });
    for (const raw of saved) {
      const run = normalizeSavedRun(raw);
      if (!run || records.has(run.id)) continue;
      const record = newRecord(run);
      if (FINISHED.includes(run.status)) continue;
      const step = run.steps[run.currentIndex];
      let changed = false;
      if (run.status === 'running' || run.status === 'pending') {
        if (step?.status === 'pending') { run.status = 'awaiting_gate'; changed = true; } // 자동 시작을 세던 중
        else if (step?.kind === 'agent') {
          const info = step.taskId ? window.taskSessionInfo?.(step.taskId) : null;
          if (info?.open && info.pane) attachBanner(record, info.pane);
          else { run.status = 'interrupted'; changed = true; }
        } else if (step?.kind === 'parallel') {
          const open = step.lanes.filter(lane => lane.status === 'running').every(lane => window.taskSessionInfo?.(lane.taskId)?.open);
          if (!open) { run.status = 'interrupted'; changed = true; }
        } else { run.status = 'interrupted'; changed = true; } // 검증 명령은 앱과 함께 끝났다
      }
      notify(record, { save: changed });
    }
  }
  if (window.hermitLayoutRestored) restoreRuns().catch(window.report);
  else document.addEventListener('hermit-layout-restored', () => restoreRuns().catch(window.report), { once: true });

  document.addEventListener('hermit-agent-hook', event => {
    if (event.detail?.evidence === 'osc') return; // 상태 신호만으로는 다음으로 넘기지 않는다. 훅이 확인하면 다시 온다.
    const { task, state, event: hookEvent } = event.detail ?? {};
    if (!task?.id) return;
    const ref = taskToRun.get(task.id);
    if (!ref) return;
    const record = records.get(ref.runId);
    if (!record || record.run.currentIndex !== ref.stepIndex) return;
    const activeStep=record.run.steps[ref.stepIndex];
    const owner=ref.lane===undefined ? activeStep : activeStep?.lanes?.[ref.lane];
    if (owner?.taskId!==task.id || record.run.status==='aborted') return;
    const outcome = agentOutcome({ kind: 'hook', state, event: hookEvent });
    if (!outcome) return;
    // 끊긴 것으로 읽었던 단계가 다시 열려 끝났다면 이어서 처리한다.
    if (record.run.status === 'interrupted') record.run.status = 'running';
    if (ref.lane !== undefined) {
      settleLane(record, ref, outcome.ok, '병렬 단계의 두 에이전트가 모두 실패했습니다.');
      return;
    }
    if (record.run.status !== 'running') return;
    handleStepCompletion(record, outcome).catch(window.report);
  });

  // CLI 종료·터미널 닫기: 완료 신호 없이 끝난 단계를 실패로 바꾼다(F-19). 예전에는 '진행 중'에 영원히 머물렀다.
  // 시작하는 사이에 온 신호는 아직 단계와 이어지지 않았을 수 있어, 시작이 끝난 뒤 다시 본다.
  function onAgentGone(detail) {
    const { task, reason, exitCode } = detail ?? {};
    const ref = task?.id ? taskToRun.get(task.id) : null;
    const record = ref && records.get(ref.runId);
    if (record ? record.launching : [...records.values()].some(item => item.launching)) { earlyGone.push(detail); return; }
    if (!record || record.settling || record.run.status !== 'running' || record.run.currentIndex !== ref.stepIndex) return;
    const step = record.run.steps[ref.stepIndex];
    const outcome = agentOutcome({ kind: 'gone', reason, exitCode });
    if (ref.lane === undefined) {
      if (step.taskId === task.id && step.status === 'running') handleStepCompletion(record, outcome).catch(window.report);
      return;
    }
    if (step.lanes?.[ref.lane]?.taskId === task.id) settleLane(record, ref, false, `병렬 단계의 두 에이전트가 모두 끝나지 못했습니다. ${outcome.error}`);
  }
  document.addEventListener('hermit-agent-gone', event => onAgentGone(event.detail));

  // 병렬 단계의 한 갈래가 끝났다. 모두 실패했으면 단계도 실패, 하나라도 됐으면 결과를 고르게 한다.
  function settleLane(record, ref, ok, error) {
    const settled = settleParallelLane(record.run, ref.stepIndex, ref.lane, ok);
    if (settled.ignored) return;
    const lane = record.run.steps[ref.stepIndex].lanes[ref.lane];
    captureAttempt(lane.metrics, lane.taskId);
    if (settled.allDone && !settled.anyOk) {
      handleStepCompletion(record, { ok: false, error }).catch(window.report);
      return;
    }
    notify(record);
    if (settled.allDone) {
      window.toast?.('병렬 단계 완료 · 비교 화면에서 결과를 고르세요', { kind: 'info', timeout: 7000, action: { label: '비교 열기', run: () => openChoice(record.run.id) } });
    }
  }

  function onQuotaHit(task, hit) {
    if (!task?.id) return false;
    const ref = taskToRun.get(task.id);
    if (!ref || ref.lane !== undefined) return false;
    const record = records.get(ref.runId);
    if (!record || record.run.currentIndex !== ref.stepIndex || record.run.status !== 'running' || !record.run.allowFallback) return false;
    handleStepCompletion(record, { ok: false, error: `${hit.provider} 한도 소진` }).catch(window.report);
    return true;
  }

  function removeRun(runId) {
    const record = recordOf(runId);
    if (!record || !FINISHED.includes(record.run.status)) return;
    for (const banner of record.banners.values()) banner.remove();
    records.delete(runId);
    for (const [taskId, ref] of taskToRun) if (ref.runId === runId) taskToRun.delete(taskId);
    // 진행 중인 저장이 끝난 뒤 지운다(먼저 지우면 늦은 저장이 폴더를 되살린다).
    record.removed = true;
    Promise.resolve(record.saveChain).finally(() => api.pipelineRemove?.(runId).catch(() => {}));
    document.dispatchEvent(new CustomEvent('hermit-pipeline-change', { detail: { runId } }));
  }

  // 터미널이 어느 파이프라인 단계인가(왼쪽 목록 묶음·현황판).
  function runForTask(taskId) {
    const ref = taskToRun.get(taskId);
    const record = ref && records.get(ref.runId);
    return record ? { run: record.run, stepIndex: ref.stepIndex, lane: ref.lane } : null;
  }

  // 프리셋 저장소(localStorage).
  const presetStore = {
    get: () => normalizePresetStore(JSON.parse(localStorage.getItem(presetStoreKey) || '{}')),
    set: value => localStorage.setItem(presetStoreKey, JSON.stringify(normalizePresetStore(value)))
  };

  // 끊긴 실행을 이어 갈 생각이 없을 때: '기다리는 일'에서 내리고 기록에는 끊김으로 남긴다.
  function dismiss(runId) {
    const record = recordOf(runId);
    if (!record || !canDismiss(record.run)) return false;
    record.run.dismissed = runDismissKey(record.run);
    notify(record);
    return true;
  }

  window.hermitOrchestrator = {
    startRun,
    dismiss,
    abortRun,
    confirmAbort,
    stopStep,
    approve,
    rerun,
    resume,
    choose,
    openChoice,
    removeRun,
    onQuotaHit,
    runForTask,
    runActions: runId => { const record = recordOf(runId); return record ? runActions(record) : []; },
    runActionSpecs: runId => { const record = recordOf(runId); return record ? runActionSpecs(record) : []; },
    stepChip,
    statusText: pipelineStatusText,
    timeline: timelineRows,
    environmentWarnings,
    presetStore,
    presetsFor: projectKey => presetsFor(presetStore.get(), projectKey),
    rolesFor: () => rolesFor(presetStore.get()),
    upsertPreset: preset => presetStore.set(upsertPreset(presetStore.get(), preset)),
    removePreset: id => presetStore.set(removePreset(presetStore.get(), id)),
    upsertRole: value => presetStore.set(upsertRole(presetStore.get(), value)),
    restore: restoreRuns,
    showPipelineDialog: cwd => window.openOrchestration?.({ compose: true, cwd }),
    getRuns: () => [...records.values()].map(r => r.run).sort((a, b) => b.updatedAt - a.updatedAt)
  };
}
