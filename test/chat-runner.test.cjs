const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseClaudeStreamEvent, parseCodexJsonEvent, buildSpawnSpec, resolveChatExecutable, createChatRunner } = require('../main/chat-runner.cjs');

test('parseClaudeStreamEvent: session, delta, tool_use, tool_result, done 파싱', () => {
  const sid = '11111111-2222-3333-4444-555555555555';
  const ev1 = parseClaudeStreamEvent(JSON.stringify({
    type: 'stream_event',
    session_id: sid,
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '안녕' } }
  }));
  assert.deepEqual(ev1[0], { type: 'session', sessionId: sid });
  assert.deepEqual(ev1[1], { type: 'delta', text: '안녕' });

  const ev2 = parseClaudeStreamEvent(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Read', input: { file: 'a.js' } }] }
  }));
  assert.equal(ev2[0].type, 'tool-start');
  assert.equal(ev2[0].name, 'Read');

  const ev3 = parseClaudeStreamEvent(JSON.stringify({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok', is_error: false }] }
  }));
  assert.deepEqual(ev3[0], { type: 'tool-result', id: 'tu-1', output: 'ok', isError: false });

  const ev4 = parseClaudeStreamEvent(JSON.stringify({ type: 'result', session_id: sid, result: '완료', duration_ms: 1200 }));
  assert.equal(ev4.at(-1).type, 'done');
  assert.equal(ev4.at(-1).durationMs, 1200);
});

test('parseCodexJsonEvent & buildSpawnSpec: thread.started, item.delta, tool, resume 인자 생성', () => {
  const tid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  assert.deepEqual(parseCodexJsonEvent(JSON.stringify({ type: 'thread.started', thread_id: tid })), [{ type: 'session', sessionId: tid }]);
  assert.deepEqual(parseCodexJsonEvent(JSON.stringify({ type: 'item.delta', delta: { text: 'hello' } })), [{ type: 'delta', text: 'hello' }]);
  assert.equal(parseCodexJsonEvent(JSON.stringify({ type: 'turn.completed', thread_id: tid }))[0].type, 'done');

  const cSpec = buildSpawnSpec('claude', 'claude.exe', { prompt: 'hi', sessionId: tid, permissionMode: 'plan' });
  assert.ok(cSpec.args.includes('--resume') && cSpec.args.includes(tid) && cSpec.args.includes('plan'));
  assert.equal(cSpec.stdin, 'hi');
  assert.ok(!cSpec.args.includes('hi'), 'Claude 프롬프트는 args가 아니라 stdin으로 전달한다');

  const xSpec = buildSpawnSpec('codex', 'codex.exe', { prompt: 'hi', sessionId: tid, permissionMode: 'auto' });
  assert.ok(xSpec.args.includes('resume') && xSpec.args.includes(tid) && xSpec.args.includes('--full-auto'));
  assert.equal(xSpec.args.at(-1), '-');
  assert.equal(xSpec.stdin, 'hi');
  assert.ok(!xSpec.args.includes('hi'), 'Codex 프롬프트는 args가 아니라 stdin으로 전달한다');
});

test('U0-C buildSpawnSpec: 특수 문자·2만 자·한글 프롬프트가 어떤 args에도 들어가지 않는다', () => {
  const dangerous = 'a & echo PWNED | x < y > z ^ %PATH% "q"';
  const huge = '가나다라마바사 '.repeat(2600); // > 20,000자
  for (const prompt of [dangerous, huge, '한글 프롬프트 테스트']) {
    for (const provider of ['claude', 'codex']) {
      for (const sessionId of [null, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee']) {
        const spec = buildSpawnSpec(provider, provider + '.cmd', { prompt, sessionId, permissionMode: 'default' });
        assert.equal(spec.stdin, prompt);
        for (const arg of spec.args) {
          assert.ok(!arg.includes(prompt) && !arg.includes('PWNED') && !arg.includes('%PATH%'), `${provider} args에 프롬프트가 섞임: ${arg}`);
        }
      }
    }
  }
});

test('U0-C resolveChatExecutable: .ps1만 있으면 거부하고 같은 폴더의 .cmd/.exe를 우선한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-ps1-only-'));
  try {
    const onlyPs1 = path.join(dir, 'only.ps1');
    fs.writeFileSync(onlyPs1, '# ps1 only');
    assert.throws(() => resolveChatExecutable(onlyPs1), /채팅 모드 미지원/);

    const withCmdPs1 = path.join(dir, 'tool.ps1');
    const withCmd = path.join(dir, 'tool.cmd');
    fs.writeFileSync(withCmdPs1, '# ps1');
    fs.writeFileSync(withCmd, '@echo off');
    assert.equal(resolveChatExecutable(withCmdPs1), withCmd);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('U0-C 통합: 가짜 .cmd CLI로 특수 문자와 2만 자 프롬프트가 바이트 그대로 전달되고 명령 주입이 실행되지 않는다', { skip: process.platform !== 'win32' && 'Windows 전용' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-chat-stdin-'));
  const pwnFile = path.join(dir, 'pwned.txt');
  try {
    const fakeJs = path.join(dir, 'fake.cjs');
    fs.writeFileSync(fakeJs, [
      'const chunks = [];',
      'process.stdin.on("data", c => chunks.push(c));',
      'process.stdin.on("end", () => {',
      '  const body = Buffer.concat(chunks).toString("utf8");',
      '  process.stdout.write(JSON.stringify({ type: "result", session_id: "11111111-2222-3333-4444-555555555555", result: body, duration_ms: 12 }) + "\\n");',
      '});'
    ].join('\n'));
    const fakeCmd = path.join(dir, 'fake-claude.cmd');
    fs.writeFileSync(fakeCmd, `@echo off\r\n"${process.execPath}" "${fakeJs}" %*\r\n`);

    async function runPrompt(prompt) {
      const events = [];
      let finish;
      const done = new Promise(resolve => { finish = resolve; });
      const runner = createChatRunner({
        probe: async () => ({ file: fakeCmd }),
        shellExe: 'powershell.exe',
        sendEvent: ev => {
          events.push(ev);
          if (ev.type === 'done' || ev.type === 'error') finish(ev);
        }
      });
      await runner.send({ chatId: 'c-' + Math.random().toString(36).slice(2), provider: 'claude', cwd: dir, prompt });
      const final = await done;
      return { final, events };
    }

    const special = `a & echo PWNED > "${pwnFile}" | x < y > z ^ %PATH% "q"`;
    const r1 = await runPrompt(special);
    assert.equal(r1.final.type, 'done');
    assert.equal(r1.final.resultText, special);
    assert.equal(fs.existsSync(pwnFile), false, 'PWNED 명령이 cmd.exe에 의해 실행되면 안 된다');

    const huge = ('한글-stdin-검증-' + '0123456789').repeat(1100); // > 20,000자
    assert.ok(huge.length > 20000);
    const r2 = await runPrompt(huge);
    assert.equal(r2.final.type, 'done');
    assert.equal(r2.final.resultText, huge);
  } finally {
    await new Promise(r => setTimeout(r, 80));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});
