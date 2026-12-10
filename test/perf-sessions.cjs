// C11 세션 수 조건 측정(§5 C11, §12 성능): 셸 1·4·8개를 연 상태에서
//  - 숨은 탭 CPU: 보이는 셸 하나 + 숨은 셸 N-1개가 가만히 있을 때 10초 동안 main·renderer CPU(%, 논리 코어 수로 나눔)
//  - 입력 p95: 숨은 셸들이 줄을 쏟는 동안 보이는 셸에 한 글자를 보내 화면 출력이 돌아오기까지(12회)
//  - Ctrl+C 지연: 보이는 셸이 줄을 쏟는 중 Ctrl+C를 보낸 뒤 마지막 출력이 렌더러에 닿기까지
//  - 닫은 뒤 메모리: 탭을 모두 닫고 5초 뒤 앱 프로세스(main·renderer·GPU·utility)의 private 메모리
// 조건마다 일회용 프로필로 앱을 새로 띄운다. 결과는 JSON으로 표준 출력에 쓴다.
// 사용: node test/perf-sessions.cjs [--repo <저장소 경로>] [--sessions 1,4,8] [--rounds 1]
//   변경 전과 비교할 때는 그 커밋의 worktree 경로를 --repo로 준다(node_modules는 이 저장소 것을 연결해도 된다).
// 다른 Electron 스모크·측정과 동시에 돌리지 않는다(창 가림·CPU 경합으로 값이 틀어진다).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const repo = path.resolve(option('repo', path.join(__dirname, '..')));
const sessionCounts = String(option('sessions', '1,4,8')).split(',').map(Number).filter(n => n >= 1 && n <= 16);
const rounds = Math.max(1, Number(option('rounds', 1)) || 1);
const cores = os.cpus().length;

function processTable() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount,KernelModeTime,UserModeTime | ConvertTo-Json -Compress'],
  { encoding: 'utf8', maxBuffer: 64e6 });
  return JSON.parse(out);
}

// 앱 프로세스를 종류별로 묶는다. 셸 같은 자식은 앱 메모리에서 뺀다.
function appProcesses(all, rootPid) {
  const tree = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (tree.has(p.ParentProcessId) && !tree.has(p.ProcessId)) { tree.add(p.ProcessId); grew = true; }
  }
  const groups = { main: [], renderer: [], gpu: [], utility: [] };
  for (const p of all.filter(item => tree.has(item.ProcessId) && /electron\.exe$/i.test(item.Name))) {
    const type = /--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1];
    (!type ? groups.main : type === 'renderer' ? groups.renderer : type === 'gpu-process' ? groups.gpu : groups.utility).push(p);
  }
  return groups;
}

const cpuSeconds = list => list.reduce((sum, p) => sum + (Number(p.KernelModeTime) + Number(p.UserModeTime)) / 1e7, 0);

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sessions-'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sessions-cwd-'));
  fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));
  let stderr = '', serial = 0, socket;
  const pending = new Map();
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...keepRendering, '--remote-debugging-port=0', '.'],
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
  const kill = () => { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} };
  const cleanup = async () => { kill(); await sleep(800); for (const dir of [profile, work]) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
  return { app, evaluate, waitFor, cleanup, work };
}

// 출력이 렌더러에 닿은 시각을 패인마다 남긴다.
const trackWrites = ids => `(() => { window.__lastWrite = window.__lastWrite || {}; for (const id of ${JSON.stringify(ids)}) {
  const pane = panes.get(id); if (pane.__tracked) continue; pane.__tracked = true; const write = pane.terminal.write.bind(pane.terminal);
  pane.terminal.write = (data, cb) => { window.__lastWrite[id] = performance.now(); return write(data, cb); }; } return true; })()`;

const floodScript = tag => `1..400000 | % { "${tag}$_ " + ('y'*60) }`;

