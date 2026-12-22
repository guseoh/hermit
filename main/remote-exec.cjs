// T26 원격 실행 로컬 쪽(설계 6단계 §5, H6). 원격 PC의 hermit-remote-runner.cjs를 ssh로 부른다.
//  - 등록(창 설정에서만): userData/remote/hosts.json {alias, workspace, operations, expiresAt, addedAt}
//  - 전송: ssh(BatchMode·StrictHostKeyChecking·ServerAlive) 또는 시험용 로컬 전송(ssh 대신 로컬 node로 실행기를 바로 띄움)
//  - 시작 전 확인: 범위 객체 {alias, workspace, baseSha, id, op, agent, files, prompt, patch?}를 보이고, 확인한 그대로만 보낸다
//  - 중복 방지: 보낸 키(start/<ID>·cancel/<ID>)를 runs/remote/issued.jsonl에 먼저 적고(앱을 다시 켜도 다시 보내지 않음), 원격 멱등 시작이 두 번째 방어선
//  - 사건: events --after n을 오래 붙이고, 끊기면(ssh 종료·30초 무소식) 같은 ID·마지막 순번으로 1·2·5·10·30초 간격으로 계속 다시 붙는다(다시 시작하지 않음)
//  - 만료: 동작마다 로컬 expiresAt 확인(원격도 자기 시계로 다시 확인, 오차 2분). 만료되면 조회·구독만
//  - 원격 경로는 POSIX 문자열로만 다루고 '별칭:/경로'로 보인다(로컬 경로로 바꾸지 않음)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { VERSION } = require('./hermit-remote-runner.cjs');

const RUNNER_FILE = path.join(__dirname, 'hermit-remote-runner.cjs');
const ALIAS = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const POSIX_PATH = /^(\/|~\/)[^\0\r\n]{0,1000}$/;
const OPS = ['start', 'cancel', 'events'];
const RECONNECT_MS = [1000, 2000, 5000, 10000, 30000];
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=3'];
const coded = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const runnerSha = () => crypto.createHash('sha256').update(fs.readFileSync(RUNNER_FILE)).digest('hex');
const remoteLabel = (alias, p) => `${alias}:${p}`;

// ~/.ssh/config의 Host 이름만(키·주소·다른 줄은 읽지 않음). 와일드카드·부정 패턴은 뺀다.
function sshAliases(home = os.homedir()) {
  let text = '';
  try { text = fs.readFileSync(path.join(home, '.ssh', 'config'), 'utf8'); } catch { return []; }
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Host\s+(.+)$/i.exec(line);
    if (!m) continue;
    for (const name of m[1].trim().split(/\s+/)) if (ALIAS.test(name)) names.add(name);
  }
  return [...names];
}

// 실행기 출력 해석: 마지막 JSON 줄. ssh·node 실패는 코드로 나눈다.
function classify(code, stdout, stderr) {
  const lines = stdout.split('\n').filter(l => l.trim());
  let last = null;
  for (let i = lines.length - 1; i >= 0 && !last; i--) { try { last = JSON.parse(lines[i]); } catch {} }
  if (last) return last.ok === false ? coded(last.message || '원격 실행기 오류', last.code || 'failed', { detail: last }) : last;
  if (/Cannot find module/i.test(stderr)) return coded('원격에 실행기 ' + VERSION + '가 없습니다. 설정에서 실행기를 설치하세요.', 'runner-missing');
  if (code === 127 || /node: (command )?not found|'node'/.test(stderr)) return coded('원격에 Node가 없습니다(Node 18+ 필요).', 'node-missing');
  if (code === 255) return coded('ssh 연결 실패: ' + stderr.trim().split('\n').at(-1)?.slice(0, 200), 'ssh-failed');
  return coded('원격 응답을 읽지 못했습니다' + (stderr.trim() ? ': ' + stderr.trim().slice(0, 200) : ''), 'failed');
}

