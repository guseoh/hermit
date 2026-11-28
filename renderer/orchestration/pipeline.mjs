// 멀티 에이전트 오케스트레이션 파이프라인 순수 상태 머신.
// 설계 → 구현 → 리뷰 → 검증 다단계 실행, 실패 시 재시도, 다른 에이전트 폴백을 관리한다.
// DOM에 의존하지 않아 Node 단위 테스트에서 직접 검증한다.

export const PROVIDERS = ['codex', 'claude', 'agy'];

export const PRESETS = [
  {
    id: 'design-implement-review-verify',
    name: '설계 → 구현 → 리뷰 → 검증',
    description: '설계를 먼저 세우고 구현·리뷰·최종 검증까지 자동으로 이어갑니다.',
    steps: [
      { id: 'design', title: '설계', provider: 'claude', instruction: '코드를 수정하지 말고 목표를 달성하기 위한 변경 계획, 수정 파일 목록, 주의할 엣지 케이스를 간결하게 설계하세요.' },
      { id: 'implement', title: '구현', provider: 'codex', instruction: '앞선 설계를 바탕으로 코드를 구현하고 필요한 단위 테스트를 추가하세요.' },
      { id: 'review', title: '리뷰', provider: 'claude', instruction: '현재 변경 사항과 테스트를 검토해 버그·보안 문제·누락을 찾고, 문제가 있으면 직접 수정하세요.' },
      { id: 'verify', title: '검증', provider: 'codex', instruction: '관련 테스트와 빌드를 실행해 모든 검증이 통과하는지 확인하고 최종 결과를 요약하세요.' }
    ]
  },
  {
    id: 'implement-review',
    name: '구현 → 리뷰',
    description: '한 에이전트가 구현하고 다른 에이전트가 검토·보완합니다.',
    steps: [
      { id: 'implement', title: '구현', provider: 'codex', instruction: '요청된 기능을 구현하고 테스트를 작성하세요.' },
      { id: 'review', title: '리뷰·보완', provider: 'claude', instruction: '구현된 변경 사항을 검토해 결함이나 테스트 누락을 수정하고 결과를 보고하세요.' }
    ]
  },
  {
    id: 'three-agent-review',
    name: '3자 협업 (Antigravity 설계 → Codex 구현 → Claude 리뷰)',
    description: '세 에이전트의 강점을 단계별로 조합합니다.',
    steps: [
      { id: 'design', title: '설계', provider: 'agy', instruction: '코드를 고치기 전에 아키텍처와 단계별 구현 계획을 작성하세요.' },
      { id: 'implement', title: '구현', provider: 'codex', instruction: '설계에 따라 코드를 구현하고 테스트를 실행하세요.' },
      { id: 'review', title: '리뷰', provider: 'claude', instruction: '변경된 코드의 품질·보안·회귀 가능성을 리뷰하고 필요 시 수정하세요.' }
    ]
  }
];

export function nextFallbackProvider(currentProvider, triedProviders = [], fallbackOrder = PROVIDERS) {
  const tried = new Set([...triedProviders, currentProvider]);
  return fallbackOrder.find(p => PROVIDERS.includes(p) && !tried.has(p)) ?? null;
}

export function createPipelineRun({
  presetId = PRESETS[0].id,
  goal = '',
  cwd = '',
  steps,
  maxRetries = 1,
  allowFallback = true,
  fallbackOrder = PROVIDERS
} = {}) {
  const preset = PRESETS.find(item => item.id === presetId) ?? PRESETS[0];
  const sourceSteps = Array.isArray(steps) && steps.length ? steps : preset.steps;
  return {
    id: 'pipe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    presetId: preset.id,
    presetName: preset.name,
    goal: String(goal ?? '').trim(),
    cwd: String(cwd ?? ''),
    maxRetries: Math.max(0, Math.min(3, Number(maxRetries) || 0)),
    allowFallback: allowFallback !== false,
    fallbackOrder: fallbackOrder.filter(p => PROVIDERS.includes(p)),
    status: 'pending', // pending | running | completed | failed | aborted
    currentIndex: 0,
    steps: sourceSteps.map((step, index) => ({
      id: step.id || 'step-' + (index + 1),
      title: String(step.title || ('단계 ' + (index + 1))),
      provider: PROVIDERS.includes(step.provider) ? step.provider : 'codex',
      instruction: String(step.instruction ?? ''),
      status: 'pending', // pending | running | completed | failed | skipped
      retries: 0,
      triedProviders: [],
      output: '',
      error: ''
    }))
  };
}

export function buildStepPrompt(run, stepIndex, previousOutput = '') {
  const step = run.steps[stepIndex];
  if (!step) return '';
  const parts = [
    `[파이프라인 단계 ${stepIndex + 1}/${run.steps.length}: ${step.title}]`,
    `전체 목표:\n${run.goal}`,
    step.instruction && `이번 단계 지시:\n${step.instruction}`
  ];
  if (previousOutput && previousOutput.trim()) {
    parts.push(`이전 단계 결과 요약:\n${previousOutput.trim().slice(0, 6000)}`);
  }
  return parts.filter(Boolean).join('\n\n');
}

// outcome: { ok: boolean, output?: string, error?: string }
// 반환: { action: 'next' | 'retry' | 'fallback' | 'done' | 'failed', stepIndex, provider? }
export function advancePipeline(run, outcome) {
  if (!run || ['completed', 'failed', 'aborted'].includes(run.status)) {
    return { action: run?.status === 'completed' ? 'done' : 'failed', stepIndex: run?.currentIndex ?? 0 };
  }
  const step = run.steps[run.currentIndex];
  if (!step) {
    run.status = 'completed';
    return { action: 'done', stepIndex: run.currentIndex };
  }
  if (!step.triedProviders.includes(step.provider)) step.triedProviders.push(step.provider);

  if (outcome?.ok) {
    step.status = 'completed';
    step.output = String(outcome.output ?? '');
    step.error = '';
    if (run.currentIndex + 1 >= run.steps.length) {
      run.status = 'completed';
      return { action: 'done', stepIndex: run.currentIndex };
    }
    run.currentIndex += 1;
    run.status = 'running';
    return { action: 'next', stepIndex: run.currentIndex, provider: run.steps[run.currentIndex].provider };
  }

  step.error = String(outcome?.error ?? '단계 실행에 실패했습니다.');
  if (step.retries < run.maxRetries) {
    step.retries += 1;
    step.status = 'running';
    run.status = 'running';
    return { action: 'retry', stepIndex: run.currentIndex, provider: step.provider, attempt: step.retries + 1 };
  }

  if (run.allowFallback) {
    const nextProvider = nextFallbackProvider(step.provider, step.triedProviders, run.fallbackOrder);
    if (nextProvider) {
      step.provider = nextProvider;
      step.retries = 0;
      step.status = 'running';
      run.status = 'running';
      return { action: 'fallback', stepIndex: run.currentIndex, provider: nextProvider };
    }
  }

  step.status = 'failed';
  run.status = 'failed';
  return { action: 'failed', stepIndex: run.currentIndex, error: step.error };
}

export function pipelineSummary(run) {
  const total = run?.steps?.length ?? 0;
  const done = (run?.steps ?? []).filter(step => step.status === 'completed').length;
  const current = run?.steps?.[run.currentIndex] ?? null;
  return { done, total, current, status: run?.status ?? 'pending' };
}
