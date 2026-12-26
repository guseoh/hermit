// 에이전트 성과 기록(E-3). 실행 기록과 검사 기록에서 최근 7일을 에이전트별로 센다. 새로 저장하는 것은 없다.
//  - 모르는 값은 0이 아니라 null이다. 일부만 알면 more(이상)다.
//  - 점수나 순위를 만들지 않는다. 에이전트를 자동으로 고르는 곳에서 읽지 않는다.
//  - 채팅은 실행 기록에 없어 세지 않는다. 되돌린 횟수는 누구의 일을 되돌렸는지 기록이 없어 두지 않는다.
import { todayStats, turnsOf } from './control-model.mjs';
import { stepsOf } from './task-graph.mjs';

export const RESULT_DAYS = 7;
const ORDER = ['claude', 'codex', 'agy', 'custom'];
const KINDS = { design: '설계', implement: '구현', 'parallel-implement': '구현', review: '리뷰' };
const KIND_ORDER = ['', '설계', '구현', '리뷰', '그 밖의 단계'];

/** 여러 단계로 시킨 일: 작업 → 역할, 그리고 검사한 단계 → 그 결과를 만든 에이전트(여럿이면 null).
 * @param {any[]} runs */
export function flowWork(runs) {
  const kinds = new Map(), owners = new Map();
  for (const run of runs) {
    const steps = new Map(stepsOf(run).map(step => [step.id, step]));
    const roles = new Map((run.nodes ?? []).map(node => [node.id, node.role]));
    const kindOf = step => KINDS[roles.get(step.id) ?? step.id.split(':')[0]] ?? '그 밖의 단계';
    for (const step of steps.values()) {
      if (step.kind !== 'verify' && step.taskId) kinds.set(step.taskId, kindOf(step));
      const workers = [], seen = new Set();
      const walk = id => {
        const at = steps.get(id);
        if (!at || seen.has(id)) return;
        seen.add(id);
        if (at.kind !== 'verify') workers.push(at);
        at.dependsOn.forEach(walk);
      };
      walk(step.id);
      const one = new Set(workers.map(worker => worker.provider)).size === 1 && workers[0].provider;
      owners.set(`${run.id}\n${step.id}`, one ? { agent: one, kind: kindOf(workers[0]) } : null);
    }
  }
  return { kinds, owner: (runId, stepId) => owners.get(`${runId}\n${stepId}`) ?? null };
}

// 검사할 때 그 작업에서 돌던 실행. 돌던 것이 없으면 마지막 실행이고, 다른 에이전트가 함께 돌았으면 모른다.
function ownerOf(check, runs) {
  if (check.owner !== undefined) return check.owner;
  const before = runs.filter(run => run.taskId && run.taskId === check.taskId && run.startedAt <= check.at);
  const open = before.filter(run => !run.endedAt || run.endedAt >= check.at);
  const pool = open.length ? open : before.sort((a, b) => b.endedAt - a.endedAt).slice(0, 1);
  return new Set(pool.map(groupKey)).size === 1 ? { agent: pool[0].agent, label: pool[0].label, taskId: check.taskId } : null;
}
const groupKey = ({ agent, label }) => (agent === 'custom' && label ? 'custom:' + label : agent);

/** @param {{ runs: any[] | null, checks: { at: number, kind: string | null, taskId?: string, owner?: any }[] | null, kinds?: Map<string, string>, now?: number }} input */
export function agentResults({ runs, checks, kinds = new Map(), now = Date.now() }) {
  if (!runs) return null;
  const from = new Date(now);
  const since = new Date(from.getFullYear(), from.getMonth(), from.getDate() - RESULT_DAYS + 1).getTime();
  const rows = new Map();
  const rowFor = (who, kind) => {
    const key = groupKey(who) + '\n' + kind;
    if (!rows.has(key)) rows.set(key, { key, agent: who.agent, label: who.agent === 'custom' ? who.label ?? '' : '', kind, list: [], checks: [] });
    return rows.get(key);
  };
  for (const run of runs) if ((run.endedAt ?? now) >= since) rowFor(run, kinds.get(run.taskId) ?? '').list.push(run);
  let unowned = 0;
  for (const check of checks ?? []) {
    if (check.at < since || !['passed', 'failed'].includes(check.kind ?? '')) continue;
    const who = ownerOf(check, runs);
    if (who) rowFor(who, who.kind ?? kinds.get(who.taskId) ?? '').checks.push(check);
    else unowned++;
  }
  const order = (list, value) => (list.indexOf(value) + list.length) % list.length;
  return { unowned, rows: [...rows.values()].map(({ list, checks: own, ...row }) => {
    // 요청을 한 번도 알리지 않은 실행은 쉬었는지 알림이 없었는지 모른다. 끝만 알린 실행(Codex의 옛 알림)은 실패와 기다림을 모른다.
    const tracked = list.filter(run => turnsOf(run).length || run.waits?.length);
    const full = tracked.filter(run => run.waits?.length || turnsOf(run).some(turn => turn.source !== 'implicit'));
    const part = full.length < tracked.length;
    const { done } = todayStats({ runs: tracked, checks: null, now, since }), { waits } = todayStats({ runs: full, checks: null, now, since });
    const failed = full.flatMap(turnsOf).filter(turn => turn.status === 'failed' && turn.endedAt >= since).length;
    return { ...row, runs: list.length, tracked: tracked.length, done: tracked.length ? done : null,
      failed: full.length ? { count: failed, more: part || done.more } : null, waits: full.length ? { ...waits, more: waits.more || part } : null,
      checks: checks && todayStats({ runs: null, checks: own, now, since }).checks };
  }).sort((a, b) => order(ORDER, a.agent) - order(ORDER, b.agent) || a.label.localeCompare(b.label) || order(KIND_ORDER, a.kind) - order(KIND_ORDER, b.kind)) };
}
