const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');

const {
  collectHandoffContext,
  parseClaudeJsonlText,
  parseCodexJsonlText,
  encodeClaudeProjectDir
} = require('../main/handoff-context.cjs');

async function loadQuotaWatch() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'quota-watch.mjs')).href);
}

test('detectQuotaLimit: Claude·Codex·Antigravity 한도 문구 및 초기화 시각 감지', async () => {
  const { detectQuotaLimit } = await loadQuotaWatch();

  const claude = detectQuotaLimit('claude', '\x1b[33m⚠ Usage limit reached · limit resets 9:20pm · clau.de/wrap-up\x1b[0m');
  assert.ok(claude);
  assert.equal(claude.provider, 'claude');
  assert.equal(claude.resetText, '9:20pm');

  const codex = detectQuotaLimit('codex', "Error: You've hit your usage limit. Please try again later.");
  assert.ok(codex);
  assert.equal(codex.provider, 'codex');

  const agy = detectQuotaLimit('agy', 'RESOURCE_EXHAUSTED: Individual quota reached on model gemini-pro');
  assert.ok(agy);
  assert.equal(agy.provider, 'agy');

  assert.equal(detectQuotaLimit('claude', 'All tests passed successfully.'), null);
  assert.equal(detectQuotaLimit('shell', 'Usage limit reached'), null);
});

test('pickFallbackProvider: 잔여 한도가 남은 대체 에이전트를 우선 추천한다', async () => {
  const { pickFallbackProvider } = await loadQuotaWatch();

  const res1 = pickFallbackProvider('claude', {
    fallbackOrder: ['claude', 'codex', 'agy'],
    usageData: {
      codex: { session: { usedPercent: 100 } },
      agy: { session: { usedPercent: 20 } }
    }
  });
  assert.equal(res1.recommended, 'agy');
  assert.equal(res1.hasAvailable, true);
  assert.equal(res1.candidates[0].id, 'agy');
  assert.equal(res1.candidates[1].id, 'codex');
  assert.equal(res1.candidates[1].exhausted, true);

  const res2 = pickFallbackProvider('claude', {
    fallbackOrder: ['claude', 'codex', 'agy'],
    usageData: { codex: { session: { usedPercent: 100 } } },
    agyExhausted: { at: Date.now() }
  });
  assert.equal(res2.hasAvailable, false);
});

test('normalizePrefs: 지연 시간 범위와 우선순위 중복을 정규화한다', async () => {
  const { normalizePrefs } = await loadQuotaWatch();
  assert.deepEqual(normalizePrefs({ autoSwitch: true, delaySec: 1, fallbackOrder: ['codex'] }), {
    autoSwitch: true,
    delaySec: 3,
    fallbackOrder: ['codex', 'claude', 'agy']
  });
  assert.deepEqual(normalizePrefs({ delaySec: 999, fallbackOrder: ['invalid', 'agy', 'agy'] }), {
    autoSwitch: false,
    delaySec: 60,
    fallbackOrder: ['agy', 'claude', 'codex']
  });
});

test('formatHandoffPrompt: 한도 사유·세션 요약·Git·대기열을 구조화한다', async () => {
  const { formatHandoffPrompt } = await loadQuotaWatch();
  const text = formatHandoffPrompt({
    taskName: 'csforge',
    fromProvider: 'claude',
    cwd: 'C:\\repo\\csforge',
    reason: 'quota',
    resetText: '9:20pm',
    context: {
      initialGoal: 'T11~T20 화면 개편 및 테스트 수정',
      recentUserMessages: ['T17부터 이어서 진행해줘'],
      lastAssistantSummary: '남은 일:\n- T17 결과·자기채점\n- T18 오답 노트',
      git: { branch: 'refactor-2026-12', commits: ['abc1234 T15 문제 설정'], statusFiles: ['M src/app.ts'], shortstat: '1 file changed, 10 insertions(+)' }
    },
    queuedPrompts: ['테스트 실행 후 PR 초안 작성']
  });
  assert.match(text, /Claude.*사용량 한도/);
  assert.match(text, /9:20pm/);
  assert.match(text, /## 초기 목표/);
  assert.match(text, /## 이전 에이전트 진행 요약 및 남은 일/);
  assert.match(text, /T17 결과·자기채점/);
  assert.match(text, /## 대기 중이던 후속 요청/);
  assert.match(text, /테스트 실행 후 PR 초안 작성/);
});

test('parseClaudeJsonlText: 메타·명령 잡음을 제외하고 목표·요약·수정 파일을 추출한다', () => {
  const lines = [
    JSON.stringify({ type: 'user', isMeta: true, message: { content: 'meta' } }),
    JSON.stringify({ type: 'user', message: { content: '<command-name>/compact</command-name>' } }),
    JSON.stringify({ type: 'user', message: { content: '로그인 오류를 고쳐주세요' } }),
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', name: 'Edit', input: { file_path: 'src/auth.js' } },
          { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
          { type: 'text', text: '원인을 수정했습니다. 남은 일: 통합 테스트 추가.' }
        ]
      }
    })
  ].join('\n');

  const parsed = parseClaudeJsonlText(lines, lines, false);
  assert.equal(parsed.initialGoal, '로그인 오류를 고쳐주세요');
  assert.match(parsed.lastAssistantSummary, /통합 테스트 추가/);
  assert.deepEqual(parsed.editedFiles, ['src/auth.js']);
  assert.deepEqual(parsed.recentCommands, ['npm test']);
});

