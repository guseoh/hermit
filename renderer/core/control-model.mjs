// 관제(설계 H-14)의 순수 계산. DOM 없이 node --test로 검사한다.
//  - 시간 자: 최근 한 시간을 10분마다 벽시계에 맞춰 긋는다.
//  - 시간 띠: 작업은 실행 기록의 구간으로, 파이프라인은 단계의 시작·끝으로 그린다. 모르는 구간을 지어내지 않는다.
//  - 가장 오래 기다린 것: 머리에 이름과 시간을 바로 적어, 목록을 훑지 않아도 안다.
import { LANE_WINDOW_MS, askText, laneSegments, spanText, statusOf, toolText } from './side-model.mjs';
import { stepsOf } from './task-graph.mjs';
import { canDismiss } from './run-attention.mjs';

export const controlViews = [{ id: 'flow', title: '흐름' }, { id: 'status', title: '상태별' }, { id: 'runs', title: '실행 기록' }];
export const normalizeControlView = value => (controlViews.some(view => view.id === value) ? value : 'flow');

const TICK_MS = 10 * 60 * 1000;
const pct = value => Math.round(value * 100) / 100;

export function timeTicks(now = Date.now(), windowMs = LANE_WINDOW_MS) {
  const start = now - windowMs;
  const offset = new Date(now).getTimezoneOffset() * 60000;
  const ticks = [];
  for (let at = Math.ceil((start - offset) / TICK_MS) * TICK_MS + offset; at < now; at += TICK_MS) {
    const left = pct((at - start) / windowMs * 100);
    // 오른쪽 끝의 "지금"과 겹치는 눈금은 뺀다.
    if (left > 88) continue;
    const date = new Date(at);
    ticks.push({ left, label: String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0') });
  }
  return ticks;
}

function place(segments, now, windowMs) {
  const start = now - windowMs;
  return segments.filter(segment => segment.kind !== 'idle' && segment.to > start && segment.from < now).map(segment => {
    const from = Math.max(start, segment.from), to = Math.min(now, segment.to);
    const width = pct(Math.max(0.6, (to - from) / windowMs * 100));
    return { kind: segment.kind, left: pct(Math.min((from - start) / windowMs * 100, 100 - width)), width, label: segment.label ?? '', ms: to - from };
  });
}

export function taskBlocks(run, now = Date.now(), windowMs = LANE_WINDOW_MS) {
  return place(laneSegments(run, now, windowMs), now, windowMs);
}

export const stepState = step => ({ done: 'done', skipped: 'done', failed: 'fail', running: 'work', verifying: 'work', blocked: 'wait' }[step.status] ?? 'idle');

export function runBlocks(run, now = Date.now(), windowMs = LANE_WINDOW_MS) {
  const steps = stepsOf(run).filter(step => Number.isFinite(step.startedAt) && step.startedAt > 0).sort((a, b) => a.startedAt - b.startedAt);
  const segments = [];
  let reached = 0;
  for (const step of steps) {
    const active = step.status === 'running' || step.status === 'verifying' || step.status === 'blocked';
    const to = step.endedAt && !active ? step.endedAt : active ? now : step.startedAt;
    // 앞 단계가 끝나고 이 단계가 시작될 때까지는 승인이나 창을 기다린 시간이다.
    if (reached && step.startedAt - reached > 1000) segments.push({ kind: 'wait', from: reached, to: step.startedAt });
    segments.push({ kind: step.status === 'failed' ? 'fail' : step.status === 'blocked' ? 'wait' : step.status === 'done' ? 'done' : 'work', from: step.startedAt, to, label: step.title });
    reached = Math.max(reached, to);
  }
  if (['awaiting_gate', 'awaiting_choice'].includes(run?.status) && reached) segments.push({ kind: 'wait', from: reached, to: now });
  return place(segments, now, windowMs);
}

const LIVE = ['running', 'blocked', 'integrating', 'awaiting_gate', 'awaiting_choice'];
const STUCK = ['failed', 'interrupted'];
/** 위에 보일 파이프라인: 도는 것과, 최근 한 시간 안에 멈춰 사람을 기다리는 것. */
export function shownRuns(runs, now = Date.now()) {
  return runs.filter(run => LIVE.includes(run.status) || canDismiss(run) || (STUCK.includes(run.status) && now - (run.updatedAt ?? 0) < LANE_WINDOW_MS))
    .sort((a, b) => (b.createdAt ?? b.updatedAt ?? 0) - (a.createdAt ?? a.updatedAt ?? 0));
}

export function runTitle(run) {
  return String(run?.goal ?? '').split(/\r?\n/, 1)[0].trim().slice(0, 80) || run?.presetName || '파이프라인';
}
const ORDINAL = ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
export function runWhere(run) {
  const steps = stepsOf(run);
  const at = steps.findIndex(step => ['work', 'wait', 'fail'].includes(stepState(step)));
  const done = steps.filter(step => stepState(step) === 'done').length;
  const index = at >= 0 ? at : done;
  if (index >= steps.length) return `${steps.length}단계를 모두 마침`;
  return `${steps.length}단계 가운데 ${ORDINAL[index] ?? index + 1} 번째`;
}

/** 단계 카드의 한 줄. 아는 것만 받는다.
 * @param {any} step @param {{ previous?: any, gated?: boolean, facts?: { now?: string, files?: number, verify?: string } }} [options] */
export function stepNote(step, { previous = null, gated = false, facts = {} } = {}) {
  const state = stepState(step);
  if (state === 'fail') return step.error || '실패';
  if (state === 'work') return facts.now || (step.kind === 'verify' ? facts.verify || '검증하는 중' : '작업 중');
  if (state === 'wait') return step.blocked?.label || step.error || '확인을 기다리는 중';
  if (state === 'done') return step.status === 'skipped' ? '건너뜀' : [facts.files ? `파일 ${facts.files}` : '', facts.verify ?? ''].filter(Boolean).join(', ');
  if (!previous) return facts.verify ?? '';
  return `${previous.title} 단계가 끝나면 ${gated ? '묻고 ' : ''}시작`;
}
export function stepTime(step, now = Date.now()) {
  if (!step.startedAt) return '';
  const state = stepState(step);
  if (state === 'work' || state === 'wait') return spanText(now - step.startedAt);
  return step.endedAt ? spanText(step.endedAt - step.startedAt) : '';
}

export function controlCounts(items) {
  const counts = { waiting: 0, blocked: 0, unconfirmed: 0, working: 0, failed: 0 };
  for (const item of items) { const state = statusOf(item); if (state in counts) counts[state]++; }
  return counts;
}
export function longestWait(items) {
  let found = null;
  for (const item of items) {
    if (statusOf(item) !== 'waiting') continue;
    const at = item.waitingSince ?? item.since;
    if (Number.isFinite(at) && (!found || at < found.at)) found = { item, at };
  }
  return found;
}

const firstLine = value => String(value ?? '').split(/\r?\n/).map(line => line.replace(/^[#>*\-\s`]+/, '').trim()).find(Boolean)?.slice(0, 160) ?? '';
/** 상태별 카드의 두 줄(S13): 마지막 요청과, 답의 첫 줄. 답이 없으면 마지막으로 확인한 동작을 쓴다.
 *  터미널 화면의 끝 몇 줄은 입력 상자의 테두리일 때가 많아 답으로 쓰지 않는다.
 * @returns {{ ask: string, kind: 'wait' | 'now' | 'reply' | 'tool' | '', text: string }} */
export function cardFacts(item, run = null) {
  const ask = firstLine(run?.prompt?.text ?? run?.firstPrompt);
  const tools = run?.tools ?? [];
  if (item?.state === 'waiting') return { ask, kind: 'wait', text: firstLine(askText(item, run)) };
  const live = tools.findLast(tool => !tool.done);
  if (item?.state === 'working' && live) return { ask, kind: 'now', text: toolText(live) };
  const reply = item?.state === 'working' ? '' : firstLine(run?.reply?.text);
  if (reply) return { ask, kind: 'reply', text: reply };
  const last = tools.findLast(tool => tool.done);
  return last ? { ask, kind: 'tool', text: toolText(last, { done: true }) } : { ask, kind: '', text: '' };
}

/** 최근 한 시간에 보일 것이 없는가(S14). 없으면 빈 시간축 대신 쉬는 작업을 펼친다. */
export function flowIsQuiet(items, runs, runOf, now = Date.now()) {
  return !runs.length && !items.some(item => !['idle', 'failed', 'done'].includes(statusOf(item)) || taskBlocks(runOf(item), now).length);
}

// 같은 폴더에서 지금 도는 다른 작업(설계 N-1). 막지 않고 알리기만 한다.
export const folderKeyOf = cwd => String(cwd ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export function sameFolderWorking(items, cwd, exceptId = null) {
  const key = folderKeyOf(cwd);
  if (!key) return [];
  return items.filter(item => item.id !== exceptId && item.agent !== 'shell' && ['working', 'waiting'].includes(statusOf(item)) && folderKeyOf(item.cwd) === key);
}
