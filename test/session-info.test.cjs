// U3-A 세션 정보 리더(main/session-info.cjs) 단위 테스트.
// 가짜 Claude·Codex JSONL 기록으로 모델·컨텍스트·중복 제거·증분·끊긴 줄·sessionGuess 조건을 검증한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionInfoReader } = require('../main/session-info.cjs');
const { encodeClaudeProjectDir } = require('../main/handoff-context.cjs');

test('Claude 기록: 모델·컨텍스트·message.id 중복 제거·턴 수(도구 결과 제외)·증분·끊긴 줄', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sinfo-claude-'));
  try {
    const cwd = 'C:\\work\\demo';
    const sid = '11111111-2222-4333-8444-555555555555';
    const projDir = path.join(root, 'projects', encodeClaudeProjectDir(cwd));
    fs.mkdirSync(projDir, { recursive: true });
    const file = path.join(projDir, sid + '.jsonl');

    const lines = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: '첫 질문' }, timestamp: '2026-12-07T01:00:00Z' }),
      JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: 'meta' }, timestamp: '2026-12-07T01:00:01Z' }),
      JSON.stringify({ type: 'assistant', message: { id: 'msg-1', model: 'claude-sonnet-4', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 400, cache_creation_input_tokens: 100 } } }),
      // 같은 message.id 중복 줄 → 누적 input/output은 한 번만 센다
      JSON.stringify({ type: 'assistant', message: { id: 'msg-1', model: 'claude-sonnet-4', usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 400, cache_creation_input_tokens: 100 } } }),
      // tool_result 줄 → 턴 수에서 제외
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Set model to opus</local-command-stdout>' }, timestamp: '2026-12-07T01:01:00Z' }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: '둘째 질문' }, timestamp: '2026-12-07T01:02:00Z' }),
      JSON.stringify({ type: 'assistant', message: { id: 'msg-2', model: 'claude-opus-5-5', usage: { input_tokens: 200, output_tokens: 80, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 } } })
    ];
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const reader = createSessionInfoReader({ claudeDir: root, chunkSize: 128 });
    const info = await reader.read({ provider: 'claude', sessionId: sid, cwd });
    assert.equal(info.provider, 'claude');
    assert.equal(info.sessionId, sid);
    assert.equal(info.sessionGuess, false);
    assert.equal(info.model, 'claude-opus-5-5');
    assert.equal(info.contextTokens, 1250); // 200 + 1000 + 50
    assert.equal(info.contextWindow, 200000);
    assert.equal(info.input, 300);  // 100 + 200
    assert.equal(info.output, 130); // 50 + 80
    assert.equal(info.turns, 2);    // 첫 질문, 둘째 질문만
    assert.equal(info.lastModelSwitch?.model, 'opus');
    assert.equal(info.source, 'transcript');

    // 끊긴 마지막 줄은 무시하고, 개행이 붙으면 증분 반영한다
    const extra = JSON.stringify({ type: 'assistant', message: { id: 'msg-3', model: 'claude-opus-5-5', usage: { input_tokens: 50, output_tokens: 20, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 } } }) + '\n';
    fs.appendFileSync(file, extra.slice(0, 30), 'utf8');
    const partial = await reader.read({ provider: 'claude', sessionId: sid, cwd });
    assert.equal(partial.input, 300, '끊긴 줄은 아직 반영하지 않는다');

    fs.appendFileSync(file, extra.slice(30), 'utf8');
    const full = await reader.read({ provider: 'claude', sessionId: sid, cwd });
    assert.equal(full.input, 350);
    assert.equal(full.output, 150);
    assert.equal(full.contextTokens, 2050);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Codex 기록: turn_context 모델·token_count 컨텍스트 창과 누적 토큰을 읽는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sinfo-codex-'));
  try {
    const cwd = 'C:\\work\\codex-demo';
    const tid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const dayDir = path.join(root, 'sessions', '2026', '12', '07');
    fs.mkdirSync(dayDir, { recursive: true });
    const file = path.join(dayDir, `rollout-2026-12-07T00-00-00-${tid}.jsonl`);

    const lines = [
      JSON.stringify({ type: 'session_meta', payload: { id: tid, cwd } }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: 't1', model: 'gpt-5.4', effort: 'high' } }),
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            model_context_window: 258400,
            last_token_usage: { input_tokens: 18500, cached_input_tokens: 12000, output_tokens: 400 },
            total_token_usage: { input_tokens: 24000, cached_input_tokens: 14000, cache_write_input_tokens: 0, output_tokens: 900 }
          }
        }
      }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: 't2', model: 'gpt-5.4', effort: 'high' } })
    ];
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const reader = createSessionInfoReader({ codexHome: root });
    const info = await reader.read({ provider: 'codex', sessionId: tid, cwd });
    assert.equal(info.provider, 'codex');
    assert.equal(info.sessionId, tid);
    assert.equal(info.sessionGuess, false);
    assert.equal(info.model, 'gpt-5.4');
    assert.equal(info.effort, 'high');
    assert.equal(info.contextWindow, 258400);
    assert.equal(info.contextTokens, 18500);
    assert.equal(info.input, 24000);
    assert.equal(info.output, 900);
    assert.equal(info.turns, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sessionGuess: 세션 ID가 없을 때 cwd 최근 파일의 mtime이 startedAt보다 앞서면 쓰지 않는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sinfo-guess-'));
  try {
    const cwd = 'C:\\work\\guess-demo';
    const sid = '99999999-2222-4333-8444-555555555555';
    const projDir = path.join(root, 'projects', encodeClaudeProjectDir(cwd));
    fs.mkdirSync(projDir, { recursive: true });
    const file = path.join(projDir, sid + '.jsonl');
    fs.writeFileSync(file, JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-sonnet-4', usage: { input_tokens: 10, output_tokens: 5 } } }) + '\n', 'utf8');
    const oldTime = new Date(Date.now() - 60000);
    fs.utimesSync(file, oldTime, oldTime);

    const reader = createSessionInfoReader({ claudeDir: root });
    // 패인이 파일 수정 시각보다 늦게 시작됐으면 추정하지 않는다
    const skipped = await reader.read({ provider: 'claude', sessionId: null, cwd, startedAt: Date.now() });
    assert.equal(skipped, null);

    // 패인 시작 시각 이후에 수정된 파일이면 sessionGuess: true로 읽는다
    const guessed = await reader.read({ provider: 'claude', sessionId: null, cwd, startedAt: oldTime.getTime() - 5000 });
    assert.equal(guessed.sessionGuess, true);
    assert.equal(guessed.model, 'claude-sonnet-4');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E4: startedAt·modelSwitches[] 기록 및 computeQuotaDelta(한도 변화·다른 세션 포함·리셋 음수 무시)', async () => {
  const { pathToFileURL } = require('node:url');
  const { computeQuotaDelta } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'session-tracker.mjs')).href);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sinfo-e4-'));
  try {
    const cwd = 'C:\\work\\e4-demo';
    const sid = '22222222-3333-4444-8555-666666666666';
    const projDir = path.join(root, 'projects', encodeClaudeProjectDir(cwd));
    fs.mkdirSync(projDir, { recursive: true });
    const file = path.join(projDir, sid + '.jsonl');
    const lines = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: '시작' }, timestamp: '2026-12-08T01:00:00Z' }),
      JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-sonnet-5-5', usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 200, cache_creation_input_tokens: 50 } }, timestamp: '2026-12-08T01:00:05Z' }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: '<local-command-stdout>Set model to opus</local-command-stdout>' }, timestamp: '2026-12-08T01:02:00Z' }),
      JSON.stringify({ type: 'assistant', message: { id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 150, output_tokens: 60, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 } }, timestamp: '2026-12-08T01:02:10Z' })
    ];
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const reader = createSessionInfoReader({ claudeDir: root });
    const info = await reader.read({ provider: 'claude', sessionId: sid, cwd });
    assert.equal(info.startedAt, Date.parse('2026-12-08T01:00:00Z'));
    assert.ok(Array.isArray(info.modelSwitches) && info.modelSwitches.length >= 2);
    assert.equal(info.modelSwitches[0].model, 'opus');
    assert.equal(info.modelSwitches.at(-1).model, 'claude-opus-5-5');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  const normal = computeQuotaDelta({ fiveHourPct: 20, weeklyPct: 10 }, { fiveHourPct: 32, weeklyPct: 13 });
  assert.equal(normal.fiveHourDelta, 12);
  assert.equal(normal.weeklyDelta, 3);
  assert.equal(normal.text, '5시간 +12%p · 주간 +3%p');

  const concurrent = computeQuotaDelta({ fiveHourPct: 20, weeklyPct: 10 }, { fiveHourPct: 35, weeklyPct: 15 }, { concurrent: true });
  assert.equal(concurrent.concurrent, true);
  assert.match(concurrent.text, /다른 세션 포함/);

  const afterReset = computeQuotaDelta({ fiveHourPct: 80, weeklyPct: 40 }, { fiveHourPct: 5, weeklyPct: 42 });
  assert.equal(afterReset.fiveHourDelta, null);
  assert.equal(afterReset.weeklyDelta, 2);
  assert.equal(afterReset.text, '주간 +2%p');
});

