// T22-b(실행 서비스, 옵트인 기능을 시험 프로필에서만 켠다): 앱을 강제로 끈 뒤 다시 켜도 셸이 살아 있고
// 같은 패인 ID로 다시 붙어 출력을 재생하며 입력이 된다. 많은 출력(흐름 제어·ack)이 서비스를 거쳐도 막히지 않는다.
// 탭을 닫으면 서비스의 PTY도 끝난다. 끝나면 서비스를 끄고 꺼진 상태로 다시 띄워 뒤 시나리오에 영향이 없게 한다.
module.exports = async ({ evaluate, waitFor, sleep, assert, fs, path, fixtures, profile, restart }) => {
  const client = require('../../main/service/client.cjs');
  const settings = path.join(profile, 'service-settings.json');
  const priorExe = await evaluate("localStorage.getItem('agent-exe-claude')");
  const paneText = id => evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});if(!p)return null;const b=p.terminal.buffer.active;let t='';for(let i=0;i<b.length;i++)t+=(b.getLine(i)?.translateToString(true)??'').trimEnd()+'\\n';return t;})()`);
  const tailText = (id, count = 40) => evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});if(!p)return null;const b=p.terminal.buffer.active;let t='';for(let i=Math.max(0,b.length-${count});i<b.length;i++)t+=(b.getLine(i)?.translateToString(true)??'').trimEnd()+'\\n';return t;})()`);
  const cli = async () => client.connect(client.locate(profile), { kind: 'cli' });
  fs.writeFileSync(settings, JSON.stringify({ enabled: true }));
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s=>s.running&&s.state==="connected")'), 'service connected', 20000);
    const info = client.locate(profile);
    assert.ok(info && info.pid, 'service connection file');
    // 독립 작업 승인 조정자가 서비스 안에서 돈다(T22-c).
    const jobsState = await waitFor(async () => { const c = await cli(); try { const s = await c.request('jobs-state'); return s.hosted ? s : null; } finally { c.close(); } }, 'jobs coordinator hosted in service', 15000);
    // S2: 승인 대기 작업을 만든다. 창을 강제로 꺼도 대기가 남고 자동 승인되지 않는다(아래 다시 켠 뒤 확인).
    const jobs = require('../../main/local-client.cjs').createClient(profile).jobs;
    const marker = path.join(profile, 'tg6-job-result.txt');
    const job = await jobs.schedule({ id: require('node:crypto').randomUUID(), cwd: profile, executable: process.execPath,
      args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'1')`] });
    assert.equal(job.state, 'awaiting_approval');
    assert.equal(job.service, jobsState.epoch, '서비스 안의 조정자가 받음');
    const id = await evaluate(`(async()=>{const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());window.__svc=p;return p.id;})()`);
    await waitFor(() => evaluate('__svc.running&&__svc.atPrompt'), 'service shell ready', 60000);
    await evaluate(`api.input(__svc.id,'echo SVC-MARK-1\\r').then(()=>true)`);
    await waitFor(async () => /\nSVC-MARK-1\n/.test(await paneText(id) ?? ''), 'first marker echoed', 20000);
    // 서비스가 가진 터미널에서도 프로그램이 상태 신호를 물으면 답이 도착한다(OSC 7501).
    const probe = require('../program-status-probe.cjs').write(fs, path, profile);
    await evaluate(`api.input(__svc.id, ${JSON.stringify(probe.command + '\r')}).then(()=>true)`);
    await waitFor(() => probe.result(), 'service answers program status', 20000);
    assert.equal(probe.result().answered, true, JSON.stringify(probe.result()));
    const historyId = await evaluate('historyIdFor(__svc.tab)');
    await evaluate('saveWorkbenchLayout(); true');
    await sleep(800);

    // 강제 종료(창·main 모두). 서비스와 그 셸은 남아야 한다.
    await restart();
    const after = client.locate(profile);
    assert.equal(after?.pid, info.pid, '같은 서비스 프로세스가 계속 돈다');
    // S2: 창이 죽은 동안에도 승인 대기 유지, 자동 승인 0. 세대(순번)가 다른 승인은 거절, 맞는 승인 한 번만 실행.
    assert.equal(jobs.inspect(job.id).state, 'awaiting_approval');
    assert.equal(fs.existsSync(marker), false, '자동 승인 없음');
    await assert.rejects(jobs.approve(job.id, job.seq + 1));
    await jobs.approve(job.id, job.seq);
    assert.equal((await jobs.wait(job.id, 15000)).state, 'done');
    assert.equal(fs.readFileSync(marker, 'utf8'), '1');
    await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.running`), 'reattached pane', 30000);
    const reattached = await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});return {live:p.attachedLive===true,history:historyIdFor(p.tab)};})()`);
    assert.deepEqual(reattached, { live: true, history: historyId }, '같은 패인 ID·기록 ID로 다시 붙음');
    await waitFor(async () => /SVC-MARK-1/.test(await paneText(id) ?? ''), 'replayed output', 15000);
    await evaluate(`api.input(${JSON.stringify(id)},'echo SVC-MARK-2\\r').then(()=>true)`);
    await waitFor(async () => /\nSVC-MARK-2\n/.test(await paneText(id) ?? ''), 'input after reattach', 20000);
    // PowerShell 프롬프트가 다시 준비된 뒤 대량 출력 명령을 보내야 느린 CI에서 입력이 프롬프트 재그리기에 묻히지 않는다.
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), 'prompt ready before flood', 20000);

    // 많은 출력: 서비스 펌프의 흐름 제어가 창의 ack로 풀리며 끝까지 온다.
    // 대량 출력 중 매 100ms마다 전체 스크롤백을 CDP로 복사하면 느린 CI 렌더러가 굶어 120초를 넘길 수 있으므로 마지막 40줄만 400ms 간격으로 확인한다.
    const started = Date.now();
    await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});p.atPrompt=false;return api.input(p.id,'1..30000 | % { "flood-line-$_" }; echo SVC-FLOOD-DONE\\r').then(()=>true);})()`);
    try {
      await waitFor(async () => {
        // 좁은 터미널에서는 입력한 명령의 끝부분도 줄이 바뀌어 'SVC-FLOOD-DONE'만 있는 줄이 된다. 마지막 출력 바로 뒤의 것만 끝으로 본다.
        if (/flood-line-30000\nSVC-FLOOD-DONE\n/.test(await tailText(id, 40) ?? '')) return true;
        await sleep(300);
        return false;
      }, 'flood finished', 180000);
    } catch (err) {
      const tail = (await tailText(id, 8).catch(() => '') ?? '').trim();
      throw new Error(`${err.message} (tail=${JSON.stringify(tail)})`);
    }
    console.log('tg6 flood 30000 lines ms', Date.now() - started);
    assert.match(await tailText(id, 80), /flood-line-30000/);

    // 탭을 닫으면 서비스의 PTY도 끝난다.
    const conn = await cli();
    assert.equal((await conn.request('live')).executions.some(e => e.id === id), true);
    await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, { confirm: false }); true`);
    await waitFor(async () => !(await conn.request('live')).executions.some(e => e.id === id), 'service pty closed with tab', 15000);
    conn.close();

    // 채팅(T22-c): 턴 도중 앱을 강제로 꺼도 서비스가 턴을 끝까지 돌리고, 다시 켠 탭이 그 턴을 처음부터 이어 받는다(중복 없음).
    // 가짜 Claude CLI(네트워크·비용 없음): 600ms마다 조각 하나, 10개.
    const fakeDir = path.join(profile, 'fake-chat');
    fs.mkdirSync(fakeDir, { recursive: true });
    for (const file of ['fake-chat.cjs', 'claude.cmd']) fs.copyFileSync(path.join(__dirname, '..', 'fixtures', 'fake-chat', file), path.join(fakeDir, file));
    const chatId = await evaluate(`(async()=>{
      localStorage.setItem('agent-exe-claude', ${JSON.stringify(path.join(fakeDir, 'claude.cmd'))});
      const ctl = openAgentChatTab({ provider: 'claude', cwd: ${JSON.stringify(fixtures[0].cwd)} });
      window.__chat = ctl;
      ctl.dispatchTurn('서비스 재연결 시험', []);
      return ctl.chatId;
    })()`);
    const turnText = `(()=>{const c=window.hermitAgentChat.activeChats.get(${JSON.stringify(chatId)});const t=c?.turns.at(-1);return t?{text:t.assistantText,status:t.status}:null;})()`;
    await waitFor(async () => /part-2 /.test((await evaluate(turnText))?.text ?? ''), 'chat streaming before restart', 30000);
    await sleep(1500);   // 대화 저장(진행 중 상태)과 배치 저장
    await evaluate('saveWorkbenchLayout(); true');
    await restart();
    const turn = await waitFor(async () => { const t = await evaluate(turnText); return t?.status === 'done' ? t : null; }, 'restored chat turn finished', 40000);
    const parts = turn.text.match(/part-\d+ /g) ?? [];
    assert.deepEqual(parts, Array.from({ length: 10 }, (_, i) => 'part-' + (i + 1) + ' '), '다시 켠 탭이 턴 전체를 순서대로 한 번씩 받음: ' + turn.text);

    // T22-e: 설정의 상태 글자, '모든 실행 끝내기'(시험은 확인 생략), --tray-only(창 숨김·서비스 연결).
    const shellId = await evaluate(`(async()=>{const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());window.__svc2=p;return p.id;})()`);
    await waitFor(() => evaluate('__svc2.running&&__svc2.atPrompt'), 'second service shell', 60000);
    await evaluate('openAppSettings(); hermitSettingsHub.selectPage("service"); true');
    await waitFor(() => evaluate('byId("execution-service-state").textContent.startsWith("다음 시작 사용 · 실행 중 · 켜짐 · 연결됨")'), 'settings show service state', 10000);
    assert.equal(await evaluate('appSettingsForm.elements["execution-service"].checked'), true);
    await evaluate('appSettings.close(); true');
    const stopped = await evaluate('api.serviceStopAll({ confirm: false })');
    assert.equal(stopped.stopped, true);
    // 서비스 모드에서 연 터미널은 모두 서비스 것이다(보이는 작업 세션 탭의 셸 포함).
    assert.ok(stopped.ptys >= 1, 'stop-all이 끝낸 PTY ' + stopped.ptys);
    await waitFor(() => evaluate(`!panes.get(${JSON.stringify(shellId)})?.running`), 'stop-all ended the shell', 15000);
    await waitFor(async () => { const c = await cli(); try { return (await c.request('live')).executions.length === 0; } finally { c.close(); } }, 'no service executions left', 15000);
    await restart(['--tray-only']);
    const trayState = await waitFor(() => evaluate('api.serviceState().then(s=>s.state==="connected"?s:null)'), 'tray-only service connected', 20000);
    assert.equal(trayState.trayOnly, true);
    assert.equal(trayState.visible, false, '--tray-only는 창을 보이지 않는다');
  } finally {
    fs.rmSync(settings, { force: true });
    // 시험 프로필의 서비스만 끈다.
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
    // 강제 재시작 뒤에도 다음 작업이 채팅 전용 CLI로 열리지 않아야 한다.
    await evaluate(priorExe === null ? "localStorage.removeItem('agent-exe-claude'); 0" : `localStorage.setItem('agent-exe-claude', ${JSON.stringify(priorExe)}); 0`);
    await waitFor(() => (JSON.parse(fs.readFileSync(path.join(profile, 'workbench-state.json'), 'utf8')).values['agent-exe-claude'] ?? null) === priorExe, 'restore Claude executable');
    await restart();
    assert.equal(await evaluate("localStorage.getItem('agent-exe-claude')"), priorExe);
  }
};
