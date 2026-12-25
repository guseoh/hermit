// 대화 기록 한 줄씩에서 요청·지금 하는 일·답·PR을 꺼내는 규칙(main/session-work.cjs). 글과 값은 모두 지어낸 것이고, 줄 모양만 실제 기록을 따른다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { emptyWork, applyClaudeWork, applyCodexWork, snapshotWork, promptText, patchFiles } = require('../main/session-work.cjs');
const { hasSecret } = require('../main/secret-rules.cjs');
const { createSessionInfoReader } = require('../main/session-info.cjs');
const { createRunStore } = require('../main/runs.cjs');
const { encodeClaudeProjectDir } = require('../main/handoff-context.cjs');

const cwd = 'C:\\work\\demo';
const T = Date.parse('2026-12-23T01:00:00Z');
const stamp = s => new Date(T + s * 1000).toISOString();
const feed = (apply, lines) => { const work = emptyWork(); for (const line of lines) apply(work, line, { cwd }); return snapshotWork(work); };
const user = (s, content, extra = {}) => ({ type: 'user', timestamp: stamp(s), message: { role: 'user', content }, ...extra });
const said = (s, ...content) => ({ type: 'assistant', timestamp: stamp(s), message: { role: 'assistant', content } });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, is_error) => [{ type: 'tool_result', tool_use_id: id, content: 'x', ...(is_error === undefined ? {} : { is_error }) }];

test('Claude: 요청 첫 줄, 지금 고치는 파일, 답 첫 줄, PR 번호', () => {
  const lines = [
    user(0, '로그인 화면을 고쳐 줘\n둘째 줄은 남기지 않는다', { origin: { kind: 'human' } }),
    said(1, { type: 'text', text: '**먼저** 읽어 볼게요.' }, use('a', 'Read', { file_path: 'C:\\work\\demo\\src\\login.js' })),
    user(2, result('a')),
    said(3, use('b', 'Edit', { file_path: 'C:\\work\\demo\\src\\login.js', old_string: '1', new_string: '2' }))
  ];
  const working = feed(applyClaudeWork, lines);
  assert.deepEqual(working.prompt, { text: '로그인 화면을 고쳐 줘', at: T });
  assert.equal(working.reply.text, '먼저 읽어 볼게요.');
  assert.deepEqual(working.tools.map(t => [t.name, t.target, t.done, t.isError]), [['Read', 'src/login.js', true, false], ['Edit', 'src/login.js', false, null]]);
  assert.deepEqual(working.files, ['src/login.js']);

  const done = feed(applyClaudeWork, [...lines, user(4, result('b')),
    said(5, use('c', 'Bash', { command: 'npm test', description: '시험 실행' })), user(6, result('c', true)),
    said(7, { type: 'text', text: '## 끝\n고쳤습니다.' }), { type: 'pr-link', prNumber: 12, prUrl: 'https://example.com/pull/12', timestamp: stamp(8) }]);
  assert.deepEqual([done.tools[2].target, done.tools[2].command, done.tools[2].isError], ['시험 실행', 'npm test', true]);
  assert.equal(done.reply.text, '끝');
  assert.deepEqual(done.pr, { number: 12, url: 'https://example.com/pull/12' });
});

test('Claude: CLI가 끼워 넣은 글은 요청이 아니고, 새 요청이 오면 앞 답과 바뀐 파일을 비운다', () => {
  const work = feed(applyClaudeWork, [
    user(0, '첫 요청'), said(1, { type: 'text', text: '첫 답' }, use('a', 'Write', { file_path: 'C:\\work\\demo\\a.txt' })),
    user(2, 'meta', { isMeta: true }), user(3, '요약', { isCompactSummary: true }), user(4, '하위 작업', { isSidechain: true }),
    user(5, '<task-notification>끝</task-notification>', { origin: { kind: 'task-notification' } }), user(6, '<local-command-stdout>x</local-command-stdout>')
  ]);
  assert.equal(work.prompt.text, '첫 요청');
  assert.deepEqual(work.files, ['a.txt']);
  const next = feed(applyClaudeWork, [user(0, '첫 요청'), said(1, { type: 'text', text: '첫 답' }, use('a', 'Write', { file_path: 'a.txt' })),
    user(9, [{ type: 'text', text: '<system-reminder>안내</system-reminder>' }, { type: 'text', text: '둘째 요청' }])]);
  assert.deepEqual([next.prompt.text, next.reply, next.files, next.tools[0].done], ['둘째 요청', null, [], true]);
  assert.equal(promptText('<command-name>/review</command-name><command-args>main</command-args>'), '/review main');
});

test('Claude: 중단하면 열린 도구가 돌고 있지 않다', () => {
  const work = feed(applyClaudeWork, [user(0, '해 줘'), said(1, use('a', 'Bash', { command: 'sleep 100' })), user(2, [{ type: 'text', text: '[Request interrupted by user]' }])]);
  assert.equal(work.tools[0].done, true);
  assert.equal(work.prompt.text, '해 줘');
});

