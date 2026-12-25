// T23 S4·S5(실행 서비스, 시험 프로필에서만 켬):
// S4 서비스를 강제로 죽이면(출력 중·승인 대기 중) 창이 새 서비스에 다시 붙고, 붙어 있던 터미널은 '서비스 장애로 끝남',
//    끝난 실행을 알리며 자동 재실행 0, 승인 대기는 결과 미확인으로 남고 승인이 거절된다. 상태 파일이 손상되면 .corrupt로 보관.
// S5 서비스를 끄고 다시 켜면 새 터미널은 앱(main)이 직접 띄우고, 서비스 때 쓰던 탭의 기록은 그대로 보인다.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fs, path, fixtures, profile, restart }) => {
  const client = require('../../main/service/client.cjs');
  const { paths } = require('../../main/service/server.cjs');
  const files = paths(profile);
  const settings = path.join(profile, 'service-settings.json');
  const paneText = id => evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});if(!p)return null;const b=p.terminal.buffer.active;let t='';for(let i=0;i<b.length;i++)t+=(b.getLine(i)?.translateToString(true)??'')+'\\n';return t;})()`);
  const cli = async () => client.connect(client.locate(profile), { kind: 'cli' });
  // 출력이 오지 않을 때 어디서 끊겼는지 가른다: 창에 보인 글, 서비스가 받은 글(1초 사이에 늘었는지), 입력이 거절된 기록.
  // api.input은 답이 없는 단방향이라 거절은 앱 로그에만 남는다.
  const floodState = async id => {
    const c = await cli();
    try {
      const end = async () => (await c.request('live')).executions.find(e => e.id === id)?.end ?? null;
      const before = await end();
      await sleep(1000);
      const after = await end();
      const output = after == null ? null : (await c.request('output-read', { id, after: Math.max(0, after - 300) })).text;
      let log = '';
      try { log = fs.readFileSync(path.join(profile, 'logs', 'hermit.log'), 'utf8'); } catch {}
      return JSON.stringify({ pane: (await paneText(id) ?? '').trimEnd().slice(-300), service: { before, after, output },
        inputErrors: log.split('\n').filter(line => /service.*\binput /.test(line)).slice(-5) });
    } finally { c.close(); }
  };
  const newEpoch = old => waitFor(async () => {
    const state = await evaluate('api.serviceState()');
    const info = client.locate(profile);
    return state.state === 'connected' && info && info.epoch !== old ? info : null;
  }, 'reconnected to a new service', 40000);
  fs.writeFileSync(settings, JSON.stringify({ enabled: true }));
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s=>s.state==="connected")'), 'service connected', 20000);
    const first = client.locate(profile);
    // §5.6: 서비스 셸을 Git 저장소에서 연다. 시작 때 증거(HEAD·변경 지문)가 체크포인트에 남는다.
    const repoDir = path.join(profile, 'tg7-repo');
    const gitIn = (...args) => require('node:child_process').execFileSync('git', ['-C', repoDir, ...args], { stdio: 'ignore' });
    fs.mkdirSync(repoDir, { recursive: true });
    gitIn('init', '-q'); gitIn('config', 'user.email', 'smoke@example.com'); gitIn('config', 'user.name', 'smoke');
    fs.writeFileSync(path.join(repoDir, 'a.txt'), '1\n'); gitIn('add', '.'); gitIn('commit', '-q', '-m', 'init');
    const id = await evaluate(`(async()=>{const p=await newShellTab(${JSON.stringify(repoDir)},workAreaFor());window.__rec=p;return p.id;})()`);
    await waitFor(() => evaluate('__rec.running&&__rec.atPrompt'), 'service shell ready', 60000);
    await evaluate(`api.input(__rec.id,'echo REC-MARK-A\\r').then(()=>true)`);
    await waitFor(async () => /\nREC-MARK-A\n/.test(await paneText(id) ?? ''), 'marker echoed', 20000);
    const historyId = await evaluate('historyIdFor(__rec.tab)');
    await waitFor(() => { try { return JSON.parse(fs.readFileSync(files.state, 'utf8')).executions.some(e => e.id === id && e.evidence?.head); } catch { return false; } }, 'evidence checkpointed', 15000);
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'changed by the run\n');   // 실행 중 Git 변경

    // 승인 대기 중 지점: 서비스 안 조정자가 받은 작업.
    await waitFor(async () => { const c = await cli(); try { return (await c.request('jobs-state')).hosted; } finally { c.close(); } }, 'jobs hosted', 15000);
    const jobs = require('../../main/local-client.cjs').createClient(profile).jobs;
    const marker = path.join(profile, 'tg7-unexpected.txt');
    const job = await jobs.schedule({ id: require('node:crypto').randomUUID(), cwd: profile, executable: process.execPath,
      args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'1')`] });
    assert.equal(job.worker, first.pid);

    // 출력 중 지점: 긴 출력을 내는 동안 서비스를 강제로 죽인다(정리 처리기 없이 끝남).
    await evaluate(`api.input(__rec.id,'1..2000000 | % { "crash-line-$_" }\\r').then(()=>true)`);
    // 볼 것은 '출력이 나오는 중'이다. 줄 수를 정해 기다리면 PC가 바쁠 때(초당 몇 줄) 시간 초과가 난다. 줄 번호가 늘어나는 것을 두 번 본다.
    const lastLine = async () => Number([...(await paneText(id) ?? '').matchAll(/^crash-line-(\d+)$/gm)].at(-1)?.[1] ?? 0);
    try {
      const seen = await waitFor(lastLine, 'flooding before crash', 30000);
      await waitFor(async () => await lastLine() > seen, 'flood still running', 30000);
    } catch (error) { error.message += '\n' + await floodState(id).catch(e => '상태를 읽지 못함: ' + e.message); throw error; }
    process.kill(first.pid);
    const second = await newEpoch(first.epoch);
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.exitReason === 'service-lost'`), 'pane ended by service loss', 20000);
    assert.equal(await evaluate(`panes.get(${JSON.stringify(id)}).running`), false);
    await waitFor(() => evaluate('recentNotices.some(n => /비정상 종료되어 터미널 \\d+개가 끝났습니다/.test(n.text))'), 'recovered notice', 20000);
    await waitFor(() => evaluate('recentNotices.some(n => n.text.startsWith("결과 미확인 · 변경 대조 필요: tg7-repo") && n.text.includes("Git 변경이 있었습니다"))'), 'changed-after-crash notice', 20000);
    {
      const c = await cli();
      try {
        assert.equal((await c.request('live')).executions.length, 0, '자동 재실행 0');
        assert.deepEqual((await c.request('recovered')).recovered, [], '알린 뒤 비움');
      } finally { c.close(); }
    }
    await waitFor(() => jobs.inspect(job.id).state === 'uncertain', 'approval uncertain after crash', 15000);
    await assert.rejects(jobs.approve(job.id, job.seq));
    assert.equal(fs.existsSync(marker), false, '죽은 서비스의 승인 대기는 실행되지 않는다');

    // 상태 파일 손상: 고장 낸 뒤 다시 죽이면 새 서비스가 .corrupt로 보관하고 알린다.
    // 시작 때 Git 증거를 읽지 못한 실행도 함께 남긴다: 변경이 없는 것처럼 조용히 넘기지 않고 확인하지 못했다고 알린다.
    fs.writeFileSync(files.recovered, JSON.stringify([{ kind: 'pty', id: 'tg7-unknown', cwd: repoDir, meta: null, evidence: { unknown: true }, reason: 'service-stopped' }]));
    fs.writeFileSync(files.state, '{broken');
    process.kill(second.pid);
    await newEpoch(second.epoch);
    assert.ok(fs.readdirSync(files.folder).some(name => name.startsWith('state.json.corrupt-')), '.corrupt 보관');
    await waitFor(() => evaluate('recentNotices.some(n => n.text.includes("상태 파일이 손상"))'), 'corrupt notice', 20000);
    await waitFor(() => evaluate('recentNotices.some(n => n.text.startsWith("결과 미확인 · 변경 대조 필요: tg7-repo") && n.text.includes("확인하지 못했습니다"))'), 'unknown-evidence notice', 20000);
    await shot('service-evidence-unknown');

    // S5: 끄고 복귀. 기록을 저장하고, 서비스(실행 없음)를 끈 뒤 꺼진 설정으로 다시 켠다.
    await evaluate('window.hermitHistory.flush(); saveWorkbenchLayout(); true');
    await sleep(500);
    fs.rmSync(settings, { force: true });
    {
      const gui = await client.connect(client.locate(profile), { kind: 'gui' });
      await gui.request('shutdown', { mode: 'if-idle' }).catch(() => {});
      gui.close();
    }
    for (let i = 0; i < 40 && client.locate(profile); i++) await sleep(100);
    await restart();
    assert.equal((await evaluate('api.serviceState()')).running, false, '서비스를 쓰지 않는다');
    // 'if-idle' 종료는 서비스가 정리 중이면 늦어진다. 옛 앱(서비스 주인)이 살아 있을 때 끝내면 다시 띄우므로, 새 앱이 뜬 뒤
    // 남은 옛 서비스를 기다렸다 끝낸다. 그래야 마지막 확인이 '새 터미널이 서비스를 띄우지 않음'을 본다.
    for (let i = 0; i < 100 && client.locate(profile); i++) await sleep(100);
    { const left = client.locate(profile); if (left) { try { process.kill(left.pid); } catch {} for (let i = 0; i < 50 && client.locate(profile); i++) await sleep(100); } }
    const restored = await waitFor(() => evaluate(`[...panes.values()].find(p => historyIdFor(p.tab) === ${JSON.stringify(historyId)} && p.running)?.id ?? null`), 'restored tab from service mode', 30000);
    // 저장 기록은 마지막 1,000줄이라 앞의 표식은 긴 출력에 밀려났을 수 있다. 서비스 때 마지막 출력과 구분선이 보이면 된다.
    await waitFor(async () => { const text = await paneText(restored) ?? ''; return /crash-line-\d+/.test(text) && text.includes('— 이전 세션 기록'); }, 'saved history kept after rollback', 15000);
    const local = await evaluate(`(async()=>{const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());window.__loc=p;return p.id;})()`);
    await waitFor(() => evaluate('__loc.running&&__loc.atPrompt'), 'local shell ready', 60000);
    // 재시작 직후에는 프롬프트 신호가 PSReadLine이 입력을 받기 전에 올 수 있어, 첫 입력이 사라지면 한 번 더 보낸다.
    const marked = async () => /\nLOCAL-MARK\r?\n/.test(await paneText(local) ?? '');
    for (let attempt = 0; attempt < 3 && !await marked(); attempt++) {
      await evaluate(`api.input(__loc.id,'echo LOCAL-MARK\\r').then(()=>true)`);
      try { await waitFor(marked, 'local shell works', 8000); } catch (error) { if (attempt === 2) throw error; }
    }
    assert.equal(client.locate(profile), null, '새 터미널은 앱이 직접 띄움(서비스 없음)');
  } finally {
    fs.rmSync(settings, { force: true });
    const info = client.locate(profile);
    if (info) {
      try {
        const gui = await client.connect(info, { kind: 'gui' });
        await gui.request('shutdown', { mode: 'stop-all' }).catch(() => {});
        await sleep(500);
        await gui.request('shutdown', { mode: 'if-idle' }).catch(() => {});
        gui.close();
      } catch {}
      for (let i = 0; i < 40 && client.locate(profile); i++) await sleep(100);
      if (client.locate(profile)) { try { process.kill(info.pid); } catch {} }
    }
    if (await evaluate('api.serviceState().then(s=>s.running)').catch(() => true)) await restart();
  }
};
