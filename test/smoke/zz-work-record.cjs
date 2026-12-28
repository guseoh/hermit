// P1 작업 기록 끝에서 끝까지: 실제 훅 + 지어낸 Claude 대화 기록 → 요청·지금 고치는 파일·답·기다린 구간이 화면이 읽는 실행 기록에 온다.
// 작업 저장소의 판정이 화면의 판정과 같은지, 폴더 없는 탭에서도 모든 자리의 폴더가 같은지도 본다.
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures, path, fs, profile }) => {
  const id = JSON.stringify(fixtures[1].id);
  const cwd = fixtures[1].cwd;
  const runId = '7c6b5a4d-3e2f-4a1b-9c8d-0e1f2a3b4c5d';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''");
  await evaluate(`(async () => {
    const existing = sessionTabs.get(${id});
    if (existing && !existing.activePane?.atPrompt) await closeTab(existing, { confirm: false });
    await openTaskSession(tasks.find(t => t.id === ${id}));
    return true;
  })()`);
  const pane = 'sessionTabs.get(' + id + ').activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'claude sample at prompt', 60000);
  const saved = await evaluate(`(() => { const p = ${pane}; return { agentState: p.agentState ?? null, agentName: p.agentName ?? null }; })()`);
  const mark = text => evaluate(`new Promise(resolve => ${pane}.terminal.write("\\x1b]777;workbench-agent;${text}\\x07", resolve)).then(() => true)`);
  const runHook = event => evaluate(`api.input(${pane}.id, "$env:HERMIT_RUN_ID='${runId}'; & '${hook.replace(/\\/g, '\\\\')}' ${event}\\r").then(() => true)`);
  const run = () => evaluate(`(() => { const r = liveRuns.get('${runId}'); return r ? { status: r.status, prompt: r.prompt, reply: r.reply, files: r.files, tools: r.tools, waits: r.waits } : null; })()`);
  const state = () => evaluate(`(() => { const p = ${pane}; return [paneItem(p).state, hermitWork.view(p.id).state]; })()`);
  const both = async want => (await state()).every(item => item === want);

  const { encodeClaudeProjectDir } = require('../../main/handoff-context.cjs');
  const dir = path.join(profile, 'claude-config', 'projects', encodeClaudeProjectDir(cwd));
  // 작업에 대화 ID가 있으면 그 기록만 읽는다(다른 대화로 넘어가지 않는다).
  const session = await evaluate(`tasks.find(t => t.id === ${id}).sessionId ?? null`);
  const file = path.join(dir, (session ?? '33333333-4444-4555-8666-777777777777') + '.jsonl');
  const write = (...lines) => fs.appendFileSync(file, lines.map(line => JSON.stringify({ timestamp: new Date().toISOString(), ...line })).join('\n') + '\n');
  const mismatches = await evaluate('hermitWork.mismatches().length');
  try {
    await mark('started;claude;' + runId);
    await waitFor(() => both('starting'), 'starting');
    await waitFor(() => both('idle'), 'idle before the first request');
    fs.mkdirSync(dir, { recursive: true });
    write({ type: 'user', message: { role: 'user', content: '정렬을 고쳐 줘\n자세한 설명' }, origin: { kind: 'human' } });
    await runHook('claude-prompt');
    await waitFor(() => both('working'), 'working in both');
    await waitFor(async () => (await run())?.prompt?.text === '정렬을 고쳐 줘', 'request first line');

    // 파일 고치기를 시작하고 3초 안에 이름이 보인다.
    const at = Date.now();
    write({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tool-1', name: 'Edit', input: { file_path: path.join(cwd, 'src', 'sort.js') } }] } });
    await waitFor(async () => (await run())?.tools?.at(-1)?.file === 'src/sort.js', 'file being edited');
    const took = Date.now() - at;
    assert.ok(took < 3000, '고치는 파일 표시까지 ' + took + 'ms');

    await runHook('claude-notification');
    await waitFor(() => both('waiting'), 'waiting in both');
    await sleep(3000); // 두 판정의 차이는 2초 넘게 이어져야 기록된다(MISMATCH_DWELL_MS). 그보다 오래 둔다.
    await runHook('claude-prompt');
    await waitFor(() => both('working'), 'working again');
    const wait = (await run()).waits.at(-1);
    assert.ok(wait.to - wait.from >= 500, '기다린 구간');
    write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }] } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '정렬을 고쳤습니다.\n이유' }] } });
    await runHook('claude-stop');
    await waitFor(async () => (await run())?.reply?.text === '정렬을 고쳤습니다.', 'reply first line');
    const done = await run();
    assert.deepEqual([done.files, done.tools.at(-1).done, done.tools.at(-1).isError], [['src/sort.js'], true, false]);
    await waitFor(async () => { const [a, b] = await state(); return a === b; }, 'same after done');

    // 저장을 끄면 저장한 글이 지워진다.
    await sleep(800);
    const stored = () => { try { return fs.readFileSync(path.join(profile, 'runs', 'runs.json'), 'utf8'); } catch { return ''; } };
    assert.ok(stored().includes('정렬을 고쳐 줘'));
    const setting = on => evaluate(`(() => { const box = appSettingsForm.elements['keep-requests']; box.checked = ${on}; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await setting(false);
    await waitFor(() => !stored().includes('정렬을 고쳐 줘') && !stored().includes('정렬을 고쳤습니다'), 'stored text forgotten');
    await setting(true);

    // 에이전트 탭은 셸이 뜨는 동안 두 판정 모두 '시작 중'이고, CLI를 띄우지 못하면 시작 중이 풀린다.
    await evaluate(`openWorkspace(${JSON.stringify(cwd)}, 'claude', undefined, undefined, workAreaFor(), false).then(() => true)`);
    const agentTab = '[...panes.values()].at(-1)';
    const agentStates = () => evaluate(`(() => { const p = ${agentTab}; return [paneItem(p).state, hermitWork.view(p.id)?.state, Boolean(p.shellStartPending)]; })()`);
    assert.deepEqual(await agentStates(), ['starting', 'starting', true]);
    await waitFor(async () => { const [a, b, pending] = await agentStates(); return !pending && a === b && a !== 'starting'; }, 'agent tab start settled', 20000);
    await evaluate(`closeTab(${agentTab}.tab, { confirm: false })`).catch(() => {});

    // 폴더 없는 탭(Git 개요)에서도 마지막 터미널의 폴더를 모든 자리가 함께 쓴다.
    const before = await evaluate('reviewCwd()');
    assert.equal(path.resolve(before).toLowerCase(), path.resolve(cwd).toLowerCase());
    await evaluate('(async () => { await openGitOverview(); return true; })()');
    assert.deepEqual(await evaluate('[reviewCwd(), workFolder()]'), [before, before], 'Git 개요 탭');
    await sleep(2600);
    assert.equal(await evaluate('hermitWork.mismatches().length'), mismatches, JSON.stringify(await evaluate('hermitWork.mismatches().slice(-3)')));
  } finally {
    await evaluate(`(async () => { const overview = focusedPanel.workArea?.current; if (overview && !overview.panes) await closeTab?.(overview, { confirm: false }); return true; })()`).catch(() => {});
    await mark('returned;0').catch(() => {});
    fs.rmSync(file, { force: true });   // 뒤의 지난 대화 시나리오가 이 기록을 세지 않게
    await evaluate(`(() => { const p = ${pane}; p.agentState = ${JSON.stringify(saved.agentState)} ?? undefined; p.agentName = ${JSON.stringify(saved.agentName)} ?? undefined; return true; })()`).catch(() => {});
  }
};