test('Codex: 새 형식(exec·item_completed)과 옛 형식(function_call·user_message)을 같은 모양으로 읽는다', () => {
  const event = (s, payload) => ({ type: 'event_msg', timestamp: stamp(s), payload });
  const item = (s, payload) => ({ type: 'response_item', timestamp: stamp(s), payload });
  const patch = 'await tools.apply_patch("*** Begin Patch\\n*** Update File: src/a.js\\n@@\\n-1\\n+2\\n*** Add File: b.txt\\n+x\\n*** End Patch")';
  const now = feed(applyCodexWork, [
    event(0, { type: 'item_completed', item: { type: 'UserMessage', id: 'u', content: [{ type: 'text', text: '표를 정렬해 줘' }] } }),
    item(1, { type: 'custom_tool_call', name: 'exec', call_id: 'c1', input: 'const r = await tools.exec_command({cmd: "npm run lint", yield_time_ms: 1000})' }),
    item(2, { type: 'custom_tool_call_output', call_id: 'c1', output: 'ok' }),
    item(3, { type: 'custom_tool_call', name: 'exec', call_id: 'c2', input: patch }),
    event(4, { type: 'item_completed', item: { type: 'FileChange', id: 'f', changes: { 'C:\\work\\demo\\src\\a.js': { type: 'update' } } } })
  ]);
  assert.equal(now.prompt.text, '표를 정렬해 줘');
  assert.deepEqual(now.tools.map(t => [t.name, t.target, t.done, t.isError]), [['Bash', 'npm run lint', true, null], ['Edit', 'src/a.js, b.txt', false, null]], '성공 여부를 모르면 모른다고 둔다');
  assert.deepEqual(now.files, ['b.txt', 'src/a.js'], '고치기 시작한 파일부터 보인다');

  const old = feed(applyCodexWork, [
    event(0, { type: 'user_message', message: '빌드해 줘' }),
    item(1, { type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'make'] }) }),
    event(2, { type: 'task_complete', last_agent_message: '빌드했습니다.\n자세히' })
  ]);
  assert.deepEqual([old.prompt.text, old.tools[0].target, old.tools[0].done, old.reply.text], ['빌드해 줘', 'make', true, '빌드했습니다.']);
  assert.deepEqual(patchFiles('*** Begin Patch\n*** Delete File: C:\\work\\demo\\x\\y.js\n*** End Patch', cwd), ['x/y.js']);
});

test('비밀 값: 요청 어디에라도 있으면 남기지 않고, 명령에서는 가린다. 보통 글은 남긴다', () => {
  const key = 'sk-ant-' + 'a'.repeat(30);
  const work = feed(applyClaudeWork, [user(0, '이 키로 불러 줘\n' + key), said(1, { type: 'text', text: '네, ' + key }, use('a', 'Bash', { command: 'curl -H "Authorization: Bearer ' + 'z'.repeat(20) + '"', description: 'curl ' + key }))]);
  assert.deepEqual(work.prompt, { text: null, hidden: true, at: T });
  assert.equal(work.reply.text, null);
  assert.ok(!JSON.stringify(work).includes('aaaaaa') && !JSON.stringify(work).includes('zzzzzz'));
  for (const text of ['password=hunter2222', 'https://me:pw1234@host/x', 'ghp_' + 'b'.repeat(36), '비밀번호는 qwer1234']) assert.ok(hasSecret(text), text);
  for (const text of ['토큰 사용량을 줄여 줘', 'password 입력란을 고쳐 줘', 'https://example.com/a:b', 'token 수를 세어 줘']) assert.ok(!hasSecret(text), text);
});

test('긴 요청은 200자까지, 도구는 최근 30개까지', () => {
  const lines = [user(0, '가'.repeat(500))];
  for (let i = 0; i < 50; i++) lines.push(said(i, use('t' + i, 'Grep', { pattern: 'p' + i })));
  const work = feed(applyClaudeWork, lines);
  assert.equal(work.prompt.text.length, 200);
  assert.deepEqual([work.tools.length, work.tools.at(-1).target], [30, 'p49']);
});

