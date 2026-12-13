#!/usr/bin/env node
// Hermit 원격 실행기(설계 6단계 §5.1, H6). 원격 PC에서 `node ~/.hermit-remote/runner-<버전>.cjs <동작>`으로 돈다(Node 18+).
// 의존성 없는 한 파일이다. 인수는 표준 입력 첫 줄의 JSON으로만 받고, 원격 셸 문자열에 사용자 값을 끼우지 않는다.
// 동작: version · workspace · start · inspect · cancel · events · diff · cleanup (supervise는 start가 띄우는 내부용).
// 상태: ~/.hermit-remote/runs/<ID>/{state.json, request.json, events.jsonl}. 출력 상한 2MB. 작업트리: ~/.hermit-remote/worktrees/<ID>.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const VERSION = '1.0.0';
const HOME = process.env.HERMIT_REMOTE_HOME || path.join(os.homedir(), '.hermit-remote');
const RUNS = path.join(HOME, 'runs');
const TREES = path.join(HOME, 'worktrees');
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SHA = /^([a-f0-9]{40}|[a-f0-9]{64})$/;
const REL = /^[A-Za-z0-9_.@+-]+(?:\/[A-Za-z0-9_.@+-]+)*$/;
const OUTPUT_CAP = 2 * 1024 * 1024;
const SKEW_MS = 120000;
const ENDED = new Set(['exited', 'failed', 'cancelled', 'lost']);

const out = value => process.stdout.write(JSON.stringify(value) + '\n');
const fail = (code, message, extra = {}) => { out({ ok: false, code, message, ...extra }); process.exitCode = 1; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const runDir = id => path.join(RUNS, id);
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
// Windows(시험용 로컬 전송)에서는 다른 프로세스가 읽는 중이면 이름 바꾸기가 EPERM·EBUSY로 잠깐 실패한다 → 짧게 다시 시도.
const writeJson = (file, value) => {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value));
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, file); }
    catch (error) { if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  }
};
const expand = p => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
function git(args, cwd, input) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', input, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 16 * 1024 * 1024 }).trim();
}
function alive(pid) { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function lineCount(file) {
  try { const text = fs.readFileSync(file, 'utf8'); return text ? text.split('\n').filter(Boolean).length : 0; } catch { return 0; }
}
// 사건 파일 끝의 exit 줄(감독자가 상태 파일을 쓰기 전에 사라져도 결과는 여기 남는다).
function lastExit(file) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size, len = Math.min(size, 65536), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8').split('\n').filter(Boolean).reverse();
      for (const line of lines) { try { const e = JSON.parse(line); if (e.type === 'exit') return e; } catch {} }
    } finally { fs.closeSync(fd); }
  } catch {}
  return null;
}
function expired(expiresAt) { return !Number.isSafeInteger(expiresAt) || expiresAt + SKEW_MS < Date.now(); }

function readInput() {
  return new Promise(resolve => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { text += chunk; });
    process.stdin.on('end', () => { const line = text.split('\n').find(l => l.trim()); try { resolve(line ? JSON.parse(line) : {}); } catch { resolve(null); } });
    process.stdin.on('error', () => resolve({}));
  });
}

function workspaceInfo(workspace, baseSha) {
  const dir = expand(String(workspace || ''));
  const info = { workspace, exists: false, git: false, head: null, dirty: null, branch: null, hasBase: null };
  try { info.exists = fs.statSync(dir).isDirectory(); } catch {}
  if (!info.exists) return info;
  try { git(['rev-parse', '--show-toplevel'], dir); info.git = true; } catch { return info; }
  try { info.head = git(['rev-parse', 'HEAD'], dir); } catch {}
  try { info.branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], dir); } catch {}
  try { info.dirty = git(['status', '--porcelain', '--untracked-files=normal'], dir).length > 0; } catch {}
  if (baseSha && SHA.test(baseSha)) { try { git(['cat-file', '-e', baseSha + '^{commit}'], dir); info.hasBase = true; } catch { info.hasBase = false; } }
  return info;
}

function inspect(id) {
  const dir = runDir(id);
  const state = readJson(path.join(dir, 'state.json'));
  if (!state) return { ok: true, id, state: 'absent', seq: 0 };
  const seq = lineCount(path.join(dir, 'events.jsonl'));
  // 감독자가 사라졌는데 상태 파일에 끝 표시가 없으면: 사건 파일에 exit 줄이 있으면 그 결과, 없으면 lost(결과 미확인).
  if (!ENDED.has(state.state) && state.supervisorPid && !alive(state.supervisorPid)) {
    const exit = lastExit(path.join(dir, 'events.jsonl'));
    if (exit && ENDED.has(exit.state)) Object.assign(state, { state: exit.state, exitCode: exit.code ?? null, signal: exit.signal ?? null, endedAt: exit.at ?? null });
    else state.state = 'lost';
  }
  return { ok: true, ...state, seq };
}

