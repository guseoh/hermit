import { buildExecutionMapModel } from '../views/execution-map.mjs';
import { dagCardModel, pipelineCardModel } from '../views/run-card.mjs';
import { selectSessionView } from './session-state.mjs';
import { stateName, waitName } from './state-names.mjs';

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
    lifecycle:item.exited ? 'ended' : item.state === 'failed' ? 'failed' : item.state === 'starting' ? 'starting' : 'running',
    activity:item.state, evidenceSource:item.evidenceSource, confidence:item.confidence,
    inferredState:screen ? { lastAt:item.pane.detectedAt ?? 0, kind:item.waitKind } : null,
    attention:item.state === 'done' ? 'done' : null, unseen:item.unseen
  }, now);
  if (view.isWaiting) return waitName(view.waitKind) + (screen ? ' · 화면 추정' : '');
  return stateName(view.state) + (view.inferredExpired || item.noSignal ? ' · 작업 신호 없음' : '');
}

export function directEdgeHighlight(parentId, childId, selectedId) {
  return Boolean(selectedId && (parentId === selectedId || childId === selectedId));
}

export function levelLayout(level, error = false) {
  if (error || !Array.isArray(level) || level.length > 2) return 'list';
  return level.length === 2 ? 'pair' : 'single';
}

export function diffMeterCounts(added = 0, removed = 0, slots = 5) {
  const a = Math.max(0, Number(added) || 0);
  const d = Math.max(0, Number(removed) || 0);
  const total = a + d;
  if (!total) return { add: 0, del: 0, rest: slots };
  const filled = Math.min(slots, Math.max(1, Math.round(Math.log2(total + 1))));
  let add = a ? Math.round((a / total) * filled) : 0;
  let del = d ? filled - add : 0;
  if (a && !add) { add = 1; del = Math.max(0, filled - 1); }
  if (d && !del && filled >= 2) { del = 1; add = Math.max(0, filled - 1); }
  const clampedAdd = Math.min(slots, add);
  const clampedDel = Math.min(slots - clampedAdd, del);
  return { add: clampedAdd, del: clampedDel, rest: Math.max(0, slots - clampedAdd - clampedDel) };
}

// 실행 기록의 도구 하나(main/session-work.cjs)를 화면들이 함께 읽는 모양으로 바꾼다. ok는 기록이 알려 줄 때만 있다.
export function toolActivity(tool) {
  const done = tool.done !== false && Boolean(tool.done ?? tool.endedAt);
  return {
    id: tool.id ?? null, tool: tool.name || '도구', target: tool.target || tool.file || '', command: tool.command || '',
    status: !done ? 'running' : tool.isError ? 'failed' : 'done', ok: done && typeof tool.isError === 'boolean' ? !tool.isError : undefined,
    durationMs: done && Number.isFinite(tool.endedAt) && Number.isFinite(tool.startedAt) ? Math.max(0, tool.endedAt - tool.startedAt) : undefined,
    at: tool.endedAt ?? tool.startedAt ?? null
  };
}

export function activityRows(run, records, chatTurns = []) {
  const events = new Map();
  const upsert = (key, entry) => {
    if (!entry?.at) return;
    const prev = events.get(key);
    if (!prev || entry.at >= prev.at) events.set(key, entry);
  };
  for (const turn of [...(run?.turns ?? []), run?.turn].filter(Boolean)) {
    const at = turn.endedAt ?? turn.startedAt;
    const id = 'turn:' + (turn.id ?? turn.turnId ?? turn.startedAt);
    upsert(id, { at, source: turn.source || '세션', text: turn.status || '실행' });
  }
  for (const tool of run?.tools ?? []) {
    if (!tool) continue;
    const at = tool.endedAt ?? tool.startedAt;
    const id = 'tool:' + (tool.id ?? tool.callId ?? `${tool.name || 'tool'}:${tool.startedAt || 0}`);
    const state = tool.done ? (tool.isError ? '실패' : '완료') : '진행 중';
    const target = tool.target || tool.file || tool.name || '도구';
    upsert(id, { at, source: tool.source || tool.name || '도구', text: `${target} · ${state}`, file: tool.file || null });
  }
  for (const turn of chatTurns ?? []) {
    if (!turn) continue;
    for (const tool of turn.tools ?? []) {
      if (!tool) continue;
      const at = tool.endedAt ?? tool.startedAt ?? turn.startedAt ?? turn.at;
      const id = 'chat-tool:' + (tool.id ?? tool.callId ?? `${turn.id || ''}:${tool.name || 'tool'}:${tool.startedAt || 0}`);
      const state = tool.done ? (tool.isError ? '실패' : '완료') : '진행 중';
      const label = [tool.name || '도구', state].join(' · ');
      upsert(id, { at, source: '도구', text: label });
    }
  }
  for (const record of records ?? []) {
    upsert('shell:' + record.id, { at: record.at, source: 'PowerShell', text: record.label, result: true });
  }
  return [...events.values()].sort((a, b) => b.at - a.at).slice(0, 100);
}
