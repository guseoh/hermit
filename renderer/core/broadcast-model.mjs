// 여러 작업에 한꺼번에 보내기(설계 N-5)의 순수 계산: 바로 갈 곳, 끝나면 갈 곳, 못 가는 곳과 그 까닭.
import { statusOf } from './side-model.mjs';

export function planBroadcast(items, { agentOf = item => item.agent } = {}) {
  const plan = { now: [], later: [], skip: [] };
  for (const item of items) {
    const reason = skipReason(item, agentOf(item));
    if (reason) { plan.skip.push({ item, reason }); continue; }
    const state = statusOf(item);
    // 승인이나 답을 기다리는 터미널에 글을 넣으면 그 물음의 답이 되어 버린다. 그 일이 끝난 뒤에 보낸다.
    // 확인 안 됨은 아직 일하고 있을 수 있으므로 끼어들지 않는다.
    if (['working', 'waiting', 'unconfirmed'].includes(state)) plan.later.push(item); else plan.now.push(item);
  }
  return plan;
}
function skipReason(item, agent) {
  if (item.isChat) return '채팅은 채팅 칸에서 보냅니다';
  if (!item.pane) return '아직 열지 않음';
  if (item.exited || !item.pane.running) return '터미널이 끝남';
  if (agent === 'shell' || ['missing', 'returned'].includes(item.pane.agentState)) return '에이전트가 돌고 있지 않음';
  if (item.state === 'starting') return '시작하는 중';
  if (['working', 'waiting', 'unconfirmed'].includes(statusOf(item)) && !item.task) return '작업이 아니라서 끝난 뒤 보내기를 못 함';
  return '';
}

/** 저마다 따로 보낸다: 하나가 실패해도 나머지는 간다. 되돌려 주는 것은 보내지 못한 항목. */
export async function deliverAll(plan, { send, queue }) {
  const jobs = [...plan.now.map(item => [item, send]), ...plan.later.map(item => [item, queue])];
  const results = await Promise.allSettled(jobs.map(async ([item, run]) => run(item)));
  return jobs.map(([item], index) => ({ item, ok: results[index].status === 'fulfilled' && Boolean(results[index].value) })).filter(entry => !entry.ok).map(entry => entry.item);
}

/** Shift+누르기: 앞서 고른 줄부터 지금 줄까지, 보이는 순서대로. */
export function rangeKeys(keys, from, to) {
  const a = keys.indexOf(from), b = keys.indexOf(to);
  if (b < 0) return [];
  return a < 0 ? [to] : keys.slice(Math.min(a, b), Math.max(a, b) + 1);
}