async function measure(sessions) {
  const h = await launch();
  try {
    await sleep(5000);
    const ids = [];
    for (let i = 0; i < sessions; i++) ids.push(await h.evaluate(`newShellTab(${JSON.stringify(h.work)}).then(() => [...panes.values()].at(-1).id)`));
    await h.waitFor(() => h.evaluate(`${JSON.stringify(ids)}.every(id => panes.get(id)?.prompt)`), 60000);
    const visible = ids.at(-1);
    const hidden = ids.slice(0, -1);
    await h.evaluate(`(() => { const pane = panes.get(${JSON.stringify(visible)}); activateWorkAreaTab(pane.tab); selectPane(pane, true); return true; })()`);
    await h.evaluate(trackWrites(ids));

    // 1) 가만히 있을 때 CPU(숨은 탭 N-1개)
    await sleep(3000);
    const before = appProcesses(processTable(), h.app.pid);
    const windowSeconds = 10;
    await sleep(windowSeconds * 1000);
    const after = appProcesses(processTable(), h.app.pid);
    const pct = key => Math.round((cpuSeconds(after[key]) - cpuSeconds(before[key])) / windowSeconds / cores * 100 * 100) / 100;
    const hiddenTabCpuPct = { main: pct('main'), renderer: pct('renderer') };

    // 2) 숨은 셸들이 쏟는 동안 보이는 셸의 입력 응답
    for (const id of hidden) await h.evaluate(`api.input(${JSON.stringify(id)}, ${JSON.stringify(floodScript('H') + '\r')}).then(() => true)`);
    if (hidden.length) await sleep(1500);
    const latencies = [];
    for (let i = 0; i < 12; i++) {
      latencies.push(await h.evaluate(`(async () => { const pane = panes.get(${JSON.stringify(visible)}); const before = pane.outputCount ?? 0; const t = performance.now();
        await api.input(pane.id, 'a'); while ((pane.outputCount ?? 0) === before && performance.now() - t < 5000) await new Promise(r => setTimeout(r, 5));
        const took = performance.now() - t; await api.input(pane.id, '\\b'); return Math.round(took); })()`));
      await sleep(400);
    }
    for (const id of hidden) await h.evaluate(`api.input(${JSON.stringify(id)}, '\\x03').then(() => true)`);
    await sleep(2000);
    const sorted = [...latencies].sort((a, b) => a - b);
    const at = q => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];

    // 3) Ctrl+C 뒤 마지막 출력까지
    await h.evaluate(`api.input(${JSON.stringify(visible)}, ${JSON.stringify(floodScript('C') + '\r')}).then(() => true)`);
    await sleep(2000);
    const ctrlCDrainMs = await h.evaluate(`(async () => { const id = ${JSON.stringify(visible)}; const sent = performance.now(); await api.input(id, '\\x03');
      while (performance.now() - (window.__lastWrite[id] ?? 0) < 1000 && performance.now() - sent < 20000) await new Promise(r => setTimeout(r, 20));
      return Math.round(Math.max(0, (window.__lastWrite[id] ?? sent) - sent)); })()`);

    // 4) 모두 닫은 뒤 메모리
    await h.evaluate('(async () => { for (const tab of new Set([...panes.values()].map(p => p.tab))) { try { if (tab.workArea) await closeWorkAreaItem(tab); } catch {} } return true; })()');
    await sleep(5000);
    const groups = appProcesses(processTable(), h.app.pid);
    const mb = list => Math.round(list.reduce((sum, p) => sum + Number(p.PrivatePageCount) / 1048576, 0));
    const privateMemAfterCloseMB = { main: mb(groups.main), renderer: mb(groups.renderer), gpu: mb(groups.gpu), utility: mb(groups.utility) };
    privateMemAfterCloseMB.app = Object.values(privateMemAfterCloseMB).reduce((sum, value) => sum + value, 0);
    return { sessions, hiddenTabs: hidden.length, hiddenTabCpuPct, inputLatencyMs: { samples: sorted.length, p50: at(0.5), p95: at(0.95), max: sorted.at(-1) }, ctrlCDrainMs, privateMemAfterCloseMB };
  } finally { await h.cleanup(); }
}

(async () => {
  const results = { kind: 'c11-sessions', repo, at: new Date().toISOString(), cores, rounds: [] };
  for (let round = 1; round <= rounds; round++) {
    const scale = {};
    for (const sessions of sessionCounts) scale[sessions] = await measure(sessions);
    results.rounds.push(scale);
  }
  console.log(JSON.stringify(results, null, 1));
})().catch(error => { console.error(error); process.exit(1); });
