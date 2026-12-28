// 에이전트 사용량 표시 순수 로직(renderer/views/agent-usage.mjs) 및 Codex 한도 정규화 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizeCodexLimits } = require('../main/ipc/agent-limits.cjs');
const { parseAgyUsagePayload, createAgyLimitsFetcher } = require('../main/agy-limits.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'agent-usage.mjs')).href);

test('로컬 대화 집계는 Claude 상세를 볼 때만 요청하고 진행 중인 조회를 공유한다', async () => {
  const { createLocalUsageReader } = await load();
  let calls = 0;
  const read = createLocalUsageReader(async () => {
    if (++calls === 1) throw new Error('기록 읽기 실패');
    return { today: { requests: 3 } };
  });
  assert.equal(read('all', true), null);
  assert.equal(read('claude', false), null);
  assert.equal(read('codex', true), null);
  assert.equal(calls, 0);
  await assert.rejects(read('claude', true), /기록 읽기 실패/);
  const pending = read('claude', true);
  assert.equal(read('claude', true), pending);
  assert.equal((await pending).today.requests, 3);
  assert.equal(calls, 2);
});

test('더 빠듯한 창 선택, 남음/사용 퍼센트 계산, 경고 임계치(25%·10%)', async () => {
  const { tightestWindow, displayPercent, limitSeverity, formatResetRelative } = await load();
  const entry = { session: { usedPercent: 52, resetsAt: 2000 }, weekly: { usedPercent: 91, resetsAt: 9000 } };
  assert.equal(tightestWindow(entry).usedPercent, 91);
  assert.equal(displayPercent(52, 'remaining'), 48);
  assert.equal(displayPercent(52, 'used'), 52);
  assert.equal(limitSeverity(52), 'normal');
  assert.equal(limitSeverity(80), 'warn');
  assert.equal(limitSeverity(95), 'critical');
  assert.equal(formatResetRelative(1000 + 3 * 3600 + 14 * 60, 1000 * 1000), '3시간 14분 후 초기화');
  assert.equal(formatResetRelative(1000 + 3 * 3600 + 14 * 60, 1000 * 1000, true), '3h');
});

test('조회 경과 시간과 초기화 시각 표기', async () => {
  const { formatAgo, formatResetClock } = await load();
  const now = new Date(2026, 11, 1, 10, 0).getTime();
  assert.equal(formatAgo(0, now), '');
  assert.equal(formatAgo(now - 20 * 1000, now), '방금');
  assert.equal(formatAgo(now - 5 * 60000, now), '5분 전');
  assert.equal(formatAgo(now - 3 * 3600000, now), '3시간 전');
  const sameDay = new Date(2026, 11, 1, 15, 20).getTime() / 1000;
  const otherDay = new Date(2026, 11, 4, 15, 20).getTime() / 1000;
  assert.match(formatResetClock(sameDay, now), /3:20/);
  assert.doesNotMatch(formatResetClock(sameDay, now), /12\./);
  assert.match(formatResetClock(otherDay, now), /12\. 4\./);
  assert.equal(formatResetClock(0, now), '');
});

test('agy 한도 소진 문구 감지', async () => {
  const { detectAgyQuotaExhausted } = await load();
  assert.equal(detectAgyQuotaExhausted('normal output'), null);
  assert.equal(detectAgyQuotaExhausted('Error: RESOURCE_EXHAUSTED on gemini-2.5-pro').detected, true);
  assert.equal(detectAgyQuotaExhausted('Individual quota reached on model claude-sonnet').model, 'claude-sonnet');
});

test('Codex rateLimits 응답에서 planType과 5h·주간 창을 정규화한다', () => {
  const res = normalizeCodexLimits({
    rateLimits: {
      planType: 'plus',
      primary: { usedPercent: 95, resetsAt: 1700000000 },
      secondary: { usedPercent: 50, resetsAt: 1700500000 }
    }
  });
  assert.equal(res.status, 'ok');
  assert.equal(res.plan, 'Plus');
  assert.equal(res.session.usedPercent, 95);
  assert.equal(res.weekly.usedPercent, 50);
});

test('agy /usage JSON 응답을 모델 그룹과 대표 5h·주간 한도로 정규화한다', () => {
  const sample = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Gemini 4',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: '2026-12-08T07:05:43Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.985, reset_time: '2026-12-02T08:37:56Z' }
            ]
          },
          {
            name: 'Claude and GPT models',
            description: '3P',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 0.6, reset_time: '2026-12-02T09:00:00Z' }
            ]
          }
        ]
      }
    }
  });
  const res = parseAgyUsagePayload(sample, 1700000000000);
  assert.equal(res.status, 'ok');
  assert.equal(res.groups.length, 2);
  assert.equal(Math.round(res.groups[0].weekly.usedPercent), 20);
  assert.equal(res.groups[1].weekly.resetsAt, null);
  assert.equal(Math.round(res.session.usedPercent), 40);
  assert.equal(Math.round(res.weekly.usedPercent), 20);
});