test('parseCodexJsonlText: Codex event_msg 기록을 파싱한다', () => {
  const lines = [
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'API 리팩터링' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: '엔드포인트 분리 완료, 테스트만 남음.' } })
  ].join('\n');
  const parsed = parseCodexJsonlText(lines, lines, false);
  assert.equal(parsed.initialGoal, 'API 리팩터링');
  assert.match(parsed.lastAssistantSummary, /테스트만 남음/);
});

test('collectHandoffContext: 임시 Claude JSONL과 Git 저장소에서 맥락을 수집한다', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hermit-handoff-'));
  const repoDir = path.join(tmp, 'repo');
  const claudeDir = path.join(tmp, '.claude');
  await fs.mkdir(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir, windowsHide: true });
  await fs.writeFile(path.join(repoDir, 'a.txt'), 'v1\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, windowsHide: true });
  await fs.writeFile(path.join(repoDir, 'a.txt'), 'v2\n', 'utf8');

  const sessionId = '11111111-2222-4333-8444-555555555555';
  const encoded = encodeClaudeProjectDir(repoDir);
  const projectDir = path.join(claudeDir, 'projects', encoded);
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDir, sessionId + '.jsonl'),
    [
      JSON.stringify({ type: 'user', message: { content: 'a.txt를 v2로 업데이트' } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'a.txt 수정 완료. 남은 일: 문서 갱신' }] } })
    ].join('\n') + '\n',
    'utf8'
  );

  try {
    const ctx = await collectHandoffContext({
      cwd: repoDir,
      provider: 'claude',
      sessionId,
      claudeConfigDir: claudeDir
    });
    assert.equal(ctx.source, 'claude-jsonl');
    assert.equal(ctx.initialGoal, 'a.txt를 v2로 업데이트');
    assert.match(ctx.lastAssistantSummary, /문서 갱신/);
    assert.equal(ctx.git?.branch, 'main');
    assert.ok(ctx.git?.statusFiles.some(line => line.includes('a.txt')));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('코드·정규식·테스트 출력에 포함된 한도 키워드는 오탐하지 않는다', async () => {
  const { detectQuotaLimit } = await loadQuotaWatch();
  const { detectAgyQuotaExhausted } = await import(
    pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'agent-usage.mjs')).href
  );

  const codeSnippet = [
    "const AGY_QUOTA_PATTERN = /(?:Individual quota reached|RESOURCE_EXHAUSTED|quota exceeded)/i;",
    "const hit = detectQuotaLimit('agy', 'RESOURCE_EXHAUSTED: Individual quota reached');",
    "assert.ok(detectAgyQuotaExhausted('RESOURCE_EXHAUSTED'));"
  ].join('\n');

  assert.equal(detectQuotaLimit('agy', codeSnippet), null);
  assert.equal(detectAgyQuotaExhausted(codeSnippet), null);
  assert.ok(detectAgyQuotaExhausted('Error: RESOURCE_EXHAUSTED on model gemini-4-pro'));
});

test('orchestrator: 승인 게이트, 자동 진행, 실패·한도 폴백 상태 전이를 검증한다', async () => {
  const {
    createPipelineRun,
    buildPipelineStepPrompt,
    advancePipelineStep,
    pipelineProgress
  } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'orchestrator.mjs')).href);

  // 1) 승인 게이트 모드(기본): 완료 시 gate 반환
  const run = createPipelineRun({
    presetId: 'implement-review',
    goal: '결제 API 리팩터링',
    cwd: 'C:\\repo\\app',
    autoAdvance: false,
    allowFallback: true,
    fallbackOrder: ['claude', 'codex', 'agy']
  });
  assert.equal(run.steps.length, 2);
  const p0 = buildPipelineStepPrompt(run, 0);
  assert.match(p0, /단계 1\/2: 구현/);
  assert.match(p0, /결제 API 리팩터링/);

  const step1Done = advancePipelineStep(run, { ok: true, summary: '결제 서비스 분리 완료' });
  assert.equal(step1Done.action, 'gate');
  assert.equal(step1Done.stepIndex, 1);
  assert.equal(run.status, 'awaiting_gate');

  const p1 = buildPipelineStepPrompt(run, 1, {
    lastAssistantSummary: '결제 서비스 분리 완료',
    git: { branch: 'feat/pay', commits: ['1234567 refactor pay'], statusFiles: ['M src/pay.js'], shortstat: '1 file changed' }
  });
  assert.match(p1, /단계 2\/2: 리뷰·보완/);
  assert.match(p1, /결제 서비스 분리 완료/);
  assert.match(p1, /feat\/pay/);

  // 2) 2단계(Codex) 한도 소진 시 agy로 폴백
  run.status = 'running';
  const fb = advancePipelineStep(run, {
    ok: false,
    error: 'codex 한도 소진',
    usageData: { claude: { session: { usedPercent: 100 } }, agy: { session: { usedPercent: 25 } } }
  });
  assert.equal(fb.action, 'fallback');
  assert.equal(fb.provider, 'agy');
  assert.equal(run.steps[1].provider, 'agy');

  // 3) 폴백 성공 시 완료
  const finished = advancePipelineStep(run, { ok: true, summary: '리뷰 완료' });
  assert.equal(finished.action, 'done');
  assert.deepEqual(pipelineProgress(run).done, 2);
  assert.equal(run.status, 'completed');
});