function commandFor(agent) {
  if (agent === 'claude') return ['claude', '-p', '--output-format', 'stream-json', '--verbose'];
  if (agent === 'codex') return ['codex', 'exec', '--json', '-'];
  if (agent === 'fake' && process.env.HERMIT_REMOTE_TEST === '1' && process.env.HERMIT_REMOTE_FAKE_AGENT) return [process.execPath, process.env.HERMIT_REMOTE_FAKE_AGENT];
  return null; // shell은 따로(프롬프트가 곧 명령)
}

async function start(req) {
  const { id, workspace, baseSha, agent, prompt = '', files = [], expiresAt, isolate = true, patch = null } = req;
  if (!ID.test(String(id))) return fail('usage', '실행 ID가 올바르지 않습니다.');
  if (!SHA.test(String(baseSha))) return fail('usage', '기준 커밋이 올바르지 않습니다.');
  if (!['shell', 'claude', 'codex', 'fake'].includes(agent) || (agent !== 'shell' && !commandFor(agent))) return fail('usage', '지원하지 않는 실행 종류입니다.');
  if (expired(expiresAt)) return fail('expired', '권한이 만료됐습니다(원격 시계 기준, 허용 오차 2분).');
  if (!Array.isArray(files) || files.some(f => typeof f !== 'string' || !REL.test(f) || f.split('/').some(p => p === '..' || p === '.'))) return fail('usage', '파일 목록은 상대 경로만 됩니다.');
  if (patch != null && (typeof patch !== 'string' || !isolate || patch.length > OUTPUT_CAP)) return fail('usage', '로컬 변경 패치는 작업트리 격리에서만, 2MB까지 됩니다.');
  fs.mkdirSync(RUNS, { recursive: true });
  const dir = runDir(id);
  try { fs.mkdirSync(dir); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // 멱등 시작: 같은 ID가 있으면 시작하지 않고 그 상태를 돌려준다.
    for (let i = 0; i < 30 && !readJson(path.join(dir, 'state.json')); i++) await sleep(100);
    return out({ ...inspect(id), existing: true });
  }
  const abandon = (code, message, extra) => { fs.rmSync(dir, { recursive: true, force: true }); fail(code, message, extra); };
  const ws = workspaceInfo(workspace, baseSha);
  if (!ws.exists || !ws.git) return abandon('workspace', '원격 작업 폴더가 없거나 Git 저장소가 아닙니다.', { workspace: ws });
  if (ws.head !== baseSha || ws.dirty) return abandon('checkout-mismatch', '원격 체크아웃이 기준 커밋과 다르거나 커밋 안 한 변경이 있습니다.', { workspace: ws });
  const wsDir = expand(workspace);
  for (const f of files) if (!fs.existsSync(path.join(wsDir, ...f.split('/')))) return abandon('missing-file', '원격 체크아웃에 없는 파일: ' + f);
  let cwd = wsDir, tree = null;
  if (isolate) {
    fs.mkdirSync(TREES, { recursive: true });
    tree = path.join(TREES, id);
    try { git(['worktree', 'add', '--detach', tree, baseSha], wsDir); }
    catch (error) { return abandon('worktree', '작업트리를 만들지 못했습니다: ' + String(error.stderr || error.message).trim().slice(0, 300)); }
    if (patch) {
      try { git(['apply', '--whitespace=nowarn', '-'], tree, patch); }
      catch (error) { try { git(['worktree', 'remove', '--force', tree], wsDir); } catch {} return abandon('patch', '로컬 변경 패치를 적용하지 못했습니다: ' + String(error.stderr || error.message).trim().slice(0, 300)); }
    }
    cwd = tree;
  }
  const finalPrompt = files.length ? prompt + '\n\n참고 파일(원격 체크아웃 기준 상대 경로):\n' + files.map(f => '- ' + f).join('\n') : prompt;
  writeJson(path.join(dir, 'request.json'), { agent, prompt: finalPrompt });
  writeJson(path.join(dir, 'state.json'), { id, state: 'starting', workspace, baseSha, cwd, tree, isolate: !!isolate, agent, files, expiresAt, startedAt: Date.now(), runner: VERSION });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
  const child = spawn(process.execPath, [__filename, 'supervise', id], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
  child.unref();
  // 감독자가 running을 적을 때까지(부하가 크면 몇 초) 기다린다. 그래도 starting이면 그대로 돌려준다(이후 inspect·events로 이어 봄).
  for (let i = 0; i < 150; i++) { const s = inspect(id); if (s.state !== 'starting') return out(s); await sleep(100); }
  return out(inspect(id));
}

// 감독자: 명령을 자기 프로세스 그룹으로 띄우고 출력·끝을 events.jsonl에 적는다. 이 파일의 유일한 쓰기 주체다.
function supervise(id) {
  const dir = runDir(id);
  const statePath = path.join(dir, 'state.json');
  const state = readJson(statePath);
  const request = readJson(path.join(dir, 'request.json'));
  if (!state || !request) return;
  const eventsPath = path.join(dir, 'events.jsonl');
  let seq = lineCount(eventsPath), bytes = 0, dropped = 0;
  const append = event => { fs.appendFileSync(eventsPath, JSON.stringify({ seq: ++seq, at: Date.now(), ...event }) + '\n'); };
  // 시작 중에 취소가 오면(감독자가 아직 명령을 띄우기 전) 띄우지 않고 취소로 끝낸다.
  const cancelMarker = path.join(dir, 'cancel-requested');
  if (fs.existsSync(cancelMarker)) {
    append({ type: 'exit', code: null, signal: null, state: 'cancelled', dropped: 0 });
    return writeJson(statePath, { ...state, state: 'cancelled', endedAt: Date.now(), supervisorPid: process.pid });
  }
  const argv = request.agent === 'shell'
    ? (process.platform === 'win32' ? ['cmd.exe', '/d', '/s', '/c', request.prompt] : ['/bin/sh', '-c', request.prompt])
    : commandFor(request.agent);
  let child;
  try {
    child = spawn(argv[0], argv.slice(1), { cwd: state.cwd, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, HERMIT_REMOTE_RUN: id, NO_COLOR: '1' } });
  } catch (error) {
    append({ type: 'exit', code: null, state: 'failed', message: error.message });
    return writeJson(statePath, { ...state, state: 'failed', endedAt: Date.now(), supervisorPid: process.pid });
  }
  child.stdin.on('error', () => {});
  child.stdin.end(request.agent === 'shell' ? '' : request.prompt);
  writeJson(statePath, { ...state, state: 'running', pid: child.pid, pgid: process.platform !== 'win32' ? child.pid : null, supervisorPid: process.pid });
  // 띄우는 사이에 취소가 왔으면 바로 끝낸다(cancel은 pid가 생길 때까지 기다리지만, 그 틈을 여기서도 막는다).
  if (fs.existsSync(cancelMarker)) {
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch {} }
    else { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
  }
  const onData = stream => chunk => {
    if (bytes >= OUTPUT_CAP) { dropped += chunk.length; return; }
    bytes += chunk.length;
    append({ type: 'output', stream, data: chunk.toString('utf8') });
    if (bytes >= OUTPUT_CAP) append({ type: 'truncated', limit: OUTPUT_CAP });
  };
  child.stdout.on('data', onData('stdout'));
  child.stderr.on('data', onData('stderr'));
  child.on('error', error => append({ type: 'output', stream: 'stderr', data: '실행 실패: ' + error.message + '\n' }));
  child.on('close', (code, signal) => {
    const cancelled = fs.existsSync(path.join(dir, 'cancel-requested'));
    const final = cancelled ? 'cancelled' : code === 0 ? 'exited' : 'failed';
    append({ type: 'exit', code, signal, state: final, dropped });
    // 상태 파일을 못 써도 결과는 위 exit 줄에 남는다(inspect가 읽는다).
    try { writeJson(statePath, { ...(readJson(statePath) ?? state), state: final, exitCode: code, signal, endedAt: Date.now() }); } catch {}
  });
}

