const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/agent-detector.mjs')).href);
}

test('parseOscProgress: OSC 9;4 상태 및 진행률 파싱', async () => {
  const { parseOscProgress } = await load();
  assert.equal(parseOscProgress('plain output'), null);
  assert.deepEqual(parseOscProgress('\x1b]9;4;1;65\x07'), { state: 'normal', percent: 65 });
  assert.deepEqual(parseOscProgress('\x1b]9;4;3\x1b\\'), { state: 'indeterminate', percent: null });
  assert.deepEqual(parseOscProgress('\x1b]9;4;2;100\x07'), { state: 'error', percent: 100 });
  assert.deepEqual(parseOscProgress('\x1b]9;4;0\x07'), { state: 'none', percent: null });
});

test('detectScreenState: 권한 대기 > 실패 > 작업 중 우선순위 감지 및 ANSI 제거', async () => {
  const { detectScreenState } = await load();

  const waitHit = detectScreenState([
    '⠋ Working...',
    '\x1b[33mDo you want to proceed with npm test? (y/n)\x1b[0m'
  ], { agent: 'agy' });
  assert.equal(waitHit.state, 'waiting');
  assert.match(waitHit.summary, /Do you want to proceed/);

  const workHit = detectScreenState(['⠸ Analyzing codebase...'], { agent: 'agy' });
  assert.equal(workHit.state, 'working');

  const failHit = detectScreenState(['Error: Individual quota reached on model'], { agent: 'agy' });
  assert.equal(failHit.state, 'failed');

  const idleHit = detectScreenState(['Ready. Type a message.'], { agent: 'agy' });
  assert.equal(idleHit.state, null);
});

test('detectAgyScreenModel & detectModelSwitchOutput: agy 시작 배너·하단 줄(마지막 12줄 제한)과 Claude /model 결과를 읽는다', async () => {
  const { detectAgyScreenModel, detectModelSwitchOutput } = await load();

  // 하단 줄: 마지막 12줄 안에 있으면 읽는다(오른쪽 메타·단축키가 붙어도 인식).
  const bottom = detectAgyScreenModel([
    'some log line',
    'Planning · Gemini 4 Neon · High'
  ]);
  assert.deepEqual(bottom, { model: 'Gemini 4 Neon', effort: 'high', source: 'screen', from: 'bottom' });

  const bottomXhigh = detectAgyScreenModel([
    'auto · Gemini Neon · xhigh   12%'
  ]);
  assert.deepEqual(bottomXhigh, { model: 'Gemini Neon', effort: 'xhigh', source: 'screen', from: 'bottom' });

  const bottomSep = detectAgyScreenModel([
    'auto · Gemini Neon · xhigh · /help'
  ]);
  assert.deepEqual(bottomSep, { model: 'Gemini Neon', effort: 'xhigh', source: 'screen', from: 'bottom' });

  // 마지막 12줄 바깥에 있는 하단 줄 패턴은 무시한다(영역 제한).
  const outOfRange = [
    'Planning · Gemini 4 Neon · High',
    ...Array.from({ length: 12 }, (_, i) => `normal output line ${i + 1}`)
  ];
  assert.equal(detectAgyScreenModel(outOfRange), null);

  // 시작 배너: bannerLines에서 읽는다.
  const banner = detectAgyScreenModel(
    Array.from({ length: 15 }, (_, i) => `output ${i}`),
    { bannerLines: ['Antigravity CLI v1.2', 'Gemini 4 Neon (High)', 'Ready'] }
  );
  assert.deepEqual(banner, { model: 'Gemini 4 Neon', effort: 'high', source: 'screen', from: 'banner' });

  // Claude /model 결과 파싱
  assert.equal(detectModelSwitchOutput('\x1b[32mSet model to Opus 5.5 (claude-opus-5-5)\x1b[0m'), 'Opus 5.5');
  assert.equal(detectModelSwitchOutput('Set model to claude-opus-5-5.'), 'claude-opus-5-5');
  assert.equal(detectModelSwitchOutput('Set model to `Sonnet 5.5` and saved as your default for new sessions'), 'Sonnet 5.5', 'B1: 백틱과 and saved 꼬리');
  assert.equal(detectModelSwitchOutput('Set model to `claude-opus-5-5`'), 'claude-opus-5-5');
  assert.equal(detectModelSwitchOutput('Set model to Opus 5.5…'), 'Opus 5.5');
  assert.equal(detectModelSwitchOutput('Set model to …'), null);
  assert.equal(detectModelSwitchOutput('normal output'), null);
});

