// 멀티 에이전트 오케스트레이션 파이프라인 UI & 실행기.
// 프리셋 선택, 단계별 에이전트 지정, 실패 재시도/폴백 설정 후 Hermit 작업으로 순차 실행한다.
import { PRESETS, PROVIDERS, createPipelineRun, buildStepPrompt, advancePipeline, pipelineSummary } from '../orchestration/pipeline.mjs';

let activeRun = null;
let abortFlag = false;

const providerNames = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' };

function renderProgress(container, run) {
  const summary = pipelineSummary(run);
  const head = toolElement('div', '', 'pipeline-progress-head');
  const title = toolElement('strong', `${run.presetName} (${summary.done}/${summary.total})`);
  const badge = toolElement('span', {
    pending: '대기',
    running: '실행 중',
    completed: '완료',
    failed: '실패',
    aborted: '중단됨'
  }[run.status] ?? run.status, 'pipeline-badge');
  badge.dataset.status = run.status;
  head.append(title, badge);

  const list = toolElement('ol', '', 'pipeline-step-list');
  for (const [index, step] of run.steps.entries()) {
    const li = document.createElement('li');
    li.dataset.status = step.status;
    const row = toolElement('div', '', 'pipeline-step-row');
    const name = toolElement('strong', `${index + 1}. ${step.title}`);
    const meta = toolElement('small', providerNames[step.provider] + (step.retries ? ` · 재시도 ${step.retries}회` : ''));
    row.append(name, meta);
    li.append(row);
    if (step.error) li.append(toolElement('p', step.error, 'tool-error'));
    list.append(li);
  }
  container.replaceChildren(head, list);
}

async function runStepTurn(run, stepIndex, previousOutput) {
  const step = run.steps[stepIndex];
  const prompt = buildStepPrompt(run, stepIndex, previousOutput);
  const task = {
    id: crypto.randomUUID(),
    name: `${step.title} · ${run.goal.slice(0, 24)}`,
    provider: step.provider,
    cwd: run.cwd,
    createdAt: Date.now(),
    pipelineId: run.id
  };
  tasks.push(task);
  tasksSidebar();
  chooseTask(task);
  persist();
  try {
    await connectTask(task);
    await whenSettled(task);
    await sendChatText(task, prompt, task === selectedTask ? taskChatInput(task) : null);
    await whenSettled(task);
    const state = runtime(task);
    if (state.outcome === 'failed' || state.outcome === 'interrupted') {
      return { ok: false, error: state.status || '단계 실행에 실패했습니다.' };
    }
    return { ok: true, output: lastAgentText(state) || '' };
  } catch (error) {
    return { ok: false, error: ipcMessage(error) };
  }
}

async function executePipeline(run, progressHost, stopBtn) {
  activeRun = run;
  abortFlag = false;
  run.status = 'running';
  let previousOutput = '';

  while (!abortFlag && run.status === 'running') {
    const idx = run.currentIndex;
    const step = run.steps[idx];
    if (!step) break;
    step.status = 'running';
    renderProgress(progressHost, run);
    const outcome = await runStepTurn(run, idx, previousOutput);
    if (abortFlag) {
      run.status = 'aborted';
      step.status = 'failed';
      step.error = '사용자가 중단했습니다.';
      break;
    }
    const decision = advancePipeline(run, outcome);
    if (outcome.ok) previousOutput = outcome.output;
    if (decision.action === 'retry') {
      toast(`${step.title} 실패 — 같은 에이전트(${providerNames[decision.provider]})로 재시도합니다.`, { kind: 'warn' });
    } else if (decision.action === 'fallback') {
      toast(`${step.title} 실패 — ${providerNames[decision.provider]}로 전환해 이어갑니다.`, { kind: 'warn' });
    }
    renderProgress(progressHost, run);
    if (decision.action === 'done' || decision.action === 'failed') break;
  }

  stopBtn.disabled = true;
  if (run.status === 'completed') toast(`파이프라인 완료: ${run.presetName}`, { kind: 'info' });
  else if (run.status === 'failed') toast(`파이프라인 실패: ${run.steps[run.currentIndex]?.error ?? ''}`, { kind: 'warn' });
  activeRun = null;
}

