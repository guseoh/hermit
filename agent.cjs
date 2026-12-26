const { killProcessTree } = require('./process-tree.cjs');
const agents = require('./agents.js');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createInterface } = require('node:readline');
const path = require('node:path');
const fs = require('node:fs/promises');
const exec = promisify(execFile);
const { script } = require('./paths.cjs');
const { nativeCodex } = require('./main/cli-executable.cjs');

// 제한 시간을 넘기면 셸이 띄운 자식까지 끝낸다. 셸만 끝내면 남은 자식이 작업 폴더를 잡고 있다.
function runShell(shell, args, { cwd, timeout }) {
  return new Promise((resolve, reject) => {
    let late = false;
    const child = execFile(shell, args, { cwd, windowsHide: true }, (error, stdout) => {
      clearTimeout(timer);
      if (late) return; // 자식까지 끝난 것을 보고 아래에서 알린다
      if (error) reject(error); else resolve(stdout);
    });
    const timer = setTimeout(async () => {
      late = true;
      await killProcessTree(child);
      reject(Object.assign(new Error('에이전트 확인이 제한 시간을 넘겼습니다.'), { killed: true }));
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, timeout);
  });
}

// 전체 경로로 지정한 실행 파일이 없는 것이 확실한가. 읽지 못한 것은 없는 것으로 보지 않는다.
async function isGone(executable) {
  if (!executable || !path.isAbsolute(executable) || !/\.(exe|com|cmd|bat|ps1)$/i.test(executable)) return false;
  try { await fs.stat(executable); return false; } catch (error) { return error.code === 'ENOENT' || error.code === 'ENOTDIR'; }
}

async function runProbe(shell, tool, cwd, executable, withProfile, timeout) {
  const args = ['-NoLogo', '-NonInteractive', ...(withProfile ? [] : ['-NoProfile']), '-ExecutionPolicy', 'Bypass',
    '-File', script('agent-probe.ps1'), '-Tool', tool];
  if (executable) args.push('-Executable', executable);
  const stdout = await runShell(shell, args, { cwd, timeout });
  const line = stdout.split(/\r?\n/).findLast(value => value.startsWith('WORKBENCH_AGENT:'));
  return line ? JSON.parse(line.slice('WORKBENCH_AGENT:'.length)) : null;
}

// 에이전트 CLI 확인 결과를 디스크에 저장해 두고, 실행 파일(크기·수정 시각)이 그대로면 다시 확인하지 않는다.
// 확인은 프로필 없이(-NoProfile) 먼저 하고, 찾지 못했을 때만 프로필을 읽어 다시 한다
// (프로필이 PATH를 바꾸는 경우를 위해). 전체 경로로 지정한 파일이 없으면 셸 없이 바로 없다고 한다. 같은 확인이 겹치면 하나만 실행한다.
let probeCacheFile = null;
let probeCache = null;
const probesRunning = new Map();

function useProbeCache(file) {
  probeCacheFile = file;
  probeCache = null;
}

async function loadProbeCache() {
  if (probeCache) return probeCache;
  try { probeCache = JSON.parse(await fs.readFile(probeCacheFile, 'utf8')); } catch { probeCache = {}; }
  if (!probeCache || typeof probeCache !== 'object' || Array.isArray(probeCache)) probeCache = {};
  return probeCache;
}

async function fileStamp(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() ? stat.size + ':' + Math.round(stat.mtimeMs) : null;
  } catch { return null; }
}

async function probe(shell, tool, cwd, executable, { refresh = false, timeouts = [15000, 20000] } = {}) {
  if (!agents.isAgent(tool)) throw new Error('Unknown agent.');
  const key = tool + '|' + (executable ? path.resolve(executable).toLowerCase() : '');
  if (probeCacheFile && !refresh) {
    const hit = (await loadProbeCache())[key];
    if (typeof hit?.file === 'string' && hit.stamp && hit.stamp === await fileStamp(hit.file)) {
      return { file: hit.file, version: hit.version };
    }
  }
  if (probesRunning.has(key)) return probesRunning.get(key);
  const running = (async () => {
    let result = null;
    if (!await isGone(executable)) {
      result = await runProbe(shell, tool, cwd, executable, false, timeouts[0]).catch(() => null);
      if (!result) result = await runProbe(shell, tool, cwd, executable, true, timeouts[1]);
    }
    if (result && probeCacheFile) {
      const entries = await loadProbeCache();
      entries[key] = { file: result.file, version: result.version, stamp: await fileStamp(result.file), at: new Date().toISOString() };
      await fs.writeFile(probeCacheFile, JSON.stringify(entries, null, 1)).catch(() => {});
    } else if (!result && probeCacheFile) {
      const entries = await loadProbeCache();
      if (entries[key]) {
        delete entries[key];
        await fs.writeFile(probeCacheFile, JSON.stringify(entries, null, 1)).catch(() => {});
      }
    }
    return result;
  })();
  probesRunning.set(key, running);
  try { return await running; } finally { probesRunning.delete(key); }
}

