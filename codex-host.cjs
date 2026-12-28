// Codex 사용량 한도 조회 전용 app-server 연결. 채팅을 없앤 뒤로 Codex는 터미널(TUI)에서만 돌고,
// 이 연결은 하단 상태바의 남은 한도(account/rateLimits/read)와 그 갱신 알림만 받는다.
// 필요할 때 서버를 띄우고, 쓰지 않으면 유휴 시간 뒤 내린다.
const { CodexSession } = require('./agent.cjs');

// 자동 조회 주기(5분) 사이에 조회 전용 서버를 놓는다. 연속 수동 조회는 같은 연결을 쓴다.
const idleShutdownMs = 10_000;

class CodexHost {
  // start(): Promise<[command, args, env]> — 서버 실행 명령, clientInfo: initialize에 보낼 정보,
  // broadcast(event): 한도 갱신(account/rateLimits/updated) 알림을 받을 곳
  constructor({ start, clientInfo, broadcast = () => {}, home, idleShutdownMs: shutdownMs = idleShutdownMs }) {
    this.start = start;
    this.clientInfo = clientInfo;
    this.broadcast = broadcast;
    this.home = home;
    this.idleShutdownMs = shutdownMs;
    this.session = null;
    this.starting = null;
    this.idleTimer = null;
    this.inFlight = 0;
  }

  get running() { return !!this.session && !this.session.closed; }

  async ensure() {
    if (this.running) return this.session;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const [command, args, env] = await this.start();
      const session = new CodexSession(command, args, this.home, event => this.dispatch(session, event), env);
      try {
        await session.request('initialize', { clientInfo: this.clientInfo });
        session.write({ method: 'initialized' });
      } catch (error) {
        await session.close();
        throw error;
      }
      this.session = session;
      return session;
    })();
    try { return await this.starting; } finally { this.starting = null; }
  }

  async request(method, params) {
    clearTimeout(this.idleTimer);
    this.inFlight++;
    try {
      const session = await this.ensure();
      return await session.request(method, params);
    } finally {
      this.inFlight--;
      if (!this.inFlight && this.running) this.scheduleIdle();
    }
  }

  scheduleIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.shutdown(), this.idleShutdownMs ?? idleShutdownMs);
  }

  dispatch(session, event) {
    if (session !== this.session) return;
    if (event.method === 'disconnected') { clearTimeout(this.idleTimer); this.session = null; return; }
    if (event.method === 'account/rateLimits/updated') this.broadcast(event);
  }

  async shutdown() {
    clearTimeout(this.idleTimer);
    const session = this.session;
    this.session = null;
    if (session) await session.close();
  }
}

module.exports = { CodexHost };
