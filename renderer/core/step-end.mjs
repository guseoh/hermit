// 에이전트가 맡은 단계가 끝났는지 판정하는 곳(감사 F-19, 설계 H-16). 세 엔진이 이 함수만 쓴다:
//   renderer/agents/orchestrator.mjs(파이프라인) · renderer/agents/dag-runner.mjs(DAG) · main/service/workflow-engine.cjs(실행 서비스)
// 끝난 뒤 무엇을 할지(다음 단계·재시도·다른 에이전트)는 엔진마다 다르므로 여기서 정하지 않는다.
import { agentGoneMessage } from './agent-gone.mjs';

export const AGENT_FAILED = '에이전트 실행 실패';
const failure = (error, reason, extra = {}) => ({ ok: false, error: String(error || AGENT_FAILED), reason, gone: false, ...extra });

/**
 * 신호 하나 → 끝난 결과 { ok, error, reason, gone }. 아직 끝난 것이 아니면 null.
 *   { kind: 'hook', state, event }      CLI가 알린 턴 상태(hermit-agent-hook)
 *   { kind: 'gone', reason, exitCode }  완료를 알리지 않고 CLI·터미널이 끝남(hermit-agent-gone). 종료 코드가 0이어도 완료가 아니다.
 *   { kind: 'result', result }          실행 서비스의 실행기가 돌려준 값 { ok, error?, reason?, exitCode? }
 * gone이면 한도 문제가 아니므로 다른 에이전트로 저절로 넘기지 않는다.
 */
export function agentOutcome(signal) {
  if (signal?.kind === 'hook') {
    if (signal.state === 'done') return { ok: true, error: '', reason: 'done', gone: false };
    if (signal.event === 'agy-quota') return failure('한도 소진', 'quota');
    return signal.state === 'failed' ? failure(AGENT_FAILED, 'failed') : null;
  }
  if (signal?.kind === 'gone') return failure(agentGoneMessage(signal), 'gone', { gone: true });
  if (signal?.kind === 'result') {
    const { ok, error, reason, exitCode } = signal.result ?? {};
    if (reason) return failure(error || agentGoneMessage({ reason, exitCode }), 'gone', { gone: true });
    if (ok === false) return failure(error || (Number.isInteger(exitCode) && exitCode !== 0 ? agentGoneMessage({ exitCode }) : ''), 'failed');
    if (Number.isInteger(exitCode) && exitCode !== 0) return failure(agentGoneMessage({ exitCode }), 'gone', { gone: true });
    // 결과를 주지 않은 실행기를 성공으로 치지 않는다(F12).
    return ok === true ? { ok: true, error: '', reason: 'done', gone: false } : failure('실행 결과를 받지 못했습니다.', 'unknown');
  }
  return null;
}

/** 결과 → core/dag.mjs의 노드 사건. */
export function nodeEndEvent(outcome, node) {
  return { type: outcome.ok ? 'agent-done' : 'agent-failed', nodeId: node.id, attempt: node.attempt, ...(outcome.ok ? {} : { error: outcome.error }) };
}
