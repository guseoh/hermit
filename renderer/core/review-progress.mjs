import { buildExecutionMapModel } from '../views/execution-map.mjs';
import { dagCardModel, pipelineCardModel } from '../views/run-card.mjs';
import { selectSessionView } from './session-state.mjs';

export function linkedRuns(runs, taskId) {
  if (!taskId) return [];
  return runs.filter(run => (run.nodes ?? run.steps ?? []).some(step =>
    step.taskId === taskId || step.lanes?.some(lane => lane.taskId === taskId)));
}

export function progressModel(run) {
  if (!run.nodes) return pipelineCardModel(run);
  const nodes = run.nodes;
  const ids = new Set(nodes.map(n => n.id));
  const invalid = ids.size !== nodes.length || nodes.some(n => !n.id ||
    !Array.isArray(n.dependsOn ?? []) || n.dependsOn?.some(id => !ids.has(id)));
  const map = invalid ? null : buildExecutionMapModel(run);
  const error = invalid ? '단계 참조 오류' : map.error || (map.cycleDetected && '순환 의존 관계');
  const levels = error ? nodes.map(n => [n.id]) : map.levels;
  return { ...dagCardModel({ ...run, levels }), error, nodes };
}

export function signal(item, now = Date.now()) {
  const screen = item.evidenceSource === 'screen';
  const view = selectSessionView({
    provider:item.agent, connected:!item.exited,
    lifecycle:item.exited ? 'ended' : item.state === 'failed' ? 'failed' : 'running',
    activity:item.state, evidenceSource:item.evidenceSource, confidence:item.confidence,
    inferredState:screen ? { lastAt:item.pane.detectedAt ?? 0, kind:item.waitKind } : null,
    attention:item.state === 'done' ? 'done' : null, unseen:item.unseen
  }, now);
  if (view.isWaiting) return screen ? '입력 확인 필요 · 화면 추정' : '입력 확인 필요 · 터미널 확인';
  if (view.isRunning) return '실행 중 · 작업 신호 없음';
  return ({ working:'작업 중', failed:'실패', exited:'연결 종료', done:'완료', idle:'대기' })[view.state];
}

export function activityRows(run, records) {
  const events = new Map();
  for (const turn of [...(run?.turns ?? []), run?.turn].filter(Boolean)) {
    const at = turn.endedAt ?? turn.startedAt;
    const id = turn.id ?? turn.turnId ?? turn.startedAt;
    if (at && !(events.get(id)?.at > at)) events.set(id, { at, source:turn.source || '세션', text:turn.status });
  }
  for (const record of records ?? []) {
    events.set('shell:' + record.id, { at:record.at, source:'PowerShell', text:record.label, result:true });
  }
  return [...events.values()].sort((a,b) => b.at - a.at).slice(0,100);
}
