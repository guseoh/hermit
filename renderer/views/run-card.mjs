// O4: 파이프라인(hermitOrchestrator)과 리드 계획(hermitDag) 실행을 같은 카드 하나로 그린다.
// - 머리줄: B1 상태 아이콘 · 이름 · 종류 배지 · 공간/브랜치(전체 경로는 툴팁) · 경과 시간
// - 단계 줄: 단계 칩(상태 아이콘 + 역할 + 에이전트 마크와 모델). DAG는 단(level)마다 묶고 단 사이에 →.
// - 이유 줄: 승인 질문, 실패 이유 첫 줄, 검증 결과 중 하나.
// - 주 동작은 버튼 하나, 나머지는 ⋯ 메뉴. 상태는 색 테두리가 아니라 아이콘과 글자로 보인다.
// 순수 함수(상태 판정·묶기·이유 줄·카드 모델)는 DOM 없이 node --test로 검증한다(test/run-card.test.cjs).

import { activeCount } from '../core/dag.mjs';
import { verifyResult, checkKind } from '../agents/verify-result.mjs';
import { STATE_NAMES, STEP_NAMES, stateKey } from '../core/state-names.mjs';
import { minutesText } from '../core/time-format.mjs';

// ── 상태 판정(B1 아이콘 이름) ──────────────────────────────────
const PIPELINE_RUN_STATE = {
  pending: 'idle', running: 'working', awaiting_gate: 'approval', awaiting_choice: 'confirm',
  interrupted: 'blocked', completed: 'done', failed: 'failed', aborted: 'exited'
};
const PIPELINE_STEP_STATE = { pending: 'idle', running: 'working', choosing: 'confirm', completed: 'done', failed: 'failed', skipped: 'exited' };
const DAG_NODE_STATE = { pending: 'idle', ready: 'idle', running: 'working', verifying: 'working', failed: 'failed', done: 'done', skipped: 'exited' };
// 단계는 아직 시작 전이거나 중단된 것이라 세션의 '유휴·종료됨' 대신 단계 이름을 쓴다. 나머지는 세션과 같은 이름이다.
const STEP_ONLY = { idle: STEP_NAMES.pending, exited: STEP_NAMES.aborted };
export const stateText = state => (state ? STEP_ONLY[state] ?? STATE_NAMES[stateKey(state)] : '');

export function pipelineRunState(run) {
  return PIPELINE_RUN_STATE[run?.status] ?? 'idle';
}

export function pipelineStepState(run, step, index) {
  if (!step) return 'idle';
  // 승인을 기다리는 단계(아직 pending)는 승인 대기로 보인다.
  if (run?.status === 'awaiting_gate' && index === run.currentIndex && step.status === 'pending') return 'approval';
  if (run?.status === 'interrupted' && index === run.currentIndex && step.status === 'pending') return 'blocked';
  return PIPELINE_STEP_STATE[step.status] ?? 'idle';
}

export function dagNodeState(node) {
  if (node?.status === 'blocked') return node.blockedReason === 'gate' ? 'approval' : 'confirm';
  return DAG_NODE_STATE[node?.status] ?? 'idle';
}

export function dagRunState(run) {
  if (!run) return 'idle';
  if (run.status === 'blocked') return (run.nodes ?? []).some(node => node.status === 'blocked' && node.blockedReason === 'gate') ? 'approval' : 'confirm';
  if (run.paused && ['running', 'integrating'].includes(run.status) && !run.integration && !activeCount(run)) return 'idle'; // 도는 것이 없는데 작업 중이라고 하지 않는다
  if (run.status === 'integrating') return run.integration?.status === 'conflict' ? 'failed' : 'confirm';
  return { running: 'working', completed: 'done', failed: 'failed', aborted: 'exited', interrupted: 'blocked' }[run.status] ?? 'idle';
}

// 화면 칸: attention(응답 필요) · live(진행 중) · past(지난 실행).
// 응답 필요 = 승인 대기 게이트, 결과 고르기, 막힌 DAG 노드, 통합 대기, 실패, 끊김.
const ATTENTION_STATES = new Set(['approval', 'confirm', 'question', 'failed', 'blocked']);
export function runBucket(card) {
  if (!card) return 'past';
  if (['done', 'exited'].includes(card.state)) return 'past';
  if (ATTENTION_STATES.has(card.state)) return 'attention';
  return 'live';
}

// ── 표시 도우미 ───────────────────────────────────────────────
export const formatElapsed = ms => minutesText(Math.max(0, Number(ms) || 0));

