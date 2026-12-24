// Phase 4 동적 위임(OR-01·F11): 일하는 작업에서 다른 에이전트(리뷰·분석·테스트)에게 일을 맡기고, 끝나면 결과를 원래 작업에 돌려준다.
// 기존 → 인계 계약(목표·대상 파일·제약·검증) → 독립 실행(같은 폴더의 새 작업 세션) → 결과 반환(위임받은 답의 인계 칸을
// 원래 작업의 에이전트 터미널에 붙여 넣기). 복잡한 DAG 대신 명시적 송수신 상태(deliveries.mjs)와 반환 경로만 더한다.
// 첫 요청과 반환은 '첫 요청' 설정(붙여 넣기만/준비되면 보내기)을 따른다.
import { contractRequest, buildContract, formatContract } from './handoff-contract.mjs';
import { nameFromPrompt } from '../core/work-name.mjs';

const delegateFields = [['goal', '목표'], ['files', '대상 파일'], ['constraints', '제약'], ['verify', '검증']];

// 위임 첫 요청. 빈 칸은 생략한다. source: { name, provider, cwd, branch }.
export function delegatePrompt(fields, source = {}) {
  const parts = ['# 위임받은 작업', `${source.name ?? '다른 작업'}(${source.provider ?? '에이전트'})이 맡긴 일입니다. 같은 폴더(${source.cwd ?? ''})에서 하세요.` +
    ' 원래 작업도 이 폴더를 쓰고 있을 수 있으니 맡은 범위 밖의 파일은 고치지 마세요.'];
  for (const [key, label] of delegateFields) {
    const value = String(fields?.[key] ?? '').trim();
    if (value) parts.push(`## ${label}\n${value}`);
  }
  parts.push(contractRequest());
  return parts.join('\n\n');
}

