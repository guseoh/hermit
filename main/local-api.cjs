// T24 공통 로컬 API 클라이언트(설계 6단계 §3.2). CLI(hermit-cli.cjs)·MCP·스크립트가 같은 함수를 쓰고 같은 모양을 받는다.
// 경로 고르기: 실행 서비스(v2) → 창 상태 파이프(v1) → 파일(control.json·독립 작업 기록). 응답의 via에 고른 길을 적는다.
// 응답: 성공 {ok:true, via, …}, 실패 {ok:false, via, error:{code, message, retryable, exit}}(protocol.cjs 오류표).
const fs = require('node:fs');
const path = require('node:path');
const protocol = require('./service/protocol.cjs');
const serviceClient = require('./service/client.cjs');
const { createControlStore } = require('./control-store.cjs');
const schema = require('./api-schema.cjs');
const { createTokenStore, within } = require('./token-store.cjs');
const controlAudit = require('./control-audit.cjs');

const VERSION = require('../package.json').version;

function fail(via, code, message, detail) {
  return { ok: false, via, error: protocol.error(code, { ...(message ? { message } : {}), ...(detail ? { detail } : {}) }) };
}

// spawnGui: focus -Open이 창을 띄우는 방법(시험에서 바꿔 끼운다). 기본은 지금 실행 파일(Hermit.exe, 개발 중 electron.exe + 앱 폴더).
function createLocalApi({ root, env = process.env, origin = 'cli', connectTimeoutMs = 3000, appDir = path.join(__dirname, '..'), spawnGui = null, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!root) throw Error('root가 필요합니다.');
  const control = createControlStore(root, { env });
  // H2 범위 토큰: HERMIT_TOKEN이 있으면 이 API의 모든 길(서비스·창·파일)에서 허용·프로젝트를 좁힌다.
  // 서비스 길은 서비스가 다시 검사한다(hello의 scoped). 창·파일 길은 여기서만 검사한다.
  const tokens = createTokenStore(root);
  const scoped = typeof env.HERMIT_TOKEN === 'string' && env.HERMIT_TOKEN.trim() ? env.HERMIT_TOKEN.trim() : null;
  const hello = () => ({ kind: 'cli', version: VERSION, origin, ...(scoped ? { scoped } : {}) });
  function gate(need, project) {
    if (!scoped) return null;
    const token = tokens.verify(scoped);
    if (!token) return fail('local', 'token-denied', '범위 토큰(HERMIT_TOKEN)이 없거나 만료·회수되었습니다.');
    if (need && !token.allow.includes(need)) return fail('local', 'token-denied', '이 범위 토큰은 ' + need + '을(를) 허용하지 않습니다.');
    if (project !== undefined && token.project && !within(token.project, project)) return fail('local', 'token-denied', '토큰 프로젝트 밖입니다.');
    return null;
  }
  const tokenProject = () => (scoped ? tokens.verify(scoped)?.project ?? null : null);
  let v1 = null;
  const legacy = () => (v1 ??= require('./local-client.cjs').createClient(root));

  // 실행 서비스에 잠깐 붙어 fn을 부르고 닫는다. 서비스가 없으면 null.
  async function withService(fn) {
    const info = serviceClient.locate(root);
    if (!info) return null;
    let conn;
    try {
      conn = await serviceClient.connect(info, { ...hello(), timeoutMs: connectTimeoutMs });
    } catch (error) {
      return { failed: error };
    }
    try { return { value: await fn(conn, info) }; }
    finally { conn.close(); }
  }

  async function guiHello() {
    try {
      const reply = await legacy().request({ op: 'hello', versions: [1] });
      return reply?.ok ? reply : null;
    } catch { return null; }
  }

  // 지금 쓸 수 있는 길. 서비스가 있으면 service, 창만 있으면 gui, 둘 다 없으면 file.
  async function route() {
    if (serviceClient.locate(root)) return 'service';
    return await guiHello() ? 'gui' : 'file';
  }

  function controlGet() {
    return { ok: true, via: 'file', control: control.get() };
  }
  function controlSet(patch) {
    try { return { ok: true, via: 'file', control: control.set(patch, origin) }; }
    catch (error) { return fail('file', error.code === 'invalid' ? 'invalid' : 'failed', error.message); }
  }

  // H4: 연결·서비스·제어·버전 진단. 아무것도 바꾸지 않는다.
  async function doctor() {
    const checks = [];
    const add = (id, label, state, detail, data) => checks.push({ id, label, state, detail, ...(data !== undefined ? { data } : {}) });
    add('root', '데이터 폴더', fs.existsSync(root) ? 'ok' : 'warn', root);
    const script = path.join(appDir, 'hermit.ps1');
    add('cli', 'CLI', fs.existsSync(script) ? 'ok' : 'warn', (process.versions.electron ? 'Hermit Node 모드' : 'Node.js ' + process.version) + ' · v' + VERSION);
    const gui = await guiHello();
    add('gui', 'Hermit 창', gui ? 'ok' : 'info', gui ? '연결됨(외부 제어 ' + (gui.control ? '켬' : '끔') + ')' : '꺼져 있음');
    const info = serviceClient.locate(root);
    if (!info) add('service', '실행 서비스', 'info', '꺼져 있음');
    else {
      const result = await withService(async conn => ({ hello: conn.hello, ping: await conn.request('ping', {}) }));
      if (!result || result.failed) add('service', '실행 서비스', 'fail', '연결 실패: ' + (result?.failed?.message ?? '알 수 없음'));
      else {
        const { hello, ping } = result.value;
        const same = hello.serviceVersion === VERSION;
        add('service', '실행 서비스', same ? 'ok' : 'warn', 'v' + hello.serviceVersion + ' · 프로토콜 ' + hello.version + (same ? '' : ' · CLI와 버전 다름(v' + VERSION + ')') + (ping?.disk ? ' · 기록 저장 실패' : ''),
          { pid: info.pid, epoch: info.epoch, protocol: hello.version });
      }
    }
    const state = control.get();
    const on = Object.entries(state.values).filter(([key, value]) => value && key !== 'read').map(([key]) => key);
    const forced = Object.entries(state.reasons).map(([key, why]) => key + '(' + why + ')');
    add('control', '외부 제어', 'info', (on.length ? '켬: ' + on.join(', ') : '읽기만') + (forced.length ? ' · 강제로 끔: ' + forced.join(', ') : ''), state.values);
    if (state.pendingLegacy && gui) add('control-migrate', '제어 설정 옮기기', 'warn', '창이 아직 예전 설정을 넘기지 않았습니다. 창을 다시 켜면 옮겨집니다.');
    return { ok: true, via: 'local', healthy: !checks.some(check => check.state === 'fail'), checks };
  }

  function apiSchema(op) {
    if (op && !schema.ops[op]) return fail('local', 'usage', '모르는 명령입니다: ' + op);
    return { ok: true, via: 'local', schema: op ? { op, ...schema.ops[op] } : { event: schema.event, failure: schema.failure, ops: schema.ops } };
  }

  // ── T24-b 실행 다루기 ──
  const jobs = () => require('./background.cjs');
  const validJob = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(id ?? ''));
  const AGENTS = new Set(['claude', 'codex', 'agy']);
  const toError = (via, error) => fail(via, error?.code ?? 'failed', error?.message);
  const ptyExecution = (d, owner) => ({ id: d.id, kind: 'pty', state: d.state ?? 'running', owner, project: d.cwd ?? null, cwd: d.cwd ?? null,
    startedAt: d.startedAt ?? null, generation: d.generation ?? null, label: d.meta?.launcher ?? null,
    meta: { ...(d.meta ?? {}), hook: d.hook ?? null, ...(d.exitCode !== undefined ? { exitCode: d.exitCode } : {}), ...(d.pid ? { pid: d.pid } : {}) } });
  const jobExecution = j => ({ id: j.id, kind: 'job', state: j.state, owner: 'job', project: j.cwd ?? j.options?.cwd ?? null, cwd: j.cwd ?? j.options?.cwd ?? null,
    startedAt: j.startedAt ?? j.createdAt ?? null, generation: j.service ?? null, label: j.executable ? path.basename(j.executable) : null, meta: { seq: j.seq ?? null } });
  function jobList() { try { return jobs().list(root); } catch { return []; } }
  async function service(fn) {
    const result = await withService(fn);
    if (!result) return null;
    if (result.failed) return { value: fail('service', 'offline', '실행 서비스에 연결하지 못했습니다: ' + result.failed.message) };
    return result;
  }
  const v1Request = message => legacy().request(message);
  const v1Fail = reply => fail('gui', reply?.error ?? 'failed');

  async function executions() {
    const fromJobs = jobList().map(jobExecution);
    const viaService = await service(async conn => {
      const live = await conn.request('live');
      const chats = await conn.request('chat-live').catch(() => ({ chats: [] }));
      return { ok: true, via: 'service', executions: [
        ...live.executions.map(d => ptyExecution(d, 'service')),
        ...chats.chats.filter(c => c.active).map(c => ({ id: c.chatId, kind: 'chat', state: 'running', owner: 'service', project: null, cwd: null, startedAt: null, generation: null, label: null, meta: null })),
        ...fromJobs] };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const snap = await v1Request({ op: 'runtime', version: 1 });
    if (snap?.ok) {
      const seen = new Set(fromJobs.map(j => j.id));
      return { ok: true, via: 'gui', executions: [
        ...snap.executions.filter(e => !seen.has(e.id)).map(e => ({ id: e.id, kind: ['pty', 'chat', 'job', 'provider'].includes(e.kind) ? e.kind : 'pty', state: e.state, owner: 'gui',
          project: e.project ?? null, cwd: e.project ?? null, startedAt: e.startedAt ?? null, generation: e.generation ?? null, label: null, meta: { phase: e.phase ?? null, pid: e.pid ?? null } })),
        ...fromJobs] };
    }
    return { ok: true, via: 'file', executions: fromJobs };
  }

  async function inspect(id) {
    if (validJob(id) && fs.existsSync(path.join(root, 'runs', 'background', id))) {
      try { return { ok: true, via: 'file', execution: jobExecution(jobs().inspect(root, id)) }; } catch (error) { return toError('file', error); }
    }
    const viaService = await service(async conn => {
      const reply = await conn.request('inspect', { id });
      return { ok: true, via: 'service', execution: ptyExecution(reply.execution, 'service') };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const snap = await v1Request({ op: 'runtime', version: 1 });
    if (snap?.ok) {
      const e = snap.executions.find(x => x.id === id);
      return e ? { ok: true, via: 'gui', execution: { id: e.id, kind: e.kind, state: e.state, owner: 'gui', project: e.project ?? null, cwd: e.project ?? null, startedAt: e.startedAt ?? null, generation: e.generation ?? null, label: null, meta: null } }
        : fail('gui', 'unknown-target');
    }
    return fail('file', 'offline');
  }

  async function output(id, { after = 0, limit } = {}) {
    if (validJob(id) && fs.existsSync(path.join(root, 'runs', 'background', id))) {
      try {
        const read = jobs().readOutput(root, id, after);
        const running = ['running', 'starting', 'awaiting_approval', 'cancelling'].includes(jobs().inspect(root, id).state);
        if (!read.available) return { ok: true, via: 'file', id, from: after, to: after, text: '', gap: null, done: !running };
        const from = Math.max(after, read.start);
        return { ok: true, via: 'file', id, from, to: read.end, text: read.text, gap: read.gap ? { from: after, to: read.start } : null, done: !running };
      } catch (error) { return toError('file', error); }
    }
    const viaService = await service(async conn => {
      const r = await conn.request('output-read', { id, after, ...(limit ? { limit } : {}) });
      return { ok: true, via: 'service', id, from: r.from, to: r.to, text: r.text, gap: r.gap, done: r.done };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const tail = await v1Request({ op: 'tail', pane: id, lines: 300 });
    if (tail?.ok) return { ok: true, via: 'gui', id, text: tail.text, gap: null, done: false };
    return tail ? v1Fail(tail) : fail('file', 'offline');
  }

  // 끝날 때까지 출력을 이어 받는다(서비스 경로만). onChunk(text, {gap}); signal로 멈춘다.
  async function follow(id, { after = 0, signal, onChunk }) {
    const info = serviceClient.locate(root);
    if (!info) return fail('file', 'offline', '출력 따라가기는 실행 서비스가 켜져 있을 때만 됩니다.');
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    let conn;
    try {
      conn = await serviceClient.connect(info, { ...hello(), timeoutMs: connectTimeoutMs, onEvent: (ev, data) => {
        if (ev === 'output' && data.id === id) onChunk(data.text, { from: data.from, to: data.to });
        else if (ev === 'gap' && data.id === id) onChunk('', { gap: { from: data.from, to: data.to } });
        else if (ev === 'exit' && data.id === id) finish({ ok: true, via: 'service', id, state: data.state, exitCode: data.exitCode });
      }, onClose: () => finish(fail('service', 'service-lost')) });
      const state = await conn.request('inspect', { id });
      if (state.execution.state !== 'running') {
        const rest = await conn.request('output-read', { id, after });
        if (rest.text) onChunk(rest.text, { from: rest.from, to: rest.to });
        return { ok: true, via: 'service', id, state: state.execution.state, exitCode: state.execution.exitCode ?? null };
      }
      await conn.request('subscribe', { output: [id], executions: true, after: { offsets: { [id]: after } } });
      // inspect와 subscribe 사이에 끝났으면 exit 사건을 놓친다 → 구독 뒤 한 번 더 본다.
      // 같은 연결이라 이 응답보다 먼저 구독 재생(남은 출력)이 도착해 있다.
      const again = await conn.request('inspect', { id });
      if (again.execution.state !== 'running') finish({ ok: true, via: 'service', id, state: again.execution.state, exitCode: again.execution.exitCode ?? null });
      signal?.addEventListener('abort', () => finish({ ok: true, via: 'service', id, state: 'running', stopped: true }), { once: true });
      return await done;
    } catch (error) { return toError('service', error); }
    finally { conn?.close(); }
  }

  async function result(id) {
    const got = await inspect(id);
    if (!got.ok) return got;
    const e = got.execution;
    const exitCode = e.meta?.exitCode ?? null;
    return { ok: true, via: got.via, id, state: e.state, exitCode, artifacts: e.kind === 'job' ? [{ type: 'output', command: 'hermit run output ' + id }] : [] };
  }

  const FINAL = new Set(['exited', 'failed', 'cancelled', 'done', 'uncertain', 'lost']);
  async function wait(id, { until = ['exit', 'done', 'idle', 'waiting', 'failed'], timeoutMs = 120000, interval = 200 } = {}) {
    const wanted = new Set(until);
    const started = Date.now();
    for (;;) {
      const got = await inspect(id);
      if (!got.ok) return got;
      const e = got.execution;
      const hook = e.meta?.hook?.state ?? null;
      const ended = FINAL.has(e.state);
      if ((ended && (wanted.has('exit') || wanted.has(e.state))) || (hook && wanted.has(hook)) || wanted.has(e.state))
        return { ok: true, via: got.via, id, state: hook && !ended ? hook : e.state, timedOut: false };
      if (Date.now() - started >= timeoutMs) return { ok: true, via: got.via, id, state: hook ?? e.state, timedOut: true };
      await new Promise(resolve => setTimeout(resolve, interval));
    }
  }

  function selfTarget(id) {
    return env.HERMIT_PANE_ID && env.HERMIT_PANE_ID === id ? fail('local', 'pane-denied', '자기 자신(HERMIT_PANE_ID)에게는 입력·닫기를 보낼 수 없습니다.') : null;
  }

  // busy(창에서 사람이 막 쳤음)면 waitBusyMs 동안 다시 해 본다. 창이 저절로 잡은 소유권은 3초면 풀린다.
  async function claimWait(conn, id, scope, waitBusyMs) {
    const started = Date.now();
    for (;;) {
      try { return await conn.request('claim', { id }, { scope }); }
      catch (error) {
        if (error.code !== 'busy' || Date.now() - started >= waitBusyMs) throw error;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
  }
  async function input(id, text, { submit = true, waitBusyMs = 5000 } = {}) {
    if (typeof text !== 'string' || !text.length || text.length > 65536) return fail('local', 'usage', '보낼 글을 확인하세요.');
    const self = selfTarget(id);
    if (self) return self;
    if (!control.allowed('input')) return fail('local', 'control-off', '외부 제어(input)가 꺼져 있습니다(hermit control set input on).');
    const viaService = await service(async conn => {
      const described = (await conn.request('inspect', { id })).execution;
      const scope = { project: described.cwd };
      const agent = AGENTS.has(described.meta?.launcher) || !!described.hook;
      await claimWait(conn, id, scope, waitBusyMs);
      try {
        // 에이전트에는 붙여넣기 묶음으로 보내고 잠깐 뒤 Enter(상태 파이프 prompt와 같은 방식).
        const payload = agent ? '\x1b[200~' + text + '\x1b[201~' : text + (submit ? '\r' : '');
        await conn.request('pty-input', { id, text: payload }, { scope });
        if (agent && submit) { await new Promise(resolve => setTimeout(resolve, 80)); await conn.request('pty-input', { id, text: '\r' }, { scope }); }
      } finally { await conn.request('release', { id }, { scope }).catch(() => {}); }
      return { ok: true, via: 'service', id, bytes: Buffer.byteLength(text) };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const reply = submit ? await v1Request({ op: 'prompt', pane: id, text, bracketed: false }) : await v1Request({ op: 'input', pane: id, text });
    if (reply?.ok) return { ok: true, via: 'gui', id, bytes: Buffer.byteLength(text) };
    return reply ? v1Fail(reply) : fail('file', 'offline');
  }

  async function start(kind, cwd) {
    if (!['shell', 'claude', 'codex', 'agy'].includes(kind)) return fail('local', 'usage', 'shell·claude·codex·agy 중 하나를 고르세요.');
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) return fail('local', 'usage', '시작 폴더(절대 경로)를 확인하세요.');
    if (!control.allowed('start')) return fail('local', 'control-off', '외부 제어(start)가 꺼져 있습니다(hermit control set start on).');
    const viaService = await service(async conn => {
      const described = await conn.request('pty-launch', { launcher: kind, cwd }, { scope: { project: cwd } });
      return { ok: true, via: 'service', execution: ptyExecution(described, 'service') };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const reply = await v1Request({ op: 'spawn', launcher: kind, cwd, split: 'tab' });
    if (reply?.ok) return { ok: true, via: 'gui', execution: null, pending: true };
    return reply ? v1Fail(reply) : fail('file', 'offline', 'Hermit 창이나 실행 서비스가 켜져 있어야 시작할 수 있습니다.');
  }

  async function cancel(id) {
    if (validJob(id) && fs.existsSync(path.join(root, 'runs', 'background', id))) {
      try { const r = await jobs().cancel(root, id); return { ok: true, via: 'file', id, state: r.state ?? 'cancelling' }; } catch (error) { return toError('file', error); }
    }
    const self = selfTarget(id);
    if (self) return self;
    if (!control.allowed('input')) return fail('local', 'control-off', '외부 제어(input)가 꺼져 있습니다(hermit control set input on).');
    const viaService = await service(async conn => {
      const described = (await conn.request('inspect', { id })).execution;
      const scope = { project: described.cwd };
      await claimWait(conn, id, scope, 5000);
      await conn.request('pty-close', { id }, { scope });
      return { ok: true, via: 'service', id, state: 'cancelling' };
    }).catch(error => ({ value: toError('service', error) }));
    if (viaService) return viaService.value;
    const reply = await v1Request({ op: 'close', pane: id });
    if (reply?.ok) return { ok: true, via: 'gui', id, state: 'closing' };
    return reply ? v1Fail(reply) : fail('file', 'offline');
  }

  // 공통 사건 형식(H1)으로 이어 받는다. onEvent(event). 서비스 경로는 밀어 주기, 창 경로는 v1 사건 조회.
  async function events({ kinds = null, output: withOutput = false, id: only = null, signal, onEvent }) {
    const want = kind => !kinds || kinds.includes(kind);
    let seq = 0;
    const emit = (kind, eventId, type, data, origin = 'service') => {
      if (!want(kind) || (only && eventId !== only)) return;
      onEvent(schema.makeEvent({ kind, id: eventId, seq: ++seq, type, data, origin }));
    };
    const info = serviceClient.locate(root);
    if (info) {
      let finish;
      const done = new Promise(resolve => { finish = resolve; });
      let conn;
      try {
        conn = await serviceClient.connect(info, { ...hello(), timeoutMs: connectTimeoutMs, onEvent: (ev, data) => {
          if (ev === 'spawn') emit('pty', data.id, 'start', { cwd: data.cwd, launcher: data.meta?.launcher ?? null, initiator: data.meta?.initiator ?? null });
          else if (ev === 'exit') emit('pty', data.id, 'exit', { state: data.state, exitCode: data.exitCode });
          else if (ev === 'hook') emit('pty', data.pane, 'state', { state: data.state, event: data.event });
          else if (ev === 'output') emit('pty', data.id, 'output', { text: data.text, from: data.from, to: data.to });
          else if (ev === 'gap') emit('pty', data.id, 'gap', { from: data.from, to: data.to });
          else if (ev === 'chat') emit('chat', data.chatId ?? null, String(data.type ?? 'event').slice(0, 40), null);
          else if (ev === 'warning') emit('service', null, 'warning', { code: data.code });
        }, onClose: () => finish(fail('service', 'service-lost')) });
        // 프로젝트 범위 토큰: 채팅 사건과 출력 전체(*)는 서비스가 거절한다 → 채팅은 빼고, 출력은 지금 보이는 실행만.
        const tokenProject = scoped ? tokens.verify(scoped)?.project ?? null : null;
        const outputIds = !withOutput ? [] : only ? [only] : tokenProject ? (await conn.request('live')).executions.map(e => e.id) : '*';
        await conn.request('subscribe', { executions: true, chat: tokenProject ? false : want('chat'), output: outputIds });
        signal?.addEventListener('abort', () => finish({ ok: true, via: 'service', stopped: true }), { once: true });
        return await done;
      } catch (error) { return toError('service', error); }
      finally { conn?.close(); }
    }
    if (!await guiHello()) return fail('file', 'offline', '사건 구독은 Hermit 창이나 실행 서비스가 켜져 있을 때만 됩니다.');
    const controller = new AbortController();
    signal?.addEventListener('abort', () => controller.abort(), { once: true });
    for await (const reply of legacy().events(controller.signal)) {
      if (!reply.ok) return fail('gui', reply.error ?? 'offline');
      for (const e of reply.events ?? reply.executions ?? []) emit(e.kind === 'chat' ? 'chat' : e.kind === 'job' ? 'job' : 'pty', e.id, 'state', { state: e.state, phase: e.phase ?? null, project: e.project ?? null }, 'gui');
    }
    return { ok: true, via: 'gui', stopped: true };
  }

  // ── 창이 해야 하는 일: 파이프라인 제어·포커스 ──
  async function pipelineControl(id, action, { node = null } = {}) {
    if (!['cancel', 'approve', 'resume', 'pause'].includes(action) || typeof id !== 'string' || !id) return fail('local', 'usage', '사용: hermit pipeline cancel|approve|resume <ID> [-Node 노드]');
    if (!control.allowed('pipelines')) return fail('local', 'control-off', '외부 제어(pipelines)가 꺼져 있습니다(hermit control set pipelines on).');
    const reply = await v1Request({ op: 'pipeline-control', id, action, ...(node ? { node } : {}) });
    if (!reply) return fail('file', 'offline', '파이프라인 제어는 Hermit 창이 켜져 있어야 합니다(실행기가 창 안에 있습니다).');
    if (!reply.ok) return fail('gui', reply.error ?? 'failed', reply.message, reply.status ? { status: reply.status } : undefined);
    return { ok: true, via: 'gui', id: reply.pipeline, kind: reply.kind, action, accepted: true };
  }
  function launchGui() {
    if (spawnGui) return spawnGui();
    const exe = process.execPath;
    const name = path.basename(exe).toLowerCase();
    if (!/^(hermit|electron)\.exe$/.test(name)) return { ok: false, message: 'Hermit.exe로 실행되지 않아 창을 띄울 수 없습니다(' + name + ').' };
    const childEnv = { ...env };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    require('node:child_process').spawn(exe, name === 'electron.exe' ? [appDir] : [], { detached: true, stdio: 'ignore', env: childEnv }).unref();
    return { ok: true };
  }
  // 창에서 대상 터미널을 보인다. 창이 없고 open이면 Hermit을 띄우고(이미 떠 있으면 단일 실행이 창을 보인다) 다시 해 본다.
  async function focus(target, { open = false, waitMs = 20000 } = {}) {
    if (typeof target !== 'string' || !target) return fail('local', 'usage', '사용: hermit focus <터미널 ID|이름> [-Open]');
    let reply = await v1Request({ op: 'focus', target });
    if (reply?.ok) return { ok: true, via: 'gui', target: reply.pane };
    if (reply && reply.error !== 'no-gui') return fail('gui', reply.error ?? 'failed');
    if (!open) return fail(reply ? 'gui' : 'file', reply ? 'no-gui' : 'offline', 'Hermit 창이 없습니다(-Open을 붙이면 띄웁니다).');
    const launched = launchGui();
    if (!launched.ok) return fail('local', 'no-gui', launched.message);
    const started = Date.now();
    let last = reply;
    while (Date.now() - started < waitMs) {
      await sleep(400);
      last = await v1Request({ op: 'focus', target });
      if (last?.ok) return { ok: true, via: 'gui', target: last.pane, opened: true };
      // 창이 뜬 뒤 세션을 되살리는 동안은 대상이 아직 없을 수 있다.
      if (last && !['no-gui', 'unknown-pane', 'unknown-target'].includes(last.error)) return fail('gui', last.error ?? 'failed');
    }
    return fail(last ? 'gui' : 'file', last ? (last.error ?? 'timeout') : 'timeout', 'Hermit 창을 띄웠지만 ' + Math.round(waitMs / 1000) + '초 안에 대상을 보이지 못했습니다.');
  }

  // ── H2 범위 토큰 검사를 씌운 공개 함수 ──
  // 대상 실행의 프로젝트를 먼저 알아내 토큰 프로젝트 안인지 본다(서비스 길은 서비스가 한 번 더 본다).
  async function targetGate(need, id) {
    const denied = gate(need);
    if (denied || !tokenProject()) return denied;
    const got = await inspect(id);
    if (!got.ok) return got;
    return gate(need, got.execution.cwd ?? got.execution.project ?? '');
  }
  // 창·파일 길의 제어도 감사 기록에 남긴다(서비스 길은 서비스가 남긴다).
  function note(op, id, value, project = null) {
    if (value?.via === 'service' || value?.via === 'gui') return value;  // 서비스·창이 각자 남긴다
    controlAudit.append(root, { origin, token: scoped ? tokens.verify(scoped)?.name ?? 'invalid' : null, op, target: id, project,
      ok: value?.ok === true, code: value?.ok ? null : value?.error?.code ?? null, via: value?.via ?? 'local' });
    return value;
  }
  const guarded = {
    async executions() {
      const denied = gate('read');
      if (denied) return denied;
      const value = await executions();
      const project = tokenProject();
      return value.ok && project ? { ...value, executions: value.executions.filter(e => within(project, e.cwd ?? e.project ?? '')) } : value;
    },
    async inspect(id) { return await targetGate('read', id) ?? inspect(id); },
    async output(id, options) { return await targetGate('read', id) ?? output(id, options); },
    async follow(id, options) { return await targetGate('read', id) ?? follow(id, options); },
    async result(id) { return await targetGate('read', id) ?? result(id); },
    async wait(id, options) { return await targetGate('read', id) ?? wait(id, options); },
    async input(id, text, options) { const denied = await targetGate('input', id); return note('input', id, denied ?? await input(id, text, options)); },
    async start(kind, cwd) { const denied = gate('start', cwd); return note('start', null, denied ?? await start(kind, cwd), cwd); },
    async cancel(id) { const denied = await targetGate('cancel', id); return note('cancel', id, denied ?? await cancel(id)); },
    async events(options) {
      const denied = gate('read');
      if (denied) return denied;
      const project = tokenProject();
      if (!project) return events(options);
      // 창 길 사건은 data.project로 거른다(서비스 길은 서비스가 거른다).
      return events({ ...options, onEvent: event => { const where = event.data?.project ?? event.data?.cwd; if (!where || within(project, where)) options.onEvent(event); } });
    }
  };
  guarded.pipelineControl = async (id, action, options) => {
    const value = scoped ? fail('local', 'token-denied', '범위 토큰으로는 파이프라인을 다룰 수 없습니다.') : await pipelineControl(id, action, options);
    return note('pipeline-' + action, id, value);
  };
  guarded.focus = async (target, options) => gate('read') ?? focus(target, options);
  const guardedControl = {
    get: controlGet,
    set(patch, by) { return scoped ? fail('local', 'token-denied', '범위 토큰으로는 제어 설정을 바꿀 수 없습니다.') : controlSet(patch, by); }
  };

  return { route, withService, guiHello, control: guardedControl, doctor, apiSchema, store: control, legacy, scoped: !!scoped, tokens,
    ...guarded };
}

module.exports = { createLocalApi, fail };
