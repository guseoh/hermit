// 줄 단위 JSON-RPC로 말하는 자식 프로세스 하나. 메시지의 뜻은 모른다.
const { spawn } = require('node:child_process');
const { killProcessTree } = require('../../process-tree.cjs');

const coded = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/**
 * onMessage: 상대가 먼저 보낸 요청과 알림. onClose: 프로세스가 끝났을 때 한 번(우리가 끝냈어도 온다).
 * @param {{ file: string, args: string[], env: NodeJS.ProcessEnv, cwd: string, onMessage: (message: any) => void, onClose: (error: Error) => void, graceMs?: number }} spec
 */
function connect({ file, args, env, cwd, onMessage, onClose, graceMs = 4000 }) {
  const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let serial = 0, closed = null, stderr = '', buffer = '', scanned = 0;
  /** @type {() => void} */
  let left = () => {};
  const exited = new Promise(resolve => { left = () => resolve(undefined); });

  function fail(error) {
    if (closed) return;
    closed = error;
    left();
    for (const request of waiting.values()) { clearTimeout(request.timer); request.reject(error); }
    waiting.clear();
    onClose(error);
  }
  const ending = code => coded(stderr.trim().split('\n').at(-1)?.trim().slice(0, 300) || `연결이 끊겼습니다(끝 번호 ${code}).`, 'LOST');
  function write(message, onLost) {
    if (closed) throw closed;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n', error => { if (error) onLost?.(); });
  }
  function receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; } // 시작할 때 규격 밖의 줄을 찍는 CLI가 있다
    if (message.method !== undefined) return onMessage(message);
    const request = waiting.get(message.id);
    if (!request) return;
    waiting.delete(message.id);
    clearTimeout(request.timer);
    request.onReply?.(message);
    if (message.error) request.reject(coded(String(message.error.message ?? ''), 'RPC', { rpc: message.error }));
    else request.resolve(message.result);
  }

  child.stdin.on('error', () => {}); // 끝난 프로세스에 쓴 것. 끝은 close가 알린다.
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  // readline은 U+2028에서도 줄을 나눠 메시지를 자른다. 개행만 본다.
  child.stdout.setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    for (let at; (at = buffer.indexOf('\n', scanned)) >= 0;) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      scanned = 0;
      if (line) receive(line);
    }
    scanned = buffer.length;
  });
  child.once('error', error => fail(coded('실행하지 못했습니다: ' + error.message, 'START')));
  child.once('close', code => fail(ending(code)));
  // 손자가 출력을 붙잡고 있으면 close가 오지 않는다. 남은 출력을 읽을 짬만 준다.
  child.once('exit', code => { setTimeout(() => fail(ending(code)), 500).unref(); });

  const wait = ms => { let timer; return Promise.race([exited, new Promise(resolve => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer)); };
  return {
    /** onSend·onReply는 메시지를 본 그 자리에서 불린다. timeoutMs가 0이면 끝없이 기다린다. */
    call(method, params, { timeoutMs = 30000, onSend = undefined, onReply = undefined } = {}) {
      const id = ++serial, message = { id, method, params };
      return new Promise((resolve, reject) => {
        write(message);
        const timer = timeoutMs ? setTimeout(() => { waiting.delete(id); reject(coded(method + ' 답이 오지 않습니다.', 'TIMEOUT')); }, timeoutMs) : undefined;
        waiting.set(id, { resolve, reject, timer, onReply });
        onSend?.(message);
      });
    },
    notify: (method, params) => write({ method, params }),
    /** onLost: 프로세스가 이미 죽어 전하지 못했을 때. 끝났다는 소식(onClose)보다 먼저 온다. */
    respond: (id, result, onLost = undefined) => write({ id, result }, onLost),
    refuse: (id, code, message) => write({ id, error: { code, message } }),
    /** 입력을 닫아 스스로 끝나게 하고, 끝나지 않으면 자식까지 끝낸다. */
    async stop() {
      if (closed) return;
      child.stdin.end();
      await wait(graceMs);
      if (closed) return;
      await killProcessTree(child);
      await wait(5000);
    }
  };
}

module.exports = { connect, coded };
