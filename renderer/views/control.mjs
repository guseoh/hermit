// 관제(설계 H-14, E-1): 답할 것부터 쉬는 작업까지 한 줄기로 본다.
// 탭이 아니라 #panel-tree 위에 겹쳐 연다(v3 6.3). 뒤의 칸은 크기가 그대로라 PTY를 다시 맞추지 않고, inert라 입력을 받지 않는다.
// 닫으면 보던 탭과 초점이 그대로 돌아온다. 닫힌 동안에는 타이머도 화면도 남기지 않는다.
//  - 흐름(기본): 답할 것 → 도는 파이프라인 → 최근 한 시간 → 오늘 → 에이전트별 최근 7일 → 쉬는 작업.
//    답할 것은 왼쪽 '기다리는 일'과 같은 목록·순서·단추를 쓴다(side-panel.mjs의 needEntries·needParts).
//  - 실행 기록: 실행 목록을 그대로 담는다(orchestration.mjs).
// 보이지 않으면 그리지 않는다. 시간 띠는 상태가 바뀔 때와 30초마다만 다시 그린다.
/* global terminalItems, activateWorkAreaTab, panelTree, goToTerminal, currentPane, liveRuns, api */
import { stateName } from '../core/state-names.mjs';
import { liveTime } from '../ui/live-time.mjs';
import { el, icon, morphChildren } from '../ui/morph.mjs';
import { controlCounts, controlViews, normalizeControlView, runBlocks, runTitle, runWhere, shownRuns, splitFlow, stepNote, stepState, stepTime, taskBlocks, timeTicks, todayStats } from '../core/control-model.mjs';
import { agentResults, flowWork, RESULT_DAYS } from '../core/agent-results.mjs';
import { spanText, statusOf } from '../core/side-model.mjs';
import { minutesText } from '../core/time-format.mjs';
import { reviewOrder, syncReviewBatch } from '../core/control-model.mjs';
import { stepsOf } from '../core/task-graph.mjs';
import { runSummary, stepGlyph } from '../core/run-attention.mjs';
import { leftBehind, workStateName, workStateText } from '../core/work-state.mjs';
import { formatEvidence } from '../agents/orchestrator.mjs';
import { checkKind, nodeCheck, stepCheck } from '../agents/verify-result.mjs';
import { orchestrationPart } from './orchestration.mjs';

const viewKey = 'hermit-control-view-v1';
let tab = null, parts = null, body = null, head = null, frame = 0, ticker = 0;
// 칸에서 마지막으로 초점을 가졌던 곳. 관제 단추를 눌러 열면 초점은 이미 단추에 있으므로 따로 기억한다.
// 약한 참조로만 둔다. 직접 들고 있으면 닫은 터미널이 다음 포커스까지 메모리에 남는다.
let workFocus = null;
panelTree.addEventListener('focusin', event => { workFocus = new WeakRef(event.target); });
let entries = new Map();
let idleOpen = null; // 쉬는 작업을 사람이 펴거나 접었는가. null이면 다른 일이 없을 때만 편다.
let today = { at: 0, busy: false, runs: null, checks: null };
let stats = { renders: 0, lastMs: 0 };

const side = () => window.hermitSidePanel;
const isOpen = () => Boolean(tab?.host.isConnected);
const isVisible = () => isOpen() && !document.hidden;
const allRuns = () => [...(window.hermitOrchestrator?.getRuns?.() ?? []).map(run => ({ run, dag: false })), ...(window.hermitDag?.getRuns?.() ?? []).map(run => ({ run, dag: true }))];
const glyphOf = state => window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? '';

// ── 머리 ────────────────────────────────────────────────────────────────
function headNodes(items) {
  const counts = controlCounts(items), names = window.hermitStateNames.STATE_NAMES;
  const count = (state, label) => (counts[state] ? el('span', { class: 'ct-count', data: { state } }, glyphOf(state), `${label} ${counts[state]}`) : null);
  return [
    el('div', { class: 'ct-seg', role: 'group', 'aria-label': '관제 보기', data: { key: 'views' } }, controlViews.map(view => el('button', { data: { act: 'view', view: view.id }, 'aria-pressed': String(view.id === tab.controlView) }, view.title))),
    el('div', { class: 'ct-counts', data: { key: 'counts' } }, count('waiting', '기다림'), count('blocked', names.blocked), count('failed', names.failed), count('unconfirmed', names.unconfirmed), count('working', names.working)),
    el('div', { class: 'ct-tools', data: { key: 'tools' } },
      el('button', { class: 'nx-btn primary', data: { act: 'compose' } }, icon('workflow'), '여러 단계로 시키기'),
      el('button', { class: 'nx-icon', data: { act: 'compose-menu' }, title: '프리셋과 리드 계획', 'aria-label': '프리셋과 리드 계획', 'aria-haspopup': 'menu' }, icon('chevron-down')),
      el('button', { class: 'nx-icon', data: { act: 'close' }, title: '관제 닫기 (Esc)', 'aria-label': '관제 닫기' }, icon('close')))
  ];
}