export function spaceOf(cwd) {
  const parts = String(cwd ?? '').split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? '';
}

const firstLine = (value, max = 160) => String(value ?? '').split(/\r?\n/).map(line => line.trim()).find(Boolean)?.slice(0, max) ?? '';

const FINISHED_PIPELINE = ['completed', 'failed', 'aborted'];

// 검증 결과 한 줄(D2 구분: 검사 통과 · 실패 · 판정 불가 · 건너뜀(프로필 없음)). 작업 완료 여부는 pipelineReason이 앞에 붙인다.
export function verifyLine(step) {
  if (!step || step.kind !== 'verify') return '';
  const name = step.profileName || '테스트';
  if (step.status === 'completed') return `검사 통과 · ${name}${step.evidence?.stale ? ' · 이후 파일이 바뀜' : ''}`;
  if (step.status === 'failed') {
    const unknown = checkKind(step.evidence?.verdict) === 'unknown';
    return `${unknown ? '검사 판정 불가' : '검사 실패'} · ${name}${step.error ? ' · ' + firstLine(step.error, 120) : ''}`;
  }
  if (step.status === 'skipped') return step.command && step.skippedReason !== 'no-profile' ? `검사 건너뜀 · ${name}` : '검사 건너뜀(프로필 없음)';
  return '';
}

// O8: 카드 읽기 이름 "상태, 이름, 다음 동작". 화면 읽기에서 카드로 옮겨 가면 이 한 줄로 무엇을 할지 안다.
export function cardAriaLabel(model, primaryLabel = '') {
  const state = model?.stateLabel || stateText(model?.state);
  return [state, model?.title || '(이름 없음)', primaryLabel ? `다음 동작: ${primaryLabel}` : '다음 동작 없음'].join(', ');
}

// 파이프라인 이유 줄: { tone: 'approval'|'confirm'|'failed'|'blocked'|'done'|'info', text }. 없으면 null.
export function pipelineReason(run, { countdown = '' } = {}) {
  if (!run) return null;
  const step = run.steps?.[run.currentIndex];
  switch (run.status) {
    case 'awaiting_gate':
      return step ? { tone: 'approval', text: `승인 대기: ${step.title} 단계를 시작할까요?` } : null;
    case 'awaiting_choice':
      return { tone: 'confirm', text: '결과 고르기: 비교 화면에서 고른 결과를 합친 뒤 계속하세요.' };
    case 'failed':
      // D2: 검증 단계에서 멈췄으면 에이전트 작업은 끝났다(작업 완료 · 검사 실패).
      if (step?.kind === 'verify') return { tone: 'failed', text: '작업 완료 · ' + verifyLine(step) };
      return { tone: 'failed', text: firstLine(step?.error) || `${step?.title ?? '단계'} 실패` };
    case 'interrupted':
      return { tone: 'blocked', text: firstLine(step?.error) || '끊김: 같은 세션으로 재개하거나 단계를 다시 실행하세요.' };
    case 'completed': {
      const verify = [...(run.steps ?? [])].reverse().find(item => item.kind === 'verify' && item.status !== 'pending');
      const line = verifyLine(verify);
      const result = verifyResult(run);
      return { tone: ['failed', 'unknown'].includes(result.check) ? 'failed' : 'done', text: '작업 완료 · ' + (line || result.checkLabel) };
    }
    case 'running':
      if (countdown) return { tone: 'info', text: countdown };
      if (step?.kind === 'verify') return { tone: 'info', text: `검증 중 · ${step.profileName || '테스트'}` };
      return null;
    default:
      return null;
  }
}

export function pipelineStepWho(step) {
  if (!step) return [];
  if (step.kind === 'verify') return [];
  if (step.kind === 'parallel') return (step.providers ?? []).slice(0, 2);
  return step.provider ? [step.provider] : [];
}

