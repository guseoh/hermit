// T22 실행 서비스 클라이언트: 서비스를 찾고(없으면 띄우고), v2 지속 연결로 요청·사건을 주고받는다.
// GUI(main.cjs의 service-host)와 CLI가 함께 쓴다. Electron에 기대지 않는다.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const protocol = require('./protocol.cjs');
const { paths } = require('./server.cjs');
const MAX_LINE = 64 * 1024 * 1024; // 긴 대화는 지금 상태 하나가 수 MB다

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// 살아 있는 서비스의 연결 정보. 소유자 파일과 세대(epoch)가 맞아야 한다(이전 세대 정보로 붙지 않게).
function locate(root) {
  const files = paths(root);
  const info = readJson(files.connection);
  const owner = readJson(files.owner);
  if (!info || info.version !== 1 || !alive(info.pid) || owner?.epoch !== info.epoch || !/^hermit-svc-[a-f0-9-]{36}$/.test(info.pipe ?? '')) return null;
  return info;
}

// 서비스 실행: Hermit.exe(개발 실행이면 electron.exe)를 Node로(ELECTRON_RUN_AS_NODE) 분리 실행한다. 이미 있으면 그대로.
async function ensure({ root = '', appDir = undefined, execPath = process.execPath, appVersion = '0.0.0', env = process.env, timeoutMs = 10000, spawnImpl = spawn, entry = undefined } = {}) {
  const found = locate(root);
  if (found) return { info: found, started: false };
  fs.mkdirSync(paths(root).folder, { recursive: true, mode: 0o700 });
  const script = entry ?? path.join(__dirname, 'entry.cjs');
  const child = spawnImpl(execPath, [script, root, appDir ?? path.join(__dirname, '..', '..'), appVersion], {
    detached: true, windowsHide: true, stdio: 'ignore', env: { ...env, ELECTRON_RUN_AS_NODE: '1' }
  });
  let failure = null;
  child.once?.('error', e => { failure = e; });
  child.unref?.();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    const info = locate(root);
    if (info) return { info, started: true };
    await delay(40);
  }
  throw Object.assign(new Error('실행 서비스를 시작하지 못했습니다.'), { code: 'service-starting' });
}

// 연결. onEvent(ev, data, message)로 사건을 받는다. request(op, data, {scope, expect, id})는 결과를 돌려주거나 code가 붙은 Error를 던진다.
// origin: 'cli'|'mcp'(감사 기록의 누가), scoped: 범위 토큰 비밀값(H2, 있으면 서비스가 권한을 좁힌다).
function connect(info, { kind = 'cli', version = '0.0.0', origin = null, scoped = null, onEvent = () => {}, onClose = () => {}, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect('\\\\.\\pipe\\' + info.pipe);
    const pending = new Map();
    let closed = false, ready = false;
    socket.setEncoding('utf8');
    socket.setNoDelay?.(true);
    const write = message => { if (!closed) socket.write(JSON.stringify(message) + '\n'); };
    function request(op, data = {}, { scope = undefined, expect = undefined, id = protocol.newId(), timeout = timeoutMs } = {}) {
      if (closed) return Promise.reject(Object.assign(new Error('연결이 끊겼습니다.'), { code: 'disconnected' }));
      return new Promise((done, fail) => {
        const timer = timeout ? setTimeout(() => { pending.delete(id); fail(Object.assign(new Error('응답 시간 초과'), { code: 'timeout', id })); }, timeout) : null;
        pending.set(id, { done, fail, timer });
        write({ v: 2, id, op, data, ...(scope ? { scope } : {}), ...(expect ? { expect } : {}) });
      });
    }
    // 응답이 필요 없는 알림(ack 등).
    const notify = (op, data = {}) => write({ v: 2, id: protocol.newId(), op, data });
    const read = protocol.lineReader(message => {
      if (!message) return;
      if (message.ev) { onEvent(message.ev, message.data, message); return; }
      const waiter = pending.get(message.re);
      if (!waiter) return;
      pending.delete(message.re);
      clearTimeout(waiter.timer);
      if (message.ok) waiter.done(message.result);
      else waiter.fail(Object.assign(new Error(message.error?.message ?? '요청 실패'), { code: message.error?.code ?? 'failed', original: message.error?.original, retryable: !!message.error?.retryable, versions: message.versions }));
    }, { maxLine: MAX_LINE, onOverflow: () => socket.destroy() });
    socket.on('data', read);
    const close = () => {
      if (closed) return;
      closed = true;
      for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.fail(Object.assign(new Error('연결이 끊겼습니다.'), { code: 'disconnected' })); }
      pending.clear();
      if (ready) onClose(); else reject(Object.assign(new Error('실행 서비스에 연결하지 못했습니다.'), { code: 'offline' }));
    };
    socket.on('close', close);
    socket.on('error', close);
    socket.on('connect', () => {
      const id = protocol.newId();
      const timer = setTimeout(() => { socket.destroy(); }, timeoutMs);
      pending.set(id, {
        timer,
        done: hello => {
          ready = true;
          resolve({ hello, request, notify, close: () => socket.end(), destroy: () => socket.destroy(), get closed() { return closed; } });
        },
        fail: e => { ready = false; reject(e); socket.destroy(); }
      });
      write({ v: 2, id, op: 'hello', auth: { token: info.token }, data: { versions: protocol.PROTOCOLS, client: { kind, version, ...(origin ? { origin } : {}) }, ...(scoped ? { scoped } : {}) } });
    });
  });
}

module.exports = { locate, ensure, connect };