async function cancel(req) {
  const { id, expiresAt } = req;
  if (!ID.test(String(id))) return fail('usage', '실행 ID가 올바르지 않습니다.');
  if (expired(expiresAt)) return fail('expired', '권한이 만료됐습니다(원격 시계 기준, 허용 오차 2분).');
  const s = inspect(id);
  if (s.state === 'absent') return fail('unknown-target', '그런 실행이 없습니다.');
  if (ENDED.has(s.state)) return out(s);
  fs.writeFileSync(path.join(runDir(id), 'cancel-requested'), String(Date.now()));
  // 아직 starting(pid 없음)이면 감독자가 표시를 보고 띄우지 않거나, 띄운 뒤 바로 끝낸다 → 그 결과를 기다린다.
  let cur = s;
  for (let i = 0; i < 150 && cur.state === 'starting'; i++) { await sleep(100); cur = inspect(id); }
  if (ENDED.has(cur.state)) return out(cur);
  if (!cur.pid) return out(cur);
  const killTree = force => {
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/T', '/F', '/PID', String(cur.pid)], { stdio: 'ignore' }); } catch {} }
    else { try { process.kill(-cur.pgid, force ? 'SIGKILL' : 'SIGTERM'); } catch {} }
  };
  killTree(false);
  for (let i = 0; i < 30; i++) { await sleep(100); if (ENDED.has(inspect(id).state)) return out(inspect(id)); }
  killTree(true);
  for (let i = 0; i < 30; i++) { await sleep(100); if (ENDED.has(inspect(id).state)) break; }
  return out(inspect(id));
}

