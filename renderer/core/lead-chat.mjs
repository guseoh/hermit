// U5-E: 리드 대화의 순수 규칙.
// - 첫 턴 앞에 리드 지시를 붙이고, 아직 모델에 넘기지 않은 스레드 결과를 다음 턴 앞 블록으로 붙인다.
// - 노드 결과는 대화에 시스템 턴(role: 'system')으로 남긴다. 모델에는 보내지 않는다.
// - 계획 카드가 그릴 모양(단별 노드 줄, 오류·경고)을 만든다.
import { goalText } from './goal-verification.mjs';
import { parsePlanFence } from './plan-fence.mjs';
import { validatePlan, normalizeNode } from './dag.mjs';

export const REPORT_HEADING = '## 스레드 결과(Hermit)';
export const REPORT_FIELD_LIMIT = 1500;
const clip = (value, max) => { const s = String(value ?? ''); return s.length > max ? s.slice(0, max) + '…' : s; };

export function normalizeLead(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ids = list => (Array.isArray(list) ? [...new Set(list.filter(id => typeof id === 'string' && /^pipe-[\w-]{1,60}$/.test(id)))].slice(-50) : []);
  return {
    autoFollowUp: raw.autoFollowUp === 'run-end' ? 'run-end' : 'off',
    // U6-C(D4): 리드 CLI가 hermit 명령으로 자기 스레드를 다룸(능력 토큰). 기본 끔.
    cliControl: raw.cliControl === true,
    runIds: ids(raw.runIds),
    autoSent: ids(raw.autoSent)
  };
}

// 시스템 턴 한 줄: "스레드 2/5 'API 스키마' 완료 · +120 −8 · 파일 6 · 검증 통과"
export function reportLine(run, node, summaryLine, pr = null) {
  if (!node && pr?.url) return `PR #${pr.number ?? ''} 만들었습니다 · ${pr.url}`;
  if (!node) return `실행 '${clip(run.goal.split(/\r?\n/, 1)[0], 40)}' ${run.integration?.status === 'conflict' ? '통합 중 충돌' : '통합 준비됨'}${run.integration?.branch ? ' · ' + run.integration.branch : ''}`;
  const index = (run.order ?? run.nodes.map(item => item.id)).indexOf(node.id) + 1;
  return `스레드 ${index}/${run.nodes.length} '${clip(node.title, 40)}' ${summaryLine}`;
}

// 다음 턴 앞 블록에 넣을 노드 결과 본문(인계 칸, 1500자).
export function reportBody(receipt) {
  const fields = receipt?.contract?.fields ?? {};
  const labels = { goal: '목표', changed: '바꾼 파일', verified: '검증 결과', remaining: '남은 일', caution: '주의' };
  const parts = Object.entries(labels).filter(([key]) => fields[key]).map(([key, label]) => `${label}: ${fields[key]}`);
  const text = parts.length ? parts.join('\n') : receipt?.contract?.summary ?? '';
  return clip(text, REPORT_FIELD_LIMIT);
}

export function makeSystemTurn({ run, node = null, receipt = null, summaryLine = '', pr = null, at = Date.now() }) {
  return {
    id: 's-' + at.toString(36) + '-' + (node?.id ?? (pr?.url ? 'pr' : 'run')),
    role: 'system',
    userText: '',
    assistantText: reportLine(run, node, summaryLine, pr),
    report: node ? reportBody(receipt) : '',
    receiptRef: { runId: run.id, nodeId: node?.id ?? null, attempt: node?.attempt ?? 0 },
    forwarded: false,
    at,
    status: 'done',
    attachments: [],
    tools: []
  };
}

// 모델에 아직 넘기지 않은 시스템 턴들로 다음 턴 앞 블록을 만든다. 같은 노드는 마지막 보고만 쓴다.
export function pendingReportBlock(turns) {
  const pending = turns.filter(turn => turn.role === 'system' && !turn.forwarded);
  if (!pending.length) return { block: '', turns: [] };
  const latest = new Map();
  for (const turn of pending) latest.set(`${turn.receiptRef?.runId}:${turn.receiptRef?.nodeId}`, turn);
  const lines = [...latest.values()].map(turn => `### ${turn.assistantText}${turn.report ? '\n' + turn.report : ''}`);
  return { block: `${REPORT_HEADING}\n${lines.join('\n\n')}`, turns: pending };
}

// 리드 턴 본문: [첫 턴이면 리드 지시] + [넘기지 않은 스레드 결과] + 사용자 메시지.
export function composeLeadPrompt({ payload, firstTurn = false, instructions = '', reportBlock = '' }) {
  return [firstTurn && instructions, reportBlock, reportBlock || firstTurn ? `## 요청\n${payload}` : payload].filter(Boolean).join('\n\n');
}

// 실행이 끝나거나 막혀서 더 진행할 노드가 없을 때만 자동 후속 턴 대상이다(D3 'run-end', 실행마다 한 번).
export function wantsAutoFollowUp(lead, run) {
  if (lead?.autoFollowUp !== 'run-end' || !run || lead.autoSent?.includes(run.id)) return false;
  if (['completed', 'failed', 'aborted'].includes(run.status)) return true;
  if (run.status === 'integrating' && run.integration) return true;
  return run.status === 'blocked' && !run.nodes.some(node => ['running', 'verifying', 'ready'].includes(node.status));
}

