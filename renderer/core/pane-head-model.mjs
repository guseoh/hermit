// 패널 머리(설계 H-3)가 상황마다 무엇을 보일지 정한다. DOM 없이 시험한다. 높이는 늘 같아 터미널 줄 수가 바뀌지 않는다.
//  - kind: 색과 글의 종류, text: 이름 옆 한 줄, actions: 그 상황에서만 나오는 단추.
import { itemStateName } from './state-names.mjs';
import { nowText, spanText } from './side-model.mjs';

export function durationText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 10000) return (Math.round(ms / 100) / 10) + '초';
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? seconds + '초' : Math.floor(seconds / 60) + '분 ' + (seconds % 60) + '초';
}

// 패널 너비 단계(S16). 창 크기가 그대로여도 분할선을 끌면 바뀐다.
export const widthStep = width => (width < 340 ? 'xs' : width < 480 ? 's' : width < 680 ? 'm' : 'l');

export function paneHeadModel({ item = null, run = null, canApprove = false, canRestart = false, now = Date.now() } = {}) {
  if (!item) return { kind: 'document', text: '', code: false, actions: [] };
  const shell = item.agent === 'shell';
  const label = itemStateName(item);
  if (item.exited && item.state !== 'failed') return { kind: 'exited', text: label, code: false, actions: canRestart ? ['restart'] : [] };
  if (item.state === 'failed') {
    const result = item.lastResult;
    if (shell && !item.exited && result?.ok === false) return { kind: 'failed', text: [result.command, '종료 코드 ' + (result.exitCode ?? 1), durationText(result.duration)].filter(Boolean).join(' · '), code: false, actions: [] };
    return { kind: 'failed', text: nowText(item, run), code: false, actions: canRestart ? ['restart'] : [] };
  }
  if (item.state === 'waiting') {
    const approval = canApprove || ['approval', 'permission'].includes(item.waitKind);
    return { kind: approval ? 'approval' : 'input', text: nowText(item, run), code: approval, actions: canApprove ? ['approve'] : ['focus'] };
  }
  if (item.state === 'starting') return { kind: 'starting', text: label, code: false, actions: [] };
  if (shell) {
    if (item.commandRunning) return { kind: 'working', text: [item.commandRunning.text, spanText(now - item.commandRunning.at)].filter(Boolean).join(' · '), code: false, actions: ['interrupt'] };
    const result = item.lastResult;
    return { kind: 'idle', text: result ? ['종료 코드 ' + (result.exitCode ?? 0), durationText(result.duration)].filter(Boolean).join(', ') : '', code: false, actions: [] };
  }
  if (item.state === 'working') return { kind: 'working', text: nowText(item, run), code: false, actions: ['abort'] };
  if (item.state === 'done') return { kind: 'done', text: nowText(item, run), code: false, actions: ['changes'] };
  return { kind: 'idle', text: '', code: false, actions: [] };
}

// 여러 칸 가운데 맨 위 줄에 닿는 칸. 닿지 않고 탭이 하나뿐이면 탭 줄을 숨기고 패널 머리만 둔다.
export function touchesTop(path) { return path.every(step => step.axis !== 'vertical' || step.first); }
