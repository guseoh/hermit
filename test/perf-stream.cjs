// 답이 나오는 동안의 비용: 셸 하나에서 한 줄을 초당 10번 고쳐 쓰는 프로그램(에이전트의 진행 표시와 같은 모양)을 돌리고
// 유휴·한 줄 갱신·한 줄 갱신+작업 중 표시·큰 출력(기본 8 MB) 구간마다 렌더러가 일한 시간과 많이 쓴 함수를 잰다. 약 1분 걸린다.
// 사용: node test/perf-stream.cjs [--mb 8] [--seconds 8] [--profile] [--trace] (HERMIT_PERF_REPO=<worktree>면 그 커밋의 앱)
// 다른 Electron 스모크와 동시에 돌리지 않는다. CPU 프로파일(--profile)과 그리기 단계 추적(--trace)은 그 자체로 비용이 들어 수치 비교에는 빼고 잰다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? Number(args[i + 1]) : fallback; };
const megabytes = option('mb', 8), seconds = option('seconds', 8), profiling = args.includes('--profile'), tracing = args.includes('--trace');
const repo = path.resolve(process.env.HERMIT_PERF_REPO || path.join(__dirname, '..'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-stream-'));
const profile = path.join(root, 'profile'), work = path.join(root, 'work');
fs.mkdirSync(profile); fs.mkdirSync(work);
fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));
fs.writeFileSync(path.join(work, 'spin.cjs'), `let n = 0; const marks = '|/-\\\\';
setInterval(() => { n++; process.stdout.write('\\r\\x1b[2K\\x1b[35m' + marks[n % 4] + '\\x1b[0m Working… (' + (n / 10).toFixed(1) + 's · ' + n * 7 + ' tokens)'); }, 100);`);
const line = 'flood ' + 'abcdefghij'.repeat(10) + '\r\n';
fs.writeFileSync(path.join(work, 'flood.txt'), line.repeat(Math.ceil(megabytes * 1048576 / line.length)));

let serial = 0, socket;
const pending = new Map();
const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, m => m.error ? reject(new Error(method + ' ' + m.error.message)) : resolve(m.result)); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => {
  const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? 'evaluate failed');
  return reply.result?.value;
};
async function waitFor(fn, label, ms = 60000) { const start = Date.now(); while (Date.now() - start < ms) { const value = await fn().catch(() => null); if (value) return value; await sleep(100); } throw new Error('시간 초과: ' + label); }

const metrics = async () => Object.fromEntries((await command('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));
// 함수별 자기 시간(ms/초)과, 앱 파일에서 시작한 호출의 합.
function hot(cpu, wall) {
  const nodes = new Map(cpu.nodes.map(node => [node.id, node])), self = new Map(), total = new Map(), parent = new Map();
  for (const node of cpu.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const name = node => { const f = node.callFrame; return (f.functionName || '(익명)') + ' ' + f.url.split('/').slice(-1)[0] + ':' + (f.lineNumber + 1) + ':' + f.columnNumber; };
  cpu.samples.forEach((id, i) => {
    const ms = (cpu.timeDeltas[i] ?? 0) / 1000, seen = new Set();
    self.set(name(nodes.get(id)), (self.get(name(nodes.get(id))) ?? 0) + ms);
    for (let at = id; at; at = parent.get(at)) { const key = name(nodes.get(at)); if (!seen.has(key)) { seen.add(key); total.set(key, (total.get(key) ?? 0) + ms); } }
  });
  const top = map => [...map].filter(([key]) => !/^\((root|idle|program)\)/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, 22).map(([key, ms]) => (ms / wall).toFixed(1).padStart(7) + '  ' + key);
  return { self: top(self), total: top(total) };
}
// 렌더러 메인 스레드의 일을 단계별(스타일·배치·페인트·합성 등) 자기 시간으로 나눈다.
const traced = [];
async function traceStart() { traced.length = 0; await command('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', '__metadata'] } }); }
async function traceStop(wall) {
  const done = new Promise(resolve => { onTraceDone = resolve; });
  await command('Tracing.end'); await done;
  const main = traced.find(e => e.name === 'thread_name' && e.args?.name === 'CrRendererMain' && traced.some(x => x.pid === e.pid && x.name === 'FunctionCall'));
  const events = traced.filter(e => e.ph === 'X' && e.pid === main?.pid && e.tid === main?.tid && e.dur).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const self = new Map(), stack = [];
  for (const e of events) {
    while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
    if (stack.length) self.set(stack.at(-1).name, (self.get(stack.at(-1).name) ?? 0) - e.dur);
    self.set(e.name, (self.get(e.name) ?? 0) + e.dur);
    stack.push(e);
  }
  const count = name => events.filter(e => e.name === name).length;
  console.log('  단계별 자기 시간 ms/초 (초당 횟수)\n' + [...self].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([name, us]) => (us / 1000 / wall).toFixed(1).padStart(7) + '  ' + name + ' (' + (count(name) / wall).toFixed(0) + ')').join('\n'));
}
let onTraceDone = null;
async function measure(label, run) {
  if (tracing) await traceStart();
  if (profiling) await command('Profiler.start');
  const before = await metrics(), start = Date.now();
  await run();
  const wall = (Date.now() - start) / 1000, after = await metrics();
  const cost = key => +((after[key] - before[key]) / wall * 100).toFixed(1);
  const result = { 구간: label, 초: +wall.toFixed(1), '일한 시간%': cost('TaskDuration'), '스크립트%': cost('ScriptDuration'), '스타일%': cost('RecalcStyleDuration'), '배치%': cost('LayoutDuration'),
    '스타일 계산/초': +((after.RecalcStyleCount - before.RecalcStyleCount) / wall).toFixed(1), '배치/초': +((after.LayoutCount - before.LayoutCount) / wall).toFixed(1) };
  console.log(JSON.stringify(result));
  if (tracing) await traceStop(wall);
  if (profiling) { const top = hot((await command('Profiler.stop')).profile, wall); console.log('  합계 ms/초\n' + top.total.join('\n') + '\n  자기 시간 ms/초\n' + top.self.join('\n')); }
  return result;
}

