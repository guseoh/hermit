// TUI 기반 다단계 에이전트 오케스트레이션 파이프라인 v2.
// Hook(done/failed) + 세션 기록(handoff-context) + Git 상태를 연결해
// 설계 → 구현 → 리뷰 → 검증 등 다단계 작업을 반자동(승인 게이트) 또는 자동 진행하며,
// 한도 소진·실패 시 다른 에이전트로 폴백한다.
// 순수 상태 머신 함수는 DOM에 의존하지 않아 Node 단위 테스트에서 직접 검증한다.
import { PROVIDERS, pickFallbackProvider } from './quota-watch.mjs';

export const PIPELINE_PRESETS = [
  {
    id: 'implement-review',
    name: '구현 → 다른 에이전트 리뷰',
    description: '한 에이전트가 구현하고 다른 에이전트가 같은 폴더에서 변경 사항을 검토·보완합니다.',
    steps: [
      { id: 'implement', title: '구현', provider: 'claude', instruction: '목표를 달성하도록 코드를 구현하고 필요한 단위 테스트를 추가·실행하세요. 완료 시 변경 요약과 남은 확인 사항을 정리하세요.' },
      { id: 'review', title: '리뷰·보완', provider: 'codex', instruction: '앞선 구현의 git diff와 테스트를 검토해 버그·경계 조건 누락·회귀 위험을 찾고, 필요한 보완을 직접 적용한 뒤 테스트로 검증하세요.' }
    ]
  },
  {
    id: 'design-implement-review',
    name: '설계 → 구현 → 리뷰',
    description: '설계 계획을 먼저 세운 뒤 구현과 교차 리뷰까지 순서대로 진행합니다.',
    steps: [
      { id: 'design', title: '설계', provider: 'agy', instruction: '코드를 수정하지 말고 목표를 달성하기 위한 변경 계획, 수정 대상 파일, 주의할 엣지 케이스를 간결하게 설계하세요.' },
      { id: 'implement', title: '구현', provider: 'claude', instruction: '앞선 설계를 바탕으로 코드를 구현하고 단위 테스트를 작성·실행하세요.' },
      { id: 'review', title: '리뷰', provider: 'codex', instruction: '현재 변경 사항과 테스트를 검토해 결함·누락을 보완하고 최종 검증 결과를 요약하세요.' }
    ]
  },
  {
    id: 'implement-review-verify',
    name: '구현 → 리뷰 → 테스트 검증',
    description: '구현, 교차 리뷰, 최종 빌드·테스트 검증을 3단계로 나눕니다.',
    steps: [
      { id: 'implement', title: '구현', provider: 'claude', instruction: '목표 기능을 구현하고 관련 테스트를 작성하세요.' },
      { id: 'review', title: '리뷰', provider: 'codex', instruction: '현재 변경 사항을 비판적으로 검토해 결함이나 누락된 경계 조건을 수정하세요.' },
      { id: 'verify', title: '검증', provider: 'agy', instruction: '관련 테스트와 빌드를 실행해 모든 검증이 통과하는지 확인하고 최종 결과를 요약하세요.' }
    ]
  }
];

const PROVIDER_LABELS = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };

export function createPipelineRun({
  presetId = PIPELINE_PRESETS[0].id,
  goal = '',
  cwd = '',
  steps,
  autoAdvance = false,
  allowFallback = true,
  fallbackOrder = PROVIDERS
} = {}) {
  const preset = PIPELINE_PRESETS.find(item => item.id === presetId) ?? PIPELINE_PRESETS[0];
  const sourceSteps = Array.isArray(steps) && steps.length ? steps : preset.steps;
  const order = [...new Set([...(Array.isArray(fallbackOrder) ? fallbackOrder : PROVIDERS), ...PROVIDERS])]
    .filter(p => PROVIDERS.includes(p));
  const id = 'pipe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  return {
    id,
    handoffGroup: id,
    presetId: preset.id,
    presetName: preset.name,
    goal: String(goal ?? '').trim(),
    cwd: String(cwd ?? '').trim(),
    autoAdvance: autoAdvance === true,
    allowFallback: allowFallback !== false,
    fallbackOrder: order,
    status: 'pending', // pending | running | awaiting_gate | completed | failed | aborted
    currentIndex: 0,
    steps: sourceSteps.map((step, index) => ({
      id: step.id || 'step-' + (index + 1),
      title: String(step.title || ('단계 ' + (index + 1))),
      provider: PROVIDERS.includes(step.provider) ? step.provider : 'claude',
      instruction: String(step.instruction ?? ''),
      status: 'pending', // pending | running | completed | failed | skipped
      taskId: null,
      triedProviders: [],
      summary: '',
      error: ''
    }))
  };
}

