// Claude Code OAuth 한도 조회(main/claude-limits.cjs) 단위 테스트: 200·401·429(물러서기)·필드 없음·자격 증명 없음.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createClaudeLimitsFetcher, formatPlan } = require('../main/claude-limits.cjs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-claude-limits-'));
}

function writeCreds(dir, data) {
  fs.writeFileSync(path.join(dir, '.credentials.json'), JSON.stringify(data));
}

function startMockServer(handler) {
  return new Promise(resolve => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}/api/oauth/usage`, close: () => new Promise(r => server.close(r)) });
    });
  });
}

test('자격 증명 파일이 없거나 accessToken이 비어 있으면 signed-out', async () => {
  const dir = tempDir();
  try {
    const fetcher = createClaudeLimitsFetcher({ configDir: dir, endpoint: 'http://127.0.0.1:1/unused' });
    const res1 = await fetcher.fetchLimits();
    assert.equal(res1.status, 'signed-out');
    assert.equal(res1.reason, '로그인 필요');

    writeCreds(dir, { claudeAiOauth: { subscriptionType: 'pro' } });
    const res2 = await fetcher.fetchLimits();
    assert.equal(res2.status, 'signed-out');
    assert.equal(res2.plan, 'Pro');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('200 응답에서 5시간·7일 사용률과 초기화 시각, 플랜을 파싱한다', async () => {
  const dir = tempDir();
  writeCreds(dir, { claudeAiOauth: { accessToken: 'tok-secret-123', subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } });
  let seenAuth = '';
  let seenBeta = '';
  const server = await startMockServer((req, res) => {
    seenAuth = req.headers.authorization;
    seenBeta = req.headers['anthropic-beta'];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      five_hour: { utilization: 52, resets_at: '2026-12-01T15:00:00Z' },
      seven_day: { utilization: 91, resets_at: '2026-12-07T00:00:00Z' }
    }));
  });
  try {
    const fetcher = createClaudeLimitsFetcher({ configDir: dir, endpoint: server.url });
    const result = await fetcher.fetchLimits();
    assert.equal(seenAuth, 'Bearer tok-secret-123');
    assert.equal(seenBeta, 'oauth-2025-04-20');
    assert.equal(result.status, 'ok');
    assert.equal(result.plan, 'Max 5x');
    assert.equal(result.session.usedPercent, 52);
    assert.equal(result.session.resetsAt, Math.floor(Date.parse('2026-12-01T15:00:00Z') / 1000));
    assert.equal(result.weekly.usedPercent, 91);
    assert.ok(!JSON.stringify(result).includes('tok-secret-123'), '토큰은 결과에 포함되지 않는다');
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('429나 조회 실패 뒤에도 지난 성공 값과 그 시각을 그대로 둔다(F6)', async () => {
  const dir = tempDir();
  writeCreds(dir, { claudeAiOauth: { accessToken: 'tok-abc', subscriptionType: 'pro' } });
  let mode = 200, hits = 0;
  const server = await startMockServer((req, res) => {
    hits++;
    res.writeHead(mode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ five_hour: { utilization: 40, resets_at: null }, seven_day: { utilization: 10, resets_at: null } }));
  });
  try {
    const fetcher = createClaudeLimitsFetcher({ configDir: dir, endpoint: server.url });
    await fetcher.fetchLimits({ now: 1000 });
    const check = (result, label) => assert.deepEqual([result.status, result.updatedAt, result.session?.usedPercent, result.weekly?.usedPercent], ['ok', 1000, 40, 10], label);
    mode = 500;
    const failed = await fetcher.fetchLimits({ now: 2000 });
    check(failed, '서버 오류'); assert.match(failed.heldReason, /500/);
    mode = 429;
    const limited = await fetcher.fetchLimits({ now: 3000 });
    check(limited, '429'); assert.match(limited.heldReason, /요청 제한/);
    const before = hits;
    check(await fetcher.fetchLimits({ now: 63_000 }), '물러선 동안');
    assert.equal(hits, before);
    mode = 200;
    const fresh = await fetcher.fetchLimits({ now: 400_000 });
    assert.deepEqual([fresh.updatedAt, fresh.heldReason], [400_000, undefined]);
    // 로그아웃하면 지난 값도 지운다.
    writeCreds(dir, {});
    assert.equal((await fetcher.fetchLimits({ now: 500_000 })).status, 'signed-out');
    writeCreds(dir, { claudeAiOauth: { accessToken: 'tok-new', subscriptionType: 'pro' } });
    mode = 429;
    const other = await fetcher.fetchLimits({ now: 900_000 });
    assert.deepEqual([other.status, other.updatedAt, other.session], ['rate-limited', 0, null]);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('401은 토큰 만료, 429는 요청 제한 + 5분 물러서기, 필드 없음은 unsupported', async () => {
  const dir = tempDir();
  writeCreds(dir, { claudeAiOauth: { accessToken: 'tok-abc', subscriptionType: 'pro' } });
  let mode = 401;
  let hits = 0;
  const server = await startMockServer((req, res) => {
    hits++;
    if (mode === 401) { res.writeHead(401); res.end(); return; }
    if (mode === 429) { res.writeHead(429); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ unexpected: true }));
  });
  try {
    const fetcher = createClaudeLimitsFetcher({ configDir: dir, endpoint: server.url });
    const r401 = await fetcher.fetchLimits({ now: 1000 });
    assert.equal(r401.status, 'stale-token');

    mode = 429;
    const r429 = await fetcher.fetchLimits({ now: 2000 });
    assert.equal(r429.status, 'rate-limited');
    const hitsAfter429 = hits;
    // 5분 안에는 서버를 다시 부르지 않는다.
    const rBackoff = await fetcher.fetchLimits({ now: 2000 + 60_000 });
    assert.equal(rBackoff.status, 'rate-limited');
    assert.equal(hits, hitsAfter429);

    // 5분 뒤에는 다시 조회하고, five_hour가 없으면 unsupported.
    mode = 200;
    const rEmpty = await fetcher.fetchLimits({ now: 2000 + 6 * 60_000 });
    assert.equal(rEmpty.status, 'unsupported');
    assert.equal(formatPlan('max', 'max_20x'), 'Max 20x');
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
