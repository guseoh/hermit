import { goalsOf } from '../core/goal-verification.mjs';
import { showExecutionMap } from './execution-map.mjs';
import { goalList } from './goal-list.mjs';
import { modelFields } from './model-fields.mjs';
import { activeCount } from '../core/dag.mjs';
import { assignmentSource, enforcedText, runRules } from '../core/run-contract.mjs';
// U5-F: DAG 실행 화면.
// - 오케스트레이션 탭의 'DAG 실행' 칸: 단(levels)별 열에 노드 카드. 선은 그리지 않고 카드 안에 '← a, b'.
// 상태와 동작은 renderer/agents/dag-runner.mjs(window.hermitDag)가 맡는다.
/* global showContextMenu, toast, report, activateWorkAreaTab */
import { defaultRunPrDraft, parsePrUrl } from '../core/issue-rules.mjs';
import { STEP_NAMES } from '../core/state-names.mjs';
import { keepOpen } from '../ui/keep-open.mjs';
const PROVIDER = { claude: 'Claude', codex: 'Codex', agy: 'agy' };

// 노드 하나에서 할 수 있는 동작: [이름, id]. 화면마다 같은 목록을 쓴다.
export function nodeActions(run, node) {
  if (['aborted'].includes(run.status)) return node.taskId ? [['터미널로', 'open']] : [];
  const list = [];
  if (node.taskId) list.push(['터미널로', 'open']);
  if (node.status === 'blocked') {
    if (node.blockedReason === 'gate') list.push(['시작 승인', 'approve']);
    if (node.blockedReason === 'uncommitted') list.push(['Hermit이 커밋', 'commit'], ['에이전트에게 커밋 요청', 'ask-commit']);
    if (node.blockedReason === 'scope') list.push(['범위 밖 받아들이기', 'accept-scope']);
    if (node.blockedReason === 'conflict') list.push(['충돌 해결함', 'resolved']);
    if (node.blockedReason === 'provider-unavailable') list.push(['다른 CLI로 시작', 'reassign']);
  }
  if (node.status === 'running' && node.taskId) list.push(['이 단계 멈추기', 'stop']);
  if (['failed', 'blocked'].includes(node.status)) list.push(['다시 실행', 'rerun'], ['이번만 다르게 실행…', 'once']);
  if (node.status === 'failed') list.push(['다른 CLI로 다시', 'reassign']);
  if (!node.verify?.required && ['pending', 'ready', 'blocked', 'failed'].includes(node.status)) list.push(['건너뛰기', 'skip']);
  if (run.status==='blocked' && node.status==='failed' && node.kind!=='cli' && node.role!=='review' &&
      node.scope?.write?.length && run.nodes?.length<12 && !run.integration) list.push(['복구 단계 추가','repair']);
  return list;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const dag = () => window.hermitDag;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const btn = (text, onClick, className = '') => {
    const node = el('button', className, text);
    node.type = 'button';
    node.onclick = event => { event.stopPropagation(); Promise.resolve(onClick(event)).catch(window.report); };
    return node;
  };

  async function runNodeAction(run, node, action, anchor, attempt, command) {
    const api = dag();
    if (!api) return;
    switch (action) {
      case 'open': {
        const info = window.taskSessionInfo?.(node.taskId);
        if (info?.tab) window.activateWorkAreaTab?.(info.tab);
        else await window.resumeTaskSession?.(node.taskId);
        return;
      }
      case 'approve': api.approveGate(run.id, node.id, attempt, command); return;
      case 'commit': await api.commitNode(run.id, node.id); return;
      case 'ask-commit': api.askCommit(run.id, node.id); return;
      case 'accept-scope': api.acceptScope(run.id, node.id); return;
      case 'resolved': await api.resolveConflict(run.id, node.id); return;
      case 'skip': api.skipNode(run.id, node.id); return;
      case 'reassign': {
        // 고른 CLI는 고정된다(정책·대체보다 먼저).
        const current = node.assignment?.provider ?? node.provider;
        const rect = anchor?.getBoundingClientRect?.() ?? { left: 200, bottom: 120 };
        showContextMenu(['claude', 'codex', 'agy'].filter(id => id !== current).map(id => [(PROVIDER[id] ?? id) + '로 다시 실행 (고정)', () => api.reassign(run.id, node.id, id)]),
          rect.left, rect.bottom + 4, `'${node.title}' 담당 CLI`);
        return;
      }
      case 'stop': await api.stopNode(run.id, node.id); return;
      case 'once': askOnce(run, node, attempt ?? node.attempt); return;
      case 'repair': {
        const dialog=el('dialog','');
        dialog.setAttribute('aria-label','복구 단계 추가');
        const label=el('label','','복구 지시 · '+node.title);
        const input=el('textarea','');
        input.maxLength=3000;
        input.rows=5;
        input.style.cssText='display:block;width:100%;box-sizing:border-box';
        label.append(input);
        const info=el('p','','기존 실패 폴더를 재사용하지 않습니다. 새 작업과 원래 작업은 각각 시작 승인이 필요합니다.');
        const error=el('p','');
        error.setAttribute('role','alert');
        dialog.append(info,el('p','','수정 범위 · '+node.scope.write.join(', ')),label,error,
          btn('취소',()=>dialog.close()),btn('승인 대기 단계 추가',()=>{
            if(!input.value.trim()){ input.focus();return; }
            if(api.repair(run.id,node.id,attempt,command,input.value)) dialog.close();
            else error.textContent='추가할 수 없습니다. 실행 상태와 저장 여부를 확인한 뒤 다시 여세요.';
          }));
        dialog.onclose=()=>dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
        return;
      }
      case 'rerun': {
        const result = api.rerun(run.id, node.id, {...command,attempt});
        if (result.ok) return;
        const reason = { running: '노드가 아직 돌고 있습니다.', 'running-dependents': '뒤 노드가 돌고 있습니다. 끝난 뒤 다시 실행하세요.', 'not-started': '아직 시작하지 않은 노드입니다.' }[result.error];
        if (reason) toast(reason, { kind: 'info', timeout: 4000 });
        return;
      }
      default:
    }
  }

  // 이번 시도에만 쓸 담당. 계획의 담당은 그대로다.
  function askOnce(run, node, attempt) {
    const content = window.toolDialog(`'${node.title}' 이번만 다르게`), dialog = document.getElementById('workbench-tools-dialog');
    const provider = el('select', ''), fields = modelFields();
    provider.setAttribute('aria-label', '에이전트');
    for (const [id, name] of Object.entries(PROVIDER)) provider.append(new Option(name, id));
    provider.value = node.assignment?.provider ?? node.provider ?? 'claude';
    provider.onchange = () => fields.set(provider.value);
    fields.set(provider.value, node.assignment ?? {});
    const label = el('label', 'sd-field'), actions = el('div', 'tool-actions');
    label.append(el('span', '', '에이전트'), provider);
    actions.append(btn('취소', () => dialog.close(), 'ghost'), btn('다시 실행', () => {
      if (!fields.valid()) return;
      const { model, effort } = fields.value(), result = dag().rerun(run.id, node.id, { attempt, once: { provider: provider.value, model, effort } });
      if (result.ok) dialog.close();
      else toast('다시 실행하지 못했습니다. 실행 상태가 바뀌었는지 확인하세요.', { kind: 'warn', timeout: 4000 });
    }, 'primary'));
    content.append(el('p', 'tool-muted', '이번 시도에만 씁니다. 계획의 담당은 바꾸지 않고, 그다음 시도는 다시 계획대로 돕니다.'), label, fields.node, actions);
  }

  // 리드 대화로 이동(열려 있으면 그 탭, 아니면 저장한 대화를 연다).
  function openLead(run) {
    const id = run.parentConversationId;
    if (!id) { toast('이 실행에는 리드 대화가 없습니다.', { kind: 'info' }); return; }
    const open = window.hermitAgentChat?.activeChats?.get(id);
    if (open?.tab?.workArea) { activateWorkAreaTab(open.tab); return; }
    window.workbench.conversationLoad?.(id).then(saved => {
      if (!saved) { toast('리드 대화 기록을 찾지 못했습니다.', { kind: 'warn' }); return; }
      window.openAgentChatTab?.({ conversationId: id, provider: saved.provider, cwd: saved.cwd, name: saved.title, lead: saved.lead ?? true });
    }).catch(report);
  }

  // ── 오케스트레이션 탭 칸 ─────────────────────────────────────────
  // O4: 공용 실행 카드(run-card.mjs). 주 동작은 하나(통합 병합 또는 막힌·실패한 노드의 첫 동작), 나머지는 ⋯.
  // 카드와 왼쪽 패널 묶음 머리가 같은 주 동작 이름을 쓰도록 한 곳에서 고른다(O8).
  function cardActions(run) {
    const api = dag();
    let primary = null;
    const menu = [];
    const goals = goalsOf(run);
    if (run.integration?.status === 'ready' && goals.goalsConfigured && goals.verdict !== 'satisfied') {
      // 목표가 남아 있으면 병합 대신 다음에 할 일을 앞에 둔다.
      const review = goals.failedRequired.length || goals.blockedRequired.length ? null : goals.reviewPending[0];
      primary = review ? { label: '검토 확인', action: 'approve-goal', run: () => api.approveGoal(run.id, review.id) }
        : { label: api.checkingGoals(run.id) ? '목표 검사 중' : '목표 검사', action: 'check-goals', run: () => api.checkGoals(run.id) };
      menu.push(['PR 만들기', () => openCreatePrDialog(run)], ['브랜치만 남기기', () => api.keepBranch(run.id)]);
    } else if (run.integration?.status === 'ready') {
      primary = { label: '기준 브랜치에 병합', action: 'merge-base', run: event => mergeBase(run, event.currentTarget) };
      menu.push(['PR 만들기', () => openCreatePrDialog(run)], ['브랜치만 남기기', () => api.keepBranch(run.id)]);
    }
    // 노드 동작: 응답이 필요한 노드(막힘·실패)를 먼저, 그 안에서 첫 동작이 주 동작이다.
    const nodes = [...run.nodes].sort((a, b) => Number(b.status === 'blocked') - Number(a.status === 'blocked') || Number(b.status === 'failed') - Number(a.status === 'failed'));
    const nodeItems = [];
    for (const node of nodes) {
      for (const [labelText, action] of nodeActions(run, node)) {
        if (action === 'open') continue;
        const attempt=node.attempt;
        const command={commandId:crypto.randomUUID(),expectedVersion:run.commandVersion??0};
        const item = { label: node.title+': '+labelText, action, run: event => runNodeAction(run,node,action,event?.currentTarget,attempt,command) };
        if (!primary && ['blocked', 'failed'].includes(node.status)) { primary = { ...item, label: labelText === '시작 승인' ? `${node.title} 시작 승인` : labelText }; continue; }
        nodeItems.push(item);
      }
    }
    if (nodeItems.length) menu.push(null, ...nodeItems.map(item => [item.label, () => item.run()]));
    if (run.parentConversationId) menu.push(null, ['리드로', () => openLead(run)]);
    if (!['completed', 'failed', 'aborted'].includes(run.status)) menu.push(null, run.paused ? ['이어서', () => api.pauseRun(run.id, false)] : ['새 단계 시작 멈추기', () => api.pauseRun(run.id, true)], ['중단', () => api.abortRun(run.id)]);
    else menu.push(null, ['목록에서 지우기', () => api.removeRun(run.id)]);
    return { primary, menu };
  }

  // 적용 규칙(설계 3.6): 이 실행이 지켜야 하는 것과 Hermit이 실제로 강제하는 것. 카드를 다시 그려도 펼친 채로 둔다.
  const openRules = new Set(), openGoals = new Set();
  function rulesBox(run) {
    const box = keepOpen(el('details', 'run-rules'), openRules, run.id);
    const list = el('dl', 'run-rules-list');
    const row = (label, value, note = '') => list.append(el('dt', '', label), el('dd', '', value), el('dd', 'run-rules-note', note));
    for (const rule of runRules(run)) row(rule.label, rule.value, enforcedText(rule.enforced));
    for (const node of run.nodes) if (node.kind !== 'cli') row(node.title, PROVIDER[node.assignment?.provider ?? node.provider] ?? '정하지 않음', assignmentSource(node));
    box.append(el('summary', '', '적용 규칙'), list);
    return box;
  }

  function runCard(run) {
    const api = dag();
    const cards = window.hermitRunCard;
    const model = cards.dagCardModel(run, { summaryLine: node => api.summaryLine(node), assignmentLabel: value => api.assignmentLabel(value) });
    model.progress += ` · 동시 ${run.maxParallel}`;
    const { primary, menu } = cardActions(run);
    const extra = [btn('의존 관계 · 실행 이력', () => showExecutionMap(run, STEP_NAMES, api.summaryLine), 'ghost')];
    if (run.paused && !['completed', 'failed', 'aborted'].includes(run.status)) {
      const live = activeCount(run), line = el('div', 'run-paused');
      line.append(el('span', '', live ? `새 단계 멈춤 · 도는 단계 ${live}개는 끝까지 갑니다` : '새 단계 멈춤'), btn('이어서', () => api.pauseRun(run.id, false)));
      extra.unshift(line);
    }
    extra.push(rulesBox(run));
    const goals = run.goals?.length ? goalsOf(run) : null;
    if (goals) {
      const box = keepOpen(el('details', 'run-goals'), openGoals, run.id), met = goals.items.filter(item => item.status === 'passed').length;
      box.append(el('summary', '', [`${goals.label} ${met}/${goals.items.length}`, ...goals.items.filter(item => item.status !== 'passed').slice(0, 4).map(item => item.reason)].join(' · ')), goalList(run, goals));
      extra.push(box);
    }
    const conflictNode = run.nodes.find(node => node.status === 'blocked' && node.blockedReason === 'conflict' && node.conflictFiles?.length);
    if (conflictNode) extra.push(el('p', 'run-card-detail', '충돌: ' + conflictNode.conflictFiles.slice(0, 4).join(', ')));
    const scopeNode = run.nodes.find(node => node.status === 'blocked' && node.blockedReason === 'scope' && node.scopeViolations?.length);
    if (scopeNode) extra.push(el('p', 'run-card-detail', '범위 밖: ' + scopeNode.scopeViolations.slice(0, 4).join(', ')));
    // 통합 상태는 이유 줄이 말한다. 상자는 충돌 경로나 PR 링크가 있을 때만 둔다.
    if (run.integration && (run.integration.status === 'conflict' || parsePrUrl(run.integration.prUrl))) {
      const box = el('div', 'dag-integration');
      box.dataset.status = run.integration.status;
      box.append(el('span', '', run.integration.status === 'conflict'
        ? `통합 충돌 · ${run.integration.path}`
        : `통합 브랜치 ${run.integration.branch} · 파일 ${run.integration.files.length}`));
      const prInfo = parsePrUrl(run.integration.prUrl);
      if (prInfo) {
        const prLink = btn(`PR #${prInfo.number} ↗`, () => window.workbench.githubOpen(prInfo.repository, prInfo.number, 'pull').catch(report), 'ghost dag-pr-link');
        box.append(prLink);
      }
      extra.push(box);
    }
    return cards.renderRunCard(model, { primary, menu, extra, className: 'dag-run', graph: window.hermitRunGraph?.render(run, model) });
  }

  async function mergeBase(run, anchor) {
    const api = dag();
    const result = await api.mergeIntoBase(run.id);
    if (result.ok) { toast(`${run.baseBranch}에 병합했습니다(${result.mode === 'ff' ? 'fast-forward' : 'merge 커밋'}).`, { kind: 'info', timeout: 5000 }); return; }
    const reason = {
      'branch-moved': `작업 폴더가 지금 ${run.baseBranch}가 아닙니다. ${run.baseBranch}로 바꾼 뒤 다시 누르세요.`,
      dirty: '작업 폴더에 커밋하지 않은 변경이 있어 병합하지 않았습니다.',
      conflict: '병합하면 충돌합니다. 통합 브랜치를 남기고 직접 병합하세요.',
      goals: `아직 병합할 수 없습니다: ${result.label ?? '목표 미확인'}`,
      'goals-stale': '목표를 확인한 뒤 통합 브랜치가 바뀌었습니다. 다시 검사하세요.',
      'not-ready': '통합 브랜치가 아직 준비되지 않았습니다.'
    }[result.reason];
    if (result.reason === 'base-moved') {
      const rect = anchor?.getBoundingClientRect?.() ?? { left: 200, bottom: 120 };
      showContextMenu([
        ['merge 커밋으로 병합', async () => {
          const again = await api.mergeIntoBase(run.id, { allowMerge: true });
          toast(again.ok ? `${run.baseBranch}에 merge 커밋으로 병합했습니다.` : '병합하지 못했습니다: ' + (again.reason ?? ''), { kind: again.ok ? 'info' : 'warn', timeout: 6000 });
        }],
        ['취소', () => {}]
      ], rect.left, rect.bottom + 4, `${run.baseBranch}가 시작 뒤 움직였습니다`);
      return;
    }
    toast(reason ?? '병합하지 못했습니다.', { kind: 'warn', timeout: 7000 });
  }

  // U7-C: 통합 브랜치 [PR 만들기] 확인·편집 대화상자(자동으로 만들지 않고 사용자가 제목·본문을 고친 뒤 제출한다).
  function openCreatePrDialog(run) {
    const api = dag();
    const content = window.toolDialog?.('통합 브랜치 PR 만들기');
    if (!content || !api) return;
    const dialog = document.getElementById('workbench-tools-dialog');
    const draft = defaultRunPrDraft(run, api.summaryLine);

    const form = el('form', 'issue-lead-form dag-pr-form');
    const target = el('p', 'issue-lead-summary', `${run.integration.branch} → ${run.baseBranch || '(기준 브랜치 없음)'} · 먼저 원격에 push한 뒤 PR을 만듭니다.`);

    const titleLabel = el('label');
    titleLabel.append(el('span', '', '제목'));
    const titleInput = document.createElement('input');
    titleInput.id = 'dag-pr-title';
    titleInput.type = 'text';
    titleInput.required = true;
    titleInput.maxLength = 256;
    titleInput.value = draft.title;
    titleLabel.append(titleInput);

    const bodyLabel = el('label');
    bodyLabel.append(el('span', '', '본문'));
    const bodyInput = document.createElement('textarea');
    bodyInput.id = 'dag-pr-body';
    bodyInput.rows = 8;
    bodyInput.maxLength = 60000;
    bodyInput.value = draft.body;
    bodyLabel.append(bodyInput);

    const baseLabel = el('label');
    baseLabel.append(el('span', '', '기준 브랜치'));
    const baseInput = document.createElement('input');
    baseInput.id = 'dag-pr-base';
    baseInput.type = 'text';
    baseInput.required = true;
    baseInput.maxLength = 200;
    baseInput.value = run.baseBranch || 'main';
    baseLabel.append(baseInput);

    const draftLabel = el('label', 'issue-lead-check');
    const draftCheck = document.createElement('input');
    draftCheck.id = 'dag-pr-draft';
    draftCheck.type = 'checkbox';
    draftCheck.checked = false;
    draftLabel.append(draftCheck, el('span', '', '초안(draft)으로 만들기'));

    const errorEl = el('p', 'tool-error');
    errorEl.id = 'dag-pr-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const actions = el('div', 'tool-actions');
    const cancelBtn = el('button', 'ghost', '취소');
    cancelBtn.type = 'button';
    cancelBtn.onclick = () => dialog?.close();
    const submitBtn = el('button', 'primary', 'PR 만들기');
    submitBtn.id = 'dag-pr-submit';
    submitBtn.type = 'submit';
    actions.append(cancelBtn, submitBtn);

    form.append(target, titleLabel, bodyLabel, baseLabel, draftLabel, errorEl, actions);
    form.onsubmit = async event => {
      event.preventDefault();
      submitBtn.disabled = true;
      errorEl.hidden = true;
      const result = await api.createRunPullRequest(run.id, {
        title: titleInput.value,
        body: bodyInput.value,
        base: baseInput.value.trim(),
        draft: draftCheck.checked
      });
      if (result.ok) {
        dialog?.close();
        if (document.getElementById('results-panel')?.dataset.review === 'github') window.refreshGitHub?.();
        return;
      }
      errorEl.textContent = result.error || 'PR을 만들지 못했습니다.';
      errorEl.hidden = false;
      submitBtn.disabled = false;
    };
    content.append(form);
  }

  // 오케스트레이션 탭에서 그 실행 카드를 보인다(지난 실행이면 펼치고, 걸러져 있으면 거르기를 푼다).
  function show(runId) {
    window.openOrchestration?.();
    window.hermitOrchestrationView?.reveal?.(runId);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const card = document.querySelector(`.dag-run[data-run-id="${CSS.escape(runId)}"]`);
      card?.scrollIntoView({ block: 'nearest' });
      card?.classList.add('flash');
      setTimeout(() => card?.classList.remove('flash'), 1200);
    }));
  }

  document.addEventListener('hermit-dag-change', () => window.scheduleSidebarRuns?.());
  window.hermitDagView = { show, nodeActions, runCard, runNodeAction };
}
