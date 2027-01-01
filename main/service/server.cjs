// T22 사용자별 실행 서비스.
// GUI(Electron 창)가 꺼져도 PTY를 계속 소유한다. GUI·CLI는 v2 지속 연결로 붙어 보고·입력·승인만 한다.
//  - 단일 인스턴스: service/owner를 wx로 만든다. 죽은 소유자는 retired-<epoch> 표식으로 한 번만 정리한다(job-service와 같은 방식).
//  - 연결: \\.\pipe\hermit-svc-<epoch>, 연결 정보 service/connection.json(0600, 토큰). 첫 줄은 hello.
//  - 출력: PTY → 묶음·흐름 제어(pty-pump) → 고리 버퍼(오프셋) → 구독자. 흐름 제어는 그 실행의 주 GUI 연결의 ack만 본다.
//    주 GUI가 없으면 바로 ack해 실행이 멈추지 않는다. 느린 관찰자는 밀린 만큼 건너뛰고 gap을 받는다.
//  - 입력 소유권: 실행 세대마다 하나. GUI 입력은 비어 있으면 자동으로 잡는다. 다른 소유자가 있으면 busy.
//  - 훅: 서비스가 훅 파이프를 가진다(GUI가 다시 켜져도 이미 돌던 에이전트의 상태 알림이 끊기지 않게). GUI가 없으면 쌓아 둔다.
//  - 체크포인트: service/state.json(tmp→fsync→rename, .previous, 손상 시 .corrupt-시각). 다시 시작하면 끝난 실행을 recovered로 알린다.
//    자동 재실행은 하지 않는다(중복 실행 방지).
//  - 유휴 종료: 실행·GUI 연결이 모두 없는 상태가 idleMs 동안 이어지면 끝낸다.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const protocol = require('./protocol.cjs');
const { createOutputBuffer } = require('./output-buffer.cjs');
const { createRuntime } = require('../execution-runtime.cjs');
const { createPtyPump } = require('../pty-pump.cjs');
const { openPty } = require('../pty-start.cjs');
const { createProgramStatus } = require('../program-status.cjs');
const { createControlStore } = require('../control-store.cjs');
const launch = require('../terminal-launch.cjs');
const controlAudit = require('../control-audit.cjs');
const { createTokenStore, within } = require('../token-store.cjs');
const AGENT_LAUNCHERS = new Set(['claude', 'codex', 'agy']);
// H2 범위 토큰으로 할 수 있는 명령과 필요한 허용. 여기 없는 명령은 범위 토큰 연결에서 모두 거절한다.
const TOKEN_OPS = Object.freeze({ ping: 'read', live: 'read', inspect: 'read', 'output-read': 'read', subscribe: 'read', unsubscribe: 'read',
  claim: 'input|cancel', release: 'input|cancel', 'pty-input': 'input', 'pty-resize': 'input', 'pty-launch': 'start', 'pty-close': 'cancel' });
const GUI_AUTO_LEASE_MS = 3000;

const SERVICE_PROTOCOL = 2;
const maxBacklog = 8 * 1024 * 1024;
const maxHookQueue = 500;
const idPattern = /^[\w-]{1,100}$/;