// ── 파이프라인 ──────────────────────────────────────────────────────────
const itemOfTask = (items, taskId) => (taskId ? items.find(item => item.task?.id === taskId) ?? null : null);
function verifyText(raw) {
  if (raw?.evidence) return (raw.evidence.stale ? '이전 상태의 ' : '') + formatEvidence(raw.evidence);
  return raw?.profileName || raw?.command || '';
}
function gateOf(run, dag, index) {
  if (dag) return run.nodes?.[index]?.gate === true;
  const raw = run.steps?.[index];
  return index > 0 && Boolean(raw?.gate ?? !run.autoAdvance);
}
function stepCard(run, dag, steps, index, items) {
  const step = steps[index], state = stepState(step), item = itemOfTask(items, step.taskId);
  const raw = dag ? run.nodes?.find(node => node.id === step.id) : run.steps?.find(entry => entry.id === step.id);
  const key = `step:${run.id}:${step.id}`;
  entries.set(key, { step, run, dag });
  const record = item ? side().runOf(item) : null;
  const note = stepNote(step, { previous: steps[index - 1] ?? null, gated: gateOf(run, dag, index), facts: { now: item ? side().nowText(item) : '', files: record?.files?.length ?? 0, verify: step.kind === 'verify' ? verifyText(raw) : '' } });
  const time = stepTime(step);
  const words = { done: stateName('done'), fail: stateName('failed'), wait: step.blocked?.approval ? stateName('approval') : step.blocked?.input ? stateName('input') : stateName('blocked') }[state] ?? '';
  return el('button', { class: 'ct-step', data: { key, act: 'step', state }, disabled: !step.taskId, title: [step.title, note].filter(Boolean).join('\n') },
    el('span', { class: 'ct-step-head' }, step.kind === 'verify' ? icon('list-checks') : side().mark(step.provider, { size: 15 }), el('strong', {}, `${index + 1}. ${step.title}`),
      state === 'idle' ? null : el('span', { class: 'ct-step-state' }, glyphOf(stepGlyph(step)), [words, time].filter(Boolean).join(' '))),
    el('span', { class: 'ct-step-note' }, note));
}
function runActions(run, dag) {
  if (dag) return [el('button', { class: 'nx-btn', data: { act: 'dag' } }, '실행 보기')];
  return (window.hermitOrchestrator.runActions(run.id) ?? []).map(node => {
    if (node.tagName !== 'BUTTON') { node.className = 'ct-countdown'; return node; }
    const { action } = node.dataset;
    node.className = 'nx-btn ' + (node.classList.contains('primary') ? 'primary' : ['abort', 'advance'].includes(action) ? 'quiet' : '');
    return node;
  });
}
function runCard({ run, dag }, items, asked) {
  const key = 'run:' + run.id;
  entries.set(key, { run, dag });
  const steps = stepsOf(run);
  const linear = steps.every((step, index) => step.dependsOn.length <= 1 && (index === 0 || step.dependsOn[0] === steps[index - 1].id));
  const flow = [];
  steps.forEach((step, index) => {
    if (index && linear) {
      const passed = stepState(steps[index - 1]) === 'done';
      const gated = gateOf(run, dag, index);
      flow.push(el('span', { class: 'ct-link', data: { key: `link:${step.id}`, passed } }, gated ? (passed && stepState(step) !== 'idle' ? '승인함' : '승인') : ''));
    }
    flow.push(stepCard(run, dag, steps, index, items));
  });
  const started = run.startedAt ?? run.createdAt;
  const live = [run.status, run.currentIndex, run.updatedAt].join('|');
  return el('section', { class: 'ct-run', data: { key, linear }, 'aria-label': runTitle(run) },
    el('header', { class: 'ct-run-head' }, el('strong', {}, runTitle(run)), el('span', {}, runWhere(run)),
      el('span', { class: 'ct-gap' }), started > 0 ? liveTime(el('span', { class: 'ct-run-time' }), started, { format: 'span' }) : null,
      asked.has(run.id) ? null : el('span', { class: 'ct-run-acts', data: { live } }, runActions(run, dag))),
    el('div', { class: 'ct-steps' }, flow));
}

