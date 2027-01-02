// 대화와 CLI를 잇는다(명세 6절 B-2, B-3). 서버(어댑터 프로세스) 하나를 여러 대화가 나눠 쓴다.
//  - 보낼 때 띄우고, 할 일 없이 idleMs를 지나면 내린다. 다음에 쓸 때 같은 대화에 다시 붙는다.
//  - 서버가 죽으면 하던 요청의 결과는 모르는 것이다. 다시 보내지 않는다.
//  - 승인과 질문에 스스로 답하지 않는다. 한 요청에 답은 한 번만 가고, 연결이 끊긴 요청에는 보내지 않는다.
//  - 상태는 renderer/core의 규칙으로 접는다. 여기서 다시 판정하지 않는다. Electron API를 쓰지 않는다.
const os = require('node:os');
const { runtime } = require('../execution-runtime.cjs');
const { capabilitiesOf } = require('../provider-adapter.cjs');
const { connect, coded } = require('./rpc.cjs');
const { HELLO } = require('./hello.cjs');

const RESUME_MS = 60000; // CLI가 MCP 서버를 띄우느라 오래 걸릴 수 있다
const isRunning = conv => Boolean(conv.state.turn && !conv.state.turn.end);
const REFUSED = {
  missing: ['없는 요청입니다.', 'MISSING'], answered: ['이미 답한 요청입니다.', 'ANSWERED'], expired: ['만료된 요청입니다. 답을 보내지 않았습니다.', 'EXPIRED'],
  choice: ['고를 수 없는 답입니다.', 'CHOICE'], required: ['꼭 답해야 하는 칸이 비어 있습니다.', 'REQUIRED']
};
const ABOUT = new Set(['link', 'options', 'usage', 'title', 'background', 'unknown']); // 대화의 글이 아닌 것
const OPTION_NAMES = { mode: '권한', model: '모델', reasoning_effort: '추론 수준', thought_level: '추론 수준' };
const LEASE_END = { end: 'exited', rest: 'exited', cancelled: 'cancelled' };

function explain(error) {
  const rpc = error.rpc;
  if (!rpc) return error;
  if (rpc.code === -32002) return coded('CLI에서 이 대화를 찾지 못했습니다.', 'NO_SESSION');
  if (rpc.code === -32000) return coded('로그인이 필요합니다. 터미널에서 로그인한 뒤 다시 보내세요.', 'AUTH');
  // Codex는 대화 하나를 한 프로세스만 쓰게 한다. 밖에서 연 CLI일 수 있다.
  if (rpc.data?.reason === 'thread_active_writer') return coded('이 대화가 다른 곳에서 열려 있습니다. 그쪽을 닫은 뒤 다시 하세요.', 'IN_USE');
  return coded(String(rpc.message ?? '').split('\n', 1)[0].slice(0, 300) || 'CLI가 요청을 거절했습니다.', 'FAILED');
}

