// 시험용 실행 서비스(가짜 PTY). 6단계 local-api·CLI 시험이 같이 쓴다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../../main/service/server.cjs');

function fakePty() {
  const made = [];
  const factory = (file, args, opts) => {
    const p = {
      pid: 41000 + made.length, file, args, opts, writes: [], dataCbs: [], exitCbs: [], size: [opts.cols, opts.rows],
      onData(cb) { this.dataCbs.push(cb); }, onExit(cb) { this.exitCbs.push(cb); }, write(t) { this.writes.push(t); },
      resize(c, r) { this.size = [c, r]; }, pause() {}, resume() {},
      kill() { setImmediate(() => this.exitCbs.forEach(cb => cb({ exitCode: 0 }))); },
      emit(t) { this.dataCbs.forEach(cb => cb(t)); }, exit(code = 0) { this.exitCbs.forEach(cb => cb({ exitCode: code })); }
    };
    made.push(p);
    return p;
  };
  return { factory, made };
}
const wait = (cond, ms = 3000) => new Promise((resolve, reject) => {
  const start = Date.now();
  const tick = async () => { const v = await cond(); if (v) return resolve(v); if (Date.now() - start > ms) return reject(new Error('timeout')); setTimeout(tick, 10); };
  tick();
});
async function bootService({ root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-api-')), appVersion = require('../../package.json').version, options = {} } = {}) {
  const pty = fakePty();
  const service = createService({ root, appVersion, ptyFactory: pty.factory, checkpointDelay: 5, ...options });
  await service.start();
  return { root, pty, service, stop: () => { service.stop('test'); setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 200); } };
}
module.exports = { fakePty, wait, bootService };
