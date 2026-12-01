// Claude Code CLI 사용량 집계(main/claude-usage-scanner.cjs): 임시 JSONL 기록으로 파싱·중복 제거·증분 읽기·기간 합계를 확인한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createClaudeUsageScanner, usageFromLine, summarize } = require('../main/claude-usage-scanner.cjs');

const now = Date.parse('2026-12-01T12:00:00');
const line = (id, at, usage, extra = {}) => JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), cwd: 'C:\\repo',
  message: { id, model: 'claude-sonnet-4', usage }, ...extra }) + '\n';

test('assistant 줄의 usage만 읽고, 잘못된 줄은 버린다', () => {
  assert.deepEqual(usageFromLine(line('m1', now, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 })),
    { id: 'm1', at: now, model: 'claude-sonnet-4', project: 'C:\\repo', inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 20 });
  assert.equal(usageFromLine('{ 깨짐'), null);
  assert.equal(usageFromLine(JSON.stringify({ type: 'user', message: { usage: {} } })), null);
  assert.equal(usageFromLine(JSON.stringify({ type: 'assistant', timestamp: 'x', message: { usage: {} } })), null);
});

test('기간 합계: 오늘·5시간·7일·30일, 같은 응답(message.id)은 한 번만', () => {
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
  const entries = [
    usageFromLine(line('a', now - 3600000, usage)),
    usageFromLine(line('a', now - 3600000, usage)),
    usageFromLine(line('b', now - 6 * 3600000, usage)),
    usageFromLine(line('c', now - 3 * 86400000, usage)),
    usageFromLine(line('d', now - 40 * 86400000, usage))
  ];
  const result = summarize(entries, now);
  assert.equal(result.last5h.requests, 1);
  assert.equal(result.today.requests, 2);
  assert.equal(result.last7d.requests, 3);
  assert.equal(result.last30d.requests, 3);
  assert.equal(result.today.tokens, 70, '새 토큰 = 입력 + 출력 + 캐시 쓰기');
  assert.equal(result.today.cacheReadTokens, 200);
  assert.ok(result.today.costUsd > 0);
  assert.equal(result.latestAt, now - 3600000);
});

test('폴더를 훑어 최근 파일만 읽고, 늘어난 끝부분만 다시 읽으며, 끊긴 마지막 줄은 다음에 읽는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-claude-usage-'));
  const project = path.join(root, 'C--repo');
  fs.mkdirSync(project);
  const file = path.join(project, 'session.jsonl');
  const usage = { input_tokens: 1, output_tokens: 2 };
  fs.writeFileSync(file, line('a', now - 60000, usage) + JSON.stringify({ type: 'user' }) + '\n');
  const old = path.join(project, 'old.jsonl');
  fs.writeFileSync(old, line('z', now - 40 * 86400000, usage));
  const past = new Date(now - 40 * 86400000);
  fs.utimesSync(old, past, past);
  const scanner = createClaudeUsageScanner({ directory: root });
  assert.equal((await scanner.scan(now)).today.requests, 1);
  assert.equal(scanner.files.size, 1, '30일보다 오래된 파일은 읽지 않는다');
  const partial = line('b', now - 30000, usage);
  fs.appendFileSync(file, partial.slice(0, 20));
  assert.equal((await scanner.scan(now)).today.requests, 1, '끝나지 않은 줄은 세지 않는다');
  fs.appendFileSync(file, partial.slice(20));
  assert.equal((await scanner.scan(now)).today.requests, 2);
  fs.writeFileSync(file, line('c', now - 10000, usage));
  assert.equal((await scanner.scan(now)).today.requests, 1, '파일이 줄면 처음부터 다시 읽는다');
  assert.deepEqual((await createClaudeUsageScanner({ directory: path.join(root, 'missing') }).scan(now)).today.requests, 0, '폴더가 없어도 실패하지 않는다');
});

test('비용 리포트: 원장 집계에 CLI 기록을 더하고, 같은 id는 한 번만 센다', async () => {
  const { createUsageLedger } = require('../main/observability.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-claude-report-'));
  fs.mkdirSync(path.join(root, 'p'));
  const usage = { input_tokens: 100, output_tokens: 50 };
  fs.writeFileSync(path.join(root, 'p', 's.jsonl'), line('a', Date.now() - 60000, usage) + line('a', Date.now() - 60000, usage) + line('b', Date.now() - 30000, usage));
  const scanner = createClaudeUsageScanner({ directory: root });
  await scanner.scan();
  const records = scanner.records();
  assert.equal(records.length, 2);
  assert.equal(records[0].provider, 'claude');
  const ledger = createUsageLedger(null);
  ledger.record({ id: 'codex:1', provider: 'codex', inputTokens: 10, outputTokens: 1, at: Date.now() });
  const report = ledger.summarize({ days: 7 }, records);
  assert.equal(report.totals.samples, 3);
  assert.equal(report.byProvider.claude.samples, 2);
  assert.equal(ledger.summarize({ days: 7 }).totals.samples, 1, '더한 기록은 원장에 남지 않는다');
});