// npm 설치본은 codex.js 대신 안에 든 codex.exe를 바로(숨겨서) 띄운다. codex.js는 windowsHide 없이 다시 띄우고 Node를 하나 더 남긴다.
async function serverCommand(shell, file) {
  if (/\.exe$/i.test(file)) return [file, ['app-server', '--stdio']];
  const native = nativeCodex(file);
  if (native) {
    return [native.binary, ['app-server', '--stdio'], native.env];
  }
  const npmEntry = path.join(path.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (await fs.stat(npmEntry).then(stat => stat.isFile(), () => false)) {
    return [process.execPath, [npmEntry, 'app-server', '--stdio']];
  }
  return [shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script('codex-server.ps1'), '-Executable', file]];
}

// codex를 한 번 실행할 명령. .exe는 그대로, npm 설치본은 Electron의 node로 codex.js를 직접 실행한다.
async function codexCommand(file) {
  if (/\.exe$/i.test(file)) return [file, []];
  const npmEntry = path.join(path.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (await fs.stat(npmEntry).then(stat => stat.isFile(), () => false)) return [process.execPath, [npmEntry]];
  throw new Error('이 방식으로 설치한 Codex는 AI 커밋 메시지에 쓸 수 없습니다. npm 또는 .exe 설치본을 사용하세요.');
}

async function claudeAuthStatus(file, cwd) {
  let stdout;
  try {
    ({ stdout } = await exec(file, ['auth', 'status', '--json'], { cwd, windowsHide: true, timeout: 10000 }));
  } catch (error) {
    stdout = error.stdout;
    if (!stdout) throw new Error('Claude Code 로그인 상태를 확인하지 못했습니다.');
  }
  try {
    const { loggedIn } = JSON.parse(stdout);
    return typeof loggedIn === 'boolean' ? loggedIn : null;
  } catch {
    return null;
  }
}

class CodexSession {
  constructor(command, args, cwd, emit, extraEnv = {}) {
    this.emit = emit;
    this.serial = 0;
    this.pending = new Map();
    this.approvals = new Map();
    this.child = spawn(command, args, {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...extraEnv, ...(command === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
    });
    this.child.stderr.on('data', chunk => { this.diagnostic = ((this.diagnostic ?? '') + chunk).slice(-1500); });
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', code => this.fail(new Error(this.diagnostic?.trim() || 'Codex App Server exited (' + code + ').')));
    createInterface({ input: this.child.stdout }).on('line', line => {
      try { this.receive(JSON.parse(line)); } catch { /* Startup may print non-protocol lines. */ }
    });
  }

  write(value) {
    if (this.closed) throw new Error('Codex session disconnected.');
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  request(method, params) {
    if (this.closed) return Promise.reject(new Error('Codex session disconnected.'));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + ' timed out. Reopen the task before retrying.'));
      }, 25000);
      this.pending.set(id, { resolve, reject, timeout });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timeout); this.pending.delete(id); reject(error); }
    });
  }

  receive(message) {
    const { id, method, params, error, result } = message;
    if (method && id !== undefined) {
      if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) {
        this.approvals.set(id, params?.threadId);
        this.emit({ method: 'approval', params: { id, method, ...params } });
      } else {
        this.write({ id, error: { code: -32601, message: 'This request is unavailable in Workbench.' } });
        this.emit({ method: 'notice', params: { message: '지원하지 않는 에이전트 요청: ' + method } });
      }
    } else if (method) {
      if (method === 'turn/started') this.turnId = params.turn.id;
      if (method === 'turn/completed') {
        this.completedTurn = params.turn.id;
        if (this.turnId === params.turn.id) this.turnId = null;
        for (const [approvalId, threadId] of this.approvals) {
          if (threadId === params.threadId) this.approvals.delete(approvalId);
        }
      }
      this.emit({ method, params });
    } else {
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      clearTimeout(request.timeout);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  }

  // decision: true·'accept'(이번만), 'session'(이 세션 동안 같은 요청 허용), 그 밖은 거절.
  resolve(id, decision) {
    if (!this.approvals.has(id)) throw new Error('Approval is no longer pending.');
    const value = decision === 'session' ? 'acceptForSession' : decision === true || decision === 'accept' ? 'accept' : 'decline';
    this.write({ id, result: { decision: value } });
    this.approvals.delete(id);
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    this.pending.clear();
    this.approvals.clear();
    this.emit({ method: 'disconnected', params: { message: error.message } });
  }

  // npm 설치본은 node가 codex.exe를 다시 띄운다. Windows에서는 이 세션의 프로세스 트리만 끝내야
  // 남은 codex.exe가 작업 폴더(worktree)를 잡고 있지 않는다.
  close() {
    this.fail(new Error('Session closed.'));
    const child = this.child;
    child.stdin.end();
    return killProcessTree(child);
  }
}

module.exports = { probe, useProbeCache, serverCommand, codexCommand, claudeAuthStatus, CodexSession };