// 사건 구독: after 다음 순번부터 보내고 끝날 때까지 이어 붙는다. 10초마다 heartbeat(로컬은 30초 무소식이면 끊김으로 본다).
async function events(req) {
  const { id, after = 0 } = req;
  if (!ID.test(String(id)) || !Number.isSafeInteger(after) || after < 0) return fail('usage', '잘못된 구독 요청입니다.');
  if (inspect(id).state === 'absent') return fail('unknown-target', '그런 실행이 없습니다.');
  const file = path.join(runDir(id), 'events.jsonl');
  let offset = 0, pending = '', last = Date.now();
  const heartbeatMs = Number(process.env.HERMIT_REMOTE_HEARTBEAT_MS) || 10000;
  for (;;) {
    let size = 0;
    try { size = fs.statSync(file).size; } catch {}
    if (size > offset) {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      fs.closeSync(fd);
      offset = size;
      pending += buf.toString('utf8');
      let at;
      while ((at = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 1);
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.seq > after) { out(event); last = Date.now(); }
        if (event.type === 'exit') return out({ type: 'end', state: event.state, seq: event.seq });
      }
    }
    const s = inspect(id);
    if (s.state === 'lost') return out({ type: 'end', state: 'lost', seq: s.seq });
    if (Date.now() - last >= heartbeatMs) { out({ type: 'heartbeat', at: Date.now() }); last = Date.now(); }
    await sleep(200);
  }
}

// H6 결과 회수: 격리 작업트리의 변경을 기준 커밋 대비 패치로(새 파일 포함). 원래 체크아웃은 건드리지 않는다.
function diff(req) {
  const s = inspect(req.id);
  if (s.state === 'absent') return fail('unknown-target', '그런 실행이 없습니다.');
  if (!s.tree) return fail('unsupported', '작업트리 격리 없이 시작한 실행은 결과 패치를 만들 수 없습니다.');
  git(['add', '-A'], s.tree);
  const patch = execFileSync('git', ['diff', '--cached', '--binary', s.baseSha], { cwd: s.tree, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (patch.length > 5 * 1024 * 1024) return fail('too-large', '결과 패치가 5MB를 넘습니다.');
  const files = git(['diff', '--cached', '--name-status', s.baseSha], s.tree).split('\n').filter(Boolean);
  return out({ ok: true, id: s.id, baseSha: s.baseSha, state: s.state, patch, files });
}

function cleanup(req) {
  const s = inspect(req.id);
  if (s.state === 'absent') return out({ ok: true, id: req.id, removed: false });
  if (!ENDED.has(s.state)) return fail('busy', '끝나지 않은 실행은 지울 수 없습니다.');
  if (s.tree) { try { git(['worktree', 'remove', '--force', s.tree], expand(s.workspace)); } catch { fs.rmSync(s.tree, { recursive: true, force: true }); } }
  fs.rmSync(runDir(req.id), { recursive: true, force: true });
  return out({ ok: true, id: req.id, removed: true });
}

async function main() {
  const op = process.argv[2];
  if (op === 'supervise') return supervise(process.argv[3]);
  const req = await readInput();
  if (req === null) return fail('usage', '표준 입력 첫 줄이 JSON이 아닙니다.');
  if (op === 'version') return out({ ok: true, version: VERSION, sha256: crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'), node: process.version, platform: process.platform, now: Date.now() });
  if (op === 'workspace') return out({ ok: true, ...workspaceInfo(req.workspace, req.baseSha) });
  if (op === 'start') return start(req);
  if (op === 'inspect') return ID.test(String(req.id)) ? out(inspect(req.id)) : fail('usage', '실행 ID가 올바르지 않습니다.');
  if (op === 'cancel') return cancel(req);
  if (op === 'events') return events(req);
  if (op === 'diff') return ID.test(String(req.id)) ? diff(req) : fail('usage', '실행 ID가 올바르지 않습니다.');
  if (op === 'cleanup') return ID.test(String(req.id)) ? cleanup(req) : fail('usage', '실행 ID가 올바르지 않습니다.');
  return fail('usage', '알 수 없는 동작: ' + op);
}

if (require.main === module) main().catch(error => fail('failed', String(error && error.message || error)));
module.exports = { VERSION };
