// 실제 Claude Code·Codex 화면에서 스크롤을 잰다: 휠 한 칸·빠른 10칸에 몇 줄 움직이는지, Shift+휠·Shift+PageUp, 답을 받는 중 위로 올려 읽기.
// 답은 이 PC의 모의 서버가 보낸다. 가짜 키와 일회용 설정 폴더를 쓰므로 계정 사용량·로그인·대화 기록을 건드리지 않는다.
// 설치된 claude·codex가 있어야 해서 npm test·CI에서는 돌리지 않는다(CI는 test/smoke/t11-scroll-wheel-size.cjs로 휠 전달을 본다).
// 사용: npm run scroll:check [-- --agents claude,codex] [--shots <폴더>]. 실패가 있으면 종료 코드 1. 에이전트마다 1분 안팎(동시에 잰다).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { keepRendering } = require('./perf-switches.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const repo = path.join(__dirname, '..');
const shots = option('shots', null);
const LINES = 400, LIMIT = 100000, KEY = 'sk-local-mock-000000000000000000000000';
const line = i => `- L${String(i + 1).padStart(3, '0')} sample answer line for scrolling\n`;
// Claude는 목록 하나를 다 받아야 그리므로 열 줄마다 문단으로 끊는다.
const answers = {
  claude: Array.from({ length: LINES }, (_, i) => line(i) + ((i + 1) % 10 === 0 && i + 1 < LINES ? `\nPart ${(i + 1) / 10}\n\n` : '')),
  codex: Array.from({ length: LINES }, (_, i) => line(i))
};

function mockServer() {
  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const stream = res => res.writeHead(200, { 'content-type': 'text/event-stream' });
  const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  return http.createServer(async (request, res) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    let input = {};
    try { input = JSON.parse(body); } catch {}
    const url = request.url.split('?')[0];
    if (url.endsWith('/count_tokens')) return json(res, { input_tokens: 5 });
    if (url.endsWith('/messages')) {
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model: input.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } };
      if (!input.stream) return json(res, { ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' });
      const asked = JSON.stringify(input.messages ?? '').includes('scrolltest');
      stream(res);
      send(res, 'message_start', { type: 'message_start', message });
      send(res, 'content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const text of asked ? answers.claude : ['ok']) { send(res, 'content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }); if (asked) await sleep(25); }
      send(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
      send(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 900 } });
      send(res, 'message_stop', { type: 'message_stop' });
      return res.end();
    }
    if (url.endsWith('/responses')) {
      const item = { id: 'm1', type: 'message', role: 'assistant', status: 'in_progress', content: [] };
      stream(res);
      send(res, 'response.created', { type: 'response.created', response: { id: 'r1' } });
      send(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: 0, item });
      for (const delta of answers.codex) { send(res, 'response.output_text.delta', { type: 'response.output_text.delta', item_id: 'm1', output_index: 0, content_index: 0, delta }); await sleep(25); }
      send(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: 0, item: { ...item, status: 'completed', content: [{ type: 'output_text', text: answers.codex.join('') }] } });
      send(res, 'response.completed', { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 5, output_tokens: 900, total_tokens: 905 } } });
      return res.end();
    }
    json(res, {}, 404);
  });
}