test('B9: 대기 3종(approval·question·waiting), 마지막 12줄 제한, 인용된 승인 문구 무시, TUI 안내 문구 무시', async () => {
  const { detectScreenState } = await load();

  // 1) Claude 권한 대화상자 → approval
  const claudeApproval = detectScreenState([
    'Bash(npm test)',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. Yes, and don\'t ask again',
    '  3. No',
    'esc to cancel'
  ], { agent: 'claude' });
  assert.equal(claudeApproval.state, 'waiting');
  assert.equal(claudeApproval.waitKind, 'approval');
  assert.match(claudeApproval.summary, /Do you want to proceed/);

  // 2) Claude 선택형 질문 UI → question
  const claudeQuestion = detectScreenState([
    'Which database driver should we use?',
    '❯ 1. better-sqlite3',
    '  2. sql.js',
    'Enter to select · ↑↓ to navigate · esc to cancel'
  ], { agent: 'claude' });
  assert.equal(claudeQuestion.state, 'waiting');
  assert.equal(claudeQuestion.waitKind, 'question');
  assert.match(claudeQuestion.summary, /Which database driver/);

  // 3) Codex와 agy는 실측 전까지 'waiting'(확인 필요)으로만 표시(T-D5)
  const codexWait = detectScreenState(['Do you want to proceed? (y/n)'], { agent: 'codex' });
  assert.equal(codexWait.state, 'waiting');
  assert.equal(codexWait.waitKind, 'waiting');
  const agyWait = detectScreenState(['Do you want to proceed? (y/n)'], { agent: 'agy' });
  assert.equal(agyWait.state, 'waiting');
  assert.equal(agyWait.waitKind, 'waiting');

  // 4) 인용된 승인 문구·코드·diff는 승인 상태로 판정하지 않는다
  const quoted = detectScreenState([
    '> Do you want to proceed?',
    'const prompt = "Do you want to proceed?";',
    '+ Allow once',
    '// Approve this change?',
    'assert.match(text, /Do you want to proceed/);',
    'Ready.'
  ], { agent: 'claude' });
  assert.equal(quoted.state, null);
  assert.equal(quoted.waitKind, null);

  // 5) 마지막 12줄 영역 제한: 12줄 밖의 오래된 승인 문구는 무시한다
  const oldApproval = [
    'Do you want to proceed?',
    ...Array.from({ length: 12 }, (_, i) => `completed step ${i + 1}`)
  ];
  assert.equal(detectScreenState(oldApproval, { agent: 'claude' }).state, null);

  // 6) TUI 하단 안내 문구만 있으면 유휴
  const onlyHints = detectScreenState([
    'esc to cancel',
    '? for shortcuts',
    'auto mode on (shift+tab to cycle)',
    'ctrl+o to expand'
  ], { agent: 'claude' });
  assert.equal(onlyHints.state, null);
});

test('B9 createIdleHysteresis: 100ms 간격 3회 확인(상한 700ms), 종료 시 즉시 해제, waitingSince 기록', async () => {
  const { createIdleHysteresis } = await load();
  const h = createIdleHysteresis({ intervalMs: 100, confirmCount: 3, maxWaitMs: 700 });

  // 작업 중 진입 → 즉시 반영
  let r = h.update({ state: 'working', waitKind: null, summary: 'Thinking...' }, { now: 1000 });
  assert.equal(r.committed.state, 'working');
  assert.equal(r.changed, true);

  // 유휴 1회·2회: 아직 working 유지
  r = h.update({ state: null, waitKind: null, summary: '' }, { now: 1100 });
  assert.equal(r.committed.state, 'working');
  assert.equal(r.needsRecheckInMs, 100);
  r = h.update({ state: null, waitKind: null, summary: '' }, { now: 1200 });
  assert.equal(r.committed.state, 'working');
  assert.equal(r.needsRecheckInMs, 100);

  // 중간에 다시 working이면 보류 취소
  r = h.update({ state: 'working', waitKind: null, summary: 'Thinking...' }, { now: 1250 });
  assert.equal(r.committed.state, 'working');
  assert.equal(r.needsRecheckInMs, 0);

  // 유휴 3회 연속(100ms 간격) → 유휴 확정
  h.update({ state: null, waitKind: null, summary: '' }, { now: 1300 });
  h.update({ state: null, waitKind: null, summary: '' }, { now: 1400 });
  r = h.update({ state: null, waitKind: null, summary: '' }, { now: 1500 });
  assert.equal(r.committed.state, null);
  assert.equal(r.changed, true);

  // 대기 진입 시 waitingSince 기록·유지, 상한 700ms 도달 시 2회째라도 유휴 확정
  r = h.update({ state: 'waiting', waitKind: 'approval', summary: 'Do you want to proceed?' }, { now: 2000 });
  assert.equal(r.committed.waitingSince, 2000);
  r = h.update({ state: 'waiting', waitKind: 'approval', summary: 'Do you want to proceed?' }, { now: 2500 });
  assert.equal(r.committed.waitingSince, 2000, '대기 유지 중 waitingSince 보존');
  h.update({ state: null, waitKind: null, summary: '' }, { now: 3000 });
  r = h.update({ state: null, waitKind: null, summary: '' }, { now: 3700 });
  assert.equal(r.committed.state, null, '700ms 상한 도달 시 유휴 확정');

  // 프로세스 종료 시 히스테리시스 없이 즉시 해제
  h.update({ state: 'working', waitKind: null, summary: 'Running...' }, { now: 4000 });
  r = h.update({ state: null, waitKind: null, summary: '' }, { now: 4010, exited: true });
  assert.equal(r.committed.state, null);
  assert.equal(r.changed, true);
});

