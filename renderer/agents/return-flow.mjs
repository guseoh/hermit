// D1 복귀 동선(고도화 §7 D1).
// - 알림을 누르면 run·node(단계)·attempt를 확인한 뒤 그 패인으로 간다. 패인이 닫혔거나 알림이 이전 시도의 것이면 '마지막 실행 확인' 기록을 연다.
// - 이동하기 전 자리(탭·패인·포커스)를 스택에 넣고 Alt+←로 돌아온다. 기록 대화상자는 Esc로 닫으면 원래 자리로 돌아간다.
// Alt+←는 셸에서도 쓰는 키라, 돌아갈 자리가 있을 때만 가로챈다. 외부 문자열은 textContent로만 넣는다.

const MAX_STACK = 20;

// target: { kind: 'dag'|'pipeline', runId, nodeId?, stepIndex?, attempt? } → 확인 결과
export function resolveRunTarget(target, { dagRun = null, pipelineRun = null } = {}) {
  if (!target || typeof target !== 'object' || typeof target.runId !== 'string') return { ok: false, reason: '알림 정보가 올바르지 않습니다.' };
  if (target.kind === 'dag') {
    if (!dagRun || dagRun.id !== target.runId) return { ok: false, reason: '실행 기록이 없습니다(목록에서 지웠을 수 있습니다).' };
    const node = (dagRun.nodes ?? []).find(item => item.id === target.nodeId);
    if (!node) return { ok: false, reason: '그 노드가 실행에 없습니다.' };
    const attempt = Number.isInteger(target.attempt) ? target.attempt : node.attempt;
    return { ok: true, kind: 'dag', run: dagRun, node, title: node.title || node.id, taskId: node.taskId ?? null, attempt, currentAttempt: node.attempt, stale: attempt !== node.attempt };
  }
  if (target.kind === 'pipeline') {
    if (!pipelineRun || pipelineRun.id !== target.runId) return { ok: false, reason: '실행 기록이 없습니다(목록에서 지웠을 수 있습니다).' };
    const step = pipelineRun.steps?.[target.stepIndex];
    if (!step) return { ok: false, reason: '그 단계가 실행에 없습니다.' };
    const attempt = Number.isInteger(target.attempt) ? target.attempt : step.attempts;
    return { ok: true, kind: 'pipeline', run: pipelineRun, step, stepIndex: target.stepIndex, title: (target.stepIndex + 1) + '.' + step.title, taskId: step.taskId ?? null, attempt, currentAttempt: step.attempts, stale: attempt !== step.attempts };
  }
  return { ok: false, reason: '알림 종류를 알 수 없습니다.' };
}

// 이동 전 자리 스택(최근 20개). 같은 자리를 연달아 넣지 않는다.
export function createReturnStack(max = MAX_STACK) {
  const items = [];
  return {
    push(point) {
      if (!point) return items.length;
      const top = items.at(-1);
      if (top && top.key && top.key === point.key) return items.length;
      items.push(point);
      if (items.length > max) items.shift();
      return items.length;
    },
    pop: () => items.pop() ?? null,
    peek: () => items.at(-1) ?? null,
    get size() { return items.length; },
    clear: () => { items.length = 0; }
  };
}