// ── 답할 것 ──────────────────────────────────────────────────────────────
function needCard(need) {
  const { item } = need, key = 'need:' + need.key;
  entries.set(key, { need });
  const { actions, live, command, code, why } = side().needParts(need, { shown: button => button.closest('.ct-need')?.querySelector('.ct-cmd'), recovery: true });
  const failed = need.kind === 'failed', state = item ? workStateName(item) : need.badge;
  // 상태 이름이 이미 말한 것은 되풀이하지 않는다.
  const text = [command || need.summary, need.badge === '승인' ? '' : need.next].filter(line => line && line !== state).join('\n');
  const time = need.at > 0 ? spanText(Date.now() - need.at, { ago: failed }) : '';
  return el('article', { class: 'ct-need', role: 'listitem', data: { key, kind: failed ? 'failed' : 'waiting' } },
    el('header', { class: 'ct-need-head' }, item ? side().mark(item.agent, { chat: Boolean(item.isChat) }) : icon(need.pull ? 'pull-request' : 'workflow'), el('strong', {}, item ? side().title(item) : need.title),
      el('span', { class: 'ct-need-state' }, state), el('small', {}, [item?.project, time].filter(Boolean).join(' · '))),
    text ? el(code ? 'code' : 'p', { class: code ? 'ct-cmd' : 'ct-ask', title: text }, text) : null,
    why ? el('p', { class: 'ct-why' }, why) : null,
    el('div', { class: 'ct-need-acts', data: { live } }, actions, el('button', { class: 'nx-btn quiet', data: { act: 'need-later' }, title: '답할 것과 왼쪽 목록에서 10분 동안 뺍니다. 작업은 그대로 기다립니다' }, '10분 뒤에')));
}
let batch = null;
const pendingIds = needs => needs.filter(need => need.kind !== 'failed' &&
  (!batch || batch.stamps.get(need.key) === (need.at ?? 0))).map(need => need.key);
const reviewBtn = (act, label, key = '') => el('button', { class: 'nx-btn', data: { act, request: key, stamp: batch?.stamps.get(key) ?? null } }, label);
function reviewStrip(needs) {
  if (batch) syncReviewBatch(batch, needs);
  const live = pendingIds(needs);
  if (!batch) return live.length > 1 ? reviewBtn('review-start', '대기 ' + live.length + '건 검토') : null;
  const { next, held, remaining, gone } = reviewOrder(batch.ids, live, batch.skipped);
  const current = needs.find(need => need.key === next);
  const name = current?.item ? side().title(current.item) : current?.title;
  return el('div', { class: 'ct-review', data: { key: 'review' } },
    el('strong', { role: 'status' }, current ? [batch.ids.length - remaining + 1 + '/' + batch.ids.length, name, current.item?.cwd].filter(Boolean).join(' · ')
      : '대기 해제 ' + gone + ' · 건너뜀 ' + held.length + (batch.replaced ? ' · 질문 교체 ' + batch.replaced : '')),
    current ? [reviewBtn('review-show', '내용 확인', next), reviewBtn('review-skip', '건너뛰기', next)]
      : held.length ? reviewBtn('review-held', '건너뛴 ' + held.length + '건 다시 보기') : null,
    reviewBtn('review-close', '검토 끝내기'));
}
function needSection(needs, later) {
  if (!needs.length && !later.length && !batch) return null;
  return el('section', { class: 'ct-needs', data: { key: 'needs' }, 'aria-label': '답할 것' },
    el('h2', { class: 'ct-title' }, needs.length ? `답할 것 ${needs.length}` : '답할 것 없음',
      later.length ? el('button', { class: 'ct-later', data: { act: 'bring-back' }, title: '미룬 일을 지금 다시 봅니다\n' + later.map(need => (need.item ? side().title(need.item) : need.title)).join('\n') }, `미룬 것 ${later.length} · 지금 보기`) : null),
    reviewStrip(needs),
    needs.length ? el('div', { class: 'ct-need-list', role: 'list' }, needs.map(needCard)) : null);
}