export function showPipelineDialog(initialCwd) {
  const content = toolDialog('에이전트 파이프라인');
  const cwd = initialCwd || actionTask()?.cwd || currentPane()?.cwd || '';

  const presetField = toolElement('label', '', 'approval-rules-field');
  const presetSelect = document.createElement('select');
  presetSelect.id = 'pipeline-preset';
  for (const preset of PRESETS) presetSelect.append(new Option(preset.name, preset.id));
  const presetHint = toolElement('small', PRESETS[0].description, 'tool-muted');
  presetField.append(toolElement('span', '프리셋'), presetSelect, presetHint);

  const goalField = toolElement('label', '', 'approval-rules-field');
  const goalInput = document.createElement('textarea');
  goalInput.id = 'pipeline-goal';
  goalInput.rows = 3;
  goalInput.placeholder = '예: 로그인 만료 시 토큰 자동 갱신 기능을 설계하고 구현·리뷰·테스트까지 진행해 줘';
  goalField.append(toolElement('span', '전체 목표'), goalInput);

  const stepsBox = toolElement('div', '', 'pipeline-steps-config');
  stepsBox.id = 'pipeline-steps-config';

  let stepDrafts = [];
  const renderStepDrafts = () => {
    const preset = PRESETS.find(item => item.id === presetSelect.value) ?? PRESETS[0];
    presetHint.textContent = preset.description;
    stepDrafts = preset.steps.map(step => ({ ...step }));
    stepsBox.replaceChildren(...stepDrafts.map((step, index) => {
      const row = toolElement('div', '', 'pipeline-config-row');
      const label = toolElement('span', `${index + 1}. ${step.title}`);
      const select = document.createElement('select');
      select.setAttribute('aria-label', `${step.title} 에이전트`);
      for (const provider of PROVIDERS) select.append(new Option(providerNames[provider], provider));
      select.value = step.provider;
      select.onchange = () => { step.provider = select.value; };
      row.append(label, select);
      return row;
    }));
  };
  presetSelect.onchange = renderStepDrafts;
  renderStepDrafts();

  const optionsRow = toolElement('div', '', 'pipeline-options-row');
  const retryLabel = toolElement('label', '');
  const retryInput = document.createElement('input');
  retryInput.id = 'pipeline-retries';
  retryInput.type = 'number';
  retryInput.min = '0';
  retryInput.max = '3';
  retryInput.value = '1';
  retryLabel.append(toolElement('span', '실패 재시도'), retryInput);
  const fallbackLabel = toolElement('label', '');
  const fallbackCheck = document.createElement('input');
  fallbackCheck.id = 'pipeline-fallback';
  fallbackCheck.type = 'checkbox';
  fallbackCheck.checked = true;
  fallbackLabel.append(fallbackCheck, toolElement('span', '실패 시 다른 에이전트로 자동 대체'));
  optionsRow.append(retryLabel, fallbackLabel);

  const feedback = toolElement('p', '', 'tool-error');
  feedback.hidden = true;
  const progressHost = toolElement('div', '', 'pipeline-progress');
  progressHost.id = 'pipeline-progress';
  progressHost.hidden = true;

  const stopBtn = button('중단', () => { abortFlag = true; stopBtn.disabled = true; });
  stopBtn.className = 'ghost';
  stopBtn.hidden = true;

  const startBtn = button('파이프라인 시작', async () => {
    const goal = goalInput.value.trim();
    if (!goal) {
      feedback.textContent = '전체 목표를 입력하세요.';
      feedback.hidden = false;
      return;
    }
    const targetCwd = cwd || await api.home();
    feedback.hidden = true;
    const run = createPipelineRun({
      presetId: presetSelect.value,
      goal,
      cwd: targetCwd,
      steps: stepDrafts,
      maxRetries: Number(retryInput.value) || 0,
      allowFallback: fallbackCheck.checked
    });
    startBtn.disabled = true;
    stopBtn.hidden = false;
    stopBtn.disabled = false;
    progressHost.hidden = false;
    renderProgress(progressHost, run);
    executePipeline(run, progressHost, stopBtn).catch(error => {
      feedback.textContent = ipcMessage(error);
      feedback.hidden = false;
      startBtn.disabled = false;
    });
  });
  startBtn.id = 'pipeline-start';
  startBtn.className = 'primary';

  const closeBtn = button('닫기', () => toolsDialog.close());
  closeBtn.className = 'ghost';
  const actions = toolElement('div', '', 'actions');
  actions.append(closeBtn, stopBtn, startBtn);

  content.append(presetField, goalField, stepsBox, optionsRow, feedback, progressHost, actions);
  goalInput.focus();
}

window.showPipelineDialog = showPipelineDialog;
window.hermitPipeline = {
  PRESETS,
  createPipelineRun,
  buildStepPrompt,
  advancePipeline,
  pipelineSummary,
  open: showPipelineDialog,
  get active() { return activeRun; }
};
