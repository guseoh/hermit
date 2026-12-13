// H3 Hermit MCP 서버: JSON-RPC 처리(초기화·도구 목록·호출·꺼짐·오류), 실제 stdio(Electron Node 모드)로 가짜 서비스의 실행을 다룸,
// 감사 기록의 누가는 mcp. 등록은 claude·codex 명령을 부르지 않고 미리 보기(dryRun)·가짜 실행으로만 확인한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createMcpServer } = require('../main/mcp-server.cjs');
const register = require('../main/mcp-register.cjs');
const { createLocalApi } = require('../main/local-api.cjs');
const { createControlStore } = require('../main/control-store.cjs');
const client = require('../main/service/client.cjs');
const audit = require('../main/control-audit.cjs');
const { bootService } = require('./helpers/service-fixture.cjs');

const repo = path.join(__dirname, '..');
const electron = path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
const VERSION = require('../package.json').version;

function rpc(server) {
  const out = [];
  const s = createMcpServer({ ...server, write: line => out.push(JSON.parse(line)) });
  return { out, call: async message => { await s.handle({ jsonrpc: '2.0', ...message }); return out.at(-1); } };
}

test('JSON-RPC: 초기화·도구 목록·꺼짐·알 수 없는 메서드·도구', async () => {
  let on = false;
  const api = { executions: async () => ({ ok: true, via: 'file', executions: [] }) };
  const { out, call } = rpc({ api, allowed: () => on });
  const init = await call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'hermit');
  assert.equal((await call({ id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).result.protocolVersion, '2025-06-18');
  const before = out.length;
  await call({ method: 'notifications/initialized' });
  assert.equal(out.length, before, '알림에는 답하지 않는다');
  const tools = (await call({ id: 3, method: 'tools/list' })).result.tools;
  assert.deepEqual(tools.map(t => t.name), ['hermit_runs', 'hermit_inspect', 'hermit_output', 'hermit_wait', 'hermit_input', 'hermit_start', 'hermit_cancel', 'hermit_events', 'hermit_doctor']);
  assert.ok(tools.every(t => t.inputSchema?.type === 'object' && t.description));
  const off = (await call({ id: 4, method: 'tools/call', params: { name: 'hermit_runs', arguments: {} } })).result;
  assert.equal(off.isError, true);
  assert.equal(off.structuredContent.error.code, 'control-off');
  on = true;
  const ok = (await call({ id: 5, method: 'tools/call', params: { name: 'hermit_runs', arguments: {} } })).result;
  assert.deepEqual([ok.isError, ok.structuredContent.executions], [false, []]);
  assert.deepEqual(JSON.parse(ok.content[0].text), ok.structuredContent);
  assert.equal((await call({ id: 6, method: 'tools/call', params: { name: 'rm_rf' } })).error.code, -32602);
  assert.equal((await call({ id: 7, method: 'resources/list' })).error.code, -32601);
  assert.deepEqual((await call({ id: 8, method: 'ping' })).result, {});
});

test('실제 stdio: Electron Node 모드의 hermit-cli mcp가 서비스의 실행을 보고 입력하며, 감사 기록의 누가는 mcp', { skip: process.platform !== 'win32' || !fs.existsSync(electron), timeout: 90000 }, async () => {
  const svc = await bootService();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-mcp-cwd-'));
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  await gui.request('pty-spawn', { id: 'm1', file: 'x.exe', cwd, meta: { launcher: 'shell' } }, { scope: { project: cwd } });
  await gui.request('release', { id: 'm1' }, { scope: { project: cwd } });
  createControlStore(svc.root).set({ mcp: true, input: true });
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.HERMIT_TOKEN; delete env.HERMIT_PANE_ID; delete env.HERMIT_ROOT;
  const child = spawn(electron, [path.join(repo, 'hermit-cli.cjs'), '--root', svc.root, 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const replies = new Map();
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line.trim()) { const m = JSON.parse(line); replies.set(m.id, m); } }
  });
  const ask = (id, method, params) => new Promise((resolve, reject) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    const started = Date.now();
    const tick = () => replies.has(id) ? resolve(replies.get(id)) : Date.now() - started > 20000 ? reject(new Error('응답 없음 ' + method)) : setTimeout(tick, 20);
    tick();
  });
  try {
    assert.equal((await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).result.serverInfo.name, 'hermit');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const runs = (await ask(2, 'tools/call', { name: 'hermit_runs', arguments: {} })).result.structuredContent;
    assert.deepEqual([runs.via, runs.executions.map(e => e.id)], ['service', ['m1']]);
    const sent = (await ask(3, 'tools/call', { name: 'hermit_input', arguments: { id: 'm1', text: 'dir' } })).result;
    assert.equal(sent.isError, false, JSON.stringify(sent.structuredContent));
    assert.deepEqual(svc.pty.made[0].writes, ['dir\r']);
    svc.pty.made[0].emit('hello-mcp');
    const out = (await ask(4, 'tools/call', { name: 'hermit_output', arguments: { id: 'm1' } })).result.structuredContent;
    assert.equal(out.text, 'hello-mcp');
    assert.ok(audit.read(svc.root).some(e => e.op === 'pty-input' && e.origin === 'mcp'));
    child.stdin.end();
    const code = await new Promise(resolve => child.on('exit', resolve));
    assert.equal(code, 0, 'stdin이 닫히면 끝난다');
  } finally { try { child.kill(); } catch {} gui.close(); svc.stop(); }
});

