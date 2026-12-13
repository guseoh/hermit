// G5 외부 연동 승인 근거(설계 6단계 §6): 권한 행렬·환경 변수 우선·개별 기능 끄기·확인 없는 바깥 전송 0건(시험용 감시).
// 모두 '모의'다(모의 API 서버·모의 CLI·ssh 대신 로컬 node 전송). 실제 SSH·실제 외부 API는 사람 확인 항목.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createControlStore } = require('../main/control-store.cjs');
const { createProviderHost } = require('../main/provider-host.cjs');
const { createProviderRegistry } = require('../main/provider-adapter.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { createRemoteExec, localTransport } = require('../main/remote-exec.cjs');
const { createMcpServer } = require('../main/mcp-server.cjs');
const { startMockApi } = require('./fixtures/fake-provider/openai-server.cjs');

const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-g5-' + p + '-'));
const fakeSecrets = { available: () => true, encrypt: t => Buffer.from('E' + t), decrypt: b => String(b).slice(1) };
const ITEMS = ['input', 'agentPanes', 'start', 'jobs', 'pipelines', 'remote', 'providers', 'mcp'];
const ENV = { jobs: 'HERMIT_JOBS', remote: 'HERMIT_REMOTE', providers: 'HERMIT_PROVIDER_ADAPTER', mcp: 'HERMIT_MCP' };

test('권한 행렬: 항목마다 켬·끔이 그대로, 환경 변수 끔이 설정보다 우선, HERMIT_CONTROL=0은 읽기 말고 모두 끔', () => {
  const root = tmp('matrix');
  const store = createControlStore(root, { env: {} });
  const defaults = store.get().values;
  assert.equal(defaults.read, true);
  for (const key of ITEMS) assert.equal(defaults[key], key === 'jobs', key + ' 기본값(jobs만 켬)');
  for (const key of ITEMS) {
    store.set({ [key]: true }, 'test');
    assert.equal(createControlStore(root, { env: {} }).allowed(key), true, key + ' 켬');
    if (ENV[key]) {
      const off = createControlStore(root, { env: { [ENV[key]]: '0' } });
      assert.equal(off.allowed(key), false, ENV[key] + '=0이 설정보다 우선');
      assert.match(off.get().reasons[key], new RegExp(ENV[key]));
    }
    store.set({ [key]: false }, 'test');
    assert.equal(createControlStore(root, { env: {} }).allowed(key), false, key + ' 끔');
  }
  store.set(Object.fromEntries(ITEMS.map(k => [k, true])), 'test');
  const all = createControlStore(root, { env: { HERMIT_CONTROL: '0' } }).get().values;
  assert.deepEqual(Object.entries(all).filter(([, v]) => v).map(([k]) => k), ['read']);
});

test('개별 기능 끄기: 원격·공급자·MCP를 하나씩 끄면 그것만 거절되고 나머지는 그대로', async () => {
  const root = tmp('isolate');
  const store = createControlStore(root, { env: {} });
  store.set({ remote: true, providers: true, mcp: true, jobs: true }, 'test');
  // 공급자: 모의 CLI 하나(네트워크 없음).
  const providers = createProviderRegistry(createRuntime());
  const host = createProviderHost({ root, secrets: fakeSecrets, providers, control: store });
  host.save({ kind: 'cli', name: 'mock', command: process.execPath, args: [path.join(__dirname, 'fixtures', 'fake-provider', 'ndjson-cli.cjs'), 'ok'], capabilities: { usage: true } });
  // 원격: 로컬 전송(실행기 설치까지).
  const ws = tmp('ws');
  execFileSync('git', ['init', '-q'], { cwd: ws });
  const remote = createRemoteExec({ root, transport: localTransport({ home: tmp('home') }), control: store, allowLocalPaths: true });
  remote.saveHost({ alias: 'mock', workspace: ws });
  await remote.install('mock');
  // MCP: 도구를 부를 때마다 store를 본다.
  const out = [];
  const mcp = createMcpServer({ api: { executions: async () => ({ ok: true, via: 'file', executions: [] }) }, allowed: () => store.allowed('mcp'), write: l => out.push(JSON.parse(l)) });
  const mcpCall = async () => { await mcp.handle({ jsonrpc: '2.0', id: out.length + 1, method: 'tools/call', params: { name: 'hermit_runs', arguments: {} } }); return out.at(-1).result; };
  const state = async () => ({
    providers: host.allowed() && (await host.check('mock')).ok,
    remote: await remote.prepare({ alias: 'mock', cwd: ws, agent: 'shell', prompt: 'x' }).then(() => true, e => e.code !== 'control-off'),
    mcp: !(await mcpCall()).isError,
    jobs: store.allowed('jobs')
  });
  await mcp.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.deepEqual(await state(), { providers: true, remote: true, mcp: true, jobs: true });
  for (const key of ['remote', 'providers', 'mcp', 'jobs']) {
    store.set({ [key]: false }, 'test');
    const s = await state();
    for (const other of Object.keys(s)) assert.equal(s[other], other !== key, `${key} 끔 → ${other} ${other !== key ? '그대로' : '거절'}`);
    store.set({ [key]: true }, 'test');
  }
});

test('확인 없는 바깥 전송 0건(시험용 감시): 공급자는 처음 확인 전·꺼짐에 HTTP 0건, 원격은 확인한 범위만 start', async () => {
  // 감시 1: 모든 HTTP 호출을 기록하는 fetch.
  const server = await startMockApi();
  const httpCalls = [];
  const watchedFetch = (url, init) => { httpCalls.push(String(url)); return fetch(url, init); };
  try {
    const root = tmp('watch');
    const store = createControlStore(root, { env: {} });
    // 실제 앱처럼 채팅 실행기와 같은(공용) 공급자 등록부를 쓴다.
    const host = createProviderHost({ root, secrets: fakeSecrets, control: store, fetchImpl: watchedFetch });
    host.save({ kind: 'api', name: 'mock-api', endpoint: server.url, model: 'm' }, { secret: 'k' });
    const handlers = {}, sent = [];
    require('../main/ipc/chat.cjs')({ handle: (name, fn) => { handlers[name] = fn; }, send: (ch, payload) => sent.push(payload), providerHost: host, probe: async () => null, shellExe: 'pwsh' });
    const req = { chatId: 'g5', provider: 'mock-api', prompt: 'hello' };
    await assert.rejects(handlers['chat-send'](req), /꺼져 있습니다/, '공급자 꺼짐(기본)');
    assert.equal(httpCalls.length, 0);
    store.set({ providers: true }, 'test');
    const first = await handlers['chat-send'](req);
    assert.ok(first.needsConfirm, '처음에는 확인부터');
    assert.equal(first.needsConfirm.endpoint, server.url);
    assert.equal(httpCalls.length, 0, '확인 전 HTTP 0건');
    host.confirm('mock-api');
    await handlers['chat-send'](req);
    for (let i = 0; i < 100 && !sent.some(e => e.chatId === 'g5' && e.type === 'done'); i++) await new Promise(r => setTimeout(r, 30));
    assert.equal(httpCalls.length, 1, '확인 뒤 1건');
    assert.equal(host.ledger.readOutbound({ provider: 'mock-api' }).length, 1, '바깥 전송 기록과 실제 호출 수가 같음');
    await assert.rejects(handlers['chat-send']({ chatId: 'g5b', provider: 'not-registered', prompt: 'x' }), /등록되지 않은/);
    assert.equal(httpCalls.length, 1);
  } finally { await server.close(); }

  // 감시 2: 원격 전송의 모든 호출(동작 이름)을 기록. start·cancel(데이터를 보내는 동작)은 확인한 범위일 때만.
  const root = tmp('rwatch');
  const store = createControlStore(root, { env: {} });
  store.set({ remote: true }, 'test');
  const base = localTransport({ home: tmp('rhome') });
  const ops = [];
  const watched = { ...base, run: (alias, op, payload, o) => { ops.push(op); return base.run(alias, op, payload, o); }, stream: (alias, op, payload, o) => { ops.push(op); return base.stream(alias, op, payload, o); } };
  const ws = tmp('rws');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: ws, stdio: 'ignore' });
  git('init', '-q'); fs.writeFileSync(path.join(ws, 'f'), '1'); git('add', '-A'); git('commit', '-q', '-m', 'i');
  const remote = createRemoteExec({ root, transport: watched, control: store, allowLocalPaths: true });
  remote.saveHost({ alias: 'mock', workspace: ws });
  await remote.install('mock');
  const p = await remote.prepare({ alias: 'mock', cwd: ws, agent: 'shell', prompt: process.platform === 'win32' ? 'echo hi' : 'echo hi' });
  await assert.rejects(remote.start({ ...p.scope, prompt: 'echo other' }), /확인한 범위/);
  await assert.rejects(remote.start({ ...p.scope, files: ['f'] }), /확인한 범위/);
  assert.equal(ops.filter(o => o === 'start').length, 0, '바뀐 범위로는 start 0건');
  await remote.start(p.scope);
  await assert.rejects(remote.start(p.scope), /확인한 범위/, '같은 확인으로 두 번 보낼 수 없음');
  assert.equal(ops.filter(o => o === 'start').length, 1);
  store.set({ remote: false }, 'test');
  await assert.rejects(remote.cancel('mock', p.scope.id), /꺼져 있습니다/);
  assert.equal(ops.filter(o => o === 'cancel').length, 0, '꺼짐이면 cancel 0건');
  assert.deepEqual([...new Set(ops)].sort(), ['inspect', 'start', 'version', 'workspace'].filter(o => ops.includes(o)).sort());
});