(async () => {
  let stderr = '';
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...keepRendering, '--remote-debugging-port=0', '.'], { cwd: repo, windowsHide: true,
    env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile, CLAUDE_CONFIG_DIR: path.join(profile, 'claude') } });
  app.stderr.on('data', data => { stderr += data; }); app.stdout.resume();
  try {
    const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1], 'DevTools');
    const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(entry => entry.url.endsWith('/index.html')), 'window');
    socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data);
      if (m.method === 'Tracing.dataCollected') { for (const e of m.params.value) traced.push(e); return; }
      if (m.method === 'Tracing.tracingComplete') { onTraceDone?.(); return; }
      pending.get(m.id)?.(m); pending.delete(m.id); });
    await command('Performance.enable');
    if (profiling) { await command('Profiler.enable'); await command('Profiler.setSamplingInterval', { interval: 500 }); }
    await command('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof newShellTab === "function" && !restoringLayout'), 'ready');
    await evaluate(`newShellTab(${JSON.stringify(work)}).then(pane => { window.__pane = pane; return true; })`);
    await waitFor(() => evaluate('__pane.atPrompt === true'), 'prompt');
    await sleep(6000);
    await measure('유휴', () => sleep(seconds * 1000));
    await evaluate(`api.input(__pane.id, "node spin.cjs\\r").then(() => true)`);
    await sleep(2000);
    await measure('한 줄 초당 10번', () => sleep(seconds * 1000));
    await evaluate(`(() => { Object.assign(__pane, { agentName: 'claude', agentState: 'started', hookState: 'working' }); renderWorkArea(__pane.tab.workArea); scheduleTerminalList(); hermitAgentStrip?.syncPane?.(__pane); return true; })()`);
    await sleep(1500);
    await measure('한 줄 + 작업 중 표시', () => sleep(seconds * 1000));
    await evaluate(`(() => { Object.assign(__pane, { agentName: '', agentState: '', hookState: '' }); renderWorkArea(__pane.tab.workArea); scheduleTerminalList(); return api.input(__pane.id, '\\x03').then(() => true); })()`);
    await sleep(1500);
    await measure('큰 출력 ' + megabytes + ' MB', async () => {
      await evaluate(`api.input(__pane.id, "[Console]::Out.Write([IO.File]::ReadAllText((Resolve-Path flood.txt))); 'FLOOD' + '-DONE'\\r").then(() => true)`);
      await waitFor(() => evaluate(`(() => { const b = __pane.terminal.buffer.active; for (let i = b.length - 1; i >= Math.max(0, b.length - 60); i--) if (b.getLine(i)?.translateToString(true).startsWith('FLOOD-DONE')) return true; return false; })()`), 'flood', 120000);
    });
  } finally {
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* 이미 끝남 */ }
    await sleep(800);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 잠긴 파일은 임시 폴더에 남는다 */ }
  }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