// ── 시간 띠 ─────────────────────────────────────────────────────────────
function laneNode(blocks, label) {
  return el('span', { class: 'ct-lane', role: 'img', 'aria-label': label }, blocks.map(block => el('i', { style: `left:${block.left}%;width:${block.width}%`, data: { k: block.kind }, title: [block.label, spanText(block.ms)].filter(Boolean).join(' ') },
    block.width >= 7 ? block.label || (block.kind === 'wait' ? '기다림' : '') : '')));
}
function rowEnd(item) {
  const state = statusOf(item);
  const text = ['waiting', 'blocked', 'unconfirmed'].includes(state) ? workStateText(item) : ['working', 'failed'].includes(state) ? side().nowText(item) || workStateName(item)
    : [[state === 'done' ? workStateName(item) : '', Number.isFinite(item.since) ? spanText(Date.now() - item.since, { ago: true }) : ''].filter(Boolean).join(' '), leftBehind(item)].filter(Boolean).join(' · ');
  return el('span', { class: 'ct-end', data: { state }, title: text }, state === 'idle' ? null : glyphOf(window.hermitGlyphs.glyphState(item)), el('span', {}, text));
}
function itemRow(item, project, plain = false) {
  const key = 'row:' + item.id, name = side().title(item);
  entries.set(key, { item });
  const blocks = plain ? [] : taskBlocks(side().runOf(item));
  return el('div', { class: 'ct-row', role: 'listitem', data: { key, state: statusOf(item), plain: plain || null } },
    el('button', { class: 'ct-name', data: { act: 'go' }, title: [name, item.cwd].filter(Boolean).join('\n') }, side().mark(item.agent, { chat: Boolean(item.isChat) }), el('span', {}, el('strong', {}, name), project && project !== name ? el('small', {}, project) : null)),
    plain ? null : laneNode(blocks, blocks.length ? `${name}의 최근 한 시간` : '최근 한 시간에 한 일이 없음'), rowEnd(item));
}
function runRow({ run, dag }) {
  const key = 'flow:' + run.id;
  entries.set(key, { run, dag });
  const { state, text, next } = runSummary(run);
  const started = run.startedAt ?? run.createdAt;
  return el('div', { class: 'ct-row', role: 'listitem', data: { key, state } },
    el('button', { class: 'ct-name', data: { act: 'run-record' }, title: [runTitle(run), text, next].filter(Boolean).join('\n') }, icon('workflow'), el('span', {}, el('strong', {}, runTitle(run)), el('small', {}, text))),
    laneNode(runBlocks(run), `${runTitle(run)}의 최근 한 시간`),
    el('span', { class: 'ct-end', data: { state } }, state === 'idle' ? null : glyphOf(state), started > 0 ? liveTime(el('span'), started, { format: 'span' }) : el('span')));
}
// ── 오늘 ────────────────────────────────────────────────────────────────
// 끝난 실행까지 세려면 main의 기록을 읽어야 한다. 흐름을 보는 동안 30초에 한 번만 읽는다.
function loadToday() {
  if (today.busy || Date.now() - today.at < 30000) return;
  today.busy = true;
  Promise.allSettled([api.runsList(), api.artifactList(null)]).then(([runs, saved]) => {
    today = { at: Date.now(), busy: false, runs: runs.value ?? null, checks: saved.value?.entries.filter(entry => entry.kind === 'verify').map(entry => ({ at: entry.at, kind: checkKind(entry.result), taskId: entry.taskId })) ?? null };
    schedule();
  });
}
function todayNodes() {
  loadToday();
  if (!today.at) return [];
  const runs = today.runs && [...new Map([...today.runs, ...liveRuns.values()].map(run => [run.id, run])).values()];
  const flows = allRuns(), work = flowWork(flows.map(({ run }) => run));
  const steps = flows.flatMap(({ run, dag }) => {
    const ended = new Map(stepsOf(run).map(step => [step.id, step.endedAt]));
    return (dag ? run.nodes : run.steps).map(step => ({ at: ended.get(step.id) ?? 0, kind: (dag ? nodeCheck : stepCheck)(step)?.kind ?? null, owner: work.owner(run.id, step.id) }));
  });
  const all = today.checks && [...today.checks, ...steps];
  return [...dayNodes(todayStats({ runs, checks: all })), ...resultNodes(agentResults({ runs, checks: all, kinds: work.kinds }))];
}
const more = value => (value.more ? ' 이상' : '');
function dayNodes({ done, waits, checks }) {
  if (done?.count === 0 && waits?.count === 0 && checks && !checks.passed && !checks.failed) return [];
  const cells = [['끝난 요청', done && `${done.count}개${more(done)}`], ['기다린 횟수', waits && `${waits.count}번${more(waits)}`],
    ['기다리게 한 시간', waits && (waits.count ? minutesText(waits.ms) + more(waits) : '없음')], ['검사 통과 / 실패', checks && `${checks.passed} / ${checks.failed}`]];
  return [el('section', { class: 'ct-today', data: { key: 'today' }, 'aria-label': '오늘' },
    el('h2', { class: 'ct-title' }, '오늘', el('small', {}, '채팅은 세지 않습니다')),
    el('dl', {}, cells.map(([name, value]) => el('div', { data: { key: name } }, el('dt', {}, name), el('dd', { data: { unknown: value ? null : true } }, value || '확인 못 함')))))];
}

