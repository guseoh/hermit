// 시작 시간·유휴 메모리·CPU 측정. 일회용 프로필로 Electron을 띄우고 에이전트 턴은 돌리지 않는다.
// 사용: npm run perf [-- <저장소 경로>]  (다른 커밋과 비교할 때는 그 커밋의 worktree 경로를 준다)
// 스모크처럼 창이 가려지면 값이 틀어지므로 다른 Electron 스모크와 동시에 돌리지 않는다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const repo = path.resolve(process.argv[2] || path.join(__dirname, '..'));
// HERMIT_IDLE_SAMPLES=20이면 같은 창을 30초씩 20회 관찰한다. GC를 강제하지 않는다.
const samples = Number(process.env.HERMIT_IDLE_SAMPLES ?? 1);
const switches = process.env.HERMIT_IDLE_VISIBLE === '1' ? require('./perf-switches.cjs').keepRendering : [];
if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('유휴 측정 횟수는 양의 정수여야 합니다.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-perf-'));
const fixtures = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Codex sample', provider: 'codex', cwd: profile },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Claude sample', provider: 'claude', cwd: profile }
];
fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: {
  'agent-workbench-tasks-v1': JSON.stringify(fixtures), 'agent-open-tasks': JSON.stringify(fixtures.map(t => t.id)) } }));
let serial = 0, socket; const pending = new Map();
const command = (method, params = {}) => new Promise(r => { const id = ++serial; pending.set(id, r); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expr => (await command('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
async function waitFor(fn, ms = 30000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(100); } throw new Error('timeout'); }
function procs(rootPid) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object @{n="kind";e={if($_.CommandLine -match "--type=([a-z-]+)"){$Matches[1]}else{$_.Name}}},ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,KernelModeTime,UserModeTime | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64e6 });
  const all = JSON.parse(out); const set = new Set([rootPid]); let grew = true;
  while (grew) { grew = false; for (const p of all) if (set.has(p.ParentProcessId) && !set.has(p.ProcessId)) { set.add(p.ProcessId); grew = true; } }
  return all.filter(p => set.has(p.ProcessId));
}
(async () => {
  const t0 = Date.now(); let stderr = '';
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...switches, '--remote-debugging-port=0', '.'], { cwd: repo, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile }, windowsHide: true });
  app.stderr.on('data', d => { stderr += d; }); app.stdout.resume();
  const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1]);
  const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(e => e.url.endsWith('/index.html')));
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
  // restoringLayout은 비동기 초기화 전에도 false다. 완료 신호가 없는 이전 버전만 기존 판정을 쓴다.
  const hasRestoreSignal = fs.existsSync(path.join(repo, 'renderer/workspace/start.js')) &&
    fs.readFileSync(path.join(repo, 'renderer/workspace/start.js'), 'utf8').includes('hermitLayoutRestored');
  const restored = hasRestoreSignal ? 'window.hermitLayoutRestored === true'
    : '(typeof restoringLayout === "boolean" ? !restoringLayout : typeof restoringChatLayout === "boolean" && !restoringChatLayout)';
  await waitFor(() => evaluate('document.readyState === "complete" && ' + restored));
  const ready = Date.now() - t0;
  const nav = await evaluate('(() => { const n = performance.getEntriesByType("navigation")[0]; return JSON.stringify({ domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), scripts: document.scripts.length }); })()');
  await sleep(15000);
  const cpu = p => p ? (Number(p.KernelModeTime) + Number(p.UserModeTime)) / 1e4 : 0;
  let a = procs(app.pid), start = performance.now();
  for (let i = 0; i < samples; i++) {
    const [focused, visibility] = await evaluate('[document.hasFocus(), document.visibilityState]');
    await sleep(30000);
    const b = procs(app.pid), end = performance.now(), sampleMs = Math.round(end - start);
    const [stillFocused, endVisibility] = await evaluate('[document.hasFocus(), document.visibilityState]');
    const deltas = b.map(p => cpu(p) - cpu(a.find(x => x.ProcessId === p.ProcessId)));
    const cpuMs = deltas.reduce((sum, ms) => sum + ms, 0);
    const cpuByProcess = b.map((p, i) => ({ kind: p.kind, ms: Math.round(deltas[i]) }));
    const mb = key => Math.round(b.reduce((s, p) => s + Number(p[key]), 0) / 1048576);
    const heap = (await command('Runtime.getHeapUsage')).result.usedSize;
    const dom = (await command('Memory.getDOMCounters')).result;
    console.log(JSON.stringify({ readyMs: ready, nav: JSON.parse(nav), sample: i + 1, elapsedMs: Date.now() - t0,
      idleHeapMB: Math.round(heap / 1048576 * 10) / 10, dom, processes: b.map(p => p.Name + ':' + Math.round(p.WorkingSetSize / 1048576)),
      workingSetMB: mb('WorkingSetSize'), privateMB: mb('PrivatePageCount'), focused, stillFocused, visibility, endVisibility, sampleMs,
      cpuByProcess, cpuMs: Math.round(cpuMs), idleCpuPct30s: +(cpuMs / 30000 * 100).toFixed(2), measuredCpuPct: +(cpuMs / sampleMs * 100).toFixed(2) }, null, samples === 1 ? 1 : 0));
    a = b;
    start = end;
  }
  try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
