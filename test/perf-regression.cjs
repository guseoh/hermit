// 성능 회귀 점검(통과·실패 판정): 일회용 프로필로 Electron을 띄워 세 가지를 본다. 결과는 JSON, 실패가 있으면 종료 코드 1.
//  1) churn: 셸 탭을 N번(기본 50) 열고 닫는다. 남은 터미널·WebGL 캔버스·셸 프로세스, GC 뒤 렌더러 힙 증가.
//  2) concurrency: 셸 4개가 동시에 번호 붙은 줄을 쏟는 동안 다른 셸의 입력 응답 시간을 재고, 모든 줄이 렌더러에 왔는지 센다.
//  3) crash: 셸을 연 채 main 프로세스만 강제로 끝내고, 셸·conhost 프로세스가 남는지 본다(Windows 자식 프로세스 잔류).
// 사용: npm run perf:regression [-- --cycles 100] [--lines 20000] [--only churn,concurrency,crash]
// 다른 Electron 스모크·측정과 동시에 돌리지 않는다(창 가림·CPU 경합으로 값이 틀어진다).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const cycles = Number(option('cycles', 50));
const lines = Number(option('lines', 20000));
const only = new Set(String(option('only', 'churn,concurrency,crash')).split(','));
const limits = { heapGrowthMB: 25, leftoverPanes: 0, leftoverCanvases: 0, leftoverShells: 0, maxInputLatencyMs: 2000, lostLines: 0, crashLeftovers: 0 };
const repo = path.join(__dirname, '..');

function processes() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64e6 });
  return JSON.parse(out);
}
function descendants(all, rootPid) {
  const tree = new Set([rootPid]);
  for (let grew = true; grew;) { grew = false; for (const p of all) if (tree.has(p.ParentProcessId) && !tree.has(p.ProcessId)) { tree.add(p.ProcessId); grew = true; } }
  return all.filter(p => tree.has(p.ProcessId) && p.ProcessId !== rootPid);
}
const isShell = p => /^(powershell|pwsh|conhost|OpenConsole)\.exe$/i.test(p.Name);

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-regress-'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-regress-cwd-'));
  fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));
  let stderr = '', serial = 0, socket;
  const pending = new Map();
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), ['--remote-debugging-port=0', '.'],
    { cwd: repo, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile }, windowsHide: true });
  app.stderr.on('data', d => { stderr += d; }); app.stdout.resume();
  const command = (method, params = {}) => new Promise(resolve => { const id = ++serial; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return reply.result?.result?.value;
  };
  const waitFor = async (fn, ms = 30000) => {
    const start = Date.now();
    while (Date.now() - start < ms) { const value = await fn().catch(() => null); if (value) return value; await sleep(100); }
    throw new Error('timeout');
  };
  const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1]);
  const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(e => e.url.endsWith('/index.html')));
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
  await waitFor(() => evaluate('document.readyState === "complete" && typeof newShellTab === "function"'));
  await command('HeapProfiler.enable');
  const heapMB = async () => {
    await command('HeapProfiler.collectGarbage');
    const usage = await command('Runtime.getHeapUsage');
    return Math.round((usage.result?.usedSize ?? 0) / 1048576 * 10) / 10;
  };
  const openShell = () => evaluate(`newShellTab(${JSON.stringify(work)}).then(() => [...panes.values()].at(-1).id)`);
  const closeAll = () => evaluate('(async () => { for (const tab of new Set([...panes.values()].map(p => p.tab))) { try { if (tab.workArea) await closeWorkAreaItem(tab); } catch {} } return true; })()');
  const kill = () => { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} };
  const cleanup = async () => { kill(); await sleep(800); for (const dir of [profile, work]) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
  return { app, evaluate, waitFor, heapMB, openShell, closeAll, kill, cleanup, work };
}

async function churn() {
  const h = await launch();
  try {
    await sleep(8000);
    const baseHeap = await h.heapMB();
    const baseShells = descendants(processes(), h.app.pid).filter(isShell).length;
    for (let i = 0; i < cycles; i++) {
      await h.openShell();
      await h.waitFor(() => h.evaluate('[...panes.values()].some(p => p.running && p.prompt)'), 30000);
      await h.closeAll();
    }
    await sleep(3000);
    const panes = await h.evaluate('panes.size');
    const canvases = await h.evaluate('document.querySelectorAll(".terminal-pane canvas, .xterm canvas").length');
    const shells = Math.max(0, descendants(processes(), h.app.pid).filter(isShell).length - baseShells);
    const heap = await h.heapMB();
    return { cycles, leftoverPanes: panes, leftoverCanvases: canvases, leftoverShells: shells, heapStartMB: baseHeap, heapEndMB: heap, heapGrowthMB: Math.round((heap - baseHeap) * 10) / 10 };
  } finally { await h.cleanup(); }
}