// 결과 반환 글. contract: buildContract 결과, delegate: { name, provider }.
export function returnMessage(contract, delegate = {}) {
  const head = `# 위임 결과: ${delegate.name ?? '위임 작업'}(${delegate.provider ?? '에이전트'})\n맡긴 일의 결과입니다. 확인하고 이어서 진행하세요.`;
  const body = contract?.structured || Object.keys(contract?.fields ?? {}).length
    ? formatContract(contract.fields, { heading: '##' })
    : '';
  const summary = contract?.summary ? '## 진행 요약\n' + String(contract.summary).trim().slice(-4000) : '';
  return [head, body, summary].filter(Boolean).join('\n\n') || head;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const providers = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Antigravity']];

  // 위임 대화상자: 받을 에이전트와 계약 칸. '위임 시작'이면 같은 폴더에 새 작업 세션을 연다.
  function openDelegate(task) {
    if (!task) { toast('위임할 작업을 먼저 고르세요.', { kind: 'warn' }); return; }
    const content = toolDialog('다른 에이전트에 위임 · ' + task.name);
    content.classList.add('delegate-form');
    const form = document.createElement('form');
    const agent = document.createElement('select');
    agent.setAttribute('aria-label', '받을 에이전트');
    for (const [id, label] of providers) agent.append(new Option(label + (id === task.provider ? ' (같은 에이전트)' : ''), id));
    agent.value = providers.find(([id]) => id !== task.provider)?.[0] ?? 'claude';
    const agentLabel = toolElement('label', '받을 에이전트');
    agentLabel.append(agent);
    const inputs = {};
    form.append(agentLabel);
    for (const [key, label] of delegateFields) {
      const field = toolElement('label', label);
      const area = document.createElement('textarea');
      area.rows = key === 'goal' ? 4 : 2;
      area.dataset.field = key;
      area.placeholder = { goal: '예: 이 변경을 리뷰하고 위험한 부분을 찾아 주세요', files: '예: workspace.js, renderer/views/*.mjs', constraints: '예: 코드는 고치지 말고 의견만', verify: '예: npm test 결과를 함께 알려 주세요' }[key];
      if (key === 'goal') area.required = true;
      field.append(area);
      inputs[key] = area;
      form.append(field);
    }
    const note = toolElement('p', '같은 폴더(' + task.cwd + ')에 새 작업 세션을 엽니다. 끝나면 그 작업의 머리줄 메뉴 "결과를 원래 작업에 전달"로 돌려줍니다.', 'tool-muted');
    const submit = toolElement('button', '위임 시작');
    submit.type = 'submit';
    submit.className = 'primary';
    form.append(note, submit);
    form.onsubmit = event => {
      event.preventDefault();
      const fields = Object.fromEntries(Object.entries(inputs).map(([key, area]) => [key, area.value]));
      if (!fields.goal.trim()) return;
      byId('workbench-tools-dialog').close();
      startDelegate(task, agent.value, fields).catch(report);
    };
    content.append(form);
    inputs.goal.focus();
  }

  async function startDelegate(task, provider, fields) {
    const label = providers.find(([id]) => id === provider)?.[1] ?? provider;
    const prompt = delegatePrompt(fields, { name: task.name, provider: agentName(task), cwd: task.cwd });
    const created = await window.createPipelineTaskSession({
      name: nameFromPrompt(fields.goal) || task.name, provider, cwd: task.cwd, handoffGroup: task.handoffGroup ?? task.id,
      prompt, submit: window.hermitInitialPrompt?.get() === 'submit'
    });
    if (!created?.task) return null;
    created.task.delegateOf = task.id;
    created.task.delegateGoal = fields.goal.trim().split(/\r?\n/, 1)[0].slice(0, 120);
    persist();
    window.hermitDeliveries?.record({ kind: 'delegate', label: label + ' · ' + created.task.delegateGoal, pane: created.tab?.activePane, task: created.task, from: task });
    toast(label + '에 위임했습니다. 끝나면 머리줄 메뉴에서 결과를 돌려줄 수 있습니다.', { kind: 'info', timeout: 5000 });
    return created;
  }

  // 위임받은 작업의 마지막 답(세션 기록)과 바뀐 파일로 인계 칸을 만들어 원래 작업 터미널에 붙여 넣는다.
  async function returnResult(delegate) {
    const source = delegate?.delegateOf ? window.findTaskById(delegate.delegateOf) : null;
    if (!source) { toast('원래 작업을 찾지 못했습니다(닫혔거나 지워짐).', { kind: 'warn' }); return false; }
    const context = await api.handoffContext({ cwd: delegate.cwd, provider: delegate.provider, sessionId: delegate.sessionId ?? '', threadId: delegate.threadId ?? '' }).catch(() => null);
    const contract = buildContract({ answer: context?.lastAssistantSummary ?? '', goal: delegate.delegateGoal ?? '', files: context?.git?.statusFiles ?? [] });
    if (!contract.structured && !contract.summary) {
      toast('위임받은 에이전트의 답을 읽지 못했습니다. 턴이 끝난 뒤 다시 시도하세요.', { kind: 'warn' });
      return false;
    }
    const tab = await openTaskSession(source, { activate: true });
    const pane = tab?.activePane;
    if (!pane) { toast('원래 작업의 터미널을 열지 못했습니다.', { kind: 'warn' }); return false; }
    const delivered = await window.ptyBridge.pasteToActiveTerminal(returnMessage(contract, { name: delegate.name, provider: agentName(delegate) }),
      { pane, label: '위임 결과 · ' + delegate.name, submit: window.hermitInitialPrompt?.get() === 'submit' });
    if (delivered) {
      delegate.delegateReturnedAt = Date.now();
      persist();
      window.hermitDeliveries?.record({ kind: 'return', label: delegate.name, pane, task: source, from: delegate });
    }
    return delivered;
  }

  window.hermitDelegate = { open: openDelegate, start: startDelegate, returnResult, delegatePrompt, returnMessage };
}
