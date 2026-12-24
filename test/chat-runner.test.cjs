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
    await new Promise(r => setTimeout(r, 120));
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }); } catch {}
  }
});

test('U3-B buildSpawnSpec: 지원 표가 지원할 때만 모델·effort를 붙이고 잘못된 값은 거부한다', () => {
  const claudeCaps = {
    model: { supported: true, flag: '--model' },
    effort: { supported: true, flag: '--effort', values: ['low', 'medium', 'high', 'max'] },
    permissionModes: { supported: true, flag: '--permission-mode', values: ['acceptEdits', 'plan'] }
  };
  const ok = buildSpawnSpec('claude', 'claude.exe', { prompt: 'hi', model: 'opus', effort: 'high', permissionMode: 'auto', capabilities: claudeCaps });
  assert.ok(ok.args.includes('--model') && ok.args.includes('opus'));
  assert.ok(ok.args.includes('--effort') && ok.args.includes('high'));
  assert.ok(ok.args.includes('--permission-mode') && ok.args.includes('acceptEdits'));

  // 잘못된 모델(공백·메타문자)이나 허용 목록 밖 effort는 붙지 않는다
  const bad = buildSpawnSpec('claude', 'claude.exe', { prompt: 'hi', model: 'opus & calc', effort: 'ultra', capabilities: claudeCaps });
  assert.ok(!bad.args.includes('--model'));
  assert.ok(!bad.args.includes('--effort'));

  // 지원 표가 unknown/false이면 붙지 않는다
  const unsupported = {
    model: { supported: 'unknown', flag: null },
    effort: { supported: false, flag: null, values: [] },
    permissionModes: { supported: 'unknown', flag: null, values: [] }
  };
  const noFlags = buildSpawnSpec('claude', 'claude.exe', { prompt: 'hi', model: 'opus', effort: 'high', permissionMode: 'plan', capabilities: unsupported });
  assert.ok(!noFlags.args.includes('--model') && !noFlags.args.includes('--effort') && !noFlags.args.includes('--permission-mode'));

  // Codex: -m 및 -c model_reasoning_effort=...
  const codexCaps = {
    model: { supported: true, flag: '-m' },
    effort: { supported: true, flag: '-c', key: 'model_reasoning_effort', values: ['low', 'medium', 'high'] },
    permissionModes: { supported: true, flag: '--sandbox', values: ['read-only', 'workspace-write'], fullAuto: false, approveForMe: true }
  };
  const cx = buildSpawnSpec('codex', 'codex.exe', { prompt: 'hi', model: 'gpt-5.4', effort: 'high', permissionMode: 'auto', capabilities: codexCaps });
  assert.ok(cx.args.includes('-m') && cx.args.includes('gpt-5.4'));
  assert.ok(cx.args.includes('-c') && cx.args.includes('model_reasoning_effort=high'));
  assert.ok(cx.args.includes('--approve-for-me') && !cx.args.includes('--full-auto'));
  // Codex 0.180.0의 exec: 전용 --effort. resume보다 앞에 온다.
  const cx180 = buildSpawnSpec('codex', 'codex.exe', { prompt: 'hi', sessionId: '11111111-2222-3333-4444-555555555555', effort: 'ultra',
    capabilities: { ...codexCaps, effort: { supported: true, flag: '--effort', key: null, values: ['high', 'ultra'], terminal: { flag: '-c', key: 'model_reasoning_effort' } } } });
  assert.deepEqual(cx180.args.slice(0, 4), ['exec', '--effort', 'ultra', 'resume']);
});

test('U6-C pickChatEnv: 채팅 프로세스에는 능력 토큰과 상태 파일 위치만 더한다', () => {
  const { pickChatEnv } = require('../main/chat-runner.cjs');
  const token = 'a'.repeat(64);
  const file = 'C:/data/status/connection.json';
  assert.deepEqual(pickChatEnv({ HERMIT_CAP: token, HERMIT_STATUS_FILE: file, PATH: 'evil', NODE_OPTIONS: '--require x' }), { HERMIT_CAP: token, HERMIT_STATUS_FILE: file });
  assert.deepEqual(pickChatEnv({ HERMIT_CAP: 'short' }), {});
  assert.deepEqual(pickChatEnv(null), {});
});