/** providers: { 이름: { version(규격의 판 1 또는 2), command(정해 둔 실행 파일) → {file, args, env}, capabilities(인사의 답), options?(앱의 값 → 이 CLI의 값), own?(대화마다 프로세스를 따로), reopen?(인사의 답 → 지난 대화를 여는 방법 { load, resume }. 없으면 둘 다) } }. agents: 그 밖의 이름 → 같은 모양 또는 null. emit: 바뀐 것마다 { id, seq, events }. */
async function createLinks({ providers, agents = _name => null, registry = runtime, emit = _event => {}, idleMs = 600000, graceMs = undefined }) {
  const { emptyConversation, foldAll, conversationState, answerProblem } = await import('../../renderer/core/conversation-events.mjs');
  const { createAcpReader, answerResult } = await import('../../renderer/core/acp-events.mjs');
  const conversations = new Map(), servers = new Map(), closing = new Set();
  const providerOf = name => Object.hasOwn(providers, name) ? providers[name] : agents(name);
  let ended = false;

  function need(id) {
    if (ended) throw coded('대화 연결이 끝났습니다.', 'ENDED');
    const conv = conversations.get(id);
    if (!conv) throw coded('열려 있지 않은 대화입니다.', 'MISSING');
    return conv;
  }

  // ── 상태
  function apply(conv, events) {
    if (conv.held) { conv.held.push(...events); return; } // 붙는 중에 온 것은 다 붙은 뒤에 접는다
    const before = conv.state;
    conv.state = foldAll(before, events);
    if (conv.state === before) return;
    if (conv.state.options !== before.options) conv.wanted = new Map(conv.state.options.map(option => [option.id, option.value]));
    conv.seq++;
    // 비밀 값은 CLI로만 간다. 알릴 때는 상태에 남긴, 가린 답을 싣는다.
    const told = events.map(event => event.type === 'answer' ? { ...event, choice: conv.state.asks.find(ask => ask.id === event.askId)?.choice } : event);
    try { emit({ id: conv.id, seq: conv.seq, events: told }); } catch { /* 보는 쪽의 오류가 실행을 끊지 않는다 */ }
    follow(conv);
  }
  const read = (conv, message, out = false) => apply(conv, conv.read(message, { out, at: Date.now() }));
  // 실행 목록의 자리를 턴에 맞춘다. 에이전트가 스스로 연 턴도 자리를 잡는다.
  function follow(conv) {
    if (!conv.sending) {
      if (isRunning(conv) && !conv.lease) {
        try { conv.lease = registry.reserve('chat', conv.id, conv.project); conv.lease.start(null, { cancel: () => cancel(conv.id) }); } catch { /* 다른 길로 이미 도는 대화 */ }
      } else if (!isRunning(conv)) release(conv, LEASE_END[conv.state.turn?.end?.reason] ?? 'failed');
    }
    if (conv.server) rest(conv.server);
  }
  function release(conv, state) {
    const lease = conv.lease;
    conv.lease = null;
    if (lease?.current()) lease.finish(state);
  }

  // ── 서버
  function serverOf({ id, provider: name, executable }) {
    const provider = providerOf(name);
    if (!provider) throw coded('등록되지 않은 에이전트입니다.', 'AGENT');
    const key = provider.own ? `${name}\n${id}` : name;
    if (servers.has(key)) return servers.get(key);
    const server = { key, provider, reopen: { load: true, resume: true }, rpc: null, ready: null, capabilities: null, gone: false, busy: 0, timer: null, sessions: new Map(), asks: new Map(), strays: [] };
    servers.set(key, server);
    server.ready = start(server, executable);
    server.ready.catch(() => { if (!server.gone) stop(server); });
    return server;
  }
  async function start(server, executable) {
    const { provider } = server, spec = await provider.command(executable);
    if (server.gone) throw coded('대화 연결이 끝났습니다.', 'ENDED');
    // 작업 폴더에서 띄우면 그 폴더(worktree)를 지울 수 없게 된다.
    server.rpc = connect({ ...spec, cwd: os.homedir(), graceMs, onMessage: message => receive(server, message), onClose: () => leave(server, 'lost') });
    const hello = await server.rpc.call('initialize', { protocolVersion: provider.version, ...HELLO[provider.version] });
    if (hello?.protocolVersion !== provider.version) throw coded(`연결 규격의 판이 다릅니다(${hello?.protocolVersion}).`, 'START');
    server.capabilities = capabilitiesOf(provider.capabilities?.(hello));
    if (provider.reopen) server.reopen = provider.reopen(hello);
  }
  // 서버를 목록에서 빼고, 거기 붙은 대화를 뗀다.
  function leave(server, status) {
    if (server.gone) return;
    server.gone = true;
    clearTimeout(server.timer);
    if (servers.get(server.key) === server) servers.delete(server.key);
    const joined = [...server.sessions.values()];
    server.sessions.clear();
    server.asks.clear();
    for (const conv of joined) {
      const { generation } = conv.state, attached = !conv.held;
      conv.server = conv.read = null;
      if (attached) apply(conv, [{ type: 'link', status, generation, at: Date.now() }]);
    }
  }
  function stop(server) {
    leave(server, 'off');
    const done = Promise.resolve(server.rpc ? undefined : server.ready).catch(() => {}).then(() => server.rpc?.stop()).finally(() => closing.delete(done));
    closing.add(done);
    return done;
  }
  // 이 대화가 답을 기다리는 요청: 연결의 요청 번호(raw)와 상태의 요청(ask).
  const waiting = conv => [...(conv.server?.asks ?? [])].filter(([, owner]) => owner === conv)
    .map(([raw]) => ({ raw, ask: conv.state.asks.find(ask => ask.id === `${conv.state.generation}:${raw}`) }));
  const working = conv => conv.sending || isRunning(conv) || conv.state.background > 0 || conv.state.asks.some(ask => ask.status === 'open');
  function rest(server) {
    clearTimeout(server.timer);
    if (server.gone || server.busy || [...server.sessions.values()].some(working)) return;
    if (!server.sessions.size) { stop(server); return; }
    if (!server.reopen.load && !server.reopen.resume) return; // 내리면 열린 대화를 다시 잇지 못한다
    server.timer = setTimeout(() => stop(server), idleMs);
    server.timer.unref();
  }

  function receive(server, message) {
    const { id, method, params } = message;
    if (method === '$/cancel_request') {
      const conv = server.asks.get(params?.requestId);
      if (!conv) return;
      server.asks.delete(params.requestId);
      server.rpc.refuse(params.requestId, -32800, 'Request cancelled');
      read(conv, message);
      return;
    }
    const conv = server.sessions.get(params?.sessionId);
    if (!conv) {
      if (id !== undefined) server.rpc.refuse(id, -32602, 'Unknown session');
      else if (params?.sessionId && server.busy) server.strays.push(message); // 새 대화는 번호를 알려 주기 전에 사건부터 보낼 수 있다
      return;
    }
    const events = conv.read(message, { at: Date.now() });
    if (id !== undefined) {
      if (events.some(event => event.type === 'approval' || event.type === 'question')) server.asks.set(id, conv);
      else server.rpc.refuse(id, -32601, 'Not supported');
    }
    apply(conv, events);
  }

  // ── 붙기
  const call = (conv, method, params, options = {}) => conv.server.rpc.call(method, { sessionId: conv.session, ...params }, {
    ...options, onSend: message => read(conv, message, true), onReply: message => { if (conv.read) read(conv, message); } });
  function join(conv, server, session) {
    conv.session = session;
    conv.server = server;
    server.sessions.set(session, conv);
  }
  function attach(conv) {
    conv.attaching ??= attachNow(conv).finally(() => { conv.attaching = null; });
    return conv.attaching;
  }
  async function attachNow(conv) {
    if (conv.server) return;
    const server = serverOf(conv);
    let own = conv.session; // 붙지 못해도 남는 번호
    server.busy++;
    clearTimeout(server.timer);
    try {
      await server.ready;
      if (server.gone) throw coded('연결이 끊겼습니다.', 'LOST');
      const generation = ++conv.generation, place = { cwd: conv.cwd, mcpServers: [] }, { version } = server.provider;
      conv.read = createAcpReader(generation, version);
      conv.held = [{ type: 'link', status: 'on', generation, at: Date.now() }];
      const copied = Boolean(!own && conv.fork);
      if (copied) {
        if (!server.capabilities.fork) throw coded('이 CLI는 대화를 복사할 수 없습니다.', 'UNSUPPORTED');
        // 고른 답까지만 복사할 줄 모르면 전부 복사하지 않고 멈춘다. 사용자가 고른 것과 다른 대화가 된다.
        if (conv.forkAt && !server.capabilities.forkAt) throw coded('이 CLI는 고른 답까지만 복사할 수 없습니다.', 'UNSUPPORTED');
        const made = await server.rpc.call('session/fork', { sessionId: conv.fork, ...place, ...(conv.forkAt ? { _meta: { jetbrains: { air: { fork: { messageId: conv.forkAt } } } } } : {}) }, { timeoutMs: RESUME_MS });
        if (!made?.sessionId) throw coded('CLI가 대화 번호를 주지 않았습니다.', 'FAILED');
        own = made.sessionId; // 여기서부터는 제 번호가 있는 대화다. 아래에서 읽지 못해도 다시 복사하지 않는다
      }
      if (own) {
        const { reopen } = server, past = copied || !(conv.known || conv.state.items.length); // 지난 글도 받을까. v1은 부르는 이름이 다르다
        if (!reopen.load && !reopen.resume) throw coded('이 에이전트는 지난 대화를 이어 열 수 없습니다. 새 채팅에서 시작하세요.', 'UNSUPPORTED');
        const loads = version < 2 && reopen.load && (past || !reopen.resume);
        join(conv, server, own);
        await call(conv, loads ? 'session/load' : 'session/resume', { ...place, ...(past && version >= 2 ? { replayFrom: { type: 'start' } } : {}) }, { timeoutMs: RESUME_MS });
        if (loads && !past) conv.held = conv.held.filter(event => ABOUT.has(event.type)); // 이어 붙이기가 없어 다시 받은 글. 이미 가지고 있다
      } else {
        await server.rpc.call('session/new', place, { timeoutMs: RESUME_MS, onReply(message) {
          if (!message.result?.sessionId) return;
          join(conv, server, message.result.sessionId);
          for (const stray of server.strays.filter(item => item.params.sessionId === conv.session)) read(conv, stray);
          read(conv, message);
        } });
        if (!conv.server) throw coded('CLI가 대화 번호를 주지 않았습니다.', 'FAILED');
      }
      conv.defaults = new Map(optionsNow(conv).map(option => [option.id, option.value]));
      await restore(conv);
      const held = conv.held;
      conv.held = null;
      conv.capabilities = server.capabilities;
      apply(conv, held);
    } catch (error) {
      // 붙지 못했다. 아무것도 접지 않았으므로 대화는 붙기 전 그대로다.
      if (conv.server) { server.sessions.delete(conv.session); if (!server.gone) server.rpc.call('session/close', { sessionId: conv.session }).catch(() => {}); }
      Object.assign(conv, { server: null, read: null, held: null, session: own });
      throw explain(error);
    } finally {
      server.busy--;
      if (!server.busy) server.strays.length = 0;
      rest(server);
    }
  }
  const optionsNow = conv => (conv.held ?? []).findLast(event => event.type === 'options')?.options ?? conv.state.options;
  async function choose(conv, id, value) {
    // 그런 값은 없다는 거절(-32602)은 바뀌지 않은 것과 같다.
    await call(conv, 'session/set_config_option', { configId: id, value, type: typeof value === 'boolean' ? 'boolean' : 'id' }).catch(error => { if (error.rpc?.code !== -32602) throw error; });
    if (optionsNow(conv).find(option => option.id === id)?.value !== value) throw coded(`${OPTION_NAMES[id] ? `${OPTION_NAMES[id]}(${id})` : id} 값을 ${value}(으)로 바꾸지 못했습니다.`, 'OPTION');
  }
  // 다시 붙으면 CLI가 권한 모드와 모델을 기본값으로 돌려놓는다. 전에 고른 값으로 되돌린다. null은 '붙었을 때의 기본값'이다.
  async function restore(conv) {
    for (const [id, wanted] of [...conv.wanted]) {
      const value = wanted ?? conv.defaults.get(id), option = optionsNow(conv).find(option => option.id === id);
      if (wanted === null && !option) continue; // 모델에 따라 칸이 없기도 하다(agy의 추론 수준). 고르지 않았으면 맞출 것도 없다
      if (value !== undefined && option?.value !== value) await choose(conv, id, value);
    }
  }

  // ── 바깥에서 부르는 것
  const optionsFor = (provider, options) => providerOf(provider)?.options?.(options) ?? options;
  const snapshot = id => { const conv = conversations.get(id); return conv ? { id, provider: conv.provider, cwd: conv.cwd, project: conv.project, seq: conv.seq, session: conv.session, capabilities: conv.capabilities, state: conv.state, now: conversationState(conv.state) } : null; };
  /** 대화를 등록한다. 프로세스는 띄우지 않는다. session: 이어 열 CLI의 대화 번호. fork: 복사해서 열 대화의 번호(session이 없을 때만). forkAt: 그 대화의 이 답까지만. known: 지난 글을 이미 가지고 있어 다시 읽지 않는다. executable: 사용자가 정한 CLI의 자리(서버를 띄우는 첫 대화의 것을 쓴다). options: 처음 고를 값({mode, model…}). */
  function open({ id, provider, cwd, project = cwd, session = null, fork = null, known = false, executable = undefined, options = {}, forkAt = null }) {
    if (ended) throw coded('대화 연결이 끝났습니다.', 'ENDED');
    if (!providerOf(provider)) throw coded('대화로 쓸 수 없는 CLI입니다: ' + provider, 'MISSING');
    if (conversations.has(id) || (session && [...conversations.values()].some(conv => conv.provider === provider && conv.session === session))) throw coded('이미 열린 대화입니다.', 'BUSY');
    conversations.set(id, { id, provider, cwd, project, session, fork, forkAt, known, executable, wanted: new Map(Object.entries(optionsFor(provider, options))), defaults: new Map(), state: emptyConversation(0), generation: 0, seq: 0,
      server: null, read: null, held: null, capabilities: null, attaching: null, sending: false, attempt: 0, lease: null });
    return snapshot(id);
  }
  const about = conv => ({ session: conv.session, capabilities: conv.capabilities });
  /** 지난 대화의 글을 읽는다. 이미 있으면 다시 읽지 않는다. */
  async function load(id) {
    const conv = need(id);
    if ((conv.session || conv.fork) && !conv.state.items.length) await attach(conv);
    return about(conv);
  }
  /** 보낸 뒤에 돌아온다. 오류를 던졌으면 보내지 않은 것이다. 보낸 뒤의 일은 모두 상태로 온다. options: 보내기 전에 맞출 값({mode, model…}). 맞추지 못하면 보내지 않는다. 돌려주는 값: 대화 번호와 이 CLI가 할 수 있는 일. */
  async function send(id, text, options = {}) {
    const conv = need(id);
    if (conv.sending || isRunning(conv)) throw coded('이미 답하는 중입니다.', 'BUSY');
    const lease = registry.reserve('chat', id, conv.project), attempt = ++conv.attempt, before = conv.wanted, wanted = new Map([...before, ...Object.entries(optionsFor(conv.provider, options))]);
    conv.wanted = wanted;
    conv.lease = lease;
    conv.sending = true;
    try {
      await attach(conv);
      if (conv.server) await restore(conv).catch(error => { throw explain(error); }); // 이미 붙어 있었으면 여기서 맞춘다
      if (conv.attempt !== attempt) throw coded('보내기 전에 취소했습니다.', 'CANCELLED');
      if (!conv.server) throw coded('연결이 끊겼습니다.', 'LOST');
      if (isRunning(conv)) throw coded('이미 답하는 중입니다.', 'BUSY');
      lease.start(null, { cancel: () => cancel(id) });
      // 거절과 끊김은 읽기 규칙이 상태로 남긴다.
      call(conv, 'session/prompt', { prompt: [{ type: 'text', text }] }, { timeoutMs: 0 }).catch(() => {});
      if (!isRunning(conv)) throw coded('연결이 끊겨 보내지 못했습니다.', 'LOST');
      conv.sending = false;
      follow(conv);
      return about(conv);
    } catch (error) {
      conv.sending = false;
      if (conv.wanted === wanted) conv.wanted = before; // 바뀌지 않은 값을 다음 요청까지 끌고 가지 않는다
      if (!isRunning(conv)) release(conv, error.code === 'CANCELLED' ? 'cancelled' : 'failed');
      if (conv.server) rest(conv.server);
      throw error;
    }
  }
  /** 하던 요청에 글을 끼워 넣는다. 들어갔는지는 상태로 온다. 그 사이 요청이 끝났으면 새 요청을 열지 않고 '못 넣음'이 된다. */
  function steer(id, text) {
    const conv = need(id);
    if (conv.capabilities && !conv.capabilities.steer) throw coded('이 CLI는 하던 일에 글을 끼워 넣을 수 없습니다.', 'UNSUPPORTED');
    if (conv.sending || !conv.server || !isRunning(conv) || conv.state.turn.cancelling) throw coded('글을 끼워 넣을 요청이 없습니다.', 'IDLE');
    call(conv, '_session/steering', { prompt: [{ type: 'text', text }], _meta: { steering: { idleBehavior: 'promptRequired' } } }, { timeoutMs: 0 }).catch(() => {});
  }
  /**
   * 승인이나 질문에 답한다. 오류를 던졌으면 보내지 않은 것이다.
   * choice: 승인은 { optionId }, 질문은 { action: 'accept'|'decline'|'cancel', content }.
   */
  function answer(id, askId, choice) {
    const conv = need(id), { server } = conv, problem = answerProblem(conv.state, askId, choice);
    const found = problem ? null : waiting(conv).find(({ ask }) => ask?.id === askId);
    if (!found) throw coded(...REFUSED[problem || 'expired']);
    const { raw, ask } = found, { generation } = conv.state, result = answerResult(ask, choice);
    server.asks.delete(raw);
    server.rpc.respond(raw, result, () => apply(conv, [{ type: 'unsent', askId, generation, at: Date.now() }]));
    read(conv, { id: raw, result }, true);
  }
  /** 하던 요청을 멈춰 달라고 한다. 멈췄는지는 상태로 온다. 붙잡혀 있던 승인은 '취소'로 답한다. */
  function cancel(id) {
    const conv = need(id);
    if (conv.sending) { conv.attempt++; return true; }
    if (!isRunning(conv) || !conv.server) return false;
    const { server } = conv;
    server.rpc.notify('session/cancel', { sessionId: conv.session });
    read(conv, { method: 'session/cancel' }, true);
    for (const { raw, ask } of waiting(conv)) {
      if (!ask?.blocking) continue; // 멈추지 않는 질문은 요청이 끝난 뒤에도 답할 수 있다
      server.asks.delete(raw);
      server.rpc.respond(raw, ask.kind === 'approval' ? { outcome: { outcome: 'cancelled' } } : { action: 'cancel' });
      apply(conv, [{ type: 'withdrawn', askId: ask.id, at: Date.now() }]);
    }
    conv.lease?.beginStop();
    return true;
  }
  /** 모델·추론 수준·권한 모드를 고른다. 이름과 값은 CLI의 것 그대로다. 바뀐 것을 확인해야 끝난다. */
  async function set(id, option, value) {
    const conv = need(id);
    if (conv.attaching) await conv.attaching.catch(() => {});
    if (conv.server) { await choose(conv, option, value).catch(error => { throw explain(error); }); return; }
    const before = new Map(conv.wanted);
    conv.wanted.set(option, value);
    try { await attach(conv); } catch (error) { conv.wanted = before; throw error; }
  }
  async function close(id) {
    const conv = need(id);
    conv.attempt++;
    if (conv.attaching) await conv.attaching.catch(() => {});
    const { server } = conv;
    if (server) {
      const active = isRunning(conv) || conv.state.background > 0;
      cancel(id);
      try { await server.rpc.call('session/close', { sessionId: conv.session }, { timeoutMs: 10000 }); }
      catch (error) {
        // 보는 사람 없이 일이 남아 돌게 두지 않는다. 다른 대화가 일하는 중이면 서버를 내릴 수 없어 닫지 않는다.
        if (active && !server.gone) {
          if ([...server.sessions.values()].some(other => other !== conv && working(other))) throw explain(error);
          await stop(server);
        }
      }
      server.sessions.delete(conv.session);
      for (const [askId, owner] of [...server.asks]) if (owner === conv) server.asks.delete(askId);
    }
    conversations.delete(id);
    release(conv, 'cancelled');
    if (server && !server.gone) rest(server);
    if (server) await Promise.all(closing);
  }
  /** 지금 열린 대화 모두. */
  const all = () => [...conversations.keys()].map(snapshot);
  /** 도는 일이나 답할 것이 남은 대화의 수. */
  const activeCount = () => [...conversations.values()].filter(working).length;
  /** 모든 대화를 끝낸다. 닫아 달라고 부탁하지 않고 서버를 내린다. 다 끝난 뒤에 돌아온다. */
  async function stopAll() {
    const now = [...conversations.values()];
    for (const conv of now) conv.attempt++;
    for (const server of [...servers.values()]) stop(server);
    while (closing.size) await Promise.all(closing);
    for (const conv of now) if (conversations.get(conv.id) === conv) conversations.delete(conv.id);
  }
  /** 앱이 끝날 때. */
  async function shutdown() {
    ended = true;
    await stopAll();
  }
  return { open, load, send, steer, answer, cancel, set, close, snapshot, all, activeCount, stopAll, shutdown };
}

module.exports = { createLinks };
