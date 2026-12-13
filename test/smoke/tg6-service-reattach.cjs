// T22-b(실행 서비스, 옵트인 기능을 시험 프로필에서만 켠다): 앱을 강제로 끈 뒤 다시 켜도 셸이 살아 있고
// 같은 패인 ID로 다시 붙어 출력을 재생하며 입력이 된다. 많은 출력(흐름 제어·ack)이 서비스를 거쳐도 막히지 않는다.
// 탭을 닫으면 서비스의 PTY도 끝난다. 끝나면 서비스를 끄고 꺼진 상태로 다시 띄워 뒤 시나리오에 영향이 없게 한다.
module.exports = async ({ evaluate, waitFor, sleep, assert, fs, path, fixtures, profile, restart }) => {
  const client = require('../../main/service/client.cjs');
  const settings = path.join(profile, 'service-settings.json');
  const paneText = id => evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});if(!p)return null;const b=p.terminal.buffer.active;let t='';for(let i=0;i<b.length;i++)t+=(b.getLine(i)?.translateToString(true)??'')+'\\n';return t;})()`);
  const cli = async () => client.connect(client.locate(profile), { kind: 'cli' });
  fs.writeFileSync(settings, JSON.stringify({ enabled: true }));
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s=>s.running&&s.state==="connected")'), 'service connected', 20000);
    const info = client.locate(profile);
    assert.ok(info && info.pid, 'service connection file');
    const id = await evaluate(`(async()=>{const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());window.__svc=p;return p.id;})()`);
    await waitFor(() => evaluate('__svc.running&&__svc.atPrompt'), 'service shell ready', 60000);
    await evaluate(`api.input(__svc.id,'echo SVC-MARK-1\\r').then(()=>true)`);
    await waitFor(async () => /\nSVC-MARK-1\n/.test(await paneText(id) ?? ''), 'first marker echoed', 20000);
    const historyId = await evaluate('historyIdFor(__svc.tab)');
    await evaluate('saveWorkbenchLayout(); true');
    await sleep(800);

    // 강제 종료(창·main 모두). 서비스와 그 셸은 남아야 한다.
    await restart();
    const after = client.locate(profile);
    assert.equal(after?.pid, info.pid, '같은 서비스 프로세스가 계속 돈다');
    await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.running`), 'reattached pane', 30000);
    const reattached = await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});return {live:p.attachedLive===true,history:historyIdFor(p.tab)};})()`);
    assert.deepEqual(reattached, { live: true, history: historyId }, '같은 패인 ID·기록 ID로 다시 붙음');
    await waitFor(async () => /SVC-MARK-1/.test(await paneText(id) ?? ''), 'replayed output', 15000);
    await evaluate(`api.input(${JSON.stringify(id)},'echo SVC-MARK-2\\r').then(()=>true)`);
    await waitFor(async () => /\nSVC-MARK-2\n/.test(await paneText(id) ?? ''), 'input after reattach', 20000);

    // 많은 출력: 서비스 펌프의 흐름 제어가 창의 ack로 풀리며 끝까지 온다.
    const started = Date.now();
    await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});p.atPrompt=false;return api.input(p.id,'1..30000 | % { "flood-line-$_" }; echo SVC-FLOOD-DONE\\r').then(()=>true);})()`);
    await waitFor(async () => /\nSVC-FLOOD-DONE\n/.test(await paneText(id) ?? ''), 'flood finished', 120000);
    console.log('tg6 flood 30000 lines ms', Date.now() - started);
    assert.match(await paneText(id), /flood-line-30000/);

    // 탭을 닫으면 서비스의 PTY도 끝난다.
    const conn = await cli();
    assert.equal((await conn.request('live')).executions.some(e => e.id === id), true);
    await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, { confirm: false }); true`);
    await waitFor(async () => !(await conn.request('live')).executions.some(e => e.id === id), 'service pty closed with tab', 15000);
    conn.close();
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
    await restart();
  }
};