async function concurrency() {
  const h = await launch();
  try {
    await sleep(5000);
    const flooders = [];
    for (let i = 0; i < 4; i++) flooders.push(await h.openShell());
    const probe = await h.openShell();
    await h.waitFor(() => h.evaluate(`${JSON.stringify([...flooders, probe])}.every(id => panes.get(id)?.prompt)`), 30000);
    // 렌더러에 도착한 번호 줄을 센다(청크 경계에 걸친 줄은 이어 붙인다). ANSI 제어열은 지우고 본다.
    await h.evaluate(`(() => { window.__seen = {}; for (const id of ${JSON.stringify(flooders)}) {
      const pane = panes.get(id); const seen = window.__seen[id] = new Set(); let rest = '';
      const write = pane.terminal.write.bind(pane.terminal);
      pane.terminal.write = (data, cb) => { const text = rest + String(data).replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, '');
        const parts = text.split(/\\r?\\n/); rest = parts.pop(); for (const line of parts) { const m = /F(\\d+)Z/.exec(line); if (m) seen.add(m[1]); }
        return write(data, cb); }; } return true; })()`);
    const script = `$b=[Text.StringBuilder]::new(); 1..${lines} | % { [void]$b.AppendLine("F$($_)Z " + ('x'*60)) }; [Console]::Write($b.ToString()); 'flood-done'`;
    for (const id of flooders) await h.evaluate(`api.input(${JSON.stringify(id)}, ${JSON.stringify(script + '\r')}).then(() => true)`);
    // 쏟는 동안 다른 셸에 한 글자를 보내고 화면에 돌아올 때까지(출력 도착) 걸린 시간을 잰다.
    const latencies = [];
    const started = Date.now();
    while (Date.now() - started < 60000) {
      const done = await h.evaluate(`${JSON.stringify(flooders)}.every(id => window.__seen[id].size >= ${lines})`);
      const ms = await h.evaluate(`(async () => { const pane = panes.get(${JSON.stringify(probe)}); const before = pane.outputCount ?? 0; const t = performance.now();
        await api.input(pane.id, 'a'); while ((pane.outputCount ?? 0) === before && performance.now() - t < 5000) await new Promise(r => setTimeout(r, 5));
        const took = performance.now() - t; await api.input(pane.id, '\\b'); return Math.round(took); })()`);
      latencies.push(ms);
      if (done) break;
      await sleep(400);
    }
    await sleep(2000);
    const counts = await h.evaluate(`${JSON.stringify(flooders)}.map(id => window.__seen[id].size)`);
    const sorted = [...latencies].sort((a, b) => a - b);
    return { shells: flooders.length, linesEach: lines, received: counts, lostLines: counts.reduce((sum, count) => sum + Math.max(0, lines - count), 0),
      inputLatencyMs: { samples: sorted.length, p50: sorted[Math.floor(sorted.length / 2)] ?? null, max: sorted.at(-1) ?? null }, maxInputLatencyMs: sorted.at(-1) ?? 0 };
  } finally { await h.cleanup(); }
}

async function crash() {
  const h = await launch();
  try {
    await sleep(5000);
    for (let i = 0; i < 2; i++) await h.openShell();
    await h.waitFor(() => h.evaluate('[...panes.values()].filter(p => p.prompt).length >= 2'), 30000);
    const shells = descendants(processes(), h.app.pid).filter(isShell).map(p => p.ProcessId);
    // main만 끝낸다(/T 없이): 비정상 종료와 같다. 자식 셸이 따라 끝나는지 본다.
    try { execFileSync('taskkill', ['/PID', String(h.app.pid), '/F'], { stdio: 'ignore' }); } catch {}
    await sleep(5000);
    const alive = new Set(processes().map(p => p.ProcessId));
    const left = shells.filter(pid => alive.has(pid));
    for (const pid of left) try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    return { shellsBefore: shells.length, crashLeftovers: left.length };
  } finally { await h.cleanup(); }
}

(async () => {
  const results = { at: new Date().toISOString(), limits, scenes: {}, failures: [] };
  const check = (scene, key) => { if (results.scenes[scene][key] > limits[key]) results.failures.push(`${scene}.${key}=${results.scenes[scene][key]} > ${limits[key]}`); };
  if (only.has('churn')) { results.scenes.churn = await churn(); for (const key of ['heapGrowthMB', 'leftoverPanes', 'leftoverCanvases', 'leftoverShells']) check('churn', key); }
  if (only.has('concurrency')) { results.scenes.concurrency = await concurrency(); for (const key of ['lostLines', 'maxInputLatencyMs']) check('concurrency', key); }
  if (only.has('crash')) { results.scenes.crash = await crash(); check('crash', 'crashLeftovers'); }
  console.log(JSON.stringify(results, null, 1));
  process.exit(results.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