// 전송 공통: argv를 띄우고 표준 입력에 JSON 한 줄을 보낸다.
function makeTransport(argvFor, { spawnImpl = spawn, env = process.env, installImpl }) {
  function run(alias, op, payload, { signal, timeoutMs = 60000 } = {}) {
    return new Promise((resolve, reject) => {
      const [cmd, args, extraEnv] = argvFor(alias, op);
      const child = spawnImpl(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, ...extraEnv } });
      let stdout = '', stderr = '', done = false;
      const timer = setTimeout(() => { try { child.kill(); } catch {} finish(coded('원격 응답 시간 초과', 'timeout')); }, timeoutMs);
      const finish = value => { if (done) return; done = true; clearTimeout(timer); value instanceof Error ? reject(value) : resolve(value); };
      signal?.addEventListener('abort', () => { try { child.kill(); } catch {} finish(Object.assign(new Error('취소됨'), { name: 'AbortError' })); }, { once: true });
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', c => { stdout += c; });
      child.stderr.on('data', c => { stderr = (stderr + c).slice(-4000); });
      child.on('error', error => finish(coded('ssh를 실행하지 못했습니다: ' + error.message, 'ssh-failed')));
      child.on('close', code => finish(classify(code, stdout, stderr)));
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(payload ?? {}) + '\n');
    });
  }
  // 오래 붙는 사건 흐름. 한 줄씩 넘기고, 끝(end) 없이 닫히거나 무소식이 길면 STREAM_DISCONNECTED.
  async function* stream(alias, op, payload, { signal, idleMs = 30000 } = {}) {
    const [cmd, args, extraEnv] = argvFor(alias, op);
    const child = spawnImpl(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, ...extraEnv } });
    const items = [];
    let wake = null, closed = false, ended = false, stderr = '', buffer = '', lastAt = Date.now(), code = null;
    const kick = () => { if (wake) { const w = wake; wake = null; w(); } };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      lastAt = Date.now();
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
        try { items.push(JSON.parse(line)); } catch {}
      }
      kick();
    });
    child.stderr.on('data', c => { stderr = (stderr + c).slice(-4000); });
    child.on('error', () => { closed = true; kick(); });
    child.on('close', c => { code = c; closed = true; kick(); });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload ?? {}) + '\n');
    const stop = () => { try { child.kill(); } catch {} };
    signal?.addEventListener('abort', stop, { once: true });
    active.add(stop);
    const idle = setInterval(() => { if (Date.now() - lastAt > idleMs) { stop(); kick(); } }, Math.min(1000, idleMs));
    try {
      for (;;) {
        if (items.length) {
          const item = items.shift();
          if (item.ok === false) throw classify(code ?? 1, JSON.stringify(item), stderr);
          if (item.type === 'end') ended = true;
          yield item;
          if (ended) return;
          continue;
        }
        if (signal?.aborted) return;
        if (closed) {
          if (ended) return;
          const err = classify(code, '', stderr);
          throw ['runner-missing', 'node-missing'].includes(err.code) ? err : coded('원격 연결이 끊겼습니다(원격 실행은 계속될 수 있음).', 'STREAM_DISCONNECTED');
        }
        await new Promise(resolve => { wake = resolve; setTimeout(resolve, 1000); });
      }
    } finally {
      clearInterval(idle);
      active.delete(stop);
      signal?.removeEventListener?.('abort', stop);
      if (!closed) stop();
    }
  }
  const active = new Set();
  return { run, stream, install: installImpl, dropStreams: () => { for (const stop of [...active]) stop(); return active.size; } };
}