test('리더는 요청을 함께 주고, 실행 기록은 상태를 바꾸지 않고 적으며 파일에는 끈 설정대로 남긴다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-work-'));
  try {
    const sid = '11111111-2222-4333-8444-666666666666';
    const dir = path.join(root, 'projects', encodeClaudeProjectDir(cwd));
    fs.mkdirSync(dir, { recursive: true });
    const lines = [user(-600, '옛 요청'), user(5, '새 요청'), said(6, use('a', 'Edit', { file_path: 'C:\\work\\demo\\a.js' }))];
    fs.writeFileSync(path.join(dir, sid + '.jsonl'), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
    const { work } = await createSessionInfoReader({ claudeDir: root }).read({ provider: 'claude', sessionId: sid, cwd });
    assert.equal(work.prompt.text, '새 요청');

    const file = path.join(root, 'runs.json');
    const changes = [];
    let clock = T;
    const store = createRunStore({ file, now: () => clock, saveDelay: 0, onChange: (run, change) => changes.push(change.kind) });
    store.report({ kind: 'run-start', paneId: 'p', agent: 'claude' });
    clock += 1000; store.report({ kind: 'turn-start', paneId: 'p' });
    assert.equal(store.note('p', work), true);
    assert.equal(store.note('p', work), false, '같은 내용이면 다시 알리지 않는다');
    assert.equal(store.note('없는 패널', work), false);
    clock += 1000; store.report({ kind: 'turn-wait', paneId: 'p', waitKind: 'permission' });
    clock += 5000; store.report({ kind: 'turn-start', paneId: 'p' });
    const run = store.list().find(item => item.paneId === 'p');
    assert.deepEqual([run.status, run.prompt.text, run.files, run.tools.length], ['working', '새 요청', ['a.js'], 1]);
    assert.deepEqual(run.waits, [{ from: T + 2000, to: T + 7000, kind: 'permission' }]);
    assert.ok(changes.includes('work'));
    store.save();
    let saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([saved.version, saved.runs[0].prompt.text, 'tools' in saved.runs[0]], [2, '새 요청', false]);
    assert.ok(run.edits.length, '고친 파일의 경로와 시각은 메모리에만 있다');
    assert.equal('edits' in saved.runs[0], false);
    store.note('p', work, { keepText: false });
    store.save();
    assert.ok(!fs.readFileSync(file, 'utf8').includes('새 요청'), '저장을 끄면 파일에 없다');
    assert.equal(store.list()[0].prompt.text, '새 요청', '화면에는 이번 실행 동안 보인다');
    assert.equal(store.forgetText(), 1);

    // 옛(1판) 기록도 열리고 빈 값으로 채워진다.
    saved = { version: 1, runs: [{ ...saved.runs[0], version: undefined }] };
    for (const key of ['prompt', 'reply', 'files', 'pr', 'waits']) delete saved.runs[0][key];
    fs.writeFileSync(file, JSON.stringify(saved));
    const old = createRunStore({ file, now: () => clock });
    old.load();
    assert.deepEqual([old.list().length, old.list()[0].waits, old.list()[0].prompt], [1, [], null]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('IPC: 감시 중에 저장을 끄면 그 뒤에 읽은 것도 저장하지 않고, 같은 폴더에 같은 CLI가 둘이면 추정한 요청을 적지 않는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-work-ipc-'));
  const { EventEmitter } = require('node:events');
  const app = new EventEmitter();
  try {
    const sid = '11111111-2222-4333-8444-777777777777';
    const dir = path.join(root, 'projects', encodeClaudeProjectDir(cwd));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, sid + '.jsonl');
    fs.writeFileSync(file, JSON.stringify(user(5, '첫 요청')) + '\n');
    const handlers = {};
    const notes = [];
    require('../main/ipc/session-info.cjs')({ handle: (name, fn) => { handlers[name] = fn; }, send: () => {}, app, sessionBus: new EventEmitter(), readerOptions: { claudeDir: root },
      getRuns: () => ({ note: (key, work, options) => notes.push([key, work.prompt.text, options.keepText]), forgetText: () => 1 }) });
    const spec = { paneId: 'a', provider: 'claude', sessionId: sid, cwd, active: false };
    const session = await handlers['session-watch'](spec);
    assert.ok(!('work' in session), '글은 세션 정보로 따로 나가지 않는다');
    assert.deepEqual(notes, [['a', '첫 요청', true]]);
    assert.equal(handlers['session-forget-requests'](), 1);
    await new Promise(resolve => setTimeout(resolve, 1500)); // 멈춘 뒤 한 번 더 읽기
    assert.deepEqual(notes.at(-1), ['a', '첫 요청', false]);
    const count = notes.length;
    await handlers['session-watch']({ paneId: 'b', provider: 'claude', sessionId: null, cwd, active: false });
    assert.equal(notes.length, count, '누구의 요청인지 모르면 적지 않는다');
  } finally { app.emit('before-quit'); fs.rmSync(root, { recursive: true, force: true }); }
});

test('IPC: 기록을 읽은 뒤 감시를 걸기 전에 적힌 줄도 읽는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-work-gap-'));
  const { EventEmitter } = require('node:events');
  const app = new EventEmitter(), watch = fs.watch;
  try {
    const sid = '11111111-2222-4333-8444-888888888888', dir = path.join(root, 'projects', encodeClaudeProjectDir(cwd)), file = path.join(dir, sid + '.jsonl');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(user(5, '첫 요청')) + '\n');
    fs.watch = (...args) => { fs.appendFileSync(file, JSON.stringify(said(6, use('b', 'Bash', { command: 'npm test' }))) + '\n'); return watch(...args); };
    const handlers = {}, tools = [];
    require('../main/ipc/session-info.cjs')({ handle: (name, fn) => { handlers[name] = fn; }, send: () => {}, app, sessionBus: new EventEmitter(), readerOptions: { claudeDir: root },
      getRuns: () => ({ note: (key, work) => tools.push(work.tools.map(tool => tool.name).join()) }) });
    await handlers['session-watch']({ paneId: 'a', provider: 'claude', sessionId: sid, cwd, active: true });
    assert.deepEqual(tools, ['']);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(tools.at(-1), 'Bash');
  } finally { fs.watch = watch; app.emit('before-quit'); fs.rmSync(root, { recursive: true, force: true }); }
});
