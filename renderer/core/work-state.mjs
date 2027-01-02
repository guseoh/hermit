// 대표 상태(설계 4.3). 목록·탭·패널 머리·관제·세션 현황이 모두 이 판정 하나를 그린다.
// 사실(프로세스·훅·단계·검사)은 item에 따로 있고, 여기서는 그 가운데 무엇을 먼저 보일지만 정한다. DOM 없이 시험한다.
// 순서: 지금 답할 요청 → 진행을 막는 문제 → 모르는 것 → 지금 하는 일과 결과.
import { STATE_NAMES, backgroundText, isApprovalWait, waitName } from './state-names.mjs';
import { agoText } from './time-format.mjs';

const MINUTE = 60 * 1000;
// 신호가 이만큼 없으면 아직 일하는지 모른다. 긴 시험에서 조정할 초기값이다.
export const LOST_MS = Object.freeze({ plain: 5 * MINUTE, screen: 15 * MINUTE, tool: 30 * MINUTE });

/**
 * 일하는 중이라던 터미널의 마지막 신호가 너무 오래됐는가. 오래됐으면 그 시각을, 아니면 0을 돌려준다.
 * item.signalAt: 훅이 마지막으로 알린 때. item.outputAt: 터미널에 마지막으로 글이 나온 때(화면 읽기로 안 상태일 때만 신호로 친다).
 * item.openTool: 시작만 알리고 끝을 알리지 않은 도구가 있다(긴 빌드·시험). item.screenBusy: 화면에 '중단하려면 esc'가 떠 있다.
 */
export function signalLostSince(item, now = Date.now()) {
  if (item?.state !== 'working' || item.isChat || item.agent === 'shell' || item.checking) return 0;
  const seen = item.evidenceSource === 'screen' ? Math.max(item.signalAt || 0, item.outputAt || 0) : item.signalAt || 0;
  if (!seen) return 0;
  const screenAlive = item.screenBusy && now - (item.outputAt || 0) < MINUTE;
  return now - seen > (item.openTool ? LOST_MS.tool : screenAlive ? LOST_MS.screen : LOST_MS.plain) ? seen : 0;
}

/** @returns {{ id: string, glyph: string, group: string, label: string, reason: string, at: number|null }} */
export function workState(item, now = Date.now()) {
  const state = item?.state || 'idle';
  const make = (id, { glyph = id, group = id, label = STATE_NAMES[id], reason = '', at = null } = {}) => ({ id, glyph, group, label, reason, at });
  if (state === 'waiting') {
    if (isApprovalWait(item.waitKind)) return make('approval', { group: 'waiting' });
    return make('input', { glyph: ['question', 'auth'].includes(item.waitKind) ? item.waitKind : 'confirm', group: 'waiting', label: waitName(item.waitKind) });
  }
  // 단계가 막혔어도 그 터미널에서 다시 일하고 있으면(충돌을 푸는 중) 하는 일을 보인다.
  const busy = ['working', 'running', 'starting'].includes(state), step = item?.step ?? null;
  if (!busy && step) {
    if (step.status === 'interrupted') return make('disconnected', { group: 'blocked', reason: step.reason });
    if (step.status === 'blocked') return step.approval ? make('approval', { group: 'waiting', reason: step.reason }) : make('blocked', { reason: step.reason });
    if (step.status === 'failed') return make('failed', { reason: step.reason });
  }
  if (state === 'failed') return make('failed');
  const lost = signalLostSince(item, now);
  if (lost) return make('unconfirmed', { reason: '마지막 신호 ' + agoText(lost, now), at: lost });
  if (state === 'starting' || state === 'running') return make(state, { group: 'working' });
  if (state === 'working') return make('working');
  // 구현이 끝났어도 그 결과를 검사하고 있으면 작업은 아직 끝나지 않았다.
  if (item?.checking || step?.status === 'verifying') return make('working', { reason: STATE_NAMES.checking });
  // 답은 끝났고 다음 글을 받지만 뒤에서 도는 일이 남았다. 상태는 그대로 두고 까닭으로 적는다.
  const reason = item?.agent === 'shell' || item?.exited ? '' : backgroundText(item?.backgroundTasks);
  if (state === 'done') return make('done', { reason });
  if (item?.exited) return make('exited', { group: 'idle' });
  if (item?.signal === 'interrupted' && !reason) return make('aborted', { group: 'idle' });
  return make('idle', { reason });
}

export const workStateName = item => workState(item).label;
/** "막힘 · 충돌한 파일 2개"처럼 까닭까지. */
export const workStateText = item => { const { label, reason } = workState(item); return reason ? label + ' · ' + reason : label; };

/** 답은 끝났지만 뒤에서 도는 일이 남았으면 그 말. 그런 줄은 쉬는 것으로 접지 않는다. */
export const leftBehind = item => { const { id, reason } = workState(item); return id === 'done' || id === 'idle' ? reason : ''; };

// 상태 보기의 묶음. 사람이 필요한 순서다.
export const statusGroups = Object.freeze([
  { id: 'waiting', title: '기다림' }, { id: 'blocked', title: STATE_NAMES.blocked }, { id: 'failed', title: STATE_NAMES.failed }, { id: 'unconfirmed', title: STATE_NAMES.unconfirmed },
  { id: 'done', title: STATE_NAMES.done }, { id: 'working', title: STATE_NAMES.working }, { id: 'idle', title: STATE_NAMES.idle }
]);
export const statusOf = item => workState(item).group;
// 프로젝트 머리에 적을 수의 순서. 유휴는 세지 않는다.
export const countedGroups = Object.freeze(['waiting', 'blocked', 'failed', 'unconfirmed', 'working', 'done']);

if (typeof window !== 'undefined') window.hermitWorkState = { workState, workStateName, workStateText, statusOf };
