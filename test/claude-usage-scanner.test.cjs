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

test('청크 경계에 걸친 줄과 멀티바이트 UTF-8(한글·이모지) 분할을 손실 없이 읽고 증분 offset을 유지한다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-claude-chunk-'));
  const project = path.join(root, 'C--한글프로젝트');
  fs.mkdirSync(project);
  const file = path.join(project, 'utf8.jsonl');
  const usage = { input_tokens: 12, output_tokens: 8, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 };
  const l1 = line('k-1', now - 120000, usage, { cwd: 'C:\\작업\\한글폴더', note: '가나다라마바사아자차카타파하🚀' });
  const l2 = JSON.stringify({ type: 'user', message: { content: '한글 질문과 긴 본문 '.repeat(8) } }) + '\n';
  const l3 = line('k-2', now - 60000, usage, { cwd: 'C:\\작업\\두번째', summary: '멀티바이트 경계 확인용 문장 ✨' });
  fs.writeFileSync(file, l1 + l2 + l3, 'utf8');

  const expected = await createClaudeUsageScanner({ directory: root }).scan(now);
  assert.equal(expected.today.requests, 2);

  // 여러 작은 청크 크기로 쪼개 멀티바이트 문자·개행이 경계에 걸려도 집계와 offset이 완전히 같아야 한다.
  for (const chunkSize of [7, 13, 19, 31, 64]) {
    const scanner = createClaudeUsageScanner({ directory: root, chunkSize });
    assert.deepEqual(await scanner.scan(now), expected, `chunkSize=${chunkSize}`);
    assert.equal(scanner.files.get(file).offset, Buffer.byteLength(l1 + l2 + l3, 'utf8'));
  }

  // 멀티바이트 한글 중간에서 잘린 불완전한 줄을 이어 붙여도 정확히 한 번 집계한다.
  const scanner = createClaudeUsageScanner({ directory: root, chunkSize: 17 });
  await scanner.scan(now);
  const partialBuf = Buffer.from(line('k-3', now - 10000, usage, { note: '한글이잘리는위치테스트' }), 'utf8');
  const korIndex = partialBuf.indexOf(Buffer.from('한글', 'utf8'));
  fs.appendFileSync(file, partialBuf.subarray(0, korIndex + 1)); // '한'(3바이트)의 1바이트만 먼저 기록
  assert.equal((await scanner.scan(now)).today.requests, 2, '한글 바이트 중간에서 끊긴 줄은 아직 세지 않는다');
  fs.appendFileSync(file, partialBuf.subarray(korIndex + 1));
  assert.equal((await scanner.scan(now)).today.requests, 3, '나머지 바이트와 개행이 붙으면 이어서 집계한다');
  fs.rmSync(root, { recursive: true, force: true });
});

test('파일 축소·비우기, 불필요한 필드 제거, 같은 파일 중복 제거, 30일 초과 항목 정리를 보장한다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-claude-prune-'));
  const project = path.join(root, 'C--repo');
  fs.mkdirSync(project);
  const file = path.join(project, 'session.jsonl');
  const usage = { input_tokens: 10, output_tokens: 5 };
  const content = [
    line('old-1', now - 35 * 86400000, usage),
    line('dup-1', now - 3600000, usage),
    line('dup-1', now - 3500000, { input_tokens: 999, output_tokens: 999 }),
    line('keep-1', now - 2 * 86400000, usage)
  ].join('');
  fs.writeFileSync(file, content, 'utf8');

  const scanner = createClaudeUsageScanner({ directory: root, chunkSize: 29 });
  const first = await scanner.scan(now);
  assert.equal(first.last30d.requests, 2);
  assert.equal(first.today.inputTokens, 10, '중복 응답은 첫 항목 기준 유지');
  const stored = scanner.files.get(file).entries;
  assert.equal(stored.length, 2, '30일 초과·파일 내 중복 항목은 보관하지 않는다');
  assert.equal(Object.hasOwn(stored[0], 'project'), false, '보관 항목에 불필요한 project 필드를 남기지 않는다');

  // 시간이 지나 keep-1도 30일을 넘기면 파일이 안 바뀌어도 보관 목록에서 정리된다.
  const later = now + 29 * 86400000;
  const afterAge = await scanner.scan(later);
  assert.equal(afterAge.last30d.requests, 1);
  assert.equal(scanner.files.get(file).entries.length, 1);

  // 파일이 더 짧은 내용으로 줄거나 비워지면 처음부터 다시 읽는다.
  fs.writeFileSync(file, line('shrunk-1', later - 1000, usage), 'utf8');
  assert.equal((await scanner.scan(later)).today.requests, 1);
  assert.equal(scanner.files.get(file).offset, Buffer.byteLength(line('shrunk-1', later - 1000, usage), 'utf8'));

  fs.writeFileSync(file, '', 'utf8');
  assert.equal((await scanner.scan(later)).last30d.requests, 0);
  assert.equal(scanner.files.get(file).offset, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('unpriced turns do not turn into zero cost or a provider default',async()=>{
  const trusted=usageFromLine(line('1',now,{input_tokens:1000}));
  const result=summarize([trusted,{...trusted,id:'2',model:'unpriced'}],now);
  assert.equal(result.today.unpriced,1);
  assert.equal(result.today.costUsd,null);
  assert.ok(result.today.knownCostUsd>0);
  const {workflowCost}=await import('../renderer/core/workflow-cost.mjs');
  const steps=[{kind:'agent',provider:'claude',model:'opus'},{kind:'parallel',providers:['claude','codex']}];
  const est=workflowCost(steps,[{provider:'claude',model:'opus',estimatedCostUsd:2,turns:4}]);
  assert.deepEqual(est,{lanes:3,unknown:1,totalUsd:null,knownUsd:1});
});
