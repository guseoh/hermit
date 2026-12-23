// U5-E: 리드 답의 ```hermit-plan 펜스를 계획 카드로 보인다.
// 카드 모양은 renderer/core/lead-chat.mjs planCardModel이 만들고, 여기서는 DOM만 그린다.
// 승인 전에는 아무것도 실행하지 않는다. 고칠 수 있는 것은 노드별 담당 CLI(고르면 고정)와 시작 승인(gate)뿐이다.
const PROVIDER_LABEL = { '': '정책', claude: 'Claude', codex: 'Codex', agy: 'agy' };

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (text, onClick, className = 'plan-card-btn') => {
  const node = el('button', className, text);
  node.type = 'button';
  node.onclick = onClick;
  return node;
};

// state: { latest, run: { id, status, progress }|null, showRaw }
// handlers: { onApprove, onRevise, onShowRun, onToggleRaw, onPick(nodeId, patch) }
export function renderPlanCard(model, state, handlers) {
  const card = el('section', 'plan-card');
  card.dataset.state = state.run ? 'started' : state.latest ? 'latest' : 'old';
  if (!model.ok) {
    card.dataset.state = 'error';
    card.append(el('div', 'plan-card-title', '계획을 읽지 못했습니다'), el('p', 'plan-card-error', model.error));
    const foot = el('div', 'plan-card-foot');
    if (state.latest) foot.append(button('수정 요청', handlers.onRevise));
    foot.append(button(state.showRaw ? '원문 숨기기' : '원문 보기', handlers.onToggleRaw, 'plan-card-btn ghost'));
    card.append(foot);
    return card;
  }

  const head = el('div', 'plan-card-head');
  head.append(el('span', 'plan-card-kicker', state.latest ? '계획' : '이전 계획'), el('div', 'plan-card-title', model.goal || '(목표 없음)'),
    el('span', 'plan-card-count', `노드 ${model.count}`));
  card.append(head);

  const editable = state.latest && !state.run;
  const grid = el('div', 'plan-card-levels');
  model.levels.forEach((level, index) => {
    const column = el('div', 'plan-card-level');
    column.append(el('div', 'plan-card-level-label', `${index + 1}단`));
    for (const node of level) {
      const row = el('div', 'plan-card-node');
      row.dataset.nodeId = node.id;
      if (node.errors.length) row.dataset.invalid = 'true';
      const title = el('div', 'plan-card-node-title');
      title.append(el('strong', '', node.title), el('span', 'plan-card-node-id', node.id));
      const meta = el('div', 'plan-card-node-meta');
      if (editable) {
        const pick = el('select', 'plan-card-provider');
        pick.title = '담당 CLI(고르면 이 노드는 정책보다 먼저 고정)';
        for (const value of ['', 'claude', 'codex', 'agy']) {
          const option = el('option', '', PROVIDER_LABEL[value]);
          option.value = value;
          pick.append(option);
        }
        pick.value = node.provider ?? '';
        pick.onchange = () => handlers.onPick(node.id, { provider: pick.value || null });
        meta.append(pick);
        const gate = el('label', 'plan-card-gate');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = node.gate;
        box.onchange = () => handlers.onPick(node.id, { gate: box.checked });
        gate.append(box, document.createTextNode('시작 전 승인'));
        meta.append(gate);
      } else {
        meta.append(el('span', 'plan-card-chip', (PROVIDER_LABEL[node.provider ?? ''] ?? node.provider) + (node.model ? ' · ' + node.model : '') + (node.pinned ? ' · 고정' : '')));
        if (node.gate) meta.append(el('span', 'plan-card-chip', '시작 전 승인'));
      }
      meta.append(el('span', 'plan-card-scope', node.scope));
      if (node.verify) meta.append(el('span', 'plan-card-chip', '검증 ' + node.verify));
      if (node.deps.length) meta.append(el('span', 'plan-card-deps', '← ' + node.deps.join(', ')));
      row.append(title, meta);
      for (const text of node.errors) row.append(el('div', 'plan-card-error', text));
      column.append(row);
    }
    grid.append(column);
  });
  card.append(grid);

  // 전체 결과에 걸 조건. 모두 확인되기 전에는 병합되지 않으므로 승인하기 전에 보인다.
  if (model.goals?.length) card.append(el('p', 'plan-card-scope', '병합 전 확인: ' + model.goals.join(' · ')));
  const notes = [...model.errors.map(text => ['error', text]), ...model.warnings.map(text => ['warn', text])];
  if (notes.length) {
    const list = el('ul', 'plan-card-notes');
    for (const [kind, text] of notes.slice(0, 12)) list.append(el('li', 'plan-card-note ' + kind, text));
    card.append(list);
  }

  const foot = el('div', 'plan-card-foot');
  if (state.run) {
    foot.append(el('span', 'plan-card-status', state.run.progress || state.run.status), button('실행 보기', handlers.onShowRun));
  } else if (state.latest) {
    const approve = button('승인하고 시작', handlers.onApprove, 'plan-card-btn primary');
    approve.disabled = !model.valid;
    if (!model.valid) approve.title = '계획에 오류가 있어 시작할 수 없습니다. 수정을 요청하세요.';
    foot.append(approve, button('수정 요청', handlers.onRevise));
    // 자동 고침(N-8): 몇 번까지 고침 단계를 더할지 승인할 때 함께 정한다. 더한 단계도 시작 전에 승인한다.
    if (handlers.onRepairLimit && window.hermitUi?.isNext()) {
      const pick = el('select', 'plan-card-provider');
      pick.setAttribute('aria-label', '검증이 실패하면');
      for (const [value, label] of [['0', '검증 실패 시 멈춤'], ['1', '실패 시 고침 단계 1번'], ['3', '실패 시 고침 단계 3번까지']]) pick.append(new Option(label, value));
      pick.value = String(state.repairLimit ?? 0);
      pick.title = '검증이 실패하면 고침 단계를 더합니다. 시작 전에 다시 승인을 받습니다.';
      pick.onchange = () => handlers.onRepairLimit(Number(pick.value));
      foot.append(pick);
    }
  }
  foot.append(button(state.showRaw ? '원문 숨기기' : '원문 보기', handlers.onToggleRaw, 'plan-card-btn ghost'));
  card.append(foot);
  return card;
}

// 시스템 턴(노드 결과 보고) 한 줄. handlers: { onShow, onContract }
export function renderSystemTurn(turn, handlers) {
  const row = el('article', 'chat-system-turn');
  row.dataset.turnId = turn.id;
  row.append(el('span', 'chat-system-mark', '◆'), el('span', 'chat-system-text', turn.assistantText));
  const time = new Date(turn.at ?? Date.now()).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  const actions = el('span', 'chat-system-actions');
  if (turn.receiptRef?.nodeId) actions.append(button('보기', handlers.onShow, 'chat-foot-link'));
  if (turn.report) actions.append(button('계약', handlers.onContract, 'chat-foot-link'));
  actions.append(el('span', 'chat-foot-meta', time + (turn.forwarded ? ' · 리드에 전달됨' : '')));
  row.append(actions);
  return row;
}
