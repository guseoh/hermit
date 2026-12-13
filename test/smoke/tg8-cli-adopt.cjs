// T24-b(실행 서비스, 시험 프로필에서만 켬): 창이 켜진 채 CLI(공통 API)가 터미널을 열면 창이 탭으로 받아들이고,
// CLI 입력이 그 탭에 보이며, CLI가 끝내면 탭도 끝난다. 창이 붙어 있어도 CLI 입력이 소유권 때문에 막히지 않는다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, fixtures, profile, restart, sleep }) => {
  const client = require('../../main/service/client.cjs');
  const { createLocalApi } = require('../../main/local-api.cjs');
  const { createControlStore } = require('../../main/control-store.cjs');
  const settings = path.join(profile, 'service-settings.json');
  const paneText = id => evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)});if(!p)return '';const b=p.terminal.buffer.active;let t='';for(let i=0;i<b.length;i++)t+=(b.getLine(i)?.translateToString(true)??'')+'\\n';return t;})()`);
  fs.writeFileSync(settings, JSON.stringify({ enabled: true }));
  const control = createControlStore(profile, { env: {} });
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s=>s.state==="connected")'), 'service connected', 20000);
    const api = createLocalApi({ root: profile, env: {} });
    control.set({ start: true, input: true }, 'test');
    const started = await api.start('shell', fixtures[0].cwd);
    assert.equal(started.ok, true, JSON.stringify(started));
    assert.equal(started.via, 'service');
    const id = started.execution.id;
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.running === true`), 'gui adopted cli terminal', 20000);
    await waitFor(() => evaluate('recentNotices.some(n => n.text.startsWith("CLI가 터미널을 열었습니다"))'), 'adopt notice', 10000);
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), 'adopted shell prompt', 60000);
    const sent = await api.input(id, 'echo ADOPT-$((6*7))');
    assert.equal(sent.ok, true, JSON.stringify(sent));
    await waitFor(async () => /\nADOPT-42\n/.test(await paneText(id)), 'cli input visible in gui tab', 20000);
    // 창에서 사람이 쳐도(창 입력) 되고, 그 뒤 잠깐은 창이 소유권을 가진다.
    await evaluate(`api.input(${JSON.stringify(id)},'echo GUI-$((5*5))\\r').then(()=>true)`);
    await waitFor(async () => /\nGUI-25\n/.test(await paneText(id)), 'gui input still works', 20000);
    // 창이 막 입력한 직후: 바로는 busy, 기다리면(창의 저절로 잡은 소유권 3초) CLI가 쓴다.
    const busy = await api.input(id, 'echo NOW', { waitBusyMs: 0 });
    assert.equal(busy.ok ? 'ok' : busy.error.code, 'busy', '창이 막 입력한 직후 CLI는 busy(단일 입력 소유권)');
    const waited = Date.now();
    const later = await api.input(id, 'echo LATER-$((3*3))');
    assert.equal(later.ok, true, JSON.stringify(later));
    assert.ok(Date.now() - waited < 5000);
    await waitFor(async () => /\nLATER-9\n/.test(await paneText(id)), 'cli input after gui idle', 20000);
    const listed = await api.executions();
    assert.ok(listed.executions.some(e => e.id === id && e.meta.initiator === 'cli'));
    const cancelled = await api.cancel(id);
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.exited === true`), 'tab ended after cli cancel', 20000);
    const audit = fs.readFileSync(path.join(profile, 'runs', 'control-audit.jsonl'), 'utf8');
    assert.match(audit, /"op":"pty-launch"/);
  } finally {
    control.set({ start: false, input: false }, 'test');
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
