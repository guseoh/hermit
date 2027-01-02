// 관제(설계 H-14)의 순수 계산. DOM 없이 node --test로 검사한다.
//  - 시간 자: 최근 한 시간을 10분마다 벽시계에 맞춰 긋는다.
//  - 시간 띠: 작업은 실행 기록의 구간으로, 파이프라인은 단계의 시작·끝으로 그린다. 모르는 구간을 지어내지 않는다.
//  - 줄 나누기: 최근 한 시간에 보일 작업과, 한 줄로 접을 쉬는 작업.
//  - 오늘: 실행 기록에서 센 숫자. 기록이 잘렸으면 '이상'으로, 읽지 못했으면 모르는 값으로 둔다.
import { LANE_WINDOW_MS, laneSegments, spanText, statusOf } from './side-model.mjs';
import { stepsOf } from './task-graph.mjs';
import { leftBehind } from './work-state.mjs';
import { canDismiss } from './run-attention.mjs';

export const controlViews = [{ id: 'flow', title: '흐름' }, { id: 'runs', title: '실행 기록' }];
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
/** 흐름의 줄: 작업마다 한 자리에만 둔다. inRun은 파이프라인 줄이, asked는 '답할 것'이 이미 보이는 작업이다.
 * @param {any[]} items @param {{ runOf: (item: any) => any, inRun?: Set<any>, asked?: Set<any>, now?: number }} options */
export function splitFlow(items, { runOf, inRun = new Set(), asked = new Set(), now = Date.now() }) {
  const rows = [], quiet = [];
  for (const item of items) {
    if (inRun.has(item.id)) continue;
    const state = statusOf(item), still = !taskBlocks(runOf(item), now).length;
    if (still && state === 'failed' && asked.has(item.id)) continue;
    (still && state === 'idle' && !item.unseen && !leftBehind(item) ? quiet : rows).push(item);
  }
  return { rows, quiet };
}

// main/runs.cjs가 실행마다 남기는 기다린 구간의 수. 이만큼 찼으면 앞의 것이 지워졌을 수 있다.
const WAITS_KEPT = 60;
/** 실행에 남은 턴. 지금 턴은 turns에도 있을 수 있어 하나로 센다. */
export const turnsOf = run => [...new Map([...(run.turns ?? []), run.turn].filter(Boolean).map(turn => [turn.turnId ?? turn.startedAt, turn])).values()];
/** 오늘(자정부터)의 숫자. since를 주면 그때부터 센다. runs나 checks가 null이면 그 값을 모른다. more는 남은 기록보다 많다는 뜻이다.
 * @param {{ runs: any[] | null, checks: { at: number, kind: string | null }[] | null, now?: number, since?: number }} input */
export function todayStats({ runs, checks, now = Date.now(), since }) {
  const start = since ?? new Date(now).setHours(0, 0, 0, 0);
  const count = kind => (checks ?? []).filter(check => check.at >= start && check.kind === kind).length;
  const done = { count: 0, more: false }, waits = { count: 0, more: false, ms: 0 };
  for (const run of runs ?? []) {
    const kept = turnsOf(run);
    done.count += kept.filter(turn => turn.status === 'done' && turn.endedAt >= start).length;
    if (kept.length && run.turnCount > kept.length && kept.every(turn => turn.startedAt >= start)) done.more = true;
    const list = (run.waits ?? []).filter(wait => Number.isFinite(wait?.from));
    for (const wait of list) {
      const ms = Math.min(wait.to ?? now, now) - Math.max(wait.from, start);
      if (ms > 0) { waits.count++; waits.ms += ms; }
    }
    if (list.length >= WAITS_KEPT && list[0].from >= start) waits.more = true;
  }
  return { done: runs && done, waits: runs && waits, checks: checks && { passed: count('passed'), failed: count('failed') } };
}

// 같은 폴더에서 지금 도는 다른 작업(설계 N-1). 막지 않고 알리기만 한다.
export const folderKeyOf = cwd => String(cwd ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
export function sameFolderWorking(items, cwd, exceptId = null) {
  const key = folderKeyOf(cwd);
  if (!key) return [];
  return items.filter(item => item.id !== exceptId && item.agent !== 'shell' && ['working', 'waiting'].includes(statusOf(item)) && folderKeyOf(item.cwd) === key);
}

// 검토 중 바뀐 질문은 새 요청으로 맨 뒤에 붙인다. 대기 해제는 응답의 증거가 아니다.
export function syncReviewBatch(batch, needs) {
  for (const need of needs) {
    if (need.kind === 'failed') continue;
    const stamp = need.at ?? 0;
    if (batch.stamps.get(need.key) === stamp) continue;
    if (batch.stamps.has(need.key)) {
      batch.ids = batch.ids.filter(id => id !== need.key);
      batch.skipped = batch.skipped.filter(id => id !== need.key);
      batch.replaced = (batch.replaced || 0) + 1;
    }
    batch.stamps.set(need.key, stamp);
    batch.ids.push(need.key);
  }
}

export function reviewOrder(order, live, skipped) {
  const available = new Set(live), held = new Set(skipped);
  const stillOpen = order.filter(id => available.has(id));
  const ready = stillOpen.filter(id => !held.has(id));
  return { next: ready[0] ?? null, held: stillOpen.filter(id => held.has(id)), remaining: ready.length, gone: order.length - stillOpen.length };
}
