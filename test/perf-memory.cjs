// 메모리 기준선: 앱 프로세스(main·renderer·GPU·utility)의 private 메모리를 장면별로 잰다.
// 셸·CLI 같은 자식 프로세스는 앱이 줄일 수 없으므로 따로 합산한다.
// 사용: node test/perf-memory.cjs [<저장소 경로>] [--soak <분>]
//   다른 커밋과 비교할 때는 그 커밋의 worktree 경로를 준다(node_modules는 이 저장소 것을 연결해도 된다).
// 다른 Electron 스모크와 동시에 돌리지 않는다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');

const args = process.argv.slice(2);
const soakIndex = args.indexOf('--soak');
const soakMinutes = soakIndex >= 0 ? Number(args[soakIndex + 1]) || 0 : 0;
const repo = path.resolve(args.find((arg, i) => !arg.startsWith('--') && i !== soakIndex + 1) || path.join(__dirname, '..'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-mem-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-mem-cwd-'));
fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: {
  'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));

let serial = 0, socket;
const pending = new Map();
const command = (method, params = {}) => new Promise(resolve => {
  const id = ++serial; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate failed');
  return reply.result?.result?.value;
};
async function waitFor(fn, ms = 30000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const value = await fn().catch(() => null); if (value) return value; await sleep(100); }
  throw new Error('timeout');
}

function snapshot(rootPid) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,PrivatePageCount | ConvertTo-Json -Compress'],
  { encoding: 'utf8', maxBuffer: 64e6 });
  const all = JSON.parse(out);
  const tree = new Set([rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of all) if (tree.has(p.ParentProcessId) && !tree.has(p.ProcessId)) { tree.add(p.ProcessId); grew = true; }
  }
  const mb = p => Number(p.PrivatePageCount) / 1048576;
  const app = { main: 0, renderer: 0, gpu: 0, utility: 0 };
  let children = 0;
  for (const p of all.filter(item => tree.has(item.ProcessId))) {
    if (!/electron\.exe$/i.test(p.Name)) { children += mb(p); continue; }
    const type = /--type=([\w-]+)/.exec(p.CommandLine ?? '')?.[1];
    if (!type) app.main += mb(p);
    else if (type === 'renderer') app.renderer += mb(p);
    else if (type === 'gpu-process') app.gpu += mb(p);
    else app.utility += mb(p);
  }
  const round = value => Math.round(value);
  return { ...Object.fromEntries(Object.entries(app).map(([k, v]) => [k, round(v)])),
    app: round(Object.values(app).reduce((s, v) => s + v, 0)), children: round(children) };
}

async function heapMB() {
  // performance.memory는 값이 뭉개져(버킷) 쓰지 않는다. GC 뒤 실제 사용량을 CDP로 읽는다.
  await command('HeapProfiler.collectGarbage');
  const usage = await command('Runtime.getHeapUsage');
  return Math.round((usage.result?.usedSize ?? 0) / 1048576 * 10) / 10;
}
const shellCount = () => evaluate('[...panes.values()].filter(p => p.running !== false).length');
async function openShells(count) {
  for (let i = 0; i < count; i++) await evaluate(`newShellTab(${JSON.stringify(work)}).then(() => true)`);
  await sleep(4000);
}
async function closeAllWorkTabs() {
  await evaluate('(async () => { const tabs = [...sessionTabs.values(), ...[...panes.values()].map(p => p.tab)].filter(Boolean); ' +
    'for (const tab of new Set(tabs)) { try { if (tab.workArea) await closeWorkAreaItem(tab); } catch {} } return true; })()');
  await sleep(2000);
}

(async () => {
  const results = { repo, at: new Date().toISOString(), scenes: {} };
  let stderr = '';
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...keepRendering, '--remote-debugging-port=0', '.'],
    { cwd: repo, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile }, windowsHide: true });
  app.stderr.on('data', d => { stderr += d; }); app.stdout.resume();
  const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1]);
  const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(e => e.url.endsWith('/index.html')));
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
  await waitFor(() => evaluate('document.readyState === "complete" && typeof newShellTab === "function"'));
  await command('HeapProfiler.enable');
  const scene = async (name, extra = {}) => {
    await sleep(3000);
    results.scenes[name] = { ...snapshot(app.pid), heap: await heapMB(), shells: await shellCount(), ...extra };
    console.error(name, JSON.stringify(results.scenes[name]));
  };

  await sleep(20000); // 시작 직후 조회(사용량·업데이트 등)가 가라앉도록
  await scene('idle');
  // 사용량 조회(Claude 기록 스캔·Codex app-server·agy)는 창이 보일 때만 자동으로 돈다. 측정 창은 가려져 있으므로 직접 부른다.
  if (await evaluate('typeof window.hermitAgentUsage?.refresh === "function"')) {
    await evaluate('window.hermitAgentUsage.refresh().then(() => true)');
    await scene('usageRefreshed');
  }
  await openShells(1); await scene('shells1');
  await openShells(3); await scene('shells4');
  await openShells(4); await scene('shells8');
  await closeAllWorkTabs(); await scene('closedAll');
  // 탭 열고 닫기 반복: GC 뒤에도 늘어난 만큼이 누수 후보다.
  for (let i = 0; i < 20; i++) { await openShells(1); await closeAllWorkTabs(); }
  await scene('afterCycles20');
  if (soakMinutes > 0) {
    await openShells(4);
    await scene('soakStart');
    await sleep(soakMinutes * 60000);
    await scene('soakEnd', { minutes: soakMinutes });
  }
  console.log(JSON.stringify(results, null, 1));
  try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await sleep(800);
  for (const dir of [profile, work]) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