test('B9: 좁은 패인에서 접힌 승인 질문을 한 줄로 합쳐 승인 대기로 판정한다', async () => {
  const { joinWrappedRows, detectScreenState } = await load();
  // 폭 34칸 패인: "Do you want to proceed with deleting temp files?"가 두 행으로 접힌다(경계의 공백 유지).
  const rows = [
    { text: 'Do you want to proceed with dele', wrapped: false },
    { text: 'ting temp files?                  ', wrapped: true },
    { text: '1. Yes', wrapped: false },
    { text: '2. No', wrapped: false }
  ];
  const lines = joinWrappedRows(rows);
  assert.deepEqual(lines, ['Do you want to proceed with deleting temp files?', '1. Yes', '2. No']);
  assert.equal(detectScreenState(lines, { agent: 'claude' }).waitKind, 'approval');
  // 행마다 따로 보면 승인 문구를 놓친다(합치기 전 동작).
  const split = joinWrappedRows([
    { text: 'Do you want to ', wrapped: false },
    { text: 'proceed?', wrapped: false }
  ]);
  assert.notEqual(detectScreenState(split, { agent: 'claude' }).waitKind, 'approval');
  // 행 경계가 공백이면 공백을 지킨다.
  assert.deepEqual(joinWrappedRows([{ text: 'want to ', wrapped: false }, { text: 'proceed', wrapped: true }]), ['want to proceed']);
  assert.deepEqual(joinWrappedRows([{ text: 'x', wrapped: true }]), ['x'], '첫 행이 이어진 행이어도 버리지 않는다');
});

test('B11: Claude·Codex의 폴더 신뢰 질문은 선택형 입력 대기다(실측 화면)', async () => {
  const { detectScreenState } = await load();
  const claude = [
    ' Accessing workspace:', ' C:\\scratch\\agent-play', '',
    ' Quick safety check: Is this a project you created or one you trust?', '',
    ' Trust this folder?', ' ❯ 1. No, exit', '   2. Yes, I trust this folder', '',
    ' Enter to confirm · Esc to cancel'
  ];
  assert.deepEqual(detectScreenState(claude, { agent: 'claude' }), { state: 'waiting', waitKind: 'question', summary: '폴더 신뢰 확인' });
  const codex = [
    '  Folder access', '  C:\\scratch\\agent-play', '',
    '  Trust this folder? Codex can read, edit, and run files here, subject to your permission settings.', '',
    '› 1. Trust and continue', '  2. Back to Agent Command Center', '', '  enter continue · esc back · ctrl+c quit'
  ];
  assert.deepEqual(detectScreenState(codex, { agent: 'codex' }), { state: 'waiting', waitKind: 'question', summary: '폴더 신뢰 확인' });
  assert.equal(detectScreenState(['> "Trust this folder?" 문구를 찾아 줘'], { agent: 'claude' }).state, null, '인용된 문구는 무시');
});

test('B12·B13: esc to interrupt가 바닥에 보이면 busy 신호', async () => {
  const { detectScreenSignals } = await load();
  assert.equal(detectScreenSignals(['• 요약하겠습니다.', '', 'Working (7s • esc to interrupt)', '› Ask Codex to do anything']).busy, true);
  assert.equal(detectScreenSignals(['✻ Churning… (3s · ↑ 120 tokens · esc to interrupt)']).busy, true);
  assert.equal(detectScreenSignals(['● 끝났습니다.', '✻ Churned for 7s', '❯ ', '⏸ manual mode on · ? for shortcuts']).busy, false);
});
