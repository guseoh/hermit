// 실행 하나를 한 줄로 말하는 규칙과, 사람을 기다리는 실행 고르기(F2·F3). 왼쪽 패널·관제·아래쪽 알림이 함께 쓴다.
import { STATE_NAMES } from './state-names.mjs';
import { blockedInfo } from './blocked-reasons.mjs';
import { stepsOf } from './task-graph.mjs';

const WORKING = ['running', 'verifying'];
const DONE = ['done', 'skipped'];
const titleOf = run => String(run?.goal ?? '').split(/\r?\n/, 1)[0].trim().slice(0, 80) || run?.presetName || '파이프라인';

// 파이프라인이 지금 서 있는 단계(병렬 단계는 갈래마다 노드가 되므로 id로 찾는다).
function currentStep(run, steps) {
  const id = run?.steps?.[run.currentIndex]?.id;
  return id === undefined ? null : steps.find(step => step.id === id || String(step.id).startsWith(id + ':')) ?? null;
}

/**
 * { state: 'working'|'waiting'|'blocked'|'failed'|'done'|'idle', approval, text, next, done, total, active }
 * waiting은 사람이 허락하거나 골라야 할 때, blocked는 그 밖의 까닭으로 멈췄을 때다.
 */
export function runSummary(run) {
  const steps = stepsOf(run);
  const done = steps.filter(step => DONE.includes(step.status)).length;
  const current = currentStep(run, steps);
  const at = step => (step ? `${steps.indexOf(step) + 1}/${steps.length} ${step.title}` : `${done}/${steps.length}`);
  const tell = (state, text, active = null, { approval = false, next = '' } = {}) => ({ state, approval, text, next, done, total: steps.length, active });
  switch (run?.status) {
    case 'completed': return tell('done', STATE_NAMES.done);
    case 'aborted': return tell('idle', '중단함');
    case 'interrupted': {
      const step = current ?? steps.find(item => item.status === 'blocked') ?? steps.find(item => !DONE.includes(item.status)) ?? null;
      return tell('blocked', at(step) + ' 끊김', step, { next: blockedInfo({ blockedReason: 'interrupted' }).next });
    }
    case 'awaiting_gate': return tell('waiting', at(current) + ' ' + STATE_NAMES.approval, current, { approval: true, next: blockedInfo({ blockedReason: 'gate' }).next });
    case 'awaiting_choice': { const info = blockedInfo({ blockedReason: 'choice' }); return tell('waiting', at(current) + ' ' + info.label, current, { next: info.next }); }
    case 'integrating':
      if (run.integration?.status === 'conflict') return tell('blocked', '결과를 합치다 충돌', null, { next: '통합 worktree에서 충돌을 해결하세요.' });
      if (run.integration?.status === 'ready') return tell('waiting', '합친 결과를 확인할 차례', null, { next: '기준 브랜치에 병합하거나 PR을 만드세요.' });
      return tell('working', '결과를 합치는 중');
  }
  const blocked = steps.filter(step => step.status === 'blocked');
  const stuck = blocked.find(step => step.blocked?.approval) ?? blocked.find(step => step.blocked?.input) ?? blocked[0];
  if (stuck) {
    const info = stuck.blocked;
    if (info.approval) return tell('waiting', at(stuck) + ' ' + STATE_NAMES.approval, stuck, { approval: true, next: info.next });
    return tell(info.input ? 'waiting' : 'blocked', `${at(stuck)} · ${info.label}`, stuck, { next: info.next });
  }
  if (run?.status === 'blocked' && run.blockedReason) { const info = blockedInfo(run); return tell('blocked', info.label, null, { next: info.next }); }
  const failed = steps.find(step => step.status === 'failed');
  if (failed || run?.status === 'failed') return tell('failed', failed ? at(failed) + ' 실패' : STATE_NAMES.failed, failed ?? null);
  const active = steps.find(step => WORKING.includes(step.status)) ?? null;
  return tell('working', active ? at(active) + ' 중' : at(null), active);
}

// ── 닫은 끊김(F3) ─────────────────────────────────────────────────────
// 끊긴 실행을 사용자가 '닫기'하면 그 시도의 표시를 run.dismissed에 남긴다. 다시 실행해 또 끊기면 표시가 달라 새 일로 보인다.
export function runDismissKey(run) {
  const step = run?.steps?.[run.currentIndex];
  return [run?.status, run?.integration?.status ?? '', step?.id ?? run?.currentIndex ?? '', step?.attempts ?? step?.attempt ?? 0].join(':');
}
const dismissible = run => run?.status === 'interrupted' || (run?.status === 'integrating' && ['ready', 'conflict'].includes(run.integration?.status));
export const isDismissed = run => dismissible(run) && Boolean(run.dismissed) && run.dismissed === runDismissKey(run);
export const canDismiss = run => dismissible(run) && !isDismissed(run);
/** 단계 하나의 아이콘·이름 열쇠(glyphs.mjs의 상태). 막힌 까닭이 승인일 때만 승인으로 그린다. */
export function stepGlyph(step) {
  if (DONE.includes(step?.status)) return 'done';
  if (step?.status === 'failed') return 'failed';
  if (WORKING.includes(step?.status)) return 'working';
  if (step?.status === 'blocked') return step.blocked?.approval ? 'approval' : step.blocked?.input ? 'question' : 'blocked';
  return 'idle';
}
/** 저장하기 전에 부른다: 상태가 바뀌었으면 지난 표시를 지운다. */
export function pruneDismissed(run) { if (run?.dismissed && !isDismissed(run)) delete run.dismissed; }

