// T22 GUI 쪽 서비스 어댑터(main.cjs가 쓴다). 터미널 시작·입력·크기·닫기·출력을 실행 서비스로 보내고 받는다.
//  - 붙은 터미널마다 받은 출력의 끝 오프셋을 기억한다. 연결이 끊기면 다시 붙어 그 뒤부터 이어 받는다.
//  - 서비스 세대(epoch)가 바뀌었으면(서비스 장애·재시작) 붙어 있던 터미널은 끝난 것으로 알린다(자동 재실행 없음).
//  - 버퍼에서 잘린 구간(gap)은 터미널에 '출력 누락' 줄로 보인다(G4 출력 누락 구간 표시).
//  - 서비스 버전이 창과 다르면: 실행이 없으면 옛 서비스를 끝내고 새로 띄우고, 있으면 그대로 붙어 알린다.
const path = require('node:path');
const client = require('./client.cjs');
const protocol = require('./protocol.cjs');

function gapLine({ from, to, reason }) {
  const size = Math.max(0, to - from);
  const amount = size >= 1024 * 1024 ? (size / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
  const why = reason === 'slow-observer' ? '표시가 밀림' : '보관 상한 초과';
  return '\r\n\x1b[2m— 출력 ' + amount + ' 누락 (' + why + ') —\x1b[0m\r\n';
}

function createServiceHost({
  root, appDir, execPath, appVersion = '0.0.0', env = process.env, entry,
  ensureImpl = client.ensure, connectImpl = client.connect, locateImpl = client.locate,
  onOutput = () => {}, onExit = () => {}, onHook = () => {}, onHookRefused = () => {}, onProgram = () => {}, onWarning = () => {}, onState = () => {}, onGuiRequest = () => {}, onChat = () => {}, onSpawn = () => {}, onLink = () => {}, onLinkLost = () => {},
  log = () => {}, retryMs = [300, 600, 1200, 2500, 5000], heartbeatMs = 5000, heartbeatTimeoutMs = 15000
}) {
  let conn = null, epoch = null, stopped = false, connecting = null, state = 'offline', mismatch = null;
  const attached = new Map();   // id → { cwd, generation, offset }
  // 채팅: 마지막으로 받은 순번(연결만 끊겼다 다시 붙으면 그 뒤부터). 재생 중인 채팅은 새 사건을 잠시 모았다가 재생 뒤에 흘린다.
  let chatSeq = null;
  const replaying = new Map();  // chatId → [{seq, payload}]

  function setState(next, extra = {}) { state = next; onState({ state, mismatch, ...extra }); }
  const scope = id => ({ project: attached.get(id)?.cwd });

  function onEvent(ev, data, message) {
    if (stopped) return;
    if (ev === 'output') {
      const item = attached.get(data.id);
      if (!item) return;
      let text = data.text;
      if (data.to <= item.offset) return;                     // 이미 받은 재생분
      if (data.from < item.offset) text = text.slice(item.offset - data.from);
      else if (data.from > item.offset) onOutput(data.id, gapLine({ from: item.offset, to: data.from, reason: 'trimmed' }));
      item.offset = data.to;
      onOutput(data.id, text);
    } else if (ev === 'gap') {
      const item = attached.get(data.id);
      if (!item || data.to <= item.offset) return;
      onOutput(data.id, gapLine({ ...data, from: item.offset }));
      item.offset = Math.max(item.offset, data.to);
    } else if (ev === 'exit') {
      if (!attached.has(data.id)) return;
      attached.delete(data.id);
      onExit(data.id, { exitCode: data.exitCode, state: data.state });
      if (mismatch) setTimeout(maybeUpgrade, 200);
    } else if (ev === 'chat') {
      const seq = message?.seq ?? null;
      if (Number.isSafeInteger(seq)) chatSeq = Math.max(chatSeq ?? 0, seq);
      const held = replaying.get(data?.chatId);
      if (held) held.push({ seq, payload: data });
      else onChat(data);
    } else if (ev === 'link') onLink(data);
    else if (ev === 'spawn') {
      // T24: 창이 아닌 곳(CLI·MCP)이 연 터미널. 창이 연 것은 meta.initiator가 없다(응답보다 사건이 먼저 와도 구분된다).
      if (!attached.has(data.id) && data.meta?.initiator && data.meta.initiator !== 'gui') onSpawn(data);
    } else if (ev === 'hook') onHook(data);
    else if (ev === 'hook-refused') { if (attached.has(data.pane)) onHookRefused(data); }
    else if (ev === 'program') { if (attached.has(data.id)) onProgram(data); }
    else if (ev === 'warning') onWarning(data);
    else if (ev === 'gui-request') onGuiRequest(data);
  }

  async function open() {
    const { info } = await ensureImpl({ root, appDir, execPath, appVersion, env, entry });
    let next;
    next = await connectImpl(info, { kind: 'gui', version: appVersion,
      // A late event from the disconnected transport cannot finish its replacement.
      onEvent: (...args) => { if (next && conn === next) onEvent(...args); },
      onClose: () => { if (next && conn === next) { conn = null; reconnect(); } } });
    return next;
  }

  async function connect() {
    let next = await open();
    // 버전이 다르고 실행이 없으면 옛 서비스를 끝내고 새 버전으로 띄운다.
    if (next.hello.serviceVersion !== appVersion) {
      const live = await next.request('live').catch(() => ({ executions: [] }));
      if (!live.executions.length) {
        await next.request('shutdown', { mode: 'if-idle' }).catch(() => {});
        next.destroy();
        for (let i = 0; i < 100 && locateImpl(root); i++) await new Promise(r => setTimeout(r, 50));
        next = await open();
      }
    }
    mismatch = next.hello.serviceVersion !== appVersion ? next.hello.serviceVersion : null;
    const previous = epoch;
    epoch = next.hello.epoch;
    conn = next;
    // 같은 서비스에 다시 붙으면 끊긴 동안의 채팅 사건을 받는다. 처음 붙거나 서비스가 바뀌었으면 지금부터(재생은 chatReplay로).
    const sameService = previous && previous === epoch;
    if (previous && !sameService) onLinkLost(); // 새 서비스의 대화를 받기 전에 옛 것을 닫는다
    const subscribed = await next.request('subscribe', { executions: true, chat: true, links: true, ...(sameService && chatSeq != null ? { after: { chatSeq } } : {}) });
    if (!sameService) chatSeq = subscribed.chatSeq ?? 0;
    if (previous && previous !== epoch) {
      // 서비스가 바뀌었다: 붙어 있던 터미널은 이전 서비스와 함께 끝났다.
      for (const [id] of [...attached]) { attached.delete(id); onExit(id, { exitCode: null, state: 'failed', reason: 'service-lost' }); }
    } else {
      for (const [id, item] of attached) {
        await next.request('subscribe', { output: [id], after: { offsets: { [id]: item.offset } } }).catch(e => log('resubscribe ' + e.message));
        await next.request('claim', { id, takeover: true }, { scope: { project: item.cwd } }).catch(e => log('reclaim ' + (e.code ?? e.message)));
      }
      // 끊긴 동안 바뀐 상태 신호는 다시 오지 않으므로 마지막 것을 읽는다.
      const live = attached.size ? await next.request('live').catch(() => null) : null;
      for (const item of live?.executions ?? []) if (item.program && attached.has(item.id)) onProgram({ id: item.id, ...item.program });
    }
    setState('connected', { epoch, hello: next.hello });
    return next.hello;
  }

  function reconnect() {
    if (stopped || connecting || state === 'incompatible') return connecting;
    setState('reconnecting');
    connecting = (async () => {
      for (let attempt = 0; !stopped; attempt++) {
        try { const hello = await connect(); connecting = null; return hello; }
        catch (e) {
          log('reconnect ' + (e.code ?? e.message));
          // 공통 프로토콜이 없는 서비스(다른 버전): 다시 붙지 않는다. 창은 새 터미널을 직접 띄운다(usable()=false).
          if (e.code === 'unsupported-version') { setState('incompatible', { versions: e.versions ?? null }); break; }
          await new Promise(r => setTimeout(r, retryMs[Math.min(attempt, retryMs.length - 1)]));
        }
      }
      connecting = null;
      return null;
    })();
    return connecting;
  }

  // 옛 버전 서비스에 붙어 있다가 실행이 모두 끝나면 새 버전으로 바꾼다(설계 §4.10).
  // 하트비트(설계 §5.2): 살아 있지만 답이 없는 서비스도 장애로 본다. 답이 없으면 연결을 끊어 다시 붙는다.
  const heartbeat = setInterval(() => {
    const current = conn;
    if (!current || current.closed || stopped) return;
    current.request('ping', {}, { timeout: heartbeatTimeoutMs }).catch(e => {
      if (e.code === 'timeout' && conn === current) { log('heartbeat timeout'); current.destroy(); }
    });
  }, heartbeatMs);
  heartbeat.unref?.();
  let upgrading = false;
  async function maybeUpgrade() {
    if (!mismatch || upgrading || stopped || !conn || attached.size) return false;
    upgrading = true;
    try {
      const live = await conn.request('live');
      if (live.executions.length || live.chats || live.jobs) return false;
      await conn.request('shutdown', { mode: 'if-idle' });
      return true;
    } catch (e) { log('upgrade ' + (e.code ?? e.message)); return false; }
    finally { upgrading = false; }
  }

  async function ready() {
    if (conn && !conn.closed) return conn;
    if (state === 'incompatible') throw Object.assign(new Error('실행 서비스 버전이 맞지 않습니다.'), { code: 'unsupported-version' });
    if (connecting) await connecting;
    else await (stopped ? Promise.reject(Object.assign(new Error('서비스 연결을 닫았습니다.'), { code: 'offline' })) : reconnect());
    if (!conn) throw Object.assign(new Error('실행 서비스에 연결하지 못했습니다.'), { code: 'offline' });
    return conn;
  }

  return {
    get state() { return state; },
    get epoch() { return epoch; },
    get mismatch() { return mismatch; },
    has: id => attached.has(id),
    async start() {
      stopped = false;
      if (conn) return conn.hello;
      connecting = connect().catch(e => { if (e.code === 'unsupported-version') setState('incompatible', { versions: e.versions ?? null }); throw e; }).finally(() => { connecting = null; });
      return connecting;
    },
    // 새 터미널을 서비스에 맡겨도 되는지(버전이 맞지 않으면 창이 직접 띄운다).
    usable: () => !stopped && state !== 'incompatible',
    // 살아 있는 실행 요약(트레이 종료 확인·업데이트 연기 판단).
    async summary() {
      const c = await ready();
      const live = await c.request('live');
      return { ptys: live.executions.length, chats: live.chats ?? 0, jobs: !!live.jobs, executions: live.executions };
    },
    maybeUpgrade,
    // 서비스가 띄울 터미널에 붙일 Claude 훅 설정 파일. 포트와 토큰이 창의 것과 달라 창의 파일을 주면 403이 된다.
    // 서비스가 훅을 열지 못했으면 null. 알려 주지 않는 옛 서비스는 늘 이 자리에 쓴다.
    async hookSettings() {
      const { hookSettings } = (await ready()).hello;
      return hookSettings === undefined ? path.join(root, 'service', 'agent-hooks', 'claude-hooks.json') : hookSettings;
    },
    async spawn({ id, file, args, cwd, cols, rows, env: spawnEnv, meta }) {
      const c = await ready();
      attached.set(id, { cwd, generation: null, offset: 0 });
      try {
        const described = await c.request('pty-spawn', { id, file, args, cwd, cols, rows, env: spawnEnv, meta }, { scope: { project: cwd } });
        attached.get(id).generation = described.generation;
        await c.request('subscribe', { output: [id], after: { offsets: { [id]: 0 } } });
        return described;
      } catch (e) { attached.delete(id); throw e; }
    },
    // 앱을 다시 켰을 때: 서비스에 살아 있는 터미널에 다시 붙는다(처음부터 재생).
    async attach(id) {
      const c = await ready();
      const live = (await c.request('live')).executions.find(e => e.id === id);
      if (!live) throw Object.assign(new Error('실행 중인 터미널이 아닙니다.'), { code: 'unknown-target' });
      if (attached.has(id)) throw Object.assign(new Error('이미 붙은 터미널입니다.'), { code: 'duplicate' });
      attached.set(id, { cwd: live.cwd, generation: live.generation, offset: 0 });
      await c.request('subscribe', { output: [id], after: { offsets: { [id]: 0 } } });
      // 누가 입력 소유권을 들고 있으면(끊기는 중인 옛 창 연결) 넘겨받아 첫 입력이 busy로 막히지 않게 한다.
      // 비어 있으면 잡지 않는다: CLI가 연 터미널을 창이 보기만 하는 동안 CLI 입력이 막히지 않고, 사람이 치면 그때 잡는다.
      if (live.owner) await c.request('claim', { id, takeover: true, ttl: 3000 }, { scope: { project: live.cwd } }).catch(e => log('claim ' + (e.code ?? e.message)));
      return live;
    },
    async live() { const c = await ready(); return (await c.request('live')).executions.filter(e => !attached.has(e.id)); },
    async liveAll() { const c = await ready(); return (await c.request('live')).executions; },
    input(id, text) { if (!attached.has(id)) return; ready().then(c => c.request('pty-input', { id, text }, { scope: scope(id) })).catch(e => log('input ' + (e.code ?? e.message))); },
    resize(id, cols, rows) { if (!attached.has(id)) return Promise.resolve(); return ready().then(c => c.request('pty-resize', { id, cols, rows }, { scope: scope(id) })).catch(e => log('resize ' + (e.code ?? e.message))); },
    close(id) { if (!attached.has(id)) return Promise.resolve(); return ready().then(c => c.request('pty-close', { id }, { scope: scope(id) })).catch(e => log('close ' + (e.code ?? e.message))); },
    ack(id, count) { if (conn && attached.has(id)) conn.notify('ack', { id, count }); },
    async recovered(clear = false) { const c = await ready(); return (await c.request('recovered', { clear })).recovered; },
    async shutdown(mode) { const c = await ready(); return c.request('shutdown', { mode }); },
    async chatSend(req) { const c = await ready(); return c.request('chat-send', { req }, { scope: { project: req?.cwd || 'none' } }); },
    async chatAbort(chatId) { const c = await ready(); return (await c.request('chat-abort', { chatId }, { scope: { project: 'none' } })).aborted; },
    async chatLive() { const c = await ready(); return (await c.request('chat-live')).chats; },
    // 다시 켠 창의 채팅 탭: 진행 중(또는 막 끝난) 턴의 사건을 처음부터 순서대로 흘린다. 그 사이 새로 온 사건은 재생 뒤에.
    async chatReplay(chatId) {
      const c = await ready();
      replaying.set(chatId, []);
      try {
        const result = await c.request('chat-replay', { chatId });
        if (!result.events.length) {
          // A live delta may have arrived while the empty snapshot was in flight.
          for (const item of replaying.get(chatId) ?? []) onChat(item.payload);
          return { active: !!result.active, events: 0, trimmed: !!result.trimmed };
        }
        // 맨 앞의 resume 표시를 받은 탭만 턴을 비우고 이어 받는다(그 전에 온 사건은 받을 턴이 없어 버려지고, 재생에 다시 들어 있다).
        onChat({ chatId, type: 'resume', trimmed: !!result.trimmed, active: !!result.active });
        for (const ev of result.events) { const { seq, ...payload } = ev; onChat(payload); }
        const last = result.events.at(-1)?.seq ?? result.seq;
        for (const item of replaying.get(chatId) ?? []) if (!(item.seq <= last)) onChat(item.payload);
        return { active: result.active, events: result.events.length, trimmed: !!result.trimmed };
      } finally { replaying.delete(chatId); }
    },
    // 대화 연결(main/links/route.cjs가 쓴다). 붙거나 켜는 데 오래 걸릴 수 있어 시간 제한은 연결 쪽에 맡긴다. 서비스가 멈추면 하트비트가 끊는다.
    /** 이 대화를 맡길 수 있나. spec은 route.cjs의 open이 받은 것이다. */
    async takesLinks(spec = {}) { const { features = [] } = (await ready()).hello; return protocol.linkFeatures(spec).every(name => features.includes(name)); },
    async link(name, args, project) {
      const c = await ready();
      return c.request('link-' + name, { args }, { scope: { project }, timeout: 0 }).catch(e => { throw Object.assign(e, { code: e.original ?? e.code }); });
    },
    liveCount: () => attached.size,
    stop() { stopped = true; clearInterval(heartbeat); conn?.close(); conn = null; setState('offline'); }
  };
}

module.exports = { createServiceHost, gapLine };
