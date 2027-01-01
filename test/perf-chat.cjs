// 긴 대화의 비용: 지난 대화를 열고, 가만히 있을 때와 답이 흘러오는 동안 글자를 쳐서 화면에 나올 때까지의 시간을 잰다. 약 1분 걸린다.
// 사용: node test/perf-chat.cjs [--turns 500] [--keys 80] [--limit 50] [--talk] (HERMIT_PERF_REPO=<worktree>면 그 커밋의 앱)
// --talk: 대화 연결로 도는 채팅(가짜 ACP 서버)이 지난 글을 읽어 여는 길을 잰다.
// --limit을 주면 p95가 그보다 클 때 실패로 끝난다. 다른 Electron 시험과 동시에 돌리지 않는다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? Number(args[i + 1]) : fallback; };
const count = option('turns', 500), keys = option('keys', 80), limit = option('limit', 0), talk = args.includes('--talk');
const repo = path.resolve(process.env.HERMIT_PERF_REPO || path.join(__dirname, '..'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-chat-')), profile = path.join(root, 'profile'), work = path.join(root, 'work');
fs.mkdirSync(profile); fs.mkdirSync(work);
fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));

// 실제 대화와 비슷한 줄: 글 몇 문단, 목록, 코드, 도구 넷. 저장 한도(2MB) 안에 든다.
const answer = n => `## ${n}번째 답\n\n토큰이 만료됐는지 먼저 확인하고, 만료됐으면 다시 받도록 고쳤습니다. \`login.ts\`의 조건 하나와 시험 두 개가 바뀝니다.\n\n- 만료 시각을 비교합니다\n- 실패하면 까닭을 남깁니다\n- 시험은 **두 경우**를 봅니다\n\n\`\`\`ts\n${Array.from({ length: 8 }, (_, i) => `const value${i} = check(token, ${n + i});`).join('\n')}\n\`\`\`\n\n${'다음에는 로그인 화면의 문구를 함께 봅니다. '.repeat(4)}`;
const tool = (n, i) => ({ id: `t${n}-${i}`, name: ['Read', 'Grep', 'Edit', 'Bash'][i], input: i === 2 ? JSON.stringify({ file_path: 'login.ts', old_string: 'if (token) {', new_string: 'if (token && fresh) {' }) : `src/login-${n}-${i}.ts`, output: '출력 줄\n'.repeat(12), done: true, isError: false, startedAt: 1, endedAt: 900 });
const saved = turns => ({ id: '11111111-2222-4333-8444-555555555599', title: '긴 대화', provider: 'claude', cwd: work, turns: Array.from({ length: turns }, (_, n) => ({ id: 't-' + (n + 1), userText: `${n + 1}번째 요청: 로그인 오류를 고쳐 줘`, at: Date.now() - (turns - n) * 60000, assistantText: answer(n), tools: [0, 1, 2, 3].map(i => tool(n, i)), status: 'done', durationMs: 4000 })) });

let serial = 0, socket;
const pending = new Map();
const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, m => m.error ? reject(new Error(method + ' ' + m.error.message)) : resolve(m.result)); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => {
  const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? 'evaluate failed');
  return reply.result?.value;
};
async function waitFor(fn, label, ms = 60000) { const start = Date.now(); while (Date.now() - start < ms) { const value = await fn().catch(() => null); if (value) return value; await sleep(50); } throw new Error('시간 초과: ' + label); }

const CHAT = '__chat';
// human: 사람이 치는 간격(70~170ms, 늘 같은 순서). 아니면 45ms마다 몰아친다.
let seed = 7;
const humanGap = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return 70 + seed / 2147483648 * 100; };
async function typing(label, { human = false } = {}) {
  const total = human && talk ? Math.min(keys, 70) : keys; // 가짜 대화의 답은 10초만 흐른다
  await evaluate(`__late.length = 0; ${CHAT}.composerBar.focus(); 0`);
  for (let i = 0; i < total; i++) { await command('Input.dispatchKeyEvent', { type: 'char', text: 'a' }); await sleep(human ? humanGap() : 45); }
  await sleep(300);
  const late = (await evaluate('__late.slice()')).sort((a, b) => a - b), at = share => Math.round(late[Math.min(late.length - 1, Math.floor(late.length * share))] * 10) / 10;
  if (late.length < total * 0.9) throw new Error(`글자 ${total}개 가운데 ${late.length}개만 쟀습니다.`);
  const row = { 구간: label, 글자: late.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), 최대: at(1) };
  console.log(JSON.stringify(row));
  return row;
}