// 파이프라인 카드 모델. 단계는 한 단(level)에 하나씩이다(병렬 단계는 칩 하나에 에이전트 둘).
export function pipelineCardModel(run, { now = Date.now(), countdown = '' } = {}) {
  const state = pipelineRunState(run);
  const finished = FINISHED_PIPELINE.includes(run.status);
  const levels = (run.steps ?? []).map((step, index) => [{
    id: step.id ?? 'step-' + (index + 1),
    index,
    title: step.title,
    state: pipelineStepState(run, step, index),
    providers: pipelineStepWho(step),
    detail: step.kind === 'verify' ? (step.profileName || '테스트') : '',
    taskIds: step.kind === 'parallel' ? (step.lanes ?? []).map(lane => lane.taskId).filter(Boolean) : step.taskId ? [step.taskId] : [],
    current: index === run.currentIndex && !finished,
    tip: [step.error && firstLine(step.error, 300), step.kind === 'verify' && verifyLine(step)].filter(Boolean).join('\n')
  }]);
  return {
    kind: 'pipeline',
    kindLabel: '파이프라인',
    id: run.id,
    status: run.status,
    state,
    stateLabel: stateText(state),
    title: firstLine(run.goal, 80) || run.presetName || '파이프라인',
    goal: String(run.goal ?? ''),
    cwd: run.cwd ?? '',
    space: spaceOf(run.cwd),
    elapsed: formatElapsed((finished ? run.updatedAt : now) - (run.createdAt ?? now)),
    progress: `${(run.steps ?? []).filter(step => step.status === 'completed').length}/${run.steps?.length ?? 0}`,
    levels,
    reason: pipelineReason(run, { countdown })
  };
}

// DAG 이유 줄: 막힌·실패한 노드의 이유, 통합 상태.
export function dagReason(run, summaryLine = node => node.summaryLine ?? '') {
  if (!run) return null;
  if (run.integration?.status === 'conflict') return { tone: 'failed', text: `통합 중 '${run.integration.conflictNode}' 결과에서 충돌` };
  if (run.status === 'integrating' && run.integration?.status === 'ready') return { tone: 'confirm', text: `통합 브랜치 ${run.integration.branch} 준비됨 · 병합하거나 PR을 만드세요.` };
  const blocked = (run.nodes ?? []).find(node => node.status === 'blocked');
  if (blocked) return { tone: blocked.blockedReason === 'gate' ? 'approval' : 'confirm', text: `${blocked.title}: ${firstLine(blocked.summaryLine || summaryLine(blocked)) || '막힘'}` };
  const failed = (run.nodes ?? []).find(node => node.status === 'failed');
  if (failed) {
    // D2: 검사에서 진 노드는 '작업 완료 · 검사 실패'로 나눠 보인다.
    const check = checkKind(failed.verifyResult?.verdict);
    const prefix = check === 'failed' ? '작업 완료 · 검사 실패 · ' : check === 'unknown' ? '작업 완료 · 검사 판정 불가 · ' : '';
    return { tone: 'failed', text: `${failed.title}: ${prefix}${firstLine(failed.error) || '실패'}` };
  }
  const result = verifyResult(run);
  const check = result && result.check !== 'none' ? ' · ' + result.checkLabel : '';
  if (run.integration?.status === 'merged') return { tone: 'done', text: '기준 브랜치에 병합함' + check };
  if (run.integration?.status === 'kept') return { tone: 'done', text: '통합 브랜치로 남김' + check };
  if (run.status === 'completed') return { tone: 'done', text: result.label };
  return null;
}

export function dagCardModel(run, { now = Date.now(), summaryLine = undefined, assignmentLabel = null } = {}) {
  const state = dagRunState(run);
  const finished = ['completed', 'failed', 'aborted'].includes(run.status);
  const byId = new Map((run.nodes ?? []).map(node => [node.id, node]));
  const levelIds = run.levels?.length ? run.levels : [run.order ?? (run.nodes ?? []).map(node => node.id)];
  const levels = levelIds.map(level => level.filter(id => byId.has(id)).map(id => {
    const node = byId.get(id);
    const provider = node.assignment?.provider ?? node.provider ?? '';
    // 배정 설명(정책 대체·고정)은 칩의 보조 글자로 남긴다. 리드 CLI 노드는 범위 제한이 없다는 경고를 붙인다.
    const assigned = node.assignment && assignmentLabel ? String(assignmentLabel(node.assignment) ?? '') : '';
    const fallback = /\(([^)]*)\)\s*$/.exec(assigned)?.[1] ?? '';
    const note = fallback || (node.pinned || / · 고정$/.test(assigned) ? '고정' : '');
    return {
      id: node.id,
      title: node.title,
      state: dagNodeState(node),
      providers: provider ? [provider] : [],
      detail: provider ? note : '정책',
      warn: node.kind === 'cli' ? '리드 CLI · 범위 제한 없음' : '',
      taskIds: node.taskId ? [node.taskId] : [],
      current: ['running', 'verifying', 'blocked'].includes(node.status),
      tip: [node.dependsOn?.length ? '← ' + node.dependsOn.join(', ') : '', node.error ? firstLine(node.error, 300) : ''].filter(Boolean).join('\n')
    };
  })).filter(level => level.length);
  const done = (run.nodes ?? []).filter(node => node.status === 'done').length;
  return {
    kind: 'dag',
    kindLabel: '리드 계획',
    id: run.id,
    status: run.status,
    state,
    stateLabel: run.paused && state === 'idle' ? '멈춤' : stateText(state),
    title: firstLine(run.goal, 80) || '리드 계획',
    goal: String(run.goal ?? ''),
    cwd: run.cwd ?? '',
    space: spaceOf(run.cwd),
    branch: run.baseBranch ?? '',
    elapsed: formatElapsed((finished ? run.updatedAt ?? now : now) - (run.createdAt ?? now)),
    progress: `${done}/${run.nodes?.length ?? 0}`,
    levels,
    reason: dagReason(run, summaryLine)
  };
}