export function buildPipelineStepPrompt(run, stepIndex, previousContext = null) {
  const step = run?.steps?.[stepIndex];
  if (!step) return '';
  const prevStep = stepIndex > 0 ? run.steps[stepIndex - 1] : null;
  const prevSummary = (previousContext?.lastAssistantSummary || prevStep?.summary || '').trim().slice(0, 3500);
  const branch = previousContext?.git?.branch || '';
  const shortstat = previousContext?.git?.shortstat || '';
  const commits = Array.isArray(previousContext?.git?.commits) ? previousContext.git.commits.slice(0, 10) : [];
  const statusFiles = Array.isArray(previousContext?.git?.statusFiles) ? previousContext.git.statusFiles.slice(0, 50) : [];

  const parts = [
    `[다단계 오케스트레이션 · 단계 ${stepIndex + 1}/${run.steps.length}: ${step.title}]`,
    run.cwd && `작업 폴더: ${run.cwd}`,
    branch && `브랜치: ${branch}${shortstat ? ` (${shortstat})` : ''}`,
    run.goal && `## 전체 목표\n${run.goal.slice(0, 2000)}`,
    step.instruction && `## 이번 단계 지시\n${step.instruction}`,
    prevSummary && `## 이전 단계(${prevStep?.title ?? '이전'}) 결과 요약\n${prevSummary}`,
    commits.length && `## 최근 커밋\n${commits.map(c => '- ' + c).join('\n')}`,
    statusFiles.length && `## 현재 변경 파일\n${statusFiles.map(f => '- ' + f).join('\n')}`
  ];
  return parts.filter(Boolean).join('\n\n');
}

// outcome: { ok: boolean, summary?: string, error?: string, usageData?, agyExhausted? }
// 반환: { action: 'next' | 'gate' | 'fallback' | 'done' | 'failed', stepIndex, provider?, error? }
export function advancePipelineStep(run, outcome = {}) {
  if (!run || ['completed', 'failed', 'aborted'].includes(run.status)) {
    return { action: run?.status === 'completed' ? 'done' : 'failed', stepIndex: run?.currentIndex ?? 0 };
  }
  const step = run.steps[run.currentIndex];
  if (!step) {
    run.status = 'completed';
    return { action: 'done', stepIndex: run.currentIndex };
  }
  if (!step.triedProviders.includes(step.provider)) step.triedProviders.push(step.provider);

  if (outcome.ok) {
    step.status = 'completed';
    step.summary = String(outcome.summary ?? '').trim();
    step.error = '';
    if (run.currentIndex + 1 >= run.steps.length) {
      run.status = 'completed';
      return { action: 'done', stepIndex: run.currentIndex };
    }
    run.currentIndex += 1;
    const nextStep = run.steps[run.currentIndex];
    if (run.autoAdvance) {
      run.status = 'running';
      return { action: 'next', stepIndex: run.currentIndex, provider: nextStep.provider };
    }
    run.status = 'awaiting_gate';
    return { action: 'gate', stepIndex: run.currentIndex, provider: nextStep.provider };
  }

  step.error = String(outcome.error ?? '단계 실행에 실패했습니다.');
  if (run.allowFallback) {
    const remainingOrder = run.fallbackOrder.filter(p => !step.triedProviders.includes(p));
    if (remainingOrder.length) {
      const { recommended, hasAvailable } = pickFallbackProvider(step.provider, {
        fallbackOrder: remainingOrder,
        usageData: outcome.usageData,
        agyExhausted: outcome.agyExhausted
      });
      const candidate = hasAvailable && recommended && !step.triedProviders.includes(recommended)
        ? recommended
        : remainingOrder[0];
      if (candidate) {
        step.provider = candidate;
        step.status = 'running';
        run.status = 'running';
        return { action: 'fallback', stepIndex: run.currentIndex, provider: candidate };
      }
    }
  }

  step.status = 'failed';
  run.status = 'failed';
  return { action: 'failed', stepIndex: run.currentIndex, error: step.error };
}