test('취소 후 실제 CLI 자식 프로세스와 실행 소유권이 모두 종료된다', {skip:process.platform!=='win32'},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hermit-stop-'));
  const file=path.join(dir,'timer.cmd'),script=path.join(dir,'timer.cjs'),pidFile=path.join(dir,'pid');
  fs.writeFileSync(script,"require('node:fs').writeFileSync('pid',String(process.pid));setTimeout(()=>{},20000)");
  fs.writeFileSync(file,'@echo off\r\n"'+process.execPath+'" "'+script+'"\r\n');
  const events=[];
  const runner=createChatRunner({probe:async()=>({file}),shellExe:'powershell.exe',sendEvent:e=>events.push(e)});
  const chatId='cancel-tree';
  t.after(()=>{runner.shutdown();fs.rmSync(dir,{recursive:true,force:true});});
  await runner.send({chatId,provider:'claude',cwd:dir,prompt:'fixture'});
  // 파일은 글보다 먼저 생긴다. 번호가 적힐 때까지 기다린다.
  for(let n=0;n<200&&!(fs.existsSync(pidFile)&&fs.readFileSync(pidFile,'utf8'));n++)await new Promise(r=>setTimeout(r,50));
  const pid=Number(fs.readFileSync(pidFile,'utf8'));
  assert.ok(pid>0);
  assert.equal(await runner.abort(chatId),true);
  for(let n=0;n<40;n++){
    try{process.kill(pid,0);}catch{break;}
    await new Promise(r=>setTimeout(r,50));
  }
  assert.throws(()=>process.kill(pid,0));
  assert.equal(runner.activeCount(),0);
  assert.deepEqual(events.map(e=>e.type),['aborted']);
});

test('D08: parseClaudeStreamEvent·parseCodexJsonEvent는 명시적 부모 도구 ID가 있을 때만 parentId를 전달한다', () => {
  // Claude stream_event / assistant: parent_tool_use_id가 명시된 하위 도구만 parentId 포함
  const cStreamRoot = parseClaudeStreamEvent(JSON.stringify({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 'tu-root', name: 'Agent' } }
  }));
  assert.equal(cStreamRoot[0].id, 'tu-root');
  assert.equal(Object.hasOwn(cStreamRoot[0], 'parentId'), false, 'parent_tool_use_id가 null이면 parentId를 만들지 않는다');

  const cStreamChild = parseClaudeStreamEvent(JSON.stringify({
    type: 'stream_event',
    parent_tool_use_id: 'tu-root',
    event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 'tu-child-1', name: 'Read' } }
  }));
  assert.equal(cStreamChild[0].parentId, 'tu-root');

  const cAsstChild = parseClaudeStreamEvent(JSON.stringify({
    type: 'assistant',
    parent_tool_use_id: 'tu-root',
    message: { content: [{ type: 'tool_use', id: 'tu-child-2', name: 'Bash', input: { command: 'npm test' } }] }
  }));
  assert.equal(cAsstChild[0].parentId, 'tu-root');

  // Codex item.started: 명시적 parent_call_id / parent_item_id가 있을 때만 parentId 포함
  const xRoot = parseCodexJsonEvent(JSON.stringify({
    type: 'item.started',
    item: { id: 'cx-1', type: 'command_execution', command: 'git status' }
  }));
  assert.equal(Object.hasOwn(xRoot[0], 'parentId'), false, '부모 ID가 없는 Codex 항목은 평탄 유지');

  const xChild = parseCodexJsonEvent(JSON.stringify({
    type: 'item.started',
    item: { id: 'cx-2', type: 'mcp_tool_call', tool: 'search', parent_call_id: 'cx-1', arguments: '{}' }
  }));
  assert.equal(xChild[0].parentId, 'cx-1');
});