// ── 화면 ─────────────────────────────────────────────────────
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function stateIcon(state, size = 14) {
    const box = el('span', 'state-glyph run-card-glyph');
    box.dataset.state = state;
    const svg = window.hermitGlyphs?.stateIconSvg?.(state, { size });
    if (svg) box.append(svg);
    box.setAttribute('aria-hidden', 'true');
    return box;
  }

  // 단계 터미널의 표시 모델(A5 displayModel). 세션을 모르면 빈 문자열.
  function modelFor(taskId, provider) {
    const info = taskId ? window.taskSessionInfo?.(taskId) : null;
    const raw = info?.pane?.id ? window.hermitSessions?.get?.(info.pane.id)?.model : '';
    if (!raw) return '';
    const resolved = window.hermitSessions?.resolveAlias?.(provider, raw) ?? null;
    return window.hermitAgents?.displayModel?.(provider, raw, { resolved }) || '';
  }

  // 그 단계의 터미널이 화면에 보이면 '보는 중'.
  function viewing(taskIds) {
    return taskIds.some(taskId => {
      const info = window.taskSessionInfo?.(taskId);
      return !!(info?.tab && info.tab.workArea?.current === info.tab);
    });
  }

  async function openStep(chip) {
    const taskId = chip.taskIds[0];
    if (!taskId) return;
    const info = window.taskSessionInfo?.(taskId);
    // D1: 이동하기 전 자리를 남겨 Alt+←로 돌아온다.
    window.hermitReturnFlow?.remember?.();
    if (info?.tab) window.activateWorkAreaTab?.(info.tab);
    else await window.resumeTaskSession?.(taskId);
  }

  function chipNode(chip) {
    const node = el(chip.taskIds.length ? 'button' : 'span', 'run-chip');
    if (node.tagName === 'BUTTON') {
      node.type = 'button';
      node.onclick = event => { event.stopPropagation(); openStep(chip).catch(window.report); };
    }
    node.dataset.state = chip.state;
    if (chip.current) node.dataset.current = 'true';
    node.append(stateIcon(chip.state, 12), el('span', 'run-chip-title', chip.title));
    const models = [];
    for (const [laneIndex, provider] of chip.providers.entries()) {
      const who = el('span', 'run-chip-agent');
      const tile = window.hermitGlyphs?.agentTile?.(provider, { size: 12, tile: false });
      if (tile) who.append(tile);
      const model = modelFor(chip.taskIds[laneIndex] ?? chip.taskIds[0], provider);
      const name = model || window.hermitAgents?.short?.(provider) || provider;
      models.push(name);
      who.append(el('span', 'run-chip-model', name));
      node.append(who);
    }
    node.dataset.nodeId = chip.id;
    if (chip.detail) node.append(el('span', 'run-chip-detail', chip.detail));
    if (chip.warn) node.append(el('span', 'run-chip-warn', chip.warn));
    const isViewing = chip.taskIds.length && viewing(chip.taskIds);
    if (isViewing) {
      node.dataset.viewing = 'true';
      node.append(el('span', 'run-chip-viewing', '보는 중'));
    }
    const label = [stateText(chip.state), chip.title, ...models, chip.detail, chip.warn, isViewing ? '보는 중' : ''].filter(Boolean).join(' · ');
    node.title = [label, chip.tip].filter(Boolean).join('\n') + (chip.taskIds.length ? '\n누르면 그 터미널로 이동합니다.' : '');
    node.setAttribute('aria-label', label);
    return node;
  }

  // options: { primary: { label, run, action } | null, menu: [[label, fn, disabled?] | null], extra: Node[], className }
  // graph: 갈라지는 실행의 흐름 그래프(run-graph.mjs). 있으면 단계 칩 줄을 대신한다.
  function renderRunCard(model, { primary = null, menu = [], extra = [], className = '', graph = null } = {}) {
    const card = el('article', ['orch-run', 'run-card', className].filter(Boolean).join(' '));
    card.dataset.runId = model.id;
    card.dataset.status = model.status;
    card.dataset.kind = model.kind;
    card.dataset.state = model.state;
    // O8: 카드에 포커스를 두고 J/K(↓/↑)로 옮기고, Enter는 주 동작, '.'은 ⋯ 메뉴.
    card.tabIndex = 0;
    card.setAttribute('aria-label', cardAriaLabel(model, primary?.label));
    card.setAttribute('aria-keyshortcuts', 'J K Enter .');
    card.addEventListener('keydown', event => {
      if (event.target !== card || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (['j', 'k', 'ArrowDown', 'ArrowUp'].includes(key)) {
        const scope = card.closest('[data-card-nav]') ?? card.parentElement;
        const all = [...scope.querySelectorAll('.run-card')].filter(node => node.offsetParent !== null);
        const next = all[all.indexOf(card) + (key === 'j' || key === 'ArrowDown' ? 1 : -1)];
        if (next) { event.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest' }); }
      } else if (key === 'Enter') {
        const main = card.querySelector('.run-card-primary');
        if (main) { event.preventDefault(); main.click(); }
      } else if (key === '.') {
        const more = card.querySelector('.run-card-more');
        if (more) { event.preventDefault(); more.click(); }
      }
    });

    const head = el('header', 'orch-run-head run-card-head');
    const where = el('span', 'run-card-where', [model.space, model.branch].filter(Boolean).join(' / '));
    if (model.cwd) where.title = model.cwd;
    head.append(
      stateIcon(model.state, 14),
      el('strong', 'run-card-title', model.title),
      el('span', 'run-card-kind', model.kindLabel),
      where,
      el('span', 'run-card-state', `${model.stateLabel} · ${model.progress}`),
      el('span', 'run-card-elapsed', model.elapsed)
    );
    head.querySelector('.run-card-title').title = model.goal;

    const steps = el('div', 'run-card-steps');
    model.levels.forEach((level, index) => {
      if (index) steps.append(el('span', 'run-card-arrow', '→'));
      const group = el('span', 'run-card-level');
      for (const chip of level) group.append(chipNode(chip));
      steps.append(group);
    });

    const parts = [head, graph ?? steps];
    if (model.reason) {
      const reason = el('p', 'run-card-reason');
      reason.dataset.tone = model.reason.tone;
      if (['approval', 'confirm', 'failed', 'blocked', 'done'].includes(model.reason.tone)) reason.append(stateIcon(model.reason.tone, 12));
      reason.append(el('span', '', model.reason.text));
      parts.push(reason);
    }
    parts.push(...extra.filter(Boolean));

    const actions = el('div', 'orch-actions run-card-actions');
    if (primary) {
      const main = el('button', 'primary run-card-primary', primary.label);
      main.type = 'button';
      if (primary.action) main.dataset.action = primary.action;
      main.onclick = event => { event.stopPropagation(); Promise.resolve(primary.run(event)).catch(window.report); };
      actions.append(main);
    }
    const items = menu.filter(item => item !== undefined);
    if (items.some(Boolean)) {
      const more = el('button', 'ghost run-card-more', '⋯');
      more.type = 'button';
      more.title = '다른 동작';
      more.setAttribute('aria-label', `${model.title} 다른 동작`);
      more.setAttribute('aria-haspopup', 'menu');
      more.onclick = event => {
        event.stopPropagation();
        const rect = more.getBoundingClientRect();
        window.showContextMenu?.(items, rect.left, rect.bottom + 4, `${model.title} 동작`);
      };
      actions.append(more);
    }
    parts.push(actions);
    card.append(...parts);
    return card;
  }

  window.hermitRunCard = {
    renderRunCard,
    chipNode,
    stateIcon,
    cardAriaLabel,
    pipelineCardModel,
    dagCardModel,
    pipelineRunState,
    dagRunState,
    runBucket,
    spaceOf,
    stateText
  };
}