// 에이전트별 최근 7일(E-3). 모르는 값은 빈칸으로 둔다. 점수나 순위는 매기지 않는다.
function resultNodes(results) {
  if (!results?.rows.length) return [];
  const { rows, unowned } = results;
  const cell = (name, text, title = '') => el('td', { data: { key: name }, title: title || (text ? null : '기록이 없어 모릅니다') }, text);
  return [el('section', { class: 'ct-results', data: { key: 'results' }, 'aria-label': `에이전트별 최근 ${RESULT_DAYS}일` },
    el('h2', { class: 'ct-title' }, `에이전트별 최근 ${RESULT_DAYS}일`, el('small', {}, ['빈칸은 기록이 없는 값', unowned ? `누가 한 일인지 모르는 검사 ${unowned}개는 뺌` : ''].filter(Boolean).join(' · '))),
    el('table', {},
      el('thead', {}, el('tr', {}, ['에이전트', '실행', '끝난 요청', '실패', '기다림', '검사 통과 / 실패'].map(name => el('th', { scope: 'col', data: { key: name } }, name)))),
      el('tbody', {}, rows.map(row => el('tr', { data: { key: row.key } },
        el('th', { scope: 'row' }, el('span', {}, side().mark(row.agent), el('strong', {}, row.label || window.hermitAgents.name(row.agent) || 'CLI'), row.kind ? el('small', {}, row.kind) : null)),
        cell('실행', row.runs ? `${row.runs}번` : '', row.runs > row.tracked ? `요청이 기록된 실행은 ${row.tracked}번입니다` : ''),
        cell('끝난 요청', row.done ? `${row.done.count}개${more(row.done)}` : ''),
        cell('실패', row.failed ? `${row.failed.count}개${more(row.failed)}` : ''),
        cell('기다림', row.waits ? (row.waits.count ? `${row.waits.count}번 · ${minutesText(row.waits.ms)}` : '0번') + more(row.waits) : ''),
        cell('검사', row.checks && (row.checks.passed || row.checks.failed) ? `${row.checks.passed} / ${row.checks.failed}` : '', row.checks ? '이 에이전트가 한 일로 확인된 검사가 없습니다' : ''))))))];
}