const clock = at => (Number.isFinite(at) && at > 0 ? new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const resultText = { ok: '완료', failed: '실패', aborted: '중단됨' };

// '마지막 실행 확인' 기록의 줄: [[이름, 값], ...]. DAG는 그 시도의 Receipt(없으면 노드 상태), 파이프라인은 단계 상태.
export function recordRows(resolved, receipt = null, { verifyLabel = null } = {}) {
  if (!resolved?.ok) return [];
  const rows = [];
  const add = (label, value) => { if (value !== undefined && value !== null && String(value).trim()) rows.push([label, String(value)]); };
  add('실행', String(resolved.run.goal ?? '').split(/\r?\n/, 1)[0] || resolved.run.id);
  add(resolved.kind === 'dag' ? '노드' : '단계', resolved.title);
  add('시도', resolved.attempt + '회째' + (resolved.stale ? ` (지금은 ${resolved.currentAttempt}회째)` : ''));
  if (resolved.kind === 'dag') {
    const node = resolved.node;
    if (receipt) {
      add('담당', receipt.assignment?.label || [receipt.provider, receipt.model].filter(Boolean).join(' · '));
      add('결과', resultText[receipt.result] ?? receipt.result);
      add('시간', [clock(receipt.startedAt), clock(receipt.endedAt)].filter(Boolean).join(' → '));
      if (receipt.verify) add('검사', (verifyLabel?.(receipt.verify.verdict) ?? receipt.verify.verdict) + (receipt.verify.profile ? ' · ' + receipt.verify.profile : ''));
      if (receipt.diffstat) add('변경', `+${receipt.diffstat.add} −${receipt.diffstat.del} · 파일 ${receipt.diffstat.files}`);
      add('요약', receipt.summaryLine);
      add('오류', receipt.error);
    } else {
      add('상태', node.summaryLine || node.status);
      if (node.verifyResult) add('검사', (verifyLabel?.(node.verifyResult.verdict) ?? node.verifyResult.verdict) + ' · ' + node.verifyResult.profile);
      add('오류', node.error);
    }
    for (const late of node.lateResults ?? []) add('늦게 온 결과', `${late.attempt}회째 검사 ${late.verdict} · ${clock(late.at)}`);
  } else {
    const step = resolved.step;
    const status = { pending: '대기', running: '진행 중', choosing: '결과 고르기', completed: '완료', failed: '실패', skipped: '건너뜀' }[step.status] ?? step.status;
    add('상태', status + (step.skippedReason === 'no-profile' ? '(프로필 없음)' : ''));
    add('담당', step.kind === 'verify' ? (step.profileName || '실행 프로필') : step.kind === 'parallel' ? (step.providers ?? []).join('·') : step.provider);
    const last = (step.history ?? []).at(-1);
    if (last) add('시간', [clock(last.startedAt), clock(last.endedAt)].filter(Boolean).join(' → '));
    if (step.kind === 'verify' && step.evidence) add('검사', (verifyLabel?.(step.evidence.verdict) ?? step.evidence.verdict) + (step.evidence.stale ? ' · 이후 파일이 바뀜' : ''));
    add('요약', String(step.summary ?? '').split(/\r?\n/).find(Boolean));
    add('오류', String(step.error ?? '').split(/\r?\n/).find(Boolean));
    for (const late of step.lateResults ?? []) add('늦게 온 결과', `${late.attempt}회째 검사 ${late.verdict} · ${clock(late.at)}`);
  }
  return rows;
}

// ── 화면 ─────────────────────────────────────────────────────
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  /* global workAreaFor, activateWorkAreaTab, focusWorkspacePanel, panelTree, panes, toolDialog, toolsDialog, toast, report */
  const api = window.workbench;
  const stack = createReturnStack();
  // 알림을 보낼 때(에이전트 훅) 그 작업이 어느 실행·노드·시도였는지 적어 둔다: taskId → target
  const targets = new Map();
  let blurPoint = null;

  function snapshot() {
    let tab = null;
    try { tab = workAreaFor()?.current ?? null; } catch { tab = null; }
    const paneId = document.activeElement?.closest?.('.terminal-pane')?.dataset.paneId ?? tab?.activePane?.id ?? null;
    const element = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    if (!tab && !element) return null;
    // 복귀 기록이 닫힌 탭이나 분리된 입력 요소의 수명을 연장하지 않게 한다.
    return { tabRef: tab && new WeakRef(tab), paneId, elementRef: element && new WeakRef(element),
      key: (tab?.name ?? '') + '|' + (paneId ?? '') + '|' + (element?.id ?? ''), at: Date.now() };
  }

  function restore(point) {
    if (!point) return false;
    const tab = point.tabRef?.deref() ?? point.tab;
    let moved = false;
    try {
      if (tab?.workArea && panelTree.contains(tab.workArea.panel)) {
        activateWorkAreaTab(tab);
        focusWorkspacePanel(tab.workArea.panel);
        moved = true;
      }
    } catch { /* 탭이 사라졌다 */ }
    const pane = point.paneId ? panes.get(point.paneId) : null;
    if (pane?.terminal && pane.host?.isConnected) { pane.terminal.focus(); return true; }
    const element = point.elementRef?.deref() ?? point.element;
    if (element?.isConnected) { element.focus(); return true; }
    return moved;
  }

  function remember(point = snapshot()) { return stack.push(point); }

  function back() {
    while (stack.size) {
      if (restore(stack.pop())) { document.dispatchEvent(new CustomEvent('hermit-return', { detail: { left: stack.size } })); return true; }
    }
    return false;
  }

  function resolve(target) {
    const dagRun = target?.kind === 'dag' ? window.hermitDag?.getRun?.(target.runId) ?? null : null;
    const pipelineRun = target?.kind === 'pipeline' ? window.hermitOrchestrator?.getRuns?.().find(run => run.id === target.runId) ?? null : null;
    return resolveRunTarget(target, { dagRun, pipelineRun });
  }

  const verifyLabel = verdict => window.hermitVerifyResult?.CHECK_LABELS?.[window.hermitVerifyResult.checkKind(verdict)] ?? verdict;

  async function openRecord(resolved, why = '') {
    let receipt = null;
    if (resolved.kind === 'dag') {
      try {
        const list = await window.hermitDag?.receipts?.(resolved.run.id) ?? [];
        receipt = list.filter(item => item.nodeId === resolved.node.id && item.attempt === resolved.attempt).at(-1) ?? null;
      } catch { receipt = null; }
    }
    const content = toolDialog('마지막 실행 확인 · ' + resolved.title);
    content.classList.add('return-record');
    if (why) content.append(Object.assign(document.createElement('p'), { className: 'tool-muted return-record-why', textContent: why }));
    const list = document.createElement('dl');
    list.className = 'return-record-rows';
    for (const [label, value] of recordRows(resolved, receipt, { verifyLabel })) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      list.append(dt, dd);
    }
    content.append(list);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = '실행 보드에서 보기';
    open.onclick = () => { toolsDialog.close(); window.openOrchestration?.(); window.hermitOrchestrationView?.reveal?.(resolved.run.id); };
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'primary';
    close.textContent = '닫기';
    close.onclick = () => toolsDialog.close();
    actions.append(open, close);
    content.append(actions);
    // 기록을 닫으면(Esc 포함) 알림 전 자리로 돌아간다.
    toolsDialog.addEventListener('close', () => back(), { once: true });
    return content;
  }

  // 알림이나 카드에서 실행 대상으로 간다. from: 이동 전 자리(창이 포커스를 잃을 때 찍어 둔 자리).
  async function open(target, { from = snapshot() } = {}) {
    const resolved = resolve(target);
    if (!resolved.ok) { toast(resolved.reason, { kind: 'warn', timeout: 6000 }); return { ok: false, reason: resolved.reason }; }
    remember(from);
    const info = resolved.taskId ? window.taskSessionInfo?.(resolved.taskId) : null;
    if (resolved.stale) {
      await openRecord(resolved, `이 알림은 ${resolved.attempt}회째 시도의 결과입니다. 지금은 ${resolved.currentAttempt}회째가 진행 중이거나 끝났습니다.`);
      return { ok: true, record: true, stale: true };
    }
    if (!info?.tab || !info.pane) {
      await openRecord(resolved, '그 패인이 닫혀 있어 마지막 실행 기록을 엽니다.');
      return { ok: true, record: true };
    }
    activateWorkAreaTab(info.tab);
    try { focusWorkspacePanel(info.tab.workArea.panel); } catch { /* 패널 없음 */ }
    info.pane.terminal?.focus();
    toast(resolved.title + '(으)로 왔습니다 · Alt+←로 돌아가기', { kind: 'info', timeout: 4000 });
    return { ok: true, pane: info.pane.id };
  }

  // 에이전트 훅(완료·실패·대기)이 오면 그 작업의 실행·노드·시도를 적어 둔다. renderer/workspace가 같은 훅으로 Windows 알림을 보낸다.
  function targetForTask(taskId) {
    const dag = window.hermitDag?.nodeForTask?.(taskId);
    if (dag?.node) return { kind: 'dag', runId: dag.run.id, nodeId: dag.node.id, attempt: dag.node.attempt };
    const pipeline = window.hermitOrchestrator?.runForTask?.(taskId);
    if (pipeline?.run) return { kind: 'pipeline', runId: pipeline.run.id, stepIndex: pipeline.stepIndex, attempt: pipeline.run.steps[pipeline.stepIndex]?.attempts ?? 0 };
    return null;
  }
  document.addEventListener('hermit-agent-hook', event => {
    const { task, state } = event.detail ?? {};
    if (!task?.id || !['done', 'failed', 'waiting'].includes(state)) return;
    const target = targetForTask(task.id);
    if (target) { targets.set(task.id, { ...target, at: Date.now() }); if (targets.size > 200) targets.delete(targets.keys().next().value); }
  });
  window.addEventListener('blur', () => { blurPoint = snapshot(); });
  // renderer/workspace의 같은 이벤트 처리(작업 열기) 뒤에 돈다. 실행에 속한 작업이면 run·node·attempt를 확인하고 이동하거나 기록을 연다.
  api?.onNotificationOpen?.(taskId => {
    const target = targets.get(taskId);
    if (!target) return;
    open(target, { from: blurPoint ?? snapshot() }).catch(report);
  });

  // Alt+←: 돌아갈 자리가 있을 때만 가로챈다(없으면 셸·TUI가 키를 받는다).
  window.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' || !event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || event.isComposing) return;
    if (!stack.size || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation();
    back();
  }, true);

  window.hermitReturnFlow = {
    open, back, remember, resolve,
    targetForTask,
    noteTarget: (taskId, target) => targets.set(taskId, target),
    get size() { return stack.size; },
    notificationOpen: taskId => { const target = targets.get(taskId); return target ? open(target, { from: snapshot() }) : null; }
  };
}