// 대화에서 실행할 수 있는 계획은 마지막 계획 하나다.
export function latestPlanTurnId(turns) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role === 'system' || turn.status === 'streaming') continue;
    if (parsePlanFence(turn.assistantText ?? '').ok) return turn.id;
  }
  return null;
}

const PLAN_STEP_SYMBOLS = Object.freeze({
  done: '✓', running: '◌', verifying: '◌', failed: '×', blocked: '!', skipped: '–', pending: '○', ready: '○'
});

// D09 (§5.3·§5.7): 입력창 위 계획 체크리스트 요약.
// 실제 실행 노드가 있을 때만 보이고, 완료 수는 오직 status === 'done'만 센다(실패·건너뜀 제외).
export function formatPlanChecklist(run) {
  const nodes = Array.isArray(run?.nodes) ? run.nodes : [];
  if (!nodes.length) return { visible: false, summary: '', steps: '', detail: '' };
  const done = nodes.filter(node => node.status === 'done').length;
  const active = nodes.filter(node => node.status === 'running' || node.status === 'verifying');
  const attention = !active.length && done < nodes.length
    ? nodes.filter(node => node.status === 'failed' || node.status === 'blocked')
    : [];
  const labelFor = node => {
    const retry = Number.isFinite(node.attempt) && node.attempt > 1 ? ` (#${node.attempt})` : '';
    return `${node.title || node.id}${retry}`;
  };
  const summaryParts = [`${done}/${nodes.length} 완료`];
  for (const node of active) {
    summaryParts.push((node.status === 'verifying' ? '검증 중 ' : '실행 중 ') + labelFor(node));
  }
  for (const node of attention) {
    summaryParts.push((node.status === 'failed' ? '실패 ' : '막힘 ') + labelFor(node));
  }
  const summary = summaryParts.join(' · ');
  const steps = nodes.map(node => {
    const symbol = PLAN_STEP_SYMBOLS[node.status] || '○';
    return `${symbol} ${labelFor(node)}`;
  }).join('   ');
  const detail = [summary, steps].filter(Boolean).join(' · ');
  return { visible: true, summary, steps, detail };
}

// 계획 카드 모양. overrides: { [nodeId]: { provider?, gate? } } (카드에서 고른 값, 고정).
export function planCardModel(text, ctx = {}, overrides = {}) {
  const parsed = parsePlanFence(text);
  if (!parsed.ok) return { ok: false, error: parsed.error, raw: parsed.raw ?? '' };
  const plan = applyOverrides(parsed.plan, overrides);
  const checked = validatePlan(plan, ctx);
  const byId = new Map(checked.nodes.map(node => [node.id, node]));
  const scopeText = write => (write.length ? write.slice(0, 2).join(', ') + (write.length > 2 ? ` 외 ${write.length - 2}` : '') : '제한 없음');
  const levels = (checked.levels.length ? checked.levels : [checked.nodes.map(node => node.id)]).map(level => level.map(id => {
    const node = byId.get(id);
    return {
      id,
      title: node.title || id,
      role: node.role,
      provider: node.provider,
      model: node.model,
      pinned: Boolean(overrides[id]?.provider),
      gate: node.gate,
      scope: scopeText(node.scope.write),
      deps: node.dependsOn,
      verify: node.verify?.required ? '필수 · ' + node.verify.profile : node.verify?.profile ?? null,
      errors: checked.errors.filter(error => error.nodeId === id).map(error => error.text)
    };
  }));
  return {
    ok: true,
    plan,
    hash: parsed.hash,
    goal: String(plan.goal ?? '').split(/\r?\n/, 1)[0].slice(0, 200),
    valid: checked.ok,
    levels,
    errors: checked.errors.filter(error => !error.nodeId || !byId.has(error.nodeId)).map(error => error.text),
    nodeErrors: checked.errors.filter(error => error.nodeId && byId.has(error.nodeId)).length,
    warnings: checked.warnings.map(warning => (warning.nodeId ? `${warning.nodeId}: ` : '') + warning.text),
    goals: checked.goals.map(goalText),
    count: checked.nodes.length
  };
}

// 고정(pinned)은 카드에서 사용자가 담당을 고른 노드에만 붙는다. 리드가 계획에 적은 pinned는 지운다(D17).
export function applyOverrides(plan, overrides = {}) {
  const picks = overrides && typeof overrides === 'object' ? overrides : {};
  return {
    ...plan,
    nodes: (plan.nodes ?? []).map(raw => {
      const id = normalizeNode(raw).id;
      const pick = picks[id];
      const node = raw && typeof raw === 'object' ? { ...raw, pinned: false } : raw;
      if (!pick || !node) return node;
      return { ...node, ...(pick.provider ? { provider: pick.provider, model: pick.model ?? null, pinned: true } : {}), ...(typeof pick.gate === 'boolean' ? { gate: pick.gate } : {}) };
    })
  };
}