function flowNodes(items) {
  const runs = shownRuns(allRuns().map(entry => entry.run)).map(run => ({ run, dag: Array.isArray(run.nodes) }));
  const groups = side().groups(items).filter(group => group.items.length);
  const needs = side().needEntries(terminalItems()), later = side().putOff();
  if (!groups.length && !runs.length && !needs.length && !later.length && !batch) {
    return [el('div', { class: 'ct-empty', data: { key: 'empty' } }, el('strong', {}, '열린 작업이 없습니다'), el('p', {}, '작업을 열면 누가 일하고 누가 기다리는지 한 시간의 흐름으로 보입니다.'))];
  }
  const project = new Map(groups.flatMap(group => group.items.map(item => [item.id, group.label])));
  const stepTasks = new Set(runs.flatMap(({ run }) => stepsOf(run).map(step => step.taskId).filter(Boolean)));
  const { rows, quiet } = splitFlow(groups.flatMap(group => group.items), { runOf: side().runOf,
    inRun: new Set(items.filter(item => stepTasks.has(item.task?.id)).map(item => item.id)), asked: new Set(needs.map(need => need.item?.id).filter(Boolean)) });
  const calm = !rows.length && !runs.length;
  const open = idleOpen ?? (calm && !needs.length);
  const hasTimeline = rows.some(item => taskBlocks(side().runOf(item)).length) || runs.some(({ run }) => runBlocks(run).length);
  return [
    needSection(needs, later),
    ...runs.map(entry => runCard(entry, items, new Set(needs.map(need => need.flow?.id).filter(Boolean)))),
    calm ? null : el('section', { class: 'ct-board', data: { key: 'board' }, 'aria-label': '최근 한 시간' },
      hasTimeline ? el('div', { class: 'ct-axis', 'aria-hidden': 'true', data: { key: 'axis' } }, el('span', { class: 'ct-title' }, '최근 한 시간'), el('span', { class: 'ct-ticks' }, timeTicks().map(tick => el('i', { style: `left:${tick.left}%` }, tick.label)), el('i', { class: 'ct-now' }, '지금')), el('span')) : null,
      el('div', { class: 'ct-rows', role: 'list', data: { key: 'rows' } }, runs.map(runRow), rows.map(item => itemRow(item, project.get(item.id), !hasTimeline)))),
    ...todayNodes(),
    quiet.length ? el('section', { class: 'ct-quiet', data: { key: 'quiet' }, 'aria-label': '쉬는 작업' },
      el('button', { class: 'ct-idle', data: { key: 'idle', act: 'idle' }, 'aria-expanded': String(open) }, icon('chevron'), `쉬는 작업 ${quiet.length}`),
      open ? el('div', { class: 'ct-rows', role: 'list', data: { key: 'quiet-rows' } }, quiet.map(item => itemRow(item, project.get(item.id), true))) : null) : null
  ].filter(Boolean);
}

// ── 그리기 ──────────────────────────────────────────────────────────────
function render() {
  if (!isVisible()) return;
  const startedAt = performance.now();
  entries = new Map();
  const items = window.hermitTerminalModel.filterTerminals(terminalItems(), window.hermitTerminalModel.listPrefs.get());
  morphChildren(head, headNodes(items));
  if (tab.controlView === 'flow') morphChildren(parts.flow, flowNodes(items));
  stats = { renders: stats.renders + 1, lastMs: performance.now() - startedAt };
}
function schedule() {
  if (frame || !isVisible()) return;
  frame = requestAnimationFrame(() => { frame = 0; render(); });
}
function setView(view) {
  tab.controlView = normalizeControlView(view);
  localStorage.setItem(viewKey, tab.controlView);
  tab.host.dataset.view = tab.controlView;
  parts.flow.hidden = tab.controlView !== 'flow';
  parts.runs.host.hidden = tab.controlView !== 'runs';
  render();
  if (tab.controlView === 'runs') orchestrationPart.render();
}

function reviewStep(button, skip) {
  if (!batch) return;
  const live = pendingIds(side().needEntries(terminalItems()));
  const { next } = reviewOrder(batch.ids, live, batch.skipped);
  if (!next || next !== button.dataset.request || String(batch.stamps.get(next)) !== button.dataset.stamp) { render(); return; }
  if (skip) {
    batch.skipped.push(next);
    render();
    parts.flow.querySelector('[data-act=review-skip], [data-act=review-held], [data-act=review-close]')?.focus();
    return;
  }
  const card = [...parts.flow.querySelectorAll('.ct-need')].find(node => node.dataset.key === 'need:' + next);
  if (card) {
    card.tabIndex = -1;
    card.focus();
    card.scrollIntoView({ block: 'nearest' });
  }
}
const acts = {
  'review-start': () => {
    const needs = side().needEntries(terminalItems());
    batch = { ids: [], skipped: [], stamps: new Map() };
    syncReviewBatch(batch, needs);
    render();
  },
  'review-show': button => reviewStep(button, false),
  'review-skip': button => reviewStep(button, true),
  'review-held': () => {
    if (!batch) return;
    const { held } = reviewOrder(batch.ids, pendingIds(side().needEntries(terminalItems())), batch.skipped);
    batch = { ...batch, ids: held, skipped: [] };
    render();
  },
  'review-close': () => { batch = null; render(); },
  view: button => setView(button.dataset.view),
  go: (button, entry) => entry?.item && goToTerminal(entry.item),
  step: (button, entry) => { const info = window.taskSessionInfo?.(entry.step.taskId); if (info?.tab) activateWorkAreaTab(info.tab); else window.toast?.('이 단계의 터미널이 닫혀 있습니다. 실행 기록에서 결과를 볼 수 있습니다.', { kind: 'info', timeout: 3500 }); },
  dag: (button, entry) => window.hermitDagView?.show?.(entry.run.id),
  'run-record': (button, entry) => (entry.dag ? window.hermitDagView?.show?.(entry.run.id) : reveal(entry.run.id)),
  idle: button => { idleOpen = button.getAttribute('aria-expanded') !== 'true'; render(); },
  'bring-back': () => side().bringBack(),
  close: () => close(),
  compose: () => window.openOrchestration({ compose: true }),
  'compose-menu': button => orchestrationPart.newRunMenu(button)
};
function onClick(event) {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  const entry = entries.get(button.dataset.key) ?? entries.get(button.closest('[data-key^="row:"], [data-key^="flow:"], [data-key^="run:"], [data-key^="need:"]')?.dataset.key);
  const { act } = button.dataset;
  Promise.resolve().then(() => (act.startsWith('need-') ? side().needAct(act, entry.need, button) : acts[act]?.(button, entry))).catch(window.report);
}
function reveal(runId) { setView('runs'); return window.hermitOrchestrationView?.reveal?.(runId); }