/** 사람을 기다리는 실행. DAG의 막힌 노드는 sidebar-model의 collectNeedsYouItems가 노드마다 모으므로 여기서는 실행 단위 일만 고른다. */
export function runNeeds(runs) {
  const out = [];
  for (const run of runs ?? []) {
    const gate = run?.status === 'awaiting_gate';
    if (!gate && run?.status !== 'awaiting_choice' && !canDismiss(run)) continue;
    const summary = runSummary(run);
    out.push({ key: `flow:${run.id}:${runDismissKey(run)}`, kind: summary.state === 'waiting' ? 'waiting' : 'blocked', badge: gate ? '승인' : summary.state === 'waiting' ? '질문' : '단계 막힘',
      at: run.updatedAt ?? 0, title: titleOf(run).slice(0, 60), summary: summary.text, next: summary.next, item: null, run, dag: Array.isArray(run.nodes), dismiss: canDismiss(run) });
  }
  return out;
}

/** 답할 것의 순서(왼쪽 '기다리는 일'과 관제가 같다): 오래 기다린 것부터, 기다린 때를 모르는 것은 그 뒤에, 실패는 그 뒤에 최근 것부터, 검사에 실패한 PR은 맨 뒤에. */
export function orderNeeds(entries) {
  const failed = entry => entry.kind === 'failed';
  return [...entries].sort((a, b) => Number(failed(a)) - Number(failed(b)) || Number(Boolean(a.pull)) - Number(Boolean(b.pull)) || (failed(a) ? (b.at || 0) - (a.at || 0) : (a.at || Infinity) - (b.at || Infinity) || 0));
}

/** '다음 요청'이 도는 순서: 목록에 보이는 것(needs, 이미 orderNeeds 순서) 뒤에 확인하지 않은 완료. 미룬 것(skip)은 넣지 않는다. */
export function attentionOrder(needs, items, skip = []) {
  const taken = new Set([...needs, ...skip].map(entry => entry.item?.id).filter(Boolean));
  return [...needs, ...(items ?? []).filter(item => item?.state === 'done' && !taken.has(item.id)).map(item => ({ key: 'done:' + item.id, kind: 'done', item }))];
}
/**
 * 다음에 볼 것. at: 지금 보는 터미널·대화의 id, walk: 지난번 걸음 { keys, key, at }.
 * 실패와 완료는 보는 순간 목록에서 빠지므로, 자리를 옮기지 않았으면 지난번 순서에서 이어 간다. 돌려주는 값: { entry, walk } 또는 null.
 */
export function stepAttention(order, at = null, walk = null, direction = 1) {
  if (!order.length) return null;
  const step = direction < 0 ? -1 : 1, live = new Map(order.map(entry => [entry.key, entry]));
  const same = walk && walk.at === at;
  let keys = order.map(entry => entry.key), from = same ? walk.key : at && order.find(entry => entry.item?.id === at)?.key;
  if (same && !live.has(from)) keys = walk.keys.includes(from) ? [...walk.keys, ...keys.filter(key => !walk.keys.includes(key))] : keys;
  let index = keys.indexOf(from);
  if (index < 0) index = step > 0 ? -1 : keys.length;
  for (let i = 0; i < keys.length; i++) {
    index = (index + step + keys.length) % keys.length;
    if (live.has(keys[index])) break;
  }
  const entry = live.get(keys[index]);
  return { entry, walk: { keys, key: entry.key, at: entry.item?.id ?? at } };
}

/** 미룬 일을 뺀다(관제의 '10분 뒤에'). later: key → { at, until }. 같은 작업이라도 그 뒤에 새로 묻거나 실패한 것은 새 일이라 바로 보인다. */
export function splitLater(entries, later, now = Date.now()) {
  const put = entry => { const mark = later.get(entry.key); return Boolean(mark) && mark.at === entry.at && now < mark.until; };
  return { open: entries.filter(entry => !put(entry)), later: entries.filter(put) };
}

/** 아래쪽 알림 한 줄. 까닭이 섞였으면 하나로 몰아 부르지 않는다. */
export function attentionLabel(entries) {
  const waiting = entries.filter(entry => entry.kind !== 'failed');
  if (!waiting.length) return { tone: 'failed', text: `${STATE_NAMES.failed} ${entries.length}` };
  const every = badge => waiting.every(entry => entry.badge === badge);
  const name = every('승인') ? STATE_NAMES.approval : every('질문') ? STATE_NAMES.input : every('단계 막힘') ? STATE_NAMES.blocked : '확인 필요';
  return { tone: 'waiting', text: `${name} ${waiting.length}` };
}

if (typeof window !== 'undefined') window.hermitRunAttention = { attentionOrder, stepAttention, runSummary, canDismiss, isDismissed, blockedInfo };