export function pipelineProgress(run) {
  const total = run?.steps?.length ?? 0;
  const done = (run?.steps ?? []).filter(s => s.status === 'completed').length;
  const current = run?.steps?.[run.currentIndex] ?? null;
  return { done, total, current, status: run?.status ?? 'pending' };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const activeRuns = new Map(); // runId -> { run, area, banners: Map<pane, HTMLElement>, timer: number }
  const taskToRun = new Map(); // taskId -> { runId, stepIndex }

  function stopAutoTimer(record) {
    if (record?.timer) {
      clearInterval(record.timer);
      record.timer = 0;
    }
  }

  function renderRunBanners(record) {
    const { run, banners } = record;
    for (const [pane, banner] of [...banners.entries()]) {
      if (!pane.host?.isConnected) {
        banner.remove();
        banners.delete(pane);
        continue;
      }
      banner.replaceChildren();
      const stepsWrap = document.createElement('div');
      stepsWrap.className = 'pane-pipeline-steps';
      run.steps.forEach((step, index) => {
        const chip = document.createElement('span');
        chip.className = 'pane-pipeline-chip';
        chip.dataset.state = step.status;
        const mark = step.status === 'completed' ? '✓' : step.status === 'failed' ? '✕' : index === run.currentIndex && run.status !== 'completed' ? '●' : '○';
        chip.textContent = `${mark} ${index + 1}.${step.title}(${PROVIDER_LABELS[step.provider] ?? step.provider})`;
        stepsWrap.append(chip);
      });

      const actions = document.createElement('div');
      actions.className = 'pane-pipeline-actions';

      if (run.status === 'awaiting_gate') {
        const next = run.steps[run.currentIndex];
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'primary';
        go.textContent = `다음: ${next.title}(${PROVIDER_LABELS[next.provider] ?? next.provider}) 시작`;
        go.onclick = () => launchCurrentStep(record);
        actions.append(go);
      } else if (run.status === 'running') {
        if (record.countdownLabel) {
          const cd = document.createElement('span');
          cd.className = 'pane-pipeline-countdown';
          cd.textContent = record.countdownLabel;
          const pause = document.createElement('button');
          pause.type = 'button';
          pause.className = 'ghost';
          pause.textContent = '일시정지';
          pause.onclick = () => {
            stopAutoTimer(record);
            record.countdownLabel = '';
            run.status = 'awaiting_gate';
            renderRunBanners(record);
          };
          actions.append(cd, pause);
        } else {
          const nextBtn = document.createElement('button');
          nextBtn.type = 'button';
          nextBtn.className = 'ghost';
          nextBtn.textContent = run.currentIndex + 1 < run.steps.length ? '다음 단계로' : '완료 처리';
          nextBtn.onclick = () => handleStepCompletion(record, { ok: true });
          actions.append(nextBtn);
        }
      } else if (run.status === 'completed') {
        const done = document.createElement('span');
        done.className = 'pane-pipeline-status';
        done.textContent = '파이프라인 완료';
        actions.append(done);
      } else if (run.status === 'failed' || run.status === 'aborted') {
        const err = document.createElement('span');
        err.className = 'pane-pipeline-status';
        err.textContent = run.status === 'aborted' ? '중단됨' : '실패';
        actions.append(err);
      }

      if (run.status === 'running' || run.status === 'awaiting_gate') {
        const abortBtn = document.createElement('button');
        abortBtn.type = 'button';
        abortBtn.className = 'ghost';
        abortBtn.textContent = '중단';
        abortBtn.onclick = () => abortRun(run.id);
        actions.append(abortBtn);
      } else {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'icon-button';
        closeBtn.title = '배너 닫기';
        closeBtn.setAttribute('aria-label', '배너 닫기');
        if (typeof window.setPanelIcon === 'function') window.setPanelIcon(closeBtn, 'close');
        else closeBtn.textContent = '×';
        closeBtn.onclick = () => {
          banner.remove();
          banners.delete(pane);
          window.scheduleFit?.();
        };
        actions.append(closeBtn);
      }

      banner.append(stepsWrap, actions);
    }
  }

  function attachBanner(record, pane) {
    if (!pane?.host) return;
    if (!record.banners.has(pane)) {
      const banner = document.createElement('div');
      banner.className = 'pane-pipeline-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', '오케스트레이션 파이프라인');
      pane.host.before(banner);
      record.banners.set(pane, banner);
      window.scheduleFit?.();
    }
    renderRunBanners(record);
  }

  async function collectPrevContext(record) {
    const { run } = record;
    const prev = run.currentIndex > 0 ? run.steps[run.currentIndex - 1] : null;
    if (!prev) {
      return api.handoffContext?.({ cwd: run.cwd, provider: '' }).catch(() => null);
    }
    const prevTask = window.findTaskById?.(prev.taskId) ?? null;
    return api.handoffContext?.({
      cwd: run.cwd,
      provider: prev.provider,
      sessionId: prevTask?.sessionId ?? '',
      threadId: prevTask?.threadId ?? '',
      baseBranch: prevTask?.worktree?.base ?? ''
    }).catch(() => null);
  }

  async function launchCurrentStep(record, overrideContext = null) {
    stopAutoTimer(record);
    record.countdownLabel = '';
    const { run } = record;
    const step = run.steps[run.currentIndex];
    if (!step) return null;
    run.status = 'running';
    step.status = 'running';
    renderRunBanners(record);

    const context = overrideContext ?? await collectPrevContext(record);
    const prompt = buildPipelineStepPrompt(run, run.currentIndex, context);
    const shortGoal = run.goal.split(/\r?\n/, 1)[0].slice(0, 28) || run.presetName;
    const name = `${shortGoal} · ${run.currentIndex + 1}.${step.title}`;

    const launched = await window.createPipelineTaskSession?.({
      name,
      provider: step.provider,
      cwd: run.cwd,
      handoffGroup: run.handoffGroup,
      area: record.area,
      prompt
    });
    if (!launched?.task) {
      run.status = 'failed';
      step.status = 'failed';
      renderRunBanners(record);
      return null;
    }
    step.taskId = launched.task.id;
    taskToRun.set(launched.task.id, { runId: run.id, stepIndex: run.currentIndex });
    const pane = launched.tab?.activePane;
    if (pane) attachBanner(record, pane);
    else renderRunBanners(record);
    return launched;
  }

  async function handleStepCompletion(record, { ok, error = '', quotaExhausted = false } = {}) {
    const { run } = record;
    if (run.status !== 'running') return;
    const step = run.steps[run.currentIndex];
    const prevTask = step?.taskId ? window.findTaskById?.(step.taskId) : null;
    const context = await api.handoffContext?.({
      cwd: run.cwd,
      provider: step?.provider ?? '',
      sessionId: prevTask?.sessionId ?? '',
      threadId: prevTask?.threadId ?? ''
    }).catch(() => null);

    const usage = window.hermitAgentUsage?.state ?? {};
    const decision = advancePipelineStep(run, {
      ok,
      summary: context?.lastAssistantSummary ?? '',
      error,
      quotaExhausted,
      usageData: usage.data,
      agyExhausted: usage.agyExhausted
    });

    if (decision.action === 'done') {
      renderRunBanners(record);
      window.toast?.(`파이프라인 완료: ${run.presetName}`, { kind: 'info', timeout: 5000 });
      return;
    }
    if (decision.action === 'gate') {
      renderRunBanners(record);
      const next = run.steps[decision.stepIndex];
      window.toast?.(`단계 완료 · 다음 단계(${next.title} · ${PROVIDER_LABELS[next.provider] ?? next.provider}) 실행 준비됨`, { kind: 'info', timeout: 5000 });
      return;
    }
    if (decision.action === 'next') {
      const next = run.steps[decision.stepIndex];
      let left = 5;
      record.countdownLabel = `${left}초 후 ${next.title}(${PROVIDER_LABELS[next.provider] ?? next.provider}) 자동 시작`;
      renderRunBanners(record);
      record.timer = setInterval(() => {
        left -= 1;
        if (left > 0) {
          record.countdownLabel = `${left}초 후 ${next.title}(${PROVIDER_LABELS[next.provider] ?? next.provider}) 자동 시작`;
          renderRunBanners(record);
          return;
        }
        stopAutoTimer(record);
        record.countdownLabel = '';
        launchCurrentStep(record, context).catch(window.report);
      }, 1000);
      return;
    }
    if (decision.action === 'fallback') {
      window.toast?.(`폴백: ${PROVIDER_LABELS[decision.provider] ?? decision.provider}로 현재 단계를 이어갑니다.`, { kind: 'warn', timeout: 5000 });
      await launchCurrentStep(record, context);
      return;
    }
    renderRunBanners(record);
    window.toast?.(`파이프라인 실패: ${decision.error || '단계를 완료하지 못했습니다.'}`, { kind: 'error', timeout: 6000 });
  }

  function abortRun(runId) {
    const record = activeRuns.get(runId);
    if (!record) return;
    stopAutoTimer(record);
    record.countdownLabel = '';
    record.run.status = 'aborted';
    renderRunBanners(record);
  }

  async function startRun(options) {
    const prefs = window.hermitQuotaWatch?.getPrefs?.() ?? {};
    const run = createPipelineRun({ fallbackOrder: prefs.fallbackOrder, ...options });
    const record = { run, area: options?.area ?? window.workAreaFor?.(), banners: new Map(), timer: 0, countdownLabel: '' };
    activeRuns.set(run.id, record);
    await launchCurrentStep(record);
    return run;
  }

  document.addEventListener('hermit-agent-hook', event => {
    const { task, state, event: hookEvent } = event.detail ?? {};
    if (!task?.id) return;
    const ref = taskToRun.get(task.id);
    if (!ref) return;
    const record = activeRuns.get(ref.runId);
    if (!record || record.run.currentIndex !== ref.stepIndex || record.run.status !== 'running') return;
    if (state === 'done') {
      handleStepCompletion(record, { ok: true }).catch(window.report);
    } else if (state === 'failed' || hookEvent === 'agy-quota') {
      handleStepCompletion(record, { ok: false, error: hookEvent === 'agy-quota' ? '한도 소진' : '에이전트 실행 실패', quotaExhausted: hookEvent === 'agy-quota' }).catch(window.report);
    }
  });

  function onQuotaHit(task, hit) {
    if (!task?.id) return false;
    const ref = taskToRun.get(task.id);
    if (!ref) return false;
    const record = activeRuns.get(ref.runId);
    if (!record || record.run.currentIndex !== ref.stepIndex || record.run.status !== 'running' || !record.run.allowFallback) return false;
    handleStepCompletion(record, { ok: false, error: `${hit.provider} 한도 소진`, quotaExhausted: true }).catch(window.report);
    return true;
  }

  function showPipelineDialog(defaultCwd) {
    const cwd = defaultCwd || window.reviewCwd?.() || window.actionTask?.()?.cwd || '';
    const content = window.toolDialog?.('다단계 오케스트레이션 파이프라인');
    if (!content) return;

    const form = document.createElement('form');
    form.className = 'tool-form pipeline-form';

    const presetRow = document.createElement('label');
    presetRow.append(document.createTextNode('프리셋'));
    const presetSelect = document.createElement('select');
    for (const p of PIPELINE_PRESETS) presetSelect.append(new Option(p.name, p.id));
    presetRow.append(presetSelect);

    const desc = document.createElement('p');
    desc.className = 'tool-muted';

    const cwdRow = document.createElement('label');
    cwdRow.append(document.createTextNode('작업 폴더'));
    const cwdInput = document.createElement('input');
    cwdInput.value = cwd;
    cwdInput.required = true;
    cwdInput.placeholder = '예: C:\\Users\\...\\project';
    cwdRow.append(cwdInput);

    const goalRow = document.createElement('label');
    goalRow.append(document.createTextNode('전체 목표'));
    const goalInput = document.createElement('textarea');
    goalInput.rows = 4;
    goalInput.required = true;
    goalInput.placeholder = '예: 로그인 API 리팩터링 및 단위 테스트 보강';
    goalRow.append(goalInput);

    const stepsBox = document.createElement('div');
    stepsBox.className = 'pipeline-step-editors';
    let stepSelects = [];

    function renderStepEditors() {
      const preset = PIPELINE_PRESETS.find(p => p.id === presetSelect.value) ?? PIPELINE_PRESETS[0];
      desc.textContent = preset.description;
      stepsBox.replaceChildren();
      stepSelects = preset.steps.map((step, idx) => {
        const row = document.createElement('div');
        row.className = 'tool-row tool-list-row';
        const label = document.createElement('span');
        label.textContent = `${idx + 1}. ${step.title}`;
        const sel = document.createElement('select');
        for (const id of PROVIDERS) sel.append(new Option(PROVIDER_LABELS[id], id));
        sel.value = step.provider;
        row.append(label, sel);
        stepsBox.append(row);
        return { ...step, select: sel };
      });
    }
    presetSelect.onchange = renderStepEditors;
    renderStepEditors();

    const autoWrap = document.createElement('label');
    autoWrap.className = 'handoff-queue-option';
    const autoCheck = document.createElement('input');
    autoCheck.type = 'checkbox';
    autoWrap.append(autoCheck, document.createTextNode('단계 완료 시 5초 후 다음 단계 자동 시작 (끄면 단계마다 승인 후 진행)'));

    const fbWrap = document.createElement('label');
    fbWrap.className = 'handoff-queue-option';
    const fbCheck = document.createElement('input');
    fbCheck.type = 'checkbox';
    fbCheck.checked = true;
    fbWrap.append(fbCheck, document.createTextNode('한도 소진·실패 시 다른 에이전트로 자동 폴백'));

    const actions = document.createElement('div');
    actions.className = 'actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ghost';
    cancel.textContent = '취소';
    cancel.onclick = () => window.toolsDialog?.close();
    const startBtn = document.createElement('button');
    startBtn.type = 'submit';
    startBtn.className = 'primary';
    startBtn.textContent = '파이프라인 시작';
    actions.append(cancel, startBtn);

    form.append(presetRow, desc, cwdRow, goalRow, stepsBox, autoWrap, fbWrap, actions);
    form.onsubmit = event => {
      event.preventDefault();
      const goal = goalInput.value.trim();
      const targetCwd = cwdInput.value.trim();
      if (!goal || !targetCwd) return;
      const customSteps = stepSelects.map(({ select, ...rest }) => ({ ...rest, provider: select.value }));
      window.toolsDialog?.close();
      startRun({
        presetId: presetSelect.value,
        goal,
        cwd: targetCwd,
        steps: customSteps,
        autoAdvance: autoCheck.checked,
        allowFallback: fbCheck.checked
      }).catch(window.report);
    };

    content.append(form);
    goalInput.focus();
  }

  window.hermitOrchestrator = {
    showPipelineDialog,
    startRun,
    abortRun,
    onQuotaHit,
    getRuns: () => [...activeRuns.values()].map(r => r.run)
  };
}