function sshTransport({ sshPath = 'ssh', spawnImpl = spawn, env = process.env } = {}) {
  const remoteRunner = `~/.hermit-remote/runner-${VERSION}.cjs`;
  // 원격 명령 문자열은 고정 글자뿐(버전 상수). 사용자 값은 표준 입력 JSON으로만 간다.
  const argvFor = (alias, op) => {
    if (!ALIAS.test(alias) || !/^[a-z]+$/.test(op)) throw coded('잘못된 원격 요청', 'usage');
    return [sshPath, [...SSH_OPTIONS, alias, 'node', remoteRunner, op], {}];
  };
  const transport = makeTransport(argvFor, { spawnImpl, env });
  transport.kind = 'ssh';
  transport.install = (alias, content) => new Promise((resolve, reject) => {
    if (!ALIAS.test(alias)) return reject(coded('잘못된 별칭', 'usage'));
    const target = `~/.hermit-remote/runner-${VERSION}.cjs`;
    const child = spawnImpl(sshPath, [...SSH_OPTIONS, alias, `mkdir -p ~/.hermit-remote && cat > ${target}.part && mv ${target}.part ${target}`], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', c => { stderr += c; });
    child.on('error', error => reject(coded('ssh를 실행하지 못했습니다: ' + error.message, 'ssh-failed')));
    child.on('close', code => code === 0 ? resolve(true) : reject(coded('실행기를 올리지 못했습니다: ' + stderr.trim().slice(0, 200), code === 255 ? 'ssh-failed' : 'failed')));
    child.stdin.end(content);
  });
  return transport;
}

// 시험용 전송: ssh 없이 로컬 node(Electron이면 Node 모드)로 '원격 홈'의 실행기를 바로 띄운다. 나머지 사슬은 실제와 같다.
function localTransport({ home = undefined, spawnImpl = spawn, env = process.env, fakeAgent = null } = {}) {
  const runnerAt = path.join(home, `runner-${VERSION}.cjs`);
  const extra = { HERMIT_REMOTE_HOME: home, ELECTRON_RUN_AS_NODE: '1', ...(fakeAgent ? { HERMIT_REMOTE_TEST: '1', HERMIT_REMOTE_FAKE_AGENT: fakeAgent } : {}) };
  const argvFor = (alias, op) => {
    if (!ALIAS.test(alias) || !/^[a-z]+$/.test(op)) throw coded('잘못된 원격 요청', 'usage');
    return [process.execPath, [runnerAt, op], extra];
  };
  const transport = makeTransport(argvFor, { spawnImpl, env });
  transport.kind = 'local';
  transport.home = home;
  transport.install = async (alias, content) => { fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(runnerAt + '.part', content); fs.renameSync(runnerAt + '.part', runnerAt); return true; };
  return transport;
}

function gitLocal(cwd, args) {
  return new Promise((resolve, reject) => execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024 },
    (error, stdout, stderr) => error ? reject(coded(String(stderr || error.message).trim().slice(0, 300), 'git')) : resolve(stdout)));
}

