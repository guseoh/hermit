// 출력 폭주 비교: 셸에 큰 파일(기본 16 MB)을 한 번에 쓰게 하고, 다 그릴 때까지의 시간·렌더러 쓰기 횟수·긴 작업 합·
// 프로세스별 CPU 시간·최대 private 메모리를 잰다. 렌더러 응답은 100 ms 타이머의 지연으로 잰다.
// 사용: node test/perf-flood.cjs [MB]          (HERMIT_PTY_PUMP=0이면 펌프 없이 예전 방식, HERMIT_PERF_REPO=<worktree>면 그 커밋의 앱)
// 다른 Electron 스모크와 동시에 돌리지 않는다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');
// 다른 커밋과 비교할 때는 HERMIT_PERF_REPO에 그 커밋의 worktree 경로를 준다.
const repo = path.resolve(process.env.HERMIT_PERF_REPO || path.join(__dirname, '..'));
const megabytes = Number(process.argv[2] ?? 16);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-flood-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-flood-cwd-'));
const big = path.join(work, 'flood.txt');
const line = 'flood ' + 'abcdefghij'.repeat(10) + '\r\n';
fs.writeFileSync(big, line.repeat(Math.ceil(megabytes * 1048576 / line.length)));
fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));

let serial = 0, socket; const pending = new Map();
const command = (method, params = {}) => new Promise(r => { const id = ++serial; pending.set(id, r); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async e => { const m = await command('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description); return m.result?.result?.value; };
async function waitFor(fn, ms = 120000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(50); } throw new Error('timeout'); }
function processes(rootPid) {
  const all = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount,KernelModeTime,UserModeTime | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64e6 }));
  const tree = new Set([rootPid]);
  for (let grew = true; grew;) { grew = false; for (const p of all) if (tree.has(p.ParentProcessId) && !tree.has(p.ProcessId)) { tree.add(p.ProcessId); grew = true; } }
  const out = {};
  for (const p of all.filter(p => tree.has(p.ProcessId) && /electron\.exe$/i.test(p.Name))) {
    const type = /--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1] ?? 'main';
    if (!['main', 'renderer', 'gpu-process'].includes(type)) continue;
    out[type] = { cpu: (Number(p.KernelModeTime) + Number(p.UserModeTime)) / 1e7, mb: Number(p.PrivatePageCount) / 1048576 };
  }
  return out;
}
(async () => {
  let stderr = '';
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...keepRendering, '--remote-debugging-port=0', '.'], { cwd: repo, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile }, windowsHide: true });
  app.stderr.on('data', d => { stderr += d; }); app.stdout.resume();
  try {
    const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1]);
    const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(e => e.url.endsWith('/index.html')));
    socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
    await command('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof newShellTab === "function"'));
    await sleep(8000);
    await evaluate(`newShellTab(${JSON.stringify(work)}).then(() => true)`);
    await waitFor(() => evaluate('[...panes.values()].some(p => p.prompt)'), 60000);
    await sleep(1500);
    await evaluate(`(() => {
      const pane = [...panes.values()].find(p => p.prompt); window.__flood = { pane: pane.id, writes: 0, bytes: 0, long: 0 };
      const write = pane.terminal.write.bind(pane.terminal);
      pane.terminal.write = (data, cb) => { window.__flood.writes++; window.__flood.bytes += data.length; return write(data, cb); };
      new PerformanceObserver(list => { for (const e of list.getEntries()) window.__flood.long += e.duration; }).observe({ type: 'longtask' });
      window.__flood.lags = []; window.__flood.lagMax = 0; let last = performance.now();
      setInterval(() => { const now = performance.now(); const lag = Math.max(0, now - last - 100); last = now; window.__flood.lags.push(Math.round(lag)); window.__flood.lagMax = Math.max(window.__flood.lagMax, Math.round(lag)); }, 100);
      return true; })()`);
    const has = text => `(() => { const b = panes.get(window.__flood.pane).terminal.buffer.active; for (let i = b.length - 1; i >= Math.max(0, b.length - 60); i--) if (b.getLine(i)?.translateToString(true).includes(${JSON.stringify(text)})) return true; return false; })()`;
    const before = processes(app.pid);
    const started = Date.now();
    const floodCommand = "[Console]::Out.Write([IO.File]::ReadAllText('" + big.replace(/'/g, "''") + "')); 'FLOOD' + '-DONE'\r";
    await evaluate(`api.input(window.__flood.pane, ${JSON.stringify(floodCommand)}).then(() => true)`);
    let peak = 0;
    const sampler = setInterval(() => { try { const p = processes(app.pid); peak = Math.max(peak, p.renderer?.mb ?? 0); } catch {} }, 700);
    await waitFor(() => evaluate(has('FLOOD-DONE')), 600000);
    const doneAt = Date.now();
    clearInterval(sampler);
    const after = processes(app.pid);
    const stats = await evaluate('window.__flood');
    const result = {
      pump: process.env.HERMIT_PTY_PUMP === '0' ? 'off' : 'on', megabytes,
      seconds: +((doneAt - started) / 1000).toFixed(1),
      // 렌더러 응답: 100 ms 타이머가 늦게 불린 정도(입력·화면 반응의 대리 지표).
      lagMaxMs: stats.lagMax, lagP95Ms: stats.lags.sort((a, b) => a - b)[Math.floor(stats.lags.length * 0.95)] ?? 0,
      writes: stats.writes, avgWriteKB: +(stats.bytes / Math.max(1, stats.writes) / 1024).toFixed(1),
      longTaskMs: Math.round(stats.long),
      cpu: Object.fromEntries(Object.keys(after).map(k => [k, +((after[k].cpu - (before[k]?.cpu ?? 0))).toFixed(1)])),
      rendererPeakMB: Math.round(peak)
    };
    console.log(JSON.stringify(result));
  } finally {
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    await sleep(800);
    for (const d of [profile, work]) try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
})().catch(error => { console.error(error); process.exit(1); });