async function check(agent) {
  const server = mockServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cli-scroll-')));
  const [work, claudeHome, codexHome] = ['work', 'claude', 'codex'].map(name => { const folder = path.join(profile, name); fs.mkdirSync(folder); return folder; });
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 9 };
  fs.writeFileSync(path.join(claudeHome, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark',
    customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] }, projects: { [work]: trusted, [work.replaceAll('\\', '/')]: trusted } }));
  fs.writeFileSync(path.join(claudeHome, 'settings.json'), JSON.stringify({ theme: 'dark' }));
  fs.writeFileSync(path.join(codexHome, 'config.toml'), `model="mock"\nmodel_provider="mock"\ncheck_for_update_on_startup=false\n[model_providers.mock]\nname="mock"\nbase_url="${base}/v1"\nwire_api="responses"\n[projects.'${work}']\ntrust_level="trusted"\n`);
  fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE_?CODE|CLAUDE_AGENT|HERMIT_|WORKBENCH_|ANTHROPIC_|OPENAI_)/i.test(name))),
    AGENT_WORKBENCH_PROFILE: profile, HERMIT_MCP_REGISTER_DRY: '1', HERMIT_SERVICE: '0', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome,
    ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: KEY, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const app = spawn(require('electron'), [...keepRendering, '--remote-debugging-port=0', '.'], { cwd: repo, windowsHide: true, env });
  const started = Date.now(), pending = new Map(), measured = {}, problems = [];
  let stderr = '', serial = 0, socket;
  app.stdout.resume(); app.stderr.on('data', data => { stderr += data; });
  const command = (method, params = {}) => new Promise(resolve => { const id = ++serial; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return reply.result?.result?.value;
  };
  const waitFor = async (read, label) => {
    while (Date.now() - started < LIMIT) { const value = await read().catch(() => null); if (value) return value; await sleep(80); }
    throw new Error('시간 초과: ' + label);
  };
  const shot = async name => {
    if (!shots) return;
    const image = await command('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(shots, { recursive: true });
    if (image.result?.data) fs.writeFileSync(path.join(shots, agent + '-' + name + '.png'), Buffer.from(image.result.data, 'base64'));
  };
  const expect = (ok, label, value) => { measured[label] = value; if (!ok) problems.push(label + ' = ' + JSON.stringify(value)); };
  try {
    const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1], '앱 시작');
    const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(entry => entry.url.endsWith('/index.html')), '창');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => { const message = JSON.parse(data); pending.get(message.id)?.(message); pending.delete(message.id); });
    await waitFor(() => evaluate('document.readyState === "complete" && typeof restoringLayout === "boolean" && !restoringLayout'), '화면 준비');
    await evaluate(`newShellTab(${JSON.stringify(work)}).then(() => { const p = window.__scroll = { pane: [...panes.values()].at(-1), sent: [] };
      p.pane.terminal.onData(data => p.sent.push(data)); p.pane.terminal.onBinary(data => p.sent.push(data)); return true; })`);
    await waitFor(() => evaluate('__scroll.pane.atPrompt === true'), '셸 프롬프트');
    const type = text => evaluate(`window.workbench.input(__scroll.pane.id, ${JSON.stringify(text)}).then(() => true)`);
    const screen = () => evaluate(`(() => { const t = __scroll.pane.terminal, b = t.buffer.active, text = Array.from({ length: t.rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? '');
      const seen = text.map(row => /L(\\d{3}) sample/.exec(row)?.[1]).filter(Boolean).map(Number);
      return { buffer: b.type, mouse: t.modes.mouseTrackingMode, first: seen[0] ?? null, last: seen.at(-1) ?? null, text: text.join('\\n') }; })()`);
    const taken = () => evaluate('__scroll.sent.splice(0).join("").replace(/\\x1b\\[[IO]/g, "")');
    await type(agent + '\r');
    await waitFor(async () => { const now = await screen(); return now.buffer === 'alternate' && /[>›❯]\s/.test(now.text.split('\n').slice(4).join('\n')); }, agent + ' 입력창');
    await sleep(3000);
    const at = await evaluate('(() => { const r = __scroll.pane.terminal.element.querySelector(".xterm-screen").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
    const wheel = (deltaY, modifiers = 0) => command('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY, modifiers });
    const press = async (key, code, modifiers = 0) => { for (const kind of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type: kind, key, code: key, windowsVirtualKeyCode: code, modifiers }); await sleep(500); };
    await type('scrolltest'); await sleep(700); await type('\r');

    // 답을 받는 중: 한 화면을 넘긴 뒤 위로 올리면 그 자리에 머문다. 답을 다 받고 나서 한꺼번에 그리는 CLI는 잴 수 없다(실패로 치지 않는다).
    const partial = await waitFor(async () => { const now = await screen(); return now.last === LINES ? 'whole' : now.first >= 20 && now.last < LINES - 100 && 'partial'; }, '답이 한 화면을 넘음');
    if (partial === 'partial') {
      for (let i = 0; i < 3; i++) { await wheel(-120); await sleep(150); }
      await sleep(400);
      const held = (await screen()).first; await sleep(1500);
      const later = (await screen()).first;
      expect(held !== null && held === later, '받는 중 읽던 자리 유지', [held, later]);
    } else measured['받는 중 읽던 자리 유지'] = '재지 못함(답을 한꺼번에 그림)';

    // 다 받은 뒤 맨 아래에서 시작한다.
    await waitFor(async () => { for (let i = 0; i < 10; i++) { await wheel(120); await sleep(20); } await sleep(300); return (await screen()).last === LINES; }, '맨 아래');
    await sleep(1500);
    const bottom = await screen();
    expect(bottom.mouse !== 'none', '마우스 추적', bottom.mouse);
    await taken();
    for (let i = 0; i < 5; i++) { await wheel(-120); await sleep(300); }
    const slow = (await screen()).first;
    expect(bottom.first - slow >= 8 && bottom.first - slow <= 20, '천천히 5칸(줄)', bottom.first - slow);
    await shot('wheel');
    for (let i = 0; i < 10; i++) { wheel(-120); await sleep(25); }
    await sleep(600);
    const fast = (await screen()).first;
    expect(slow - fast >= 15 && slow - fast <= 40, '빠르게 10칸(줄)', slow - fast);
    await taken();
    await wheel(-120, 8); await sleep(400);
    const shifted = (await screen()).first;
    expect(fast - shifted >= 1 && fast - shifted <= 6, 'Shift+휠 1칸(줄)', fast - shifted);
    await evaluate('__scroll.pane.terminal.focus(); true');
    await press('PageUp', 33);
    const paged = (await screen()).first;
    await press('PageUp', 33, 8);
    const shiftPaged = (await screen()).first;
    expect(shifted - paged >= 8, 'PageUp(줄)', shifted - paged);
    expect(paged - shiftPaged >= 8 && Math.abs((paged - shiftPaged) - (shifted - paged)) <= 6, 'Shift+PageUp(줄)', paged - shiftPaged);
    await taken();
    await command('Input.insertText', { text: 'zq' }); await sleep(500);
    expect((await taken()) === 'zq' && (await screen()).text.includes('zq'), '올려 읽다가 친 글자가 입력창에 들어감', (await screen()).text.includes('zq'));
    await shot('typed');
  } catch (error) {
    problems.push(String(error?.message ?? error).slice(0, 300));
    await shot('error').catch(() => {});
  } finally {
    // 이 스크립트가 띄운 앱과 그 아래 CLI만 끈다.
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    server.close(); server.closeAllConnections();
    await sleep(900);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log('지우지 못한 임시 폴더: ' + profile); }
  }
  console.log((problems.length ? '실패 ' : '통과 ') + agent + ' ' + Math.round((Date.now() - started) / 1000) + '초 ' + JSON.stringify(measured) + (problems.length ? '\n  ' + problems.join('\n  ') : ''));
  return problems.length === 0;
}

Promise.all(String(option('agents', 'claude,codex')).split(',').map(check)).then(results => { process.exit(results.every(Boolean) ? 0 : 1); });