function createRemoteExec({ root = undefined, transport = undefined, control = null, ledger = null, now = Date.now, allowLocalPaths = false, onEvent = () => {} } = {}) {
  const dir = path.join(root, 'remote');
  const hostsFile = path.join(dir, 'hosts.json');
  const runsDir = path.join(root, 'runs', 'remote');
  const issuedFile = path.join(runsDir, 'issued.jsonl');
  const runsFile = path.join(runsDir, 'runs.json');
  const prepared = new Map(); // id → 확인 화면에 보인 범위(JSON)
  const follows = new Map();  // id → {controller, state}
  const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(value, null, 1)); fs.renameSync(tmp, file); };
  const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

  const hosts = () => (readJson(hostsFile, []) ?? []).filter(h => h && ALIAS.test(h.alias));
  const hostOf = alias => hosts().find(h => h.alias === alias) ?? null;
  const workspaceOk = p => POSIX_PATH.test(p) || (allowLocalPaths && path.isAbsolute(p));
  function saveHost({ alias, workspace, operations = OPS, days = 30 }) {
    if (!ALIAS.test(String(alias))) return { error: 'SSH 별칭은 영문·숫자·._- 128자 이하입니다.' };
    if (!workspaceOk(String(workspace ?? ''))) return { error: '원격 작업 폴더는 /로 시작하는 POSIX 경로(또는 ~/…)여야 합니다.' };
    const ops = OPS.filter(op => operations.includes(op));
    const d = Number(days);
    if (!Number.isFinite(d) || d < 1 || d > 365) return { error: '만료는 1~365일입니다.' };
    const host = { alias, workspace, operations: ops, expiresAt: now() + Math.round(d * 86400000), addedAt: now(), runner: VERSION };
    writeJson(hostsFile, [...hosts().filter(h => h.alias !== alias), host]);
    return { host };
  }
  function renewHost(alias, days = 30) { const h = hostOf(alias); if (!h) return { error: '등록되지 않은 별칭입니다.' }; return saveHost({ ...h, days }); }
  function removeHost(alias) { const before = hosts(); writeJson(hostsFile, before.filter(h => h.alias !== alias)); return before.length !== hosts().length; }

  const issued = () => { try { return fs.readFileSync(issuedFile, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  const wasIssued = key => issued().some(r => r.key === key);
  function markIssued(key, extra) { fs.mkdirSync(runsDir, { recursive: true }); fs.appendFileSync(issuedFile, JSON.stringify({ at: new Date(now()).toISOString(), key, ...extra }) + '\n'); }
  const runs = () => readJson(runsFile, {}) ?? {};
  function noteRun(id, patch) { const all = runs(); all[id] = { ...(all[id] ?? {}), ...patch, updatedAt: now() }; writeJson(runsFile, all); return all[id]; }

  // 동작 전 공통 검사(만료·허용·전체 스위치). 읽기(inspect·events 조회)는 만료돼도 된다.
  function gate(alias, op) {
    const host = hostOf(alias);
    if (!host) throw coded('등록되지 않은 원격 실행기입니다: ' + alias, 'unknown-target');
    if (op === 'read') return host;
    if (control && !control.allowed('remote')) throw coded('원격 실행이 꺼져 있습니다(설정 › 외부 제어 › 원격 실행, 또는 HERMIT_REMOTE=0).', 'control-off');
    if (host.expiresAt <= now()) throw coded('원격 실행기 권한이 만료됐습니다. 설정에서 갱신하세요(조회·구독만 됩니다).', 'expired');
    // manage(실행기 설치·정리)는 원격을 바꾸므로 전체 스위치·만료는 보지만, 허용 동작 목록과는 따로다.
    if (op !== 'manage' && !host.operations.includes(op)) throw coded(`이 원격 실행기에는 '${op}'이 허용되지 않았습니다.`, 'denied');
    return host;
  }

  async function check(alias) {
    const host = gate(alias, 'read');
    const result = { alias, workspace: remoteLabel(alias, host.workspace), runner: null, node: null, workspaceInfo: null, problems: [] };
    try {
      const v = await transport.run(alias, 'version', {}, { timeoutMs: 30000 });
      result.node = v.node; result.runner = { version: v.version, sha256: v.sha256, match: v.version === VERSION && v.sha256 === runnerSha() };
      result.clockSkewMs = Number.isFinite(v.now) ? v.now - now() : null;
      if (!result.runner.match) result.problems.push('원격 실행기 버전·해시가 이 Hermit과 다릅니다. 실행기를 다시 설치하세요.');
      if (Math.abs(result.clockSkewMs ?? 0) > 120000) result.problems.push('원격 시계가 2분 넘게 다릅니다. 만료 확인이 어긋날 수 있습니다.');
    } catch (error) { result.problems.push(error.message); result.error = error.code; return result; }
    try {
      result.workspaceInfo = await transport.run(alias, 'workspace', { workspace: host.workspace }, { timeoutMs: 30000 });
      if (!result.workspaceInfo.exists) result.problems.push('원격 작업 폴더가 없습니다: ' + remoteLabel(alias, host.workspace));
      else if (!result.workspaceInfo.git) result.problems.push('원격 작업 폴더가 Git 저장소가 아닙니다.');
    } catch (error) { result.problems.push(error.message); }
    return result;
  }

  async function install(alias) {
    gate(alias, 'manage');
    const content = fs.readFileSync(RUNNER_FILE);
    await transport.install(alias, content);
    const v = await transport.run(alias, 'version', {}, { timeoutMs: 30000 });
    const sha = runnerSha();
    if (v.sha256 !== sha) throw coded('올린 실행기의 sha256이 다릅니다(올리기 중 손상).', 'failed');
    return { ok: true, version: v.version, sha256: sha, node: v.node };
  }

  // 시작 전 확인 자료: 로컬 HEAD와 원격 체크아웃을 맞춰 보고, 확인 화면에 그대로 보일 범위 객체를 만든다.
  async function prepare({ alias, cwd, agent = 'shell', prompt = '', files = [], isolate = true, includeLocalChanges = false }) {
    const host = gate(alias, 'start');
    const problems = [];
    if (!['shell', 'claude', 'codex', 'fake'].includes(agent)) throw coded('지원하지 않는 실행 종류입니다.', 'usage');
    if (agent === 'fake' && transport.kind !== 'local') throw coded('시험용 실행 종류입니다.', 'usage');
    if (!String(prompt).trim()) throw coded(agent === 'shell' ? '원격에서 실행할 명령을 입력하세요.' : '프롬프트를 입력하세요.', 'usage');
    const baseSha = (await gitLocal(cwd, ['rev-parse', 'HEAD'])).trim();
    let patch = null, localChanges = [];
    if (includeLocalChanges) {
      if (!isolate) throw coded('로컬 변경 보내기는 작업트리 격리에서만 됩니다.', 'usage');
      localChanges = (await gitLocal(cwd, ['diff', 'HEAD', '--name-only'])).split('\n').map(s => s.trim()).filter(Boolean);
      patch = localChanges.length ? await gitLocal(cwd, ['diff', 'HEAD', '--binary']) : null;
      if (patch && patch.length > 2 * 1024 * 1024) throw coded('로컬 변경 패치가 2MB를 넘습니다.', 'too-large');
    }
    const ws = await transport.run(alias, 'workspace', { workspace: host.workspace, baseSha }, { timeoutMs: 30000 });
    if (!ws.exists || !ws.git) problems.push('원격 작업 폴더가 없거나 Git 저장소가 아닙니다: ' + remoteLabel(alias, host.workspace));
    else {
      if (ws.head !== baseSha) problems.push(`기준 커밋이 다릅니다: 로컬 ${baseSha.slice(0, 10)} · 원격 ${String(ws.head).slice(0, 10)}. 로컬에서 push한 뒤 원격에서 git fetch && git checkout ${baseSha.slice(0, 10)} 하세요(Hermit은 자동으로 push·checkout하지 않습니다).`);
      if (ws.dirty) problems.push('원격 작업 폴더에 커밋 안 한 변경이 있습니다. 원격에서 정리한 뒤 다시 확인하세요.');
    }
    const id = 'r' + now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
    const scope = { alias, workspace: host.workspace, baseSha, id, op: 'start', agent, files: [...files], prompt: String(prompt), isolate: !!isolate,
      localChanges, expiresAt: host.expiresAt };
    if (!problems.length) prepared.set(id, { scope, patch });
    return { scope, problems, display: { workspace: remoteLabel(alias, host.workspace), patchBytes: patch ? Buffer.byteLength(patch) : 0 } };
  }

  async function start(confirmed) {
    const entry = prepared.get(confirmed?.id);
    // 확인 화면에 보인 범위와 한 글자라도 다르면 보내지 않는다.
    if (!entry || JSON.stringify(entry.scope) !== JSON.stringify(confirmed)) throw coded('확인한 범위와 다릅니다. 다시 확인하세요.', 'confirmation-required');
    const { scope, patch } = entry;
    gate(scope.alias, 'start');
    const key = 'start/' + scope.id;
    if (wasIssued(key)) return inspect(scope.alias, scope.id);
    markIssued(key, { alias: scope.alias, id: scope.id });
    prepared.delete(scope.id);
    const payload = { id: scope.id, workspace: scope.workspace, baseSha: scope.baseSha, agent: scope.agent, prompt: scope.prompt, files: scope.files,
      isolate: scope.isolate, expiresAt: scope.expiresAt, ...(patch ? { patch } : {}) };
    ledger?.outbound({ provider: 'remote:' + scope.alias, kind: 'remote', target: scope.alias, bytes: Buffer.byteLength(JSON.stringify(payload)), id: scope.id });
    noteRun(scope.id, { alias: scope.alias, workspace: scope.workspace, baseSha: scope.baseSha, agent: scope.agent, prompt: scope.prompt.slice(0, 200), isolate: scope.isolate, startedAt: now(), state: 'starting', lastSeq: 0 });
    let result;
    try { result = await transport.run(scope.alias, 'start', payload, { timeoutMs: 60000 }); }
    catch (error) {
      if (['checkout-mismatch', 'workspace', 'missing-file', 'worktree', 'patch', 'expired', 'usage'].includes(error.code)) { noteRun(scope.id, { state: 'refused', error: error.message }); throw error; }
      // 전달이 애매하면 다시 보내지 않고 같은 ID로 조회만 한다.
      result = await inspect(scope.alias, scope.id).catch(() => ({ id: scope.id, state: 'unknown' }));
    }
    noteRun(scope.id, { state: result.state });
    return result;
  }

  async function inspect(alias, id) {
    gate(alias, 'read');
    const state = await transport.run(alias, 'inspect', { id }, { timeoutMs: 30000 });
    if (runs()[id]) noteRun(id, { state: state.state });
    return state;
  }

  async function cancel(alias, id) {
    const host = gate(alias, 'cancel');
    const key = 'cancel/' + id;
    if (!wasIssued(key)) markIssued(key, { alias, id });
    ledger?.outbound({ provider: 'remote:' + alias, kind: 'remote', target: alias, bytes: 0, id });
    const state = await transport.run(alias, 'cancel', { id, expiresAt: host.expiresAt }, { timeoutMs: 20000 });
    noteRun(id, { state: state.state });
    return state;
  }

  // 사건 구독(오래 붙음). 끊기면 같은 ID·마지막 순번으로 계속 다시 붙는다. 순번이 건너뛰면 gap.
  function follow(alias, id, { after = runs()[id]?.lastSeq ?? 0, reconnectMs = RECONNECT_MS, idleMs = 30000 } = {}) {
    if (follows.has(id)) return follows.get(id).view();
    gate(alias, 'read');
    if (!hostOf(alias).operations.includes('events')) throw coded("이 원격 실행기에는 'events'가 허용되지 않았습니다.", 'denied');
    const controller = new AbortController();
    const entry = { controller, state: 'connecting', lastSeq: after, attempts: 0, view: () => ({ id, alias, state: entry.state, lastSeq: entry.lastSeq, attempts: entry.attempts }) };
    follows.set(id, entry);
    const emit = event => { try { onEvent({ id, alias, ...event }); } catch {} };
    (async () => {
      let failures = 0;
      while (!controller.signal.aborted) {
        try {
          entry.state = 'connected';
          emit({ type: 'status', state: 'connected', lastSeq: entry.lastSeq });
          for await (const event of transport.stream(alias, 'events', { id, after: entry.lastSeq }, { signal: controller.signal, idleMs })) {
            failures = 0;
            if (event.type === 'heartbeat') continue;
            if (event.type === 'end') { entry.state = 'ended'; noteRun(id, { state: event.state, lastSeq: entry.lastSeq }); emit({ type: 'end', state: event.state }); follows.delete(id); return; }
            if (!Number.isSafeInteger(event.seq) || event.seq <= entry.lastSeq) continue; // 중복 억제
            if (event.seq !== entry.lastSeq + 1) emit({ type: 'gap', from: entry.lastSeq + 1, to: event.seq - 1 });
            entry.lastSeq = event.seq;
            emit(event);
            if (event.seq % 20 === 0 || event.type === 'exit') noteRun(id, { lastSeq: entry.lastSeq });
          }
          if (controller.signal.aborted) break;
          throw coded('원격 연결이 끊겼습니다.', 'STREAM_DISCONNECTED');
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error.code !== 'STREAM_DISCONNECTED') { entry.state = 'error'; emit({ type: 'status', state: 'error', message: error.message, code: error.code }); follows.delete(id); return; }
          noteRun(id, { lastSeq: entry.lastSeq });
          entry.state = 'disconnected';
          entry.attempts++;
          const wait = reconnectMs[Math.min(failures++, reconnectMs.length - 1)];
          emit({ type: 'status', state: 'disconnected', message: '연결 끊김 · 원격 실행은 계속될 수 있음', retryInMs: wait, lastSeq: entry.lastSeq });
          await new Promise(resolve => { const t = setTimeout(resolve, wait); controller.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); });
        }
      }
      follows.delete(id);
    })();
    return entry.view();
  }
  function unfollow(id) { const f = follows.get(id); if (!f) return false; f.controller.abort(); follows.delete(id); return true; }

  // H6 결과 회수: 원격 작업트리 변경을 패치로 받아 온다. 적용은 apply()로, 사용자가 누를 때만.
  async function diff(alias, id) { gate(alias, 'read'); return transport.run(alias, 'diff', { id }, { timeoutMs: 60000 }); }
  async function apply(cwd, patch, { check = false } = {}) {
    if (typeof patch !== 'string' || !patch) throw coded('적용할 패치가 없습니다.', 'usage');
    const file = path.join(os.tmpdir(), 'hermit-remote-' + crypto.randomBytes(4).toString('hex') + '.patch');
    fs.writeFileSync(file, patch);
    try {
      await gitLocal(cwd, ['apply', '--check', '--whitespace=nowarn', file]);
      if (!check) await gitLocal(cwd, ['apply', '--whitespace=nowarn', file]);
      return { ok: true, checked: true, applied: !check };
    } finally { fs.rmSync(file, { force: true }); }
  }
  async function cleanup(alias, id) { gate(alias, 'manage'); const r = await transport.run(alias, 'cleanup', { id }, { timeoutMs: 30000 }); const all = runs(); delete all[id]; writeJson(runsFile, all); return r; }

  return {
    transport, hosts, hostOf, saveHost, renewHost, removeHost, sshAliases: () => sshAliases(), check, install, prepare, start, inspect, cancel,
    follow, unfollow, following: () => [...follows.values()].map(f => f.view()), diff, apply, cleanup, runs, issued, label: remoteLabel,
    files: { hosts: hostsFile, issued: issuedFile, runs: runsFile }
  };
}

module.exports = { createRemoteExec, sshTransport, localTransport, sshAliases, VERSION, RUNNER_FILE, SSH_OPTIONS };