test('B1: /model 출력의 "and saved as your default" 꼬리를 모델 이름에 넣지 않는다', () => {
  const { parseSetModel } = require('../main/session-info.cjs');
  assert.equal(parseSetModel('Set model to `Sonnet 5.5` and saved as your default for new sessions'), 'Sonnet 5.5');
  assert.equal(parseSetModel('Set model to \x1b[1mOpus 5.5\x1b[22m and saved as your default'), 'Opus 5.5');
  assert.equal(parseSetModel('Set model to `claude-opus-5-5`'), 'claude-opus-5-5');
  assert.equal(parseSetModel('Set model to opus'), 'opus');
  assert.equal(parseSetModel('Set model to …'), null);
});

test('B4: 세션 ID 없이 찾은 Codex 기록도 rollout 파일 이름 끝에서 ID를 읽는다(대화 재개)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sinfo-codex-guess-'));
  try {
    const cwd = 'C:\\work\\codex-guess';
    const tid = '019b1a2c-3d4e-7f80-9a1b-2c3d4e5f6a7b';
    const dayDir = path.join(root, 'sessions', '2026', '12', '21');
    fs.mkdirSync(dayDir, { recursive: true });
    fs.writeFileSync(path.join(dayDir, `rollout-2026-12-21T12-34-56-${tid}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id: tid, cwd } }) + '\n', 'utf8');
    const reader = createSessionInfoReader({ codexHome: root });
    const info = await reader.read({ provider: 'codex', sessionId: null, cwd });
    assert.equal(info.sessionId, tid);
    assert.equal(info.sessionGuess, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Claude 기록: 전환 문구에서 이름만 읽고, 모델을 본 응답의 시각을 남긴다', () => {
  const { applyClaudeLine } = require('../main/session-info.cjs');
  const acc = { model: null, modelAt: null, modelSwitches: [], seenIds: new Set(), turns: 0 };
  const answer = (model, at, extra = {}) => applyClaudeLine(acc, JSON.stringify({ type: 'assistant', timestamp: at, message: { model }, ...extra }));
  answer('claude-opus-5-5', '2026-12-07T01:00:00Z');
  applyClaudeLine(acc, JSON.stringify({ type: 'user', timestamp: '2026-12-07T01:01:00Z',
    message: { content: '<local-command-stdout>Set model to `Sonnet 5.5` and saved as your default for new sessions</local-command-stdout>' } }));
  assert.equal(acc.lastModelSwitch.model, 'Sonnet 5.5');
  assert.equal(acc.modelAt, Date.parse('2026-12-07T01:00:00Z'), '전환 문구는 응답이 아니다');
  answer('<synthetic>', '2026-12-07T01:02:00Z');
  answer('claude-haiku-4-5', '2026-12-07T01:02:30Z', { isSidechain: true });
  assert.equal(acc.model, 'claude-opus-5-5', 'CLI가 만든 안내와 하위 에이전트의 모델은 이 대화의 모델이 아니다');
  answer('claude-sonnet-5-5', '2026-12-07T01:03:00Z');
  assert.deepEqual([acc.model, acc.modelAt], ['claude-sonnet-5-5', Date.parse('2026-12-07T01:03:00Z')]);
});