test('등록: claude·codex 공식 명령만 만들고(사용자 범위), 없는 도구는 건너뛰며, 위험 글자는 거절', async () => {
  const spec = register.serverSpec({ execPath: 'C:\\Program Files\\Hermit\\Hermit.exe', appDir: 'C:\\Program Files\\Hermit\\resources\\app', root: 'C:\\Users\\me\\AppData\\Roaming\\powershell-workbench' });
  assert.deepEqual(spec.args.slice(-3), ['--root', 'C:\\Users\\me\\AppData\\Roaming\\powershell-workbench', 'mcp']);
  const preview = await register.apply('add', spec, { dryRun: true, locateImpl: async tool => tool === 'claude' ? 'C:\\bin\\claude.cmd' : null });
  assert.deepEqual(preview.results.map(r => [r.tool, r.ok, r.skipped ?? null]), [['claude', true, null], ['codex', false, 'not-installed']]);
  assert.deepEqual(preview.results[0].args.slice(0, 8), ['mcp', 'add', 'hermit', '-s', 'user', '-e', 'ELECTRON_RUN_AS_NODE=1', '--']);
  const calls = [];
  const done = await register.apply('add', spec, { locateImpl: async tool => 'C:\\bin\\' + tool + '.cmd', runImpl: async (file, args) => { calls.push([path.basename(file), args.slice(0, 3).join(' ')]); return { code: 0, out: '' }; } });
  assert.ok(done.results.every(r => r.ok));
  assert.deepEqual(calls, [['claude.cmd', 'mcp remove hermit'], ['claude.cmd', 'mcp add hermit'], ['codex.cmd', 'mcp remove hermit'], ['codex.cmd', 'mcp add hermit']]);
  assert.equal(register.cmdArg('C:\\Program Files\\x'), '"C:\\Program Files\\x"');
  assert.throws(() => register.cmdArg('a&b'));
  assert.throws(() => register.cmdArg('%PATH%'));
});

test('동등성: MCP 도구 결과 = CLI --json 결과(같은 공통 API)', async () => {
  const svc = await bootService();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-mcp-eq-'));
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  await gui.request('pty-spawn', { id: 'e1', file: 'x.exe', cwd, meta: { launcher: 'codex' } }, { scope: { project: cwd } });
  await gui.request('release', { id: 'e1' }, { scope: { project: cwd } });
  svc.pty.made[0].emit('same-output');
  try {
    const api = createLocalApi({ root: svc.root, env: {}, origin: 'mcp' });
    const { call } = rpc({ api, allowed: () => true });
    const cli = require('../hermit-cli.cjs');
    const viaCli = async argv => { const lines = []; await cli.main(['--root', svc.root, '--json', ...argv], { write: l => lines.push(l), env: {} }); return JSON.parse(lines.at(-1)); };
    const tool = async (name, args) => (await call({ id: name, method: 'tools/call', params: { name, arguments: args } })).result.structuredContent;
    assert.deepEqual(await tool('hermit_runs', {}), await viaCli(['runs']));
    assert.deepEqual(await tool('hermit_inspect', { id: 'e1' }), await viaCli(['run', 'e1']));
    assert.deepEqual(await tool('hermit_output', { id: 'e1' }), await viaCli(['run', 'output', 'e1']));
    assert.deepEqual(await tool('hermit_input', { id: 'e1', text: 'x' }), await viaCli(['run', 'input', 'e1', 'x']), '둘 다 control-off');
  } finally { gui.close(); svc.stop(); }
});