test('createAgyLimitsFetcher는 중복 호출을 합치고 인증 오류를 구분한다', async () => {
  let calls = 0;
  const fetcher = createAgyLimitsFetcher({
    execFileImpl(_exe, _args, _opts, cb) {
      calls += 1;
      setTimeout(() => cb(Object.assign(new Error('not logged in'), { stderr: 'UNAUTHENTICATED' }), '', 'UNAUTHENTICATED'), 10);
    }
  });
  const [a, b] = await Promise.all([
    fetcher.fetchLimits({ executable: 'agy.exe', cwd: '.' }),
    fetcher.fetchLimits({ executable: 'agy.exe', cwd: '.' })
  ]);
  assert.equal(calls, 1);
  assert.equal(a.status, 'signed-out');
  assert.equal(b.status, 'signed-out');
});

test('한도 의미(Phase 4): 출처는 에이전트마다 적고, 15분 넘은 조회 값은 오래된 값으로 표시', async () => {
  const { freshness, limitSources, staleAfterMs } = await load();
  const now = Date.UTC(2026, 11, 5, 12);
  assert.equal(freshness(0, now), null, '조회한 적 없음');
  assert.deepEqual(freshness(now - 20000, now), { stale: false, text: '방금 조회' });
  assert.deepEqual(freshness(now - 5 * 60000, now), { stale: false, text: '5분 전 조회' });
  assert.deepEqual(freshness(now - staleAfterMs - 60000, now), { stale: true, text: '16분 전 조회' });
  assert.deepEqual(freshness(now - 2 * 3600000, now), { stale: true, text: '2시간 전 조회' });
  for (const provider of ['claude', 'codex', 'agy']) assert.ok(limitSources[provider]);
  assert.match(limitSources.claude, /로컬 토큰 기록은 별도/);
});

test('Ricing v2 Phase 2: formatBlockGauge 및 formatCompactUsageWindow 블록 게이지·리셋 결합', async () => {
  const { formatBlockGauge, formatCompactUsageWindow } = await load();
  assert.equal(formatBlockGauge(100, 5), '█████');
  assert.equal(formatBlockGauge(71, 5), '███▓░');
  assert.equal(formatBlockGauge(18, 5), '█░░░░');
  assert.equal(formatBlockGauge(0, 5), '░░░░░');
  const nowMs = 1000 * 1000;
  const reset3d = 1000 + 3 * 86400 + 60;
  assert.equal(
    formatCompactUsageWindow({ label: 'wk', usedPercent: 29, resetsAtSec: reset3d, mode: 'remaining', gaugeStyle: 'block', showReset: true, nowMs }),
    'wk ███▓░ 71% (3d)'
  );
  assert.equal(
    formatCompactUsageWindow({ label: 'wk', usedPercent: 29, resetsAtSec: reset3d, mode: 'remaining', gaugeStyle: 'text', showReset: false, nowMs }),
    'wk 71%'
  );
});

test('Stage 1 글로벌 상태바 다이어트: pickSummaryUsage 및 statusbar-config 기본값(요약 1개·시스템 도구 통합)', async () => {
  const { pickSummaryUsage } = await load();
  const entries = {
    claude: { status: 'ok', session: { usedPercent: 40 } },
    codex: { status: 'ok', session: { usedPercent: 82 } },
    agy: { status: 'ok', session: { usedPercent: 20 } }
  };
  // 지금 터미널이 Claude여도 더 부족한 Codex(18% 남음)를 보인다(F-21).
  assert.deepEqual(pickSummaryUsage(['claude', 'codex', 'agy'], entries, 'claude'), {
    primary: 'codex',
    othersCount: 2,
    otherSeverity: 'normal'
  });
  // 위험한 정도가 같으면 지금 터미널의 에이전트가 먼저다.
  assert.equal(pickSummaryUsage(['claude', 'agy'], entries, 'agy').primary, 'agy');
  assert.deepEqual(pickSummaryUsage(['claude', 'codex', 'agy'], entries, null), {
    primary: 'codex',
    othersCount: 2,
    otherSeverity: 'normal'
  });
  assert.deepEqual(
    pickSummaryUsage(['claude', 'agy'], { claude: { status: 'ok', session: { usedPercent: 30 } }, agy: { status: 'exhausted' } }, 'claude'),
    { primary: 'agy', othersCount: 1, otherSeverity: 'normal' }
  );
  assert.deepEqual(pickSummaryUsage([], entries, null), { primary: null, othersCount: 0, otherSeverity: 'normal' });

  const { normalizeStatusbarConfig, defaultConfig } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'statusbar-config.mjs')).href);
  assert.equal(defaultConfig.compactUsage, false);
  assert.equal(defaultConfig.showSystemChips, false);
  assert.equal(normalizeStatusbarConfig({}).compactUsage, false);
  // 1판 설정의 요약 켜짐은 기본값과 구별되지 않아 한 번 새 기본값으로 바꾸고, 그 뒤 다시 켠 것은 지킨다.
  assert.equal(normalizeStatusbarConfig({ compactUsage: true }).compactUsage, false);
  assert.equal(normalizeStatusbarConfig({ ...normalizeStatusbarConfig({ compactUsage: true }), compactUsage: true }).compactUsage, true);
  assert.equal(normalizeStatusbarConfig({ compactUsage: false, showSystemChips: true }).compactUsage, false);
  assert.equal(normalizeStatusbarConfig({ compactUsage: false, showSystemChips: true }).showSystemChips, true);
});