function paths(root) {
  const folder = path.join(root, 'service');
  return { folder, owner: path.join(folder, 'owner'), connection: path.join(folder, 'connection.json'),
    state: path.join(folder, 'state.json'), recovered: path.join(folder, 'recovered.json'), hooks: path.join(folder, 'hooks-pending.jsonl') };
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// 원자적 쓰기: tmp → fsync → rename. 앞 버전은 .previous로 남긴다. 실패(디스크 부족 등)는 던진다.
// Windows에서는 다른 프로세스(앱의 재연결, hermit.ps1)가 그 파일을 읽는 동안 이름 바꾸기가 막힌다 → 1초까지 짧게 다시 시도.
function writeAtomic(file, value, { keepPrevious = false } = {}) {
  const text = JSON.stringify(value);
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (keepPrevious && fs.existsSync(file)) { try { fs.copyFileSync(file, file + '.previous'); } catch {} }
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (error) { if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  }
}
// 손상된 파일은 덮어쓰지 않고 .corrupt-시각으로 보관한 뒤 .previous를 읽는다.
function readCheckpoint(file, now) {
  if (!fs.existsSync(file)) return { state: null, corrupt: false };
  const state = readJson(file);
  if (state && state.version === 1 && Array.isArray(state.executions)) return { state, corrupt: false };
  try { fs.renameSync(file, file + '.corrupt-' + now()); } catch {}
  const previous = readJson(file + '.previous');
  return { state: previous && previous.version === 1 && Array.isArray(previous.executions) ? previous : null, corrupt: true };
}

function claimOwner(files, info) {
  fs.mkdirSync(files.folder, { recursive: true, mode: 0o700 });
  const old = readJson(files.owner);
  if (old) {
    if (alive(old.pid)) return false;
    if (typeof old.epoch !== 'string' || !/^[a-f0-9-]{36}$/.test(old.epoch)) { try { fs.unlinkSync(files.owner); } catch {} }
    else {
      // 죽은 소유자 정리는 한 번만(동시에 둘이 정리하다 새 소유자를 지우지 않게).
      try {
        fs.writeFileSync(path.join(files.folder, 'retired-' + old.epoch), '', { flag: 'wx', mode: 0o600 });
        if (readJson(files.owner)?.epoch !== old.epoch) return false;
        fs.unlinkSync(files.owner);
      } catch { return false; }
    }
  }
  try { fs.writeFileSync(files.owner, JSON.stringify({ pid: info.pid, epoch: info.epoch, version: info.version }), { flag: 'wx', mode: 0o600 }); }
  catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  return true;
}

function createService({
  root, appVersion = '0.0.0', ptyFactory, hookFactory = null, chatFactory = null, linksFactory = null, jobsHost = null, workflowEngine = null, evidence = null, now = Date.now, idleMs = 10 * 60 * 1000,
  appDir = null, shellExe = null, controlStore = null, tokenStore = null,
  checkpointDelay = 200, onExit = () => {}, onAttention = () => {}, pipePrefix = 'hermit-svc-', bootTime = () => Date.now() - os.uptime() * 1000,
  log = () => {}
}) {
  const files = paths(root);
  const info = { version: 1, pid: process.pid, epoch: randomUUID(), token: randomBytes(32).toString('hex'), appVersion, protocols: [SERVICE_PROTOCOL] };
  const pipe = '\\\\.\\pipe\\' + pipePrefix + info.epoch;
  const expected = Buffer.from(info.token);
  const runtime = createRuntime();
  const buffer = createOutputBuffer();
  const leases = protocol.createLeases({ now });
  const replay = protocol.createReplayCache({ now });
  const ptys = new Map();
  const starting = new Map(); // 시작을 기다리는 터미널: id → { cancelled }
  const connections = new Set();
  const hookQueue = [];
  let recovered = [];
  let server = null, hooks = null, idleTimer = null, checkpointTimer = null, idleSince = now(), stopped = false;
  let diskError = null;
  // ── 채팅 실행(설계 §4.3 B) ── 채팅별 사건 기록(현재 턴만). 다시 켠 창이 진행 중인 턴을 처음부터 재생받는다.
  // 끝난 턴의 기록은 10분 동안 남겨, 그 사이 다시 켠 창이 마지막 결과를 받게 한다.
  const chats = new Map();      // chatId → { events:[{seq,payload}], size, active, endedAt, trimmed }
  let chatSeq = 0;
  const chatKeepMs = 10 * 60 * 1000, chatMaxEvents = 4000, chatMaxBytes = 2 * 1024 * 1024;
  function onChatEvent(payload) {
    if (!payload?.chatId) return;
    const entry = chats.get(payload.chatId) ?? { events: [], size: 0, active: true, endedAt: null, trimmed: false };
    chats.set(payload.chatId, entry);
    const seq = ++chatSeq;
    const size = JSON.stringify(payload).length;
    entry.events.push({ seq, payload });
    entry.size += size;
    while (entry.events.length > chatMaxEvents || entry.size > chatMaxBytes) {
      const dropped = entry.events.shift();
      entry.size -= JSON.stringify(dropped.payload).length;
      entry.trimmed = true;
    }
    if (['done', 'error', 'aborted'].includes(payload.type)) { entry.active = false; entry.endedAt = now(); idleSince = now(); }
    for (const conn of connections) for (const sub of conn.subs) if (sub.chat) send(conn, protocol.event('chat', payload, { sub: sub.id, seq, epoch: info.epoch }));
  }
  function sweepChats() {
    for (const [id, entry] of chats) if (!entry.active && now() - entry.endedAt > chatKeepMs) chats.delete(id);
  }
  const chat = chatFactory ? chatFactory({ sendEvent: onChatEvent }) : null;
  // ── 대화 연결(main/links) ── 처음 쓸 때 만든다. 상태는 연결이 들고 있다. 붙는 창에 지금 상태를 통째로 보내고, 그 뒤로는 바뀐 것만 보낸다.
  let links = null, linking = null;
  const linkEvent = (conn, sub, data) => send(conn, protocol.event('link', data, { sub: sub.id, epoch: info.epoch }));
  function needLinks() {
    linking ??= Promise.resolve(linksFactory({ emit(data) {
      for (const conn of connections) for (const sub of conn.subs) if (sub.links) linkEvent(conn, sub, data);
      if (guiConnections().some(conn => conn.subs.some(sub => sub.links))) return;
      // 보는 창이 없다. 사람이 답할 것이 왔거나 실패로 끝났으면 알린다.
      const { state } = links?.snapshot(data.id)?.now ?? {};
      if (data.events.some(event => ['approval', 'question'].includes(event.type) || (['idle', 'error'].includes(event.type) && ['failed', 'auth'].includes(state)))) onAttention({ id: data.id, state });
    } }))
      .then(made => { links = made; return made; }, e => { linking = null; throw e; });
    return linking;
  }
  async function linkCall(name, args) {
    const made = await needLinks();
    if (stopped) throw Object.assign(Error('서비스가 끝나는 중입니다.'), { code: 'ENDED' });
    return made[name](...args);
  }
  const chatActive = () => (chat ? chat.activeCount() : 0) + (links ? links.activeCount() : 0);

  // 출력 펌프: 묶은 출력을 버퍼에 넣고 구독자에게 보낸다. 주 GUI가 없으면 바로 ack(흐름 제어로 실행이 멈추지 않게).
  const pump = createPtyPump({
    leadingBytes: 1024,
    send: (id, text) => {
      const range = buffer.append(id, text);
      broadcastOutput(id, range.from, text);
      if (!primaryFor(id)) pump.ack(id, text.length);
    }
  });

  function send(conn, message) {
    if (conn.closed) return false;
    try { conn.socket.write(JSON.stringify(message) + '\n'); return true; } catch { return false; }
  }
  function guiConnections() { return [...connections].filter(c => c.kind === 'gui' && !c.closed); }
  function primaryFor(id) {
    const subs = guiConnections().filter(c => c.subs.some(s => s.output === '*' || s.output?.includes?.(id)));
    return subs.at(-1) ?? null;
  }
  function broadcastOutput(id, from, text) {
    for (const conn of connections) {
      if (conn.token && !visible(conn, id)) continue;
      for (const sub of conn.subs) {
        if (!(sub.output === '*' || sub.output?.includes?.(id))) continue;
        // 느린 관찰자: 밀린 양이 상한을 넘으면 건너뛰고, 다시 비면 gap으로 알린다.
        if (conn.socket.writableLength > maxBacklog) { if (conn.lagging[id] == null) conn.lagging[id] = from; continue; }
        if (conn.lagging[id] != null) {
          send(conn, protocol.event('gap', { id, from: conn.lagging[id], to: from, reason: 'slow-observer' }, { sub: sub.id, epoch: info.epoch }));
          delete conn.lagging[id];
        }
        send(conn, protocol.event('output', { id, from, to: from + text.length, text }, { sub: sub.id, epoch: info.epoch }));
      }
    }
  }
  function broadcast(ev, data, filter = () => true) {
    for (const conn of connections) {
      if (conn.token && !visible(conn, data?.id ?? data?.pane ?? null, data?.cwd)) continue;
      for (const sub of conn.subs) if (filter(sub, conn)) send(conn, protocol.event(ev, data, { sub: sub.id, seq: data?.seq ?? null, epoch: info.epoch }));
    }
  }
  // H2: 범위 토큰 연결이 이 실행을 볼 수 있는가(토큰 프로젝트 안의 cwd만). 대상이 없는 사건(경고 등)은 보이지 않는다.
  function visible(conn, targetId, cwd) {
    if (!conn.token) return true;
    if (!conn.token.project) return targetId != null || cwd != null;
    const known = (targetId != null ? ptys.get(targetId)?.cwd ?? endedEntry(targetId)?.cwd : null) ?? cwd ?? null;
    return within(conn.token.project, known);
  }
  runtime.subscribe(entry => {
    const pty = ptys.get(entry.id);
    broadcast('execution', { ...entry, meta: pty?.meta ?? null }, sub => sub.executions);
    scheduleCheckpoint();
  });

  // 프로그램이 알린 마지막 상태(OSC 7501). 설명 글은 명령이 들어 있을 수 있어 싣지 않는다.
  function programOf(pty) {
    const last = pty.program.current();
    return last ? { state: last.state, kind: last.kind, app: last.app, at: last.at } : null;
  }
  function describe(pty) {
    return { id: pty.id, generation: pty.lease.generation, pid: pty.pid, cwd: pty.cwd, cols: pty.cols, rows: pty.rows, meta: pty.meta,
      startedAt: pty.startedAt, end: buffer.end(pty.id), start: buffer.start(pty.id), owner: leases.owner(pty.lease.generation), hook: pty.hook ?? null, program: programOf(pty) };
  }
  // T24: 끝난 실행은 잠시(30분, 최근 50개) 남겨 CLI가 결과·종료 코드를 조회한다.
  const ended = new Map();
  function endedEntry(id) {
    const entry = ended.get(id);
    if (entry && now() - entry.endedAt > 30 * 60 * 1000) { ended.delete(id); return null; }
    return entry ?? null;
  }
  // T24: 창이 아닌 연결(CLI·MCP)의 제어는 control.json을 따른다. 에이전트가 도는 터미널은 agentPanes도 켜야 한다.
  const control = controlStore ?? createControlStore(root);
  const agentPty = pty => AGENT_LAUNCHERS.has(pty.meta?.launcher) || !!pty.hook;
  function denied(conn, item, pty = null) {
    if (conn.kind === 'gui') return null;
    if (!control.allowed(item)) return protocol.error('control-off', { message: '외부 제어(' + item + ')가 꺼져 있습니다(hermit control set ' + item + ' on).' });
    if (pty && item === 'input' && agentPty(pty) && !control.allowed('agentPanes'))
      return protocol.error('pane-denied', { message: '에이전트 터미널은 따로 허용해야 합니다(hermit control set agentPanes on).' });
    return null;
  }
  // H2 감사 기록: 창이 아닌 연결의 실행 명령을 남긴다(누가·무엇을·대상·결과). 내용(입력 글)은 남기지 않는다.
  function audit(conn, message, result) {
    if (conn.kind === 'gui') return;
    controlAudit.append(root, { at: now(), origin: conn.origin ?? conn.kind, token: conn.token?.name ?? null, op: message.op,
      target: message.data?.id ?? message.data?.chatId ?? null, project: message.scope?.project ?? message.data?.cwd ?? null,
      ok: result?.ok === true, code: result?.ok ? null : result?.error?.code ?? null, via: 'service' });
  }
  // H2: 범위 토큰 연결의 명령 검사. 허용 목록 밖이거나 토큰 프로젝트 밖이면 token-denied.
  const tokens = tokenStore ?? createTokenStore(root);
  function tokenDenied(conn, op, data, scope) {
    const need = TOKEN_OPS[op];
    const deny = message => protocol.error('token-denied', { message });
    if (!need) return deny('범위 토큰으로는 ' + op + '을(를) 할 수 없습니다.');
    // claim·release는 입력(input)과 끝내기(cancel, pty-close 전 claim) 둘 다에 쓰인다.
    if (!need.split('|').some(n => conn.token.allow.includes(n))) return deny('이 범위 토큰은 ' + need.replace('|', '·') + '을(를) 허용하지 않습니다.');
    const project = conn.token.project;
    if (!project) return null;
    if (op === 'subscribe') {
      if (data.chat === true) return deny('범위 토큰으로는 채팅 사건을 받을 수 없습니다.');
      if (data.output === '*') return deny('프로젝트 범위 토큰은 출력 전체(*)를 받을 수 없습니다. 실행 ID를 적으세요.');
      if (Array.isArray(data.output) && data.output.some(x => !visible(conn, x))) return deny('토큰 프로젝트 밖의 실행입니다.');
      return null;
    }
    if (op === 'pty-launch') return within(project, data.cwd) ? null : deny('토큰 프로젝트 밖의 폴더입니다.');
    if (scope?.project && !within(project, scope.project)) return deny('토큰 프로젝트 밖입니다.');
    if (typeof data.id === 'string' && (ptys.has(data.id) || endedEntry(data.id)) && !visible(conn, data.id)) return deny('토큰 프로젝트 밖의 실행입니다.');
    return null;
  }

  // ── 체크포인트 ──
  function checkpoint() {
    checkpointTimer = null;
    const state = { version: 1, epoch: info.epoch, pid: info.pid, appVersion, savedAt: now(),
      executions: [...ptys.values()].map(p => ({ id: p.id, generation: p.lease.generation, pid: p.pid, cwd: p.cwd, meta: p.meta, startedAt: p.startedAt, evidence: p.evidence ?? null })) };
    try { writeAtomic(files.state, state, { keepPrevious: true }); diskError = null; }
    catch (e) {
      // 저장 공간 부족 등: 마지막 성공 상태를 두고 메모리 상태로 계속 돈다. 실행은 끊지 않는다.
      if (!diskError) broadcast('warning', { code: e.code === 'ENOSPC' ? 'disk-full' : 'checkpoint-failed', message: String(e.message).slice(0, 200) }, sub => sub.executions);
      diskError = e.code ?? 'EIO';
    }
  }
  function scheduleCheckpoint() {
    if (checkpointTimer || stopped) return;
    checkpointTimer = setTimeout(checkpoint, checkpointDelay);
  }
  function loadRecovered() {
    const { state, corrupt } = readCheckpoint(files.state, now);
    const pending = readJson(files.recovered);
    recovered = Array.isArray(pending) ? pending.slice(-200) : [];
    if (corrupt) recovered.push({ kind: 'checkpoint', reason: 'corrupt', at: now() });
    if (state && state.executions.length) {
      // 이전 서비스가 정리하지 못하고 끝났다. 재부팅이면 reboot, 아니면 service-stopped.
      const reason = state.savedAt < bootTime() ? 'reboot' : 'service-stopped';
      for (const e of state.executions) recovered.push({ kind: 'pty', id: e.id, generation: e.generation, cwd: e.cwd, meta: e.meta ?? null, startedAt: e.startedAt, evidence: e.evidence ?? null, reason, at: now() });
    }
    try { writeAtomic(files.recovered, recovered); } catch {}
    // 이전 서비스가 창에 넘기지 못한 훅 사건(손상된 줄은 건너뛴다).
    try {
      for (const line of fs.readFileSync(files.hooks, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { const data = JSON.parse(line); if (data && typeof data.pane === 'string') hookQueue.push({ ...data, recovered: true }); } catch {}
      }
      hookQueue.splice(0, Math.max(0, hookQueue.length - maxHookQueue));
    } catch {}
  }

  // ── PTY ──
  async function spawnPty({ id, file, args = [], cwd, cols = 80, rows = 24, env = {}, meta = null }) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw Object.assign(Error('잘못된 실행 ID'), { code: 'invalid' });
    if (ptys.has(id) || starting.has(id)) throw Object.assign(Error('이미 실행 중'), { code: 'duplicate' });
    if (typeof file !== 'string' || !file || !Array.isArray(args) || args.some(a => typeof a !== 'string')) throw Object.assign(Error('잘못된 실행 명령'), { code: 'invalid' });
    const size = (v, d) => Number.isInteger(v) && v > 0 && v < 1000 ? v : d;
    const lease = runtime.reserve('pty', id, cwd);
    const start = { cancelled: false };
    starting.set(id, start);
    let opened;
    try {
      const hookEnv = hooks ? hooks.env(id) : {};
      opened = await openPty(() => ptyFactory(file, args, { cwd, cols: size(cols, 80), rows: size(rows, 24), name: 'xterm-256color', env: { ...process.env, ...env, ...hookEnv } }));
    } catch (e) { lease.finish('failed'); throw Object.assign(Error(e.message), { code: 'failed' }); }
    finally { starting.delete(id); idleSince = now(); }
    const { session } = opened;
    // 시작하는 사이에 모두 끝내라고 했거나 서비스가 끝난다. 이미 뜬 프로세스이므로 'failed'(다시 띄워도 됨)로 답하지 않는다.
    if (start.cancelled || stopped) {
      try { session.kill(); } catch {}
      lease.finish('cancelled');
      throw Object.assign(Error('시작하는 사이에 끝냈습니다.'), { code: 'not-ready' });
    }
    const pty = { id, session, lease, pid: session.pid, cwd, cols: size(cols, 80), rows: size(rows, 24), meta: meta && typeof meta === 'object' ? JSON.parse(JSON.stringify(meta)) : null, startedAt: now() };
    pty.program = createProgramStatus({ write: text => session.write(text), now,
      onState: ({ state, kind, app, at }) => broadcast('program', { id, state, kind, app, at }, sub => sub.executions) });
    ptys.set(id, pty);
    pump.attach(id, session);
    lease.start(session.pid, {
      input: text => pty.program.input(text), resize: (c, r) => { session.resize(c, r); pty.cols = c; pty.rows = r; },
      interrupt: () => session.write('\x03'),
      cancel: () => { if (!lease.beginStop()) return; try { session.kill(); } catch {} }
    });
    // §5.6 증거(HEAD·변경 파일 지문). 비동기로 채워 체크포인트에 남긴다.
    // 다 모으기 전에 서비스가 죽으면 모름으로 남는다.
    if (evidence) {
      pty.evidence = { unknown: true };
      Promise.resolve(evidence(cwd)).then(value => { if (ptys.get(id) === pty) { pty.evidence = value; scheduleCheckpoint(); } }, e => log('evidence ' + e.message));
    }
    opened.listen({ data: data => { if (!lease.current() || lease.stopping) return; pty.program.feed(data); pump.data(id, data); }, exit: ({ exitCode }) => {
      if (ptys.get(id) !== pty) return;
      pty.program.dispose();
      pump.detach(id);
      ptys.delete(id);
      const state = lease.stopping ? 'cancelled' : exitCode ? 'failed' : 'exited';
      lease.finish(state);
      ended.set(id, { id, exitCode: exitCode ?? null, state, endedAt: now(), startedAt: pty.startedAt, cwd: pty.cwd, meta: pty.meta, end: buffer.end(id), hook: pty.hook ?? null });
      while (ended.size > 50) ended.delete(ended.keys().next().value);
      broadcast('exit', { id, exitCode: exitCode ?? null, state, end: buffer.end(id) }, sub => sub.executions || sub.output === '*' || sub.output?.includes?.(id));
      // 끝난 실행의 출력은 늦게 붙는 GUI가 마지막 화면을 볼 수 있게 잠시 남겼다가 지운다.
      setTimeout(() => { if (!ptys.has(id)) buffer.drop(id); }, 60000).unref?.();
      idleSince = now();
      scheduleCheckpoint();
    } });
    scheduleCheckpoint();
    // 창이 만들지 않은 터미널(CLI가 연 것)도 붙은 창이 탭으로 받아들이고, CLI 사건 구독이 볼 수 있게 알린다.
    broadcast('spawn', describe(pty), sub => sub.executions);
    return describe(pty);
  }

  // ── 훅 ──
  function onHook(paneId, state, event, session, run, meta) {
    const data = { pane: paneId, state, event, session: session ?? null, run: run ?? null, meta: meta ?? null, at: now() };
    // T24: 터미널의 마지막 에이전트 상태(창이 없어도 hermit run wait가 본다).
    const target = ptys.get(paneId);
    if (target) target.hook = { state, event, at: data.at };
    const delivered = guiConnections().some(c => c.subs.some(s => s.executions));
    if (delivered) broadcast('hook', data, sub => sub.executions);
    else {
      hookQueue.push(data);
      if (hookQueue.length > maxHookQueue) hookQueue.shift();
      // 창이 없는 동안 받은 사건은 디스크에도 남긴다(서비스가 다시 시작해도 다음 창에 넘긴다). 실패해도 메모리 대기열은 남는다.
      try { fs.appendFileSync(files.hooks, JSON.stringify(data) + '\n', { mode: 0o600 }); } catch {}
      // GUI가 없을 때 사람이 봐야 하는 사건(승인·입력 대기, 실패)이면 알린다(설계 §4.8: 트레이 전용 창을 띄운다).
      if (state === 'waiting' || state === 'failed') onAttention(data);
    }
  }

  // ── 요청 처리 ──
  function ptyFor(data, expect) {
    const pty = typeof data?.id === 'string' ? ptys.get(data.id) : null;
    if (!pty) return { code: 'unknown-target' };
    if (expect?.generation != null && expect.generation !== pty.lease.generation) return { code: 'stale-target' };
    return { pty };
  }
  function inScope(pty, scope) { return protocol.sameProject(pty.cwd, scope?.project); }

  function handle(conn, message) {
    const id = message?.id ?? null;
    if (!conn.ready) {
      if (message?.op !== 'hello') return protocol.fail(id, 'invalid', { message: '첫 요청은 hello여야 합니다.' });
      const given = Buffer.from(String(message?.auth?.token ?? ''));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return protocol.fail(id, 'unauthorized');
      const version = protocol.negotiate(message.data?.versions ?? message.versions, info.protocols);
      if (!version) return { ...protocol.fail(id, 'unsupported-version'), versions: info.protocols };
      const client = message.data?.client ?? {};
      conn.ready = true;
      conn.kind = ['gui', 'cli'].includes(client.kind) ? client.kind : 'cli';
      conn.clientVersion = typeof client.version === 'string' ? client.version.slice(0, 40) : null;
      conn.origin = conn.kind === 'gui' ? 'gui' : ['cli', 'mcp'].includes(client.origin) ? client.origin : 'cli';
      if (message.data?.scoped != null) {
        const token = tokens.verify(message.data.scoped);
        if (!token) { conn.ready = false; return protocol.fail(id, 'token-denied', { message: '범위 토큰이 없거나 만료·회수되었습니다.' }); }
        // 범위 토큰 연결은 창이 될 수 없다(창 권한·소유권 넘겨받기 없음).
        conn.kind = 'cli';
        conn.token = token;
        conn.tokenSecret = message.data.scoped;
      }
      idleSince = now();
      return protocol.reply(id, { version, epoch: info.epoch, pid: info.pid, serviceVersion: appVersion, leaseMs: 30000,
        features: ['pty', 'subscribe', 'hooks', 'leases', 'checkpoint', ...(chat ? ['chat'] : []), ...(linksFactory ? [protocol.LINKS, protocol.LINK_FORK, protocol.LINK_AGY] : []), ...(jobsHost ? ['jobs'] : []), ...(workflowEngine ? ['workflows'] : [])], recovered: recovered.length, hooksQueued: hookQueue.length,
        hookSettings: hooks?.settingsFile ?? null, sameVersion: conn.clientVersion === appVersion });
    }
    const invalid = protocol.validate(message);
    if (invalid) return protocol.fail(id, invalid);
    const cached = protocol.classify(message.op) === 'exec' ? replay.get(id) : null;
    if (cached) return cached;
    const result = run(conn, message);
    if (protocol.classify(message.op) === 'exec') {
      if (result && typeof result.then === 'function') {
        // 비동기 실행 명령: 끝나기 전에 같은 요청 ID가 다시 오면 같은 결과를 기다리게 한다(두 번 실행하지 않는다).
        replay.set(id, result);
        result.then(value => { replay.set(id, value); audit(conn, message, value); }, () => {});
      } else { replay.set(id, result); audit(conn, message, result); }
    }
    return result;
  }

  function run(conn, { id, op, data = {}, scope, expect }) {
    try {
      if (conn.token) {
        // 회수·만료된 토큰은 이미 열린 연결에서도 바로 막는다(요청마다 다시 확인, 열린 연결은 아래 타이머가 닫음).
        if (!tokens.verify(conn.tokenSecret)) { setImmediate(() => { try { conn.socket.destroy(); } catch {} }); return { v: 2, re: id, ok: false, error: protocol.error('token-denied', { message: '범위 토큰이 만료·회수되었습니다.' }) }; }
        const denied = tokenDenied(conn, op, data ?? {}, scope);
        if (denied) return { v: 2, re: id, ok: false, error: denied };
      }
      switch (op) {
        case 'ping': return protocol.reply(id, { at: now(), disk: diskError });
        case 'status':
        case 'runtime':
        case 'live': return protocol.reply(id, { seq: runtime.inspect().seq, executions: [...ptys.values()].filter(p => visible(conn, p.id)).map(describe), gui: guiConnections().length, disk: diskError,
          chats: chatActive(), jobs: jobsHost ? jobsHost.active() : 0 });
        case 'recovered': {
          const list = recovered.slice();
          if (data.clear === true) { recovered = []; try { writeAtomic(files.recovered, recovered); } catch {} }
          return protocol.reply(id, { recovered: list });
        }
        case 'subscribe': {
          const sub = { id: protocol.newId(), executions: data.executions === true, chat: data.chat === true, links: data.links === true && conn.kind === 'gui',
            output: data.output === '*' ? '*' : Array.isArray(data.output) ? data.output.filter(x => typeof x === 'string').slice(0, 500) : [] };
          conn.subs.push(sub);
          const after = data.after ?? {};
          // 응답을 먼저 보내고(구독 ID), 같은 틱에서 지나간 출력을 재생한다. 틱을 넘기면 그 사이 새 출력이
          // 재생보다 먼저 가서 받는 쪽이 누락으로 본다(순서: 응답 → 재생 → 새 출력).
          conn.afterReply = () => replayTo(conn, sub, after);
          const snapshot = runtime.reconnect(Number.isSafeInteger(after.seq) ? after.seq : -1);
          // 채팅: 마지막으로 받은 순번(after.chatSeq) 뒤의 사건을 재생한다(같은 세대에서 연결만 끊겼던 경우).
          if (sub.chat && Number.isSafeInteger(after.chatSeq)) {
            const missed = [...chats.values()].flatMap(e => e.events).filter(e => e.seq > after.chatSeq).sort((a, b) => a.seq - b.seq);
            const previous = conn.afterReply;
            conn.afterReply = () => { previous?.(); for (const e of missed) send(conn, protocol.event('chat', e.payload, { sub: sub.id, seq: e.seq, epoch: info.epoch })); };
          }
          // 범위 토큰 연결에는 토큰 프로젝트 안의 실행·사건만 보인다(live·status와 같은 기준).
          const seen = e => !conn.token || visible(conn, e?.id ?? e?.pane ?? null, e?.cwd);
          return protocol.reply(id, { sub: sub.id, epoch: info.epoch, seq: runtime.inspect().seq, chatSeq, reset: !!snapshot.reset,
            executions: [...ptys.values()].filter(p => seen(p)).map(describe), ...(snapshot.reset ? {} : { events: snapshot.events.filter(seen) }) });
        }
        case 'unsubscribe': conn.subs = conn.subs.filter(s => s.id !== data.sub); return protocol.reply(id, { ok: true });
        case 'ack': {
          if (primaryFor(data.id) === conn && Number.isFinite(data.count)) pump.ack(data.id, data.count);
          return null;
        }
        case 'output-read': {
          const target = typeof data.id === 'string' ? data.id : '';
          if (!ptys.has(target) && !endedEntry(target)) return protocol.fail(id, 'unknown-target');
          const after = Number.isSafeInteger(data.after) && data.after >= 0 ? data.after : 0;
          const limit = Number.isSafeInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 1024 * 1024) : 256 * 1024;
          const read = buffer.read(target, after, limit);
          return protocol.reply(id, { id: target, from: read.from, to: read.to, text: read.data, gap: read.gap, end: read.end, done: !ptys.has(target) });
        }
        case 'inspect': {
          const target = typeof data.id === 'string' ? data.id : '';
          const pty = ptys.get(target);
          if (pty) return protocol.reply(id, { execution: { ...describe(pty), state: 'running' } });
          const entry = endedEntry(target);
          return entry ? protocol.reply(id, { execution: entry }) : protocol.fail(id, 'unknown-target');
        }
        // T24: CLI·MCP가 여는 Hermit 터미널. 실행 명세는 서비스가 만든다(클라이언트가 실행 파일·인수를 보내지 않는다).
        case 'pty-launch': {
          if (!appDir) return protocol.fail(id, 'unknown-op');
          const blocked = denied(conn, 'start');
          if (blocked) return { v: 2, re: id, ok: false, error: blocked };
          const launcher = String(data.launcher ?? 'shell');
          if (!launch.BASIC_LAUNCHERS.includes(launcher)) return protocol.fail(id, 'invalid', { message: 'shell·claude·codex·agy만 시작합니다.' });
          if (typeof data.cwd !== 'string' || !path.isAbsolute(data.cwd) || !fs.existsSync(data.cwd)) return protocol.fail(id, 'invalid', { message: '시작 폴더를 확인하세요.' });
          if (!protocol.sameProject(data.cwd, scope.project)) return protocol.fail(id, 'out-of-scope');
          const ptyId = typeof data.id === 'string' && idPattern.test(data.id) ? data.id : 'cli-' + randomUUID();
          const statusDir = path.join(root, 'cli-status');
          const agentArgs = launcher === 'shell' ? [] : launch.agentArgs(launcher, { hookPipe: !!hooks, hookSettingsFile: hooks?.settingsFile ?? null, statusDir, scriptDir: appDir });
          const args = launch.promptArgs({ launcher, promptScript: path.join(appDir, 'prompt.ps1'), hookSettingsFile: hooks?.settingsFile ?? null, agentArgs });
          const env = launch.terminalEnv({ id: ptyId, cwd: data.cwd, statusFile: path.join(root, 'status', 'connection.json'), base: {} });
          env.HERMIT_STATUS_DIR = statusDir;
          return spawnPty({ id: ptyId, file: shellExe ?? launch.defaultShell(), args, cwd: data.cwd, cols: data.cols, rows: data.rows, env,
            meta: { launcher, initiator: conn.origin ?? conn.kind, historyId: null } }).then(described => protocol.reply(id, described), e => failed(id, e));
        }
        case 'pty-spawn': {
          if (conn.kind !== 'gui') return protocol.fail(id, 'cap-denied', { message: 'PTY는 창에서만 시작합니다.' });
          if (!protocol.sameProject(data.cwd, scope.project)) return protocol.fail(id, 'out-of-scope');
          return spawnPty(data).then(described => {
            if (!conn.closed) leases.claim(described.generation, conn.owner); // 기다리는 사이 끊긴 연결이 입력을 붙들지 않게
            return protocol.reply(id, described);
          }, e => failed(id, e));
        }
        case 'pty-input':
        case 'pty-resize':
        case 'pty-close':
        case 'claim':
        case 'release': {
          const found = ptyFor(data, expect);
          if (found.code) return protocol.fail(id, found.code);
          const { pty } = found;
          if (!inScope(pty, scope)) return protocol.fail(id, 'out-of-scope');
          if (op !== 'release') { const blocked = denied(conn, 'input', pty); if (blocked) return { v: 2, re: id, ok: false, error: blocked }; }
          const generation = pty.lease.generation;
          if (op === 'claim') {
            const ttl = conn.kind === 'gui' && Number.isInteger(data.ttl) ? Math.max(1000, Math.min(30000, data.ttl)) : undefined;
            const claimed = leases.claim(generation, conn.owner, { takeover: data.takeover === true && conn.kind === 'gui', ...(ttl ? { ttl } : {}) });
            return claimed.ok ? protocol.reply(id, { until: claimed.until }) : protocol.fail(id, claimed.code);
          }
          if (op === 'release') return protocol.reply(id, { released: leases.release(generation, conn.owner) });
          // 창의 크기 변경은 보기 문제라 입력 소유권 없이 받는다(맞춤 때문에 창이 소유권을 잡아 CLI 입력을 막지 않게, T24).
          if (op === 'pty-resize' && conn.kind === 'gui') {
            if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows) || data.cols < 1 || data.rows < 1 || data.cols > 1000 || data.rows > 1000) return protocol.fail(id, 'invalid');
            runtime.command({ kind: 'pty', id: pty.id, generation, op: 'resize', args: [data.cols, data.rows] });
            return protocol.reply(id, { cols: data.cols, rows: data.rows });
          }
          // 입력·크기·닫기는 소유자만. 비어 있으면 GUI는 자동으로 잡고, CLI는 먼저 claim해야 한다.
          const held = leases.check(generation, conn.owner);
          if (!held.ok) return protocol.fail(id, 'busy');
          // 창은 비어 있으면 저절로 잡되 짧게(3초, 입력마다 늘림): 사람이 치는 동안만 CLI가 기다리고, 멈추면 곧 CLI가 쓸 수 있다.
          // 터미널이 자동으로 보내는 응답(장치 속성·커서 위치)도 입력이라 길게 잡으면 CLI가 오래 막힌다.
          if (held.free) {
            if (conn.kind !== 'gui') return protocol.fail(id, 'not-owner');
            leases.claim(generation, conn.owner, { ttl: GUI_AUTO_LEASE_MS });
          } else if (conn.kind === 'gui') leases.renew(generation, conn.owner, GUI_AUTO_LEASE_MS);
          if (op === 'pty-input') {
            if (typeof data.text !== 'string' || !data.text.length || data.text.length > 64 * 1024) return protocol.fail(id, 'invalid');
            pump.noteInput(pty.id);
            runtime.command({ kind: 'pty', id: pty.id, generation, op: 'input', args: [data.text] });
            return protocol.reply(id, { ok: true });
          }
          if (op === 'pty-resize') {
            if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows) || data.cols < 1 || data.rows < 1 || data.cols > 1000 || data.rows > 1000) return protocol.fail(id, 'invalid');
            runtime.command({ kind: 'pty', id: pty.id, generation, op: 'resize', args: [data.cols, data.rows] });
            return protocol.reply(id, { cols: data.cols, rows: data.rows });
          }
          runtime.command({ kind: 'pty', id: pty.id, generation, op: 'cancel', args: [] });
          return protocol.reply(id, { closing: true });
        }
        case 'chat-live': {
          sweepChats();
          return protocol.reply(id, { chats: [...chats].map(([chatId, e]) => ({ chatId, active: e.active, endedAt: e.endedAt, events: e.events.length, trimmed: e.trimmed })) });
        }
        case 'chat-replay': {
          const entry = chats.get(data.chatId);
          if (!entry) return protocol.reply(id, { chatId: data.chatId, active: false, events: [], seq: chatSeq, preserveLiveChat: true });
          return protocol.reply(id, { chatId: data.chatId, active: entry.active, trimmed: entry.trimmed, seq: chatSeq, preserveLiveChat: true, events: entry.events.map(e => ({ seq: e.seq, ...e.payload })) });
        }
        case 'chat-send': {
          if (!chat) return protocol.fail(id, 'unknown-op');
          if (conn.kind !== 'gui') return protocol.fail(id, 'cap-denied');
          const req = data.req ?? {};
          if (typeof req.chatId !== 'string' || !idPattern.test(req.chatId)) return protocol.fail(id, 'invalid');
          if (!protocol.sameProject(req.cwd || 'none', scope.project)) return protocol.fail(id, 'out-of-scope');
          // 새 턴: 그 채팅의 지난 턴 기록을 비운다(재생은 현재 턴만).
          const previous = chats.get(req.chatId);
          if (previous?.active) return protocol.fail(id, 'duplicate');
          chats.set(req.chatId, { events: [], size: 0, active: true, endedAt: null, trimmed: false });
          idleSince = now();
          // send는 비동기(실행기 시작). 응답은 시작 결과로 돌려준다.
          // 실행기가 동기로 던져도 같은 실패 처리로(진행 중으로 남지 않게).
          return new Promise(resolve => resolve(chat.send(req))).then(result => protocol.reply(id, result), e => {
            const entry = chats.get(req.chatId);
            if (entry && !entry.events.length) chats.delete(req.chatId);
            else if (entry) { entry.active = false; entry.endedAt = now(); }
            return protocol.fail(id, 'failed', { message: String(e.message).slice(0, 300) });
          });
        }
        case 'chat-abort': {
          if (!chat) return protocol.fail(id, 'unknown-op');
          if (conn.kind !== 'gui') return protocol.fail(id, 'cap-denied');
          return Promise.resolve(chat.abort(data.chatId)).then(result => protocol.reply(id, { aborted: result === true }));
        }
        case 'link-open':
        case 'link-load':
        case 'link-send':
        case 'link-steer':
        case 'link-answer':
        case 'link-cancel':
        case 'link-set':
        case 'link-close':
        case 'link-snapshot': {
          if (!linksFactory) return protocol.fail(id, 'unknown-op');
          // 승인은 사람이 창에서만 한다. 에이전트가 CLI로 자기 요청을 허락하면 안 된다.
          if (conn.kind !== 'gui') return protocol.fail(id, 'cap-denied', { message: '대화는 창에서만 다룹니다.' });
          const args = Array.isArray(data.args) ? data.args : [], name = op.slice(5);
          const cwd = name === 'open' ? args[0]?.cwd ?? 'none' : links?.snapshot(args[0])?.cwd;
          if (cwd && !protocol.sameProject(cwd, scope?.project)) return protocol.fail(id, 'out-of-scope');
          return linkCall(name, args).then(result => protocol.reply(id, result), e => protocol.fail(id, e.code ?? 'failed', { message: String(e.message).slice(0, 300) }));
        }
        case 'jobs-state': return protocol.reply(id, jobsHost ? jobsHost.state() : { hosted: false });
        case 'workflow-snapshot': {
          if (!workflowEngine) return protocol.fail(id, 'unsupported');
          return protocol.reply(id, workflowEngine.snapshot({ afterSeq: data.afterSeq, clientEpoch: data.epoch, projectKey: scope?.project ?? data.projectKey ?? null }));
        }
        case 'workflow-start':
        case 'workflow-pause':
        case 'workflow-resume':
        case 'workflow-retry':
        case 'workflow-cancel':
        case 'workflow-approve': {
          if (!workflowEngine) return protocol.fail(id, 'unsupported');
          const fnMap = {
            'workflow-start': 'startWorkflow',
            'workflow-pause': 'pauseWorkflow',
            'workflow-resume': 'resumeWorkflow',
            'workflow-retry': 'retryWorkflow',
            'workflow-cancel': 'cancelWorkflow',
            'workflow-approve': 'approveWorkflow'
          };
          const payload = { ...data, commandId: data.commandId || id, projectKey: scope?.project ?? data.projectKey ?? null, generation: expect?.generation ?? data.generation ?? null };
          return Promise.resolve(workflowEngine[fnMap[op]](payload)).then(res => res?.ok ? protocol.reply(id, res) : protocol.fail(id, res?.code || 'failed', { detail: res }));
        }
        case 'shutdown': {
          if (conn.kind !== 'gui') return protocol.fail(id, 'cap-denied');
          if (data.mode === 'stop-all') {
            const count = ptys.size + starting.size;
            for (const start of starting.values()) start.cancelled = true;
            for (const pty of [...ptys.values()]) { try { runtime.command({ kind: 'pty', id: pty.id, generation: pty.lease.generation, op: 'cancel', args: [] }); } catch {} }
            for (const [chatId, entry] of chats) if (entry.active) { try { chat?.abort(chatId); } catch {} }
            links?.stopAll().catch(e => log('links ' + e.message));
            return protocol.reply(id, { stopping: count, chats: chatActive() });
          }
          if (data.mode === 'if-idle') {
            if (ptys.size || starting.size || chatActive() || (jobsHost && jobsHost.active()) || (workflowEngine && workflowEngine.hasActive())) return protocol.fail(id, 'busy', { message: '실행 중인 터미널·채팅·작업·워크플로가 있습니다.' });
            setImmediate(() => stop('requested'));
            return protocol.reply(id, { stopping: 0 });
          }
          return protocol.fail(id, 'invalid');
        }
        default: {
          // 창이 해야 하는 명령(focus 등)은 연결된 창에 넘긴다. 없으면 no-gui.
          if (protocol.classify(op) === 'gui') {
            const gui = guiConnections().at(-1);
            if (!gui) return protocol.fail(id, 'no-gui');
            send(gui, protocol.event('gui-request', { op, data, scope }, { epoch: info.epoch }));
            return protocol.reply(id, { forwarded: true });
          }
          return protocol.fail(id, 'unknown-op');
        }
      }
    } catch (e) { return failed(id, e); }
  }
  const failed = (id, e) => protocol.fail(id, e.code && protocol.errors[e.code] ? e.code : 'failed', { message: String(e.message).slice(0, 200) });

  function replayTo(conn, sub, after) {
    if (sub.executions && hookQueue.length && conn.kind === 'gui') {
      for (const data of hookQueue.splice(0)) send(conn, protocol.event('hook', data, { sub: sub.id, epoch: info.epoch }));
      try { fs.rmSync(files.hooks, { force: true }); } catch {}
    }
    if (sub.links) for (const snapshot of links?.all() ?? []) linkEvent(conn, sub, { id: snapshot.id, seq: snapshot.seq, snapshot });
    const ids = sub.output === '*' ? [...ptys.keys()] : sub.output;
    for (const id of ids) {
      const offset = Number.isSafeInteger(after.offsets?.[id]) ? after.offsets[id] : 0;
      let cursor = offset;
      for (let guard = 0; guard < 64; guard++) {
        const read = buffer.read(id, cursor, 256 * 1024);
        if (read.gap) send(conn, protocol.event('gap', { id, ...read.gap, reason: 'trimmed' }, { sub: sub.id, epoch: info.epoch }));
        if (!read.data) break;
        send(conn, protocol.event('output', { id, from: read.from, to: read.to, text: read.data, replay: true }, { sub: sub.id, epoch: info.epoch }));
        cursor = read.to;
      }
    }
  }

  function onConnection(socket) {
    const conn = { socket, ready: false, kind: 'cli', owner: protocol.newId(), subs: [], lagging: {}, closed: false };
    connections.add(conn);
    socket.setEncoding('utf8');
    const read = protocol.lineReader(message => {
      const response = handle(conn, message);
      if (response && typeof response.then === 'function') { response.then(value => { if (value) send(conn, value); }); return; }
      if (response) send(conn, response);
      const after = conn.afterReply;
      conn.afterReply = null;
      after?.();
      if (!conn.ready) socket.end();
    }, { onOverflow: () => socket.destroy() });
    socket.on('data', read);
    socket.on('drain', () => {
      for (const [ptyId, from] of Object.entries(conn.lagging)) {
        const to = buffer.end(ptyId);
        for (const sub of conn.subs) if (sub.output === '*' || sub.output?.includes?.(ptyId)) send(conn, protocol.event('gap', { id: ptyId, from, to, reason: 'slow-observer' }, { sub: sub.id, epoch: info.epoch }));
        delete conn.lagging[ptyId];
      }
    });
    const close = () => {
      if (conn.closed) return;
      conn.closed = true;
      connections.delete(conn);
      leases.drop(conn.owner);
      idleSince = now();
    };
    socket.on('close', close);
    socket.on('error', close);
  }

  function start() {
    if (!claimOwner(files, info)) return false;
    loadRecovered();
    if (hookFactory) { try { hooks = hookFactory({ directory: path.join(files.folder, 'agent-hooks'), isPane: id => ptys.has(id), onEvent: onHook,
      onRefused: (pane, seen) => broadcast('hook-refused', { pane, ...seen }, sub => sub.executions) }); } catch (e) { log('hooks: ' + e.message); hooks = null; } }
    return new Promise((resolve, reject) => {
      server = net.createServer(onConnection);
      server.on('error', reject);
      server.listen(pipe, () => {
        // 연결 정보를 못 적으면 아무도 붙지 못한다. 소유권만 쥐고 남지 않게 시작 실패로 끝낸다.
        try { writeAtomic(files.connection, { ...info, pipe: pipePrefix + info.epoch, startedAt: now() }); }
        catch (error) { reject(error); return; }
        checkpoint();
        idleSince = now(); // 시작에 걸린 시간은 유휴가 아니다. 이제부터 붙을 수 있다.
        idleTimer = setInterval(() => {
          sweepChats();
          sweepTokens();
          if (ptys.size || starting.size || guiConnections().length || chatActive() || (jobsHost && jobsHost.active())) { idleSince = now(); return; }
          if (now() - idleSince >= idleMs) stop('idle');
        }, Math.min(1000, Math.max(50, idleMs / 4)));
        resolve(true);
      });
    });
  }

  // 회수·만료된 범위 토큰의 열린 연결(오래 붙은 events·follow)을 닫는다. 2초에 한 번.
  let tokenSweepAt = 0;
  function sweepTokens() {
    if (now() - tokenSweepAt < 2000) return;
    tokenSweepAt = now();
    for (const conn of connections) if (conn.token && !conn.closed && !tokens.verify(conn.tokenSecret)) { try { conn.socket.destroy(); } catch {} }
  }

  function stop(reason = 'stop') {
    if (stopped) return;
    stopped = true;
    clearInterval(idleTimer);
    if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = null; }
    for (const pty of ptys.values()) { try { pty.session.kill(); } catch {} }
    try { chat?.shutdown(); } catch {}
    try { jobsHost?.close(); } catch {}
    // 정상 종료(유휴·요청·신호): 실행을 스스로 끝냈으니 남은 실행이 없다고 적는다. 강제 종료·장애는 여기 오지 않아
    // state.json에 실행이 남고, 다음 시작에서 recovered로 잡힌다.
    { try { writeAtomic(files.state, { version: 1, epoch: info.epoch, pid: info.pid, appVersion, savedAt: now(), executions: [] }, { keepPrevious: true }); } catch {} }
    for (const conn of connections) { try { conn.socket.destroy(); } catch {} }
    hooks?.close?.();
    const finish = () => {
      if (readJson(files.connection)?.epoch === info.epoch) { try { fs.unlinkSync(files.connection); } catch {} }
      if (readJson(files.owner)?.epoch === info.epoch) { try { fs.unlinkSync(files.owner); } catch {} }
      onExit(reason);
    };
    // 대화의 CLI가 다 끝난 뒤에 끝났다고 알린다. 먼저 나가면 돌던 명령이 주인 없이 남는다.
    const ending = linking ? linking.then(made => made.shutdown()).catch(e => log('links: ' + e.message)) : null;
    const closed = () => { if (ending) ending.then(finish); else finish(); };
    if (server) server.close(closed); else closed();
  }

  return { start, stop, info, pipe, files, inspect: () => ({ ptys: [...ptys.values()].map(describe), connections: connections.size, recovered: recovered.slice(), hookQueue: hookQueue.length }) };
}

module.exports = { createService, paths, readCheckpoint, writeAtomic, claimOwner, SERVICE_PROTOCOL };
