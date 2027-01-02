// 패널 머리(설계 H-3)가 상황마다 무엇을 보일지 정한다. DOM 없이 시험한다. 높이는 늘 같아 터미널 줄 수가 바뀌지 않는다.
//  - kind: 색과 글의 종류, text: 이름 옆 한 줄, actions: 그 상황에서만 나오는 단추.
import { workState, workStateText } from './work-state.mjs';
import { nowText } from './side-model.mjs';
import { durationText as clockText, spanText } from './time-format.mjs';
import { STATE_NAMES } from './state-names.mjs';

export const durationText = ms => clockText(ms, { precise: true });

// 패널 너비 단계(S16). 창 크기가 그대로여도 분할선을 끌면 바뀐다.
export const widthStep = width => (width < 340 ? 'xs' : width < 480 ? 's' : width < 680 ? 'm' : 'l');

export function paneHeadModel({ item = null, run = null, canApprove = false, canRestart = false, now = Date.now() } = {}) {
  if (!item) return { kind: 'document', text: '', code: false, actions: [] };
  const shell = item.agent === 'shell';
  const label = workStateText(item);
  const rep = workState(item, now);
  // 막힘·끊김·확인 안 됨은 터미널만 봐서는 알 수 없으므로 까닭을 적는다.
  if (rep.group === 'blocked') return { kind: 'blocked', text: label, code: false, actions: [] };
  if (rep.id === 'unconfirmed') return { kind: 'unconfirmed', text: label, code: false, actions: ['abort'] };
  if (item.exited && item.state !== 'failed') return { kind: 'exited', text: label, code: false, actions: canRestart ? ['restart'] : [] };
  if (rep.id === 'failed') {
    const result = item.lastResult;
    if (shell && !item.exited && result?.ok === false) return { kind: 'failed', text: [result.command, '종료 코드 ' + (result.exitCode ?? 1), durationText(result.duration)].filter(Boolean).join(' · '), code: false, actions: [] };
    return { kind: 'failed', text: rep.reason ? label : nowText(item, run), code: false, actions: canRestart ? ['restart'] : [] };
  }
  if (item.state === 'waiting') {
    const approval = canApprove || ['approval', 'permission'].includes(item.waitKind);
    // 무엇을 승인할지 모르면(상태 신호만 왔을 때) 상태 이름이 온다. 명령처럼 보이지 않게 한다.
    const text = nowText(item, run);
    return { kind: approval ? 'approval' : 'input', text, code: approval && text !== label, actions: canApprove ? ['approve'] : ['focus'] };
  }
  if (item.state === 'starting') return { kind: 'starting', text: label, code: false, actions: [] };
  if (shell) {
    if (item.commandRunning) return { kind: 'working', text: [item.commandRunning.text, spanText(now - item.commandRunning.at)].filter(Boolean).join(' · '), code: false, actions: ['interrupt'],
      ...(item.commandRunning.at > 0 ? { since: item.commandRunning.at, before: item.commandRunning.text ? item.commandRunning.text + ' · ' : '' } : {}) };
    const result = item.lastResult;
    return { kind: 'idle', text: result ? ['종료 코드 ' + (result.exitCode ?? 0), durationText(result.duration)].filter(Boolean).join(', ') : '', code: false, actions: [] };
  }
  if (item.state === 'working') return { kind: 'working', text: nowText(item, run), code: false, actions: ['abort'] };
  // 이 세션이 할 일은 끝났고 검사만 돈다(설계 4.3의 '완료 · 검사 중').
  if (rep.id === 'working') return { kind: 'done', text: [STATE_NAMES.done, rep.reason].join(' · '), code: false, actions: ['changes'] };
  if (item.state === 'done') return { kind: 'done', text: rep.reason ? label : nowText(item, run), code: false, actions: ['changes'] };
  return { kind: 'idle', text: rep.reason, code: false, actions: [] };
}

// 여러 칸 가운데 맨 위 줄에 닿는 칸. 닿지 않고 탭이 하나뿐이면 탭 줄을 숨기고 패널 머리만 둔다.
export function touchesTop(path) { return path.every(step => step.axis !== 'vertical' || step.first); }