test('CLI 입력: 보내는 중 서비스 연결이 끊기면 오류로 끝내고 다시 보내지 않음(창 경로로 넘기지도 않음)', async () => {
  const client = require('../main/service/client.cjs');
  const { createLocalApi } = require('../main/local-api.cjs');
  const { bootService } = require('./helpers/service-fixture.cjs');
  const svc = await bootService();
  const cwd = tmp('cwd');
  const VERSION = require('../package.json').version;
  const gui = await client.connect(client.locate(svc.root), { kind: 'gui', version: VERSION });
  await gui.request('pty-spawn', { id: 'sh1', file: 'x.exe', cwd, meta: { launcher: 'shell' } }, { scope: { project: cwd } });
  await gui.request('release', { id: 'sh1' }, { scope: { project: cwd } });
  createControlStore(svc.root, { env: {} }).set({ input: true }, 'test');
  const pty = svc.pty.made[0];
  const original = pty.write.bind(pty);
  // 글이 PTY에 닿는 순간 서비스가 사라진다(응답 전 끊김).
  pty.write = text => { original(text); svc.service.stop('test'); };
  try {
    const api = createLocalApi({ root: svc.root, env: {}, connectTimeoutMs: 1000 });
    const r = await api.input('sh1', 'echo once');
    assert.equal(r.ok, false, JSON.stringify(r));
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.deepEqual(pty.writes, ['echo once\r'], '한 번만 닿음, 다시 보내지 않음');
  } finally { gui.close(); }
});