// saved: 예전 배치에 탭으로 저장된 관제. 다시 열지 않고 보던 보기만 이어받는다.
function open({ view, saved } = {}) {
  if (saved) {
    if (!localStorage.getItem(viewKey)) localStorage.setItem(viewKey, normalizeControlView(saved.view));
    return null;
  }
  const wanted = normalizeControlView(view ?? localStorage.getItem(viewKey));
  if (isOpen()) { setView(wanted); return tab; }
  const host = el('section', { id: 'control-overlay', class: 'work-document control-room', role: 'dialog', 'aria-label': '관제', tabindex: '-1' });
  tab = { name: '관제', host, overlay: true, controlView: wanted, shown: isVisible };
  head = el('header', { class: 'ct-head' });
  body = el('div', { class: 'ct-body' });
  parts = { flow: el('div', { class: 'ct-flow' }), runs: orchestrationPart.create(tab) };
  body.append(parts.flow, parts.runs.host);
  host.append(head, body);
  host.addEventListener('click', onClick);
  ticker = setInterval(schedule, 30000);
  // 뒤의 칸을 먼저 잠근 뒤 겹친다. 화면을 다시 배치하지 않으므로 터미널 크기는 그대로다.
  // 좁은 창에서 겹쳐 뜬 옆 패널은 관제를 가리므로 접는다.
  window.closePanelOverlay?.();
  panelTree.inert = true;
  panelTree.after(host);
  document.body.dataset.control = 'open';
  setView(wanted);
  host.focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent('hermit-control-change'));
  return tab;
}
// focus: 닫은 뒤 보던 곳으로 초점을 돌릴지. 다른 터미널로 옮겨 가며 닫을 때는 그쪽이 초점을 정한다.
function close({ focus = true } = {}) {
  if (!isOpen()) return false;
  clearInterval(ticker);
  ticker = 0;
  parts.runs.onClose?.();
  // 관제를 잠시 닫아도 순서와 보류만 이 창에서 유지한다. 검토 끝내기에서 지운다.
  tab.host.remove();
  tab = parts = head = body = null;
  entries = new Map();
  panelTree.inert = false;
  delete document.body.dataset.control;
  if (focus) {
    const place = workFocus?.deref();
    if (place?.isConnected && place.getClientRects().length) place.focus({ preventScroll: true });
    else if (workAreaFor()?.current?.focusEditor) workAreaFor().current.focusEditor();
    else currentPane()?.terminal?.focus();
  }
  document.dispatchEvent(new CustomEvent('hermit-control-change'));
  return true;
}
const toggle = () => (isOpen() ? close() : open());

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !isOpen() || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  // 위에 뜬 창·메뉴와 글을 쓰던 칸의 Esc가 먼저다.
  if (document.body.dataset.overlay || document.querySelector('dialog[open], :popover-open') || (event.target.matches?.('input, textarea') && event.target.value)) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}, true);

for (const name of ['hermit-pipeline-change', 'hermit-dag-change', 'hermit-session-update', 'hermit-agent-hook']) document.addEventListener(name, schedule);
document.addEventListener('visibilitychange', schedule);
window.hermitControl = { open, close, toggle, isOpen, schedule, reveal, view: () => tab?.controlView ?? null, stats: () => stats };