test('사용량 즉시 표시: 직전 한도 캐시 직렬화·복원 및 초기 빈 상태(updatedAt=0) 덮어쓰기 방지', async () => {
  const { createInitialLimitsState, mergeLimitsData, readUsageCache, serializeUsageCache } = await load();
  const now = Date.UTC(2026, 11, 22, 9, 0);
  const cached = {
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 25, resetsAt: 100 }, weekly: { usedPercent: 40, resetsAt: 200 }, status: 'ok', reason: '', updatedAt: now },
    codex: { provider: 'codex', installed: true, plan: 'Plus', session: null, weekly: null, status: 'failed', reason: '조회 실패', updatedAt: now },
    agy: { provider: 'agy', installed: true, plan: null, session: { usedPercent: 10, resetsAt: 300 }, weekly: null, status: 'ok', reason: '', updatedAt: now }
  };
  const serialized = serializeUsageCache(cached);
  const restored = readUsageCache(serialized);
  assert.equal(restored.claude.status, 'ok');
  assert.equal(restored.agy.status, 'ok');
  assert.equal(restored.codex, undefined, '일시 실패 상태는 캐시하지 않는다');

  const hydrated = mergeLimitsData(createInitialLimitsState(), restored);
  assert.equal(hydrated.claude.session.usedPercent, 25);
  assert.equal(hydrated.agy.installed, true);

  // 메인 프로세스의 시작 직후 빈 상태(updatedAt: 0)가 캐시 값을 지우지 않아야 한다.
  const afterInitialGet = mergeLimitsData(hydrated, createInitialLimitsState());
  assert.equal(afterInitialGet.claude.session.usedPercent, 25);
  assert.equal(afterInitialGet.claude.updatedAt, now);

  // 새 조회 결과(updatedAt > 0)는 정상적으로 갱신한다.
  const updated = mergeLimitsData(afterInitialGet, {
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 30, resetsAt: 100 }, weekly: { usedPercent: 42, resetsAt: 200 }, status: 'ok', reason: '', updatedAt: now + 5000 }
  });
  assert.equal(updated.claude.session.usedPercent, 30);
});

test('자동 갱신: 가려진 동안은 쉬고, 다시 보이면 한 번만 조회한다(F6)', async () => {
  const { agyIdleEveryMs, dueProviders, createRefreshSchedule, mergeLimitsData, staleAfterMs } = await load();
  // 도는 agy가 없으면 CLI를 띄우는 조회를 드물게만 한다. 값이 낡았다고 표시되기 전에는 다시 묻는다.
  const ask = options => dueProviders(['codex', 'claude', 'agy'], { now: 1e9, ...options });
  assert.deepEqual(ask({ agyAskedAt: 1e9 - 5 * 60000 }), ['codex', 'claude']);
  assert.deepEqual(ask({ agyAskedAt: 1e9 - 5 * 60000, agyRunning: true }), ['codex', 'claude', 'agy']);
  assert.deepEqual(ask({ agyAskedAt: 1e9 - agyIdleEveryMs }), ['codex', 'claude', 'agy']);
  assert.ok(agyIdleEveryMs < staleAfterMs);
  let clock = 0, shown = true, count = 0, timer = null;
  const schedule = createRefreshSchedule({ every: 300, refresh: () => count++, visible: () => shown, now: () => clock,
    setTimer: (fn, ms) => (timer = { fn, at: clock + ms }), clearTimer: () => { timer = null; } });
  const advance = ms => { const end = clock + ms; while (timer && timer.at <= end) { clock = timer.at; const { fn } = timer; timer = null; fn(); } clock = end; };
  schedule.start();
  assert.equal(count, 1);
  advance(300); assert.equal(count, 2);
  shown = false; advance(3000); assert.equal(count, 2, '가려진 동안은 조회하지 않는다');
  shown = true; schedule.wake(); schedule.wake();
  assert.equal(count, 3, '복귀하면 한 번');
  advance(299); assert.equal(count, 3); advance(1); assert.equal(count, 4, '그 뒤로 다시 5분마다');
  shown = false; advance(100); shown = true; schedule.wake();
  assert.equal(count, 4, '잠깐 가렸다 보이면 조회하지 않는다');
  advance(200); assert.equal(count, 5);

  const prev = { claude: { provider: 'claude', status: 'ok', updatedAt: 1000, session: { usedPercent: 40 } } };
  const merged = mergeLimitsData(prev, { claude: { provider: 'claude', status: 'rate-limited', reason: '요청 제한', updatedAt: 0, session: null } });
  assert.deepEqual([merged.claude.status, merged.claude.updatedAt, merged.claude.session.usedPercent, merged.claude.heldReason], ['ok', 1000, 40, '요청 제한']);
});
