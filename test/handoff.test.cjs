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
    fallbackOrder: ['codex', 'claude', 'agy'],
    targets: {}
  });
  assert.deepEqual(normalizePrefs({ delaySec: 999, fallbackOrder: ['invalid', 'agy', 'agy'] }), {
    autoSwitch: false,
    delaySec: 60,
    fallbackOrder: ['agy', 'claude', 'codex'],
    targets: {}
  });
});

test('formatHandoffPrompt: 한도 사유·세션 요약·Git·대기열을 v2 형식으로 구조화한다', async () => {
  const { formatHandoffPrompt } = await loadQuotaWatch();
  const text = formatHandoffPrompt({
    taskName: 'csforge',
    fromProvider: 'claude',
    toProvider: 'codex',
    cwd: 'C:\\repo\\csforge',
    reason: 'quota',
    resetText: '9:20pm',
    context: {
      initialGoal: 'T11~T20 화면 개편 및 테스트 수정',
      recentUserMessages: ['T17부터 이어서 진행해줘'],
      lastAssistantSummary: 'T16까지 반영했습니다.\n남은 일:\n- T17 결과·자기채점\n- T18 오답 노트',
      git: { branch: 'refactor-2026-12', commits: ['abc1234 T15 문제 설정'], statusFiles: ['M src/app.ts'], shortstat: '1 file changed, 10 insertions(+)' }
    },
    queuedPrompts: ['테스트 실행 후 PR 초안 작성']
  });
  assert.match(text, /\[Hermit 인계\] csforge · Claude → Codex/);
  assert.match(text, /Claude 사용량 한도/);
  assert.match(text, /9:20pm/);
  assert.match(text, /## 목표/);
  assert.match(text, /## 지금까지 한 일\nT16까지 반영했습니다/);
  assert.match(text, /## 남은 일\n- \[ \] T17 결과·자기채점/, '요약의 "남은 일:" 칸을 체크리스트로 옮긴다');
  assert.match(formatHandoffPrompt({ context: { lastAssistantSummary: '절반 했다' } }), /## 지금까지 한 일\n절반 했다/);
  assert.doesNotMatch(text, /## 끝낼 때/, '수동·한도 전환 인계에는 끝낼 때 요청을 붙이지 않는다(T-D12)');
  assert.match(text, /T17 결과·자기채점/);
  assert.match(text, /### 대기열/);
  assert.match(text, /후속 요청 1건/);
  assert.doesNotMatch(text, /테스트 실행 후 PR 초안 작성/);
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


test('이어받기 맥락 고르기: 없는 항목은 이유와 함께 끄고, 고르지 않은 항목은 내용에서 빠진다', async () => {
  const { handoffItems, selectHandoffInputs, formatHandoffPrompt } = await loadQuotaWatch();
  const inputs = {
    taskName: '세션 정리', fromProvider: 'claude', cwd: 'C:/csforge',
    context: { source: 'claude-jsonl', initialGoal: '세션 만료 처리', recentUserMessages: ['테스트도 고쳐 줘'], lastAssistantSummary: '절반 완료', editedFiles: [],
      git: { branch: 'fix/session', commits: ['abc 세션'], statusFiles: [] } },
    gitSnapshot: { root: 'C:/csforge', branch: 'fix/session', files: [{ name: 'src/session.js' }] },
    verification: { profile: 'npm test', result: '실패' },
    notes: [{ name: '설계 메모', text: '토큰 갱신은 서버에서' }],
    recentTerminal: '', queuedPrompts: [], planner: ''
  };
  const items = Object.fromEntries(handoffItems(inputs).map(item => [item.id, item]));
  assert.equal(items.goal.available, true);
  assert.equal(items.notes.detail, '1개');
  assert.equal(items.git.detail, '파일 1개 · 커밋 1개');
  assert.deepEqual([items.terminal.available, items.terminal.reason], [false, '열린 터미널의 출력이 없습니다']);
  assert.deepEqual([items.queue.available, items.planner.available], [false, false]);
  assert.equal(handoffItems({ notes: [], notesError: '연결한 노트를 읽지 못했습니다' }).find(item => item.id === 'notes').reason, '연결한 노트를 읽지 못했습니다');

  const all = formatHandoffPrompt(selectHandoffInputs(inputs));
  assert.match(all, /### 노트 · 설계 메모\n토큰 갱신은 서버에서/);
  assert.match(all, /## 바꾼 파일 \(기준: 폴더 전체\)[\s\S]*?- src\/session\.js/);
  const some = formatHandoffPrompt(selectHandoffInputs(inputs, new Set(['goal', 'verification'])));
  assert.match(some, /## 목표\n세션 만료 처리/);
  assert.match(some, /## 검증\nnpm test · 실패/);
  assert.match(some, /브랜치 fix\/session/, '브랜치는 기본 정보로 남는다');
  assert.doesNotMatch(some, /설계 메모|src\/session\.js|최근 커밋|테스트도 고쳐 줘|절반 완료/);
});

test('A2: /usage 직후 기본 인계에서 터미널 원문을 기본 끄고 사용량 표를 빼며, "/usage 기능 고쳐줘"는 보존한다', async () => {
  const { handoffItems, defaultSelectedHandoffItems, selectHandoffInputs, formatHandoffPrompt } = await loadQuotaWatch();
  const usageScreen = [
    '❯ /usage',
    'Current session',
    '████████ 72% used',
    'Resets 5:00pm',
    'Current week (all models)',
    '30% used',
    'Esc to cancel',
    '❯ '
  ].join('\n');

  // 1) lastAssistantSummary가 있으면 원문은 기본으로 꺼진다.
  const withSummary = {
    taskName: '팝오버 수정',
    fromProvider: 'claude',
    cwd: 'C:/repo',
    context: {
      source: 'claude-jsonl',
      initialGoal: '/usage 기능 고쳐줘',
      recentUserMessages: ['/usage', '스크롤도 되게 해줘'],
      lastAssistantSummary: '팝오버 스크롤을 구현했습니다.'
    },
    recentTerminal: '빌드 로그\n' + usageScreen
  };
  const items1 = Object.fromEntries(handoffItems(withSummary).map(i => [i.id, i]));
  assert.equal(items1.terminal.available, true);
  assert.equal(items1.terminal.defaultChecked, false, 'lastSummary가 있으면 최근 출력은 기본 끔');
  const prompt1 = formatHandoffPrompt(selectHandoffInputs(withSummary, defaultSelectedHandoffItems(withSummary)));
  assert.match(prompt1, /\/usage 기능 고쳐줘/, '사용자 지시는 보존한다');
  assert.doesNotMatch(prompt1, /Current session|72% used|이전 에이전트 터미널 최근 출력/);
  assert.doesNotMatch(prompt1, /\n1\. \/usage\b/, '단독 관리 명령은 최근 사용자 지시에서 제외');

  // 2) 관리 화면 블록만 있는 터미널은 요약이 없어도 비어 있는 것으로 처리한다.
  const onlyUsage = {
    taskName: '팝오버 수정',
    fromProvider: 'claude',
    cwd: 'C:/repo',
    context: { source: 'none', initialGoal: '/usage 기능 고쳐줘', recentUserMessages: [], lastAssistantSummary: '' },
    recentTerminal: usageScreen
  };
  const items2 = Object.fromEntries(handoffItems(onlyUsage).map(i => [i.id, i]));
  assert.equal(items2.terminal.available, false);
  assert.equal(items2.terminal.defaultChecked, false);
  const prompt2 = formatHandoffPrompt(selectHandoffInputs(onlyUsage, defaultSelectedHandoffItems(onlyUsage)));
  assert.doesNotMatch(prompt2, /Current session|72% used/);
  assert.match(prompt2, /\/usage 기능 고쳐줘/);

  // 3) 대화 기록 파서(Claude·Codex): 단독 /usage 턴과 그 응답만 빼고 "/usage 기능 고쳐줘"는 보존한다.
  const claudeLog = [
    JSON.stringify({ type: 'user', message: { content: '/usage 기능 고쳐줘' } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '팝오버를 고쳤습니다.' }] } }),
    JSON.stringify({ type: 'user', message: { content: '/usage' } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Current session 72% used' }] } })
  ].join('\n');
  const parsedClaude = parseClaudeJsonlText(claudeLog, claudeLog, false);
  assert.equal(parsedClaude.initialGoal, '/usage 기능 고쳐줘');
  assert.deepEqual(parsedClaude.recentUserMessages, []);
  assert.equal(parsedClaude.lastAssistantSummary, '팝오버를 고쳤습니다.');

  const codexLog = [
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: '/usage 기능 고쳐줘' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: '수정 완료했습니다.' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: '/status' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: '5h limit: 70% left' } })
  ].join('\n');
  const parsedCodex = parseCodexJsonlText(codexLog, codexLog, false);
  assert.equal(parsedCodex.initialGoal, '/usage 기능 고쳐줘');
  assert.equal(parsedCodex.lastAssistantSummary, '수정 완료했습니다.');
});

test('C3: "인계에 이 블록만"은 고른 명령 블록을 기본으로 켜고 그 블록 이름으로 싣는다', async () => {
  const { handoffItems, defaultSelectedHandoffItems, selectHandoffInputs, formatHandoffPrompt } = await loadQuotaWatch();
  const inputs = {
    taskName: '빌드 고치기',
    fromProvider: 'claude',
    cwd: 'C:/repo',
    context: { source: 'claude-jsonl', initialGoal: '빌드 고쳐줘', recentUserMessages: ['빌드 고쳐줘'], lastAssistantSummary: '테스트를 고쳤습니다.' },
    recentTerminal: 'npm test\nFAIL src/a.test.js\n  expected 1, got 2',
    terminalExcerpt: true,
    terminalTitle: '명령 블록 · npm test'
  };
  const terminal = handoffItems(inputs).find(item => item.id === 'terminal');
  assert.equal(terminal.defaultChecked, true, '진행 요약이 있어도 고른 블록은 기본으로 켠다');
  assert.equal(terminal.source, '명령 블록 · npm test · 3줄');
  assert.equal(terminal.detail, '고른 블록만');
  const prompt = formatHandoffPrompt(selectHandoffInputs(inputs, defaultSelectedHandoffItems(inputs)));
  assert.match(prompt, /### 명령 블록 · npm test\nnpm test\nFAIL src\/a\.test\.js/);
  assert.doesNotMatch(prompt, /### 터미널 원문/);
  // 블록 없이 열면 예전처럼 '터미널 원문'이고 진행 요약이 있으면 기본 끔.
  const plain = { ...inputs, terminalExcerpt: undefined, terminalTitle: undefined };
  assert.equal(handoffItems(plain).find(item => item.id === 'terminal').defaultChecked, false);
});

test('quotaAdvice: 최근 값끼리 비교해 10%p 넘게 여유로울 때만 추천한다', async () => {
  const { quotaAdvice } = await loadQuotaWatch();
  const now = Date.now();
  const entry = (session, weekly, at = now) => ({ installed: true, updatedAt: at, session: { usedPercent: session }, weekly: { usedPercent: weekly } });
  const advice = data => quotaAdvice(data, null, now);
  assert.deepEqual(advice({ claude: entry(10, 80), codex: entry(40, 30) }), {
    rows: [{ id: 'claude', remaining: 20, fresh: true }, { id: 'codex', remaining: 60, fresh: true }], recommended: 'codex'
  }, '빠듯한 창을 기준으로 본다');
  assert.equal(advice({ claude: entry(40, 0), codex: entry(50, 0) }).recommended, null, '차이가 작으면 추천하지 않는다');
  assert.equal(advice({ claude: entry(90, 0), codex: entry(0, 0, now - 20 * 60000) }).recommended, null, '오래된 값으로는 추천하지 않는다');
  assert.equal(advice({ codex: entry(0, 0) }).recommended, null, '비교할 상대가 없다');
  assert.deepEqual(quotaAdvice(null, null, now), { rows: [], recommended: null });
  assert.equal(quotaAdvice({ agy: entry(0, 0), codex: entry(50, 0) }, { at: now }, now).recommended, 'codex', '소진된 agy는 0%');
});
