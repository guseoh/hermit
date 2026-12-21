// v2 D2·D3: 실행 모델 하나로 보기. 단계형 파이프라인(orchestrator, steps[])을 선형 DAG(nodes[])로 바꿔
// DAG 실행(dag-runner)과 같은 '실행 지도'·진행 표시로 그린다. 기록 형식은 그대로 두고 화면에서만 맞춘다.
// 병렬 단계는 갈래마다 노드 하나(fork)로, 다음 단계는 모든 갈래에 기대게(join) 한다.
import { MAX_NODES } from './dag.mjs';

// 파이프라인 단계·갈래 상태 → DAG 노드 상태(dag-view STATUS_TEXT 어휘).
const STEP_TO_NODE = { pending: 'pending', running: 'running', choosing: 'blocked', completed: 'done', failed: 'failed', skipped: 'skipped' };
const LANE_TO_NODE = { pending: 'pending', running: 'running', done: 'done', failed: 'failed' };

export function stepsToGraph(run) {
  const steps = Array.isArray(run?.steps) ? run.steps : [];
  const nodes = [];
  let previous = [];
  for (const step of steps) {
    const base = {
      kind: step.kind === 'verify' ? 'verify' : 'agent',
      instruction: step.instruction ?? '',
      startedAt: step.startedAt ?? 0,
      endedAt: step.endedAt ?? 0,
      attempts: step.attempts ?? 0
    };
    let status = STEP_TO_NODE[step.status] ?? 'pending';
    // 검증 단계가 도는 중이면 DAG처럼 '검사 중'으로 보인다.
    if (step.kind === 'verify' && status === 'running') status = 'verifying';
    if (step.kind === 'parallel' && Array.isArray(step.lanes) && step.lanes.length) {
      const ids = [];
      step.lanes.forEach((lane, index) => {
        const id = `${step.id}:${lane.provider || index + 1}`;
        ids.push(id);
        nodes.push({ ...base, id, title: `${step.title} · ${lane.provider || index + 1}`, provider: lane.provider ?? '',
          status: LANE_TO_NODE[lane.status] ?? 'pending', dependsOn: [...previous], lane: index });
      });
      previous = ids;
      continue;
    }
    nodes.push({ ...base, id: step.id, title: step.title, provider: step.provider ?? '', status, dependsOn: [...previous],
      ...(step.kind === 'verify' && step.evidence ? { verified: step.status === 'completed' && !step.evidence.stale } : {}) });
    previous = [step.id];
  }
  return {
    id: run?.id ?? '',
    goal: run?.goal ?? '',
    status: run?.status ?? 'pending',
    source: 'pipeline',
    nodes: nodes.slice(0, MAX_NODES),
    order: nodes.slice(0, MAX_NODES).map(node => node.id),
    truncated: nodes.length > MAX_NODES
  };
}

/** 실행 하나를 지도로 그릴 그래프로. DAG 실행이면 그대로, 파이프라인이면 선형 DAG로 바꾼다. */
export function graphOf(run) {
  if (!run) return null;
  return Array.isArray(run.nodes) ? run : stepsToGraph(run);
}

const ACTIVE_RUN = new Set(['running', 'blocked', 'integrating', 'awaiting_gate', 'awaiting_choice']);
const DONE_NODE = new Set(['done', 'skipped']);

/** 진행: 끝난 노드 수 / 전체, 지금 도는 노드, 'N/M' 글자. */
export function graphProgress(run) {
  const graph = graphOf(run);
  const nodes = graph?.nodes ?? [];
  const done = nodes.filter(node => DONE_NODE.has(node.status)).length;
  const active = nodes.find(node => node.status === 'running' || node.status === 'verifying')
    ?? nodes.find(node => node.status === 'blocked') ?? null;
  return { done, total: nodes.length, label: nodes.length ? `${done}/${nodes.length}` : '', activeId: active?.id ?? null,
    activeTitle: active?.title ?? '', status: run?.status ?? 'pending', live: ACTIVE_RUN.has(run?.status) };
}

/** 지금 도는 실행 가운데 가장 최근 것(배지·채팅 한 줄 요약에 쓴다). */
export function liveRun(runs) {
  return (Array.isArray(runs) ? runs : [])
    .filter(run => ACTIVE_RUN.has(run?.status))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
}

/** 채팅·목록 한 줄 요약: '[2/5] 구현 · claude'. */
export function progressLine(run) {
  const p = graphProgress(run);
  if (!p.total) return '';
  return `[${p.label}]` + (p.activeTitle ? ' ' + p.activeTitle : '');
}