(async () => {
  let stderr = '';
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), [...keepRendering, '--remote-debugging-port=0', '.'], { cwd: repo, windowsHide: true, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile, CLAUDE_CONFIG_DIR: path.join(profile, 'claude') } });
  app.stderr.on('data', data => { stderr += data; }); app.stdout.resume();
  try {
    const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1], 'DevTools');
    const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(entry => entry.url.endsWith('/index.html')), 'window');
    socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
    await command('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof openAgentChatTab === "function" && !restoringLayout'), 'ready');
    // 글자가 들어온 때부터 그 글자를 그린 다음 순간까지. rAF 뒤의 메시지는 그리기가 끝난 뒤에 온다.
    await evaluate(`(() => { window.__late = []; addEventListener('beforeinput', event => { const from = event.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => __late.push(performance.now() - from); c.port2.postMessage(0); }); }, true); return 0; })()`);
    if (talk) {
      require(path.join(repo, 'main', 'control-store.cjs')).createControlStore(profile, { env: {} }).set({ providers: true }, 'perf');
      await evaluate(`(async () => { await api.providerSave({ kind: 'acp', name: 'perf-agent', label: 'perf', command: ${JSON.stringify(process.execPath)}, args: ${JSON.stringify([path.join(__dirname, 'fixtures', 'fake-acp-v1.cjs'), '--past=' + count])} }); await api.providerConfirm('perf-agent', true); await hermitProviderUi.refreshProviderCatalog(); return 0; })()`);
    } else await evaluate(`api.conversationSave(${JSON.stringify(saved(count))}).then(() => 0)`);
    await sleep(3000);
    const open = await evaluate(`(async () => { const from = performance.now(); ${talk ? `window.__chat = openAgentChatTab({ provider: 'perf-agent', cwd: ${JSON.stringify(work)}, sessionId: '0aaaaaaa-2222-4333-8444-555555555599' })` : `window.__chat = openAgentChatTab({ provider: 'claude', conversationId: '11111111-2222-4333-8444-555555555599' })`};
      while (!(${CHAT}.turns.length >= ${count})) await new Promise(r => setTimeout(r, 5));
      await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
      const line = ${CHAT}.tab.host.querySelector('.chat-timeline');
      return { 여는시간: Math.round(performance.now() - from), 노드: line.querySelectorAll('*').length, 높이: line.scrollHeight, 끝: Math.round(line.scrollHeight - line.scrollTop - line.clientHeight) }; })()`);
    console.log(JSON.stringify({ 턴: count, ...open }));
    await sleep(2000);
    const rows = [await typing('쉬는 동안')];
    // 답이 흘러오는 모양: 마지막 줄의 글이 초당 20번 길어진다. 그리는 때도 앱의 규칙(core/draw-pace.mjs)을 그대로 거친다.
    const flow = () => evaluate(`${CHAT}.dispatchTurn('흐르기', []); 0`); // 10초 동안 흐른다
    if (talk) await flow();
    else await evaluate(`(() => { const c = ${CHAT}, t = c.turns.at(-1); t.status = 'streaming'; t.assistantText = ''; window.__flow = setInterval(() => { t.assistantText += '흘러오는 답의 한 도막입니다. ' + (t.assistantText.length % 7 ? '' : '\\n\\n'); c.branch.view.scheduleTurnRender(t); }, 50); return 0; })()`);
    rows.push(await typing('답이 흘러오는 동안'));
    if (talk) { await waitFor(() => evaluate(`${CHAT}.turns.at(-1).status !== 'streaming'`), '앞 답의 끝'); await flow(); }
    rows.push(await typing('답이 흘러오는 동안(사람 속도)', { human: true }));
    if (!talk) await evaluate('clearInterval(__flow); 0');
    // 위아래로 훑을 때 한 장을 그리는 시간
    const scroll = await evaluate(`(async () => { const line = ${CHAT}.tab.host.querySelector('.chat-timeline'), times = []; let last = performance.now();
      for (let i = 0; i < 90; i++) { line.scrollTop -= 700; await new Promise(requestAnimationFrame); const now = performance.now(); times.push(now - last); last = now; }
      times.sort((a, b) => a - b); return { 구간: '훑기', p50: Math.round(times[45]), p95: Math.round(times[85]), 최대: Math.round(times[89]) }; })()`);
    console.log(JSON.stringify(scroll));
    if (talk && count > 40) {
      await evaluate(`${CHAT}.tab.host.querySelector('.chat-timeline').scrollTop = 0`);
      await waitFor(() => evaluate(`(() => {
        const first = ${CHAT}.turns[0];
        return first.status === 'idle' && first.talkHost?.textContent.includes('지난 요청의 답')
          && first.foot?.textContent.includes('답 복사') && !first.el.hasAttribute('data-pending');
      })()`), '맨 앞의 지난 답과 복사 단추');
    }
    const worst = Math.max(...rows.map(row => row.p95));
    if (limit && worst > limit) throw new Error(`입력 지연 p95 ${worst}ms가 기준 ${limit}ms보다 큽니다.`);
  } finally {
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* 이미 끝남 */ }
    await sleep(800);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 잠긴 파일은 임시 폴더에 남는다 */ }
  }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
