// H3 Hermit MCP 서버(설계 6단계 §8): `hermit mcp`가 stdio(포트 없음)로 공통 로컬 API를 MCP 도구로 내보낸다.
// 터미널 속 에이전트가 형제 터미널을 셸 문자열 대신 구조화된 도구로 다룬다.
// 권한: control.json의 mcp(기본 꺼짐)를 도구를 부를 때마다 확인하고, 그 아래는 공통 API 규칙 그대로
// (input·agentPanes·start, 범위 토큰 HERMIT_TOKEN, 자기 자신 HERMIT_PANE_ID 금지). 감사 기록의 누가는 mcp.
// 전송: 줄 단위 JSON-RPC 2.0(MCP stdio). stdout에는 프로토콜 메시지만 쓴다(로그는 stderr).
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'hermit', version: require('../package.json').version };

const id = { type: 'string', description: '실행 ID(hermit_runs로 확인)' };
const TOOLS = [
  { name: 'hermit_runs', description: 'Hermit의 실행 목록(터미널·채팅·독립 작업). 각 항목의 id·kind·state·cwd·launcher.', inputSchema: { type: 'object', properties: {} }, call: api => api.executions() },
  { name: 'hermit_inspect', description: '실행 하나의 상태(끝났으면 종료 코드 포함).', inputSchema: { type: 'object', required: ['id'], properties: { id } }, call: (api, a) => api.inspect(a.id) },
  { name: 'hermit_output', description: '실행의 출력 글. after(글자 위치)부터 읽고, 다음에 이어 읽을 위치는 결과의 to.', inputSchema: { type: 'object', required: ['id'], properties: { id, after: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 262144 } } },
    call: (api, a) => api.output(a.id, { after: a.after ?? 0, ...(a.limit ? { limit: a.limit } : {}) }) },
  { name: 'hermit_wait', description: '실행이 원하는 상태(exit·done·idle·waiting·failed)가 될 때까지 기다림. 최대 120초.', inputSchema: { type: 'object', required: ['id'], properties: { id, until: { type: 'array', items: { enum: ['exit', 'done', 'idle', 'waiting', 'failed'] } }, timeoutSec: { type: 'integer', minimum: 0, maximum: 120 } } },
    call: (api, a) => api.wait(a.id, { ...(a.until?.length ? { until: a.until } : {}), timeoutMs: Math.min(120, a.timeoutSec ?? 60) * 1000 }) },
  { name: 'hermit_input', description: '실행 중인 터미널에 글을 보냄(기본 Enter까지). 외부 제어 input(에이전트 터미널은 agentPanes도)이 켜져 있어야 함. 자기 터미널에는 못 보냄.',
    inputSchema: { type: 'object', required: ['id', 'text'], properties: { id, text: { type: 'string', maxLength: 65536 }, submit: { type: 'boolean' } } }, call: (api, a) => api.input(a.id, a.text, { submit: a.submit !== false }) },
  { name: 'hermit_start', description: '새 Hermit 터미널을 엶(shell·claude·codex·agy, cwd는 절대 경로). 외부 제어 start가 켜져 있어야 함.',
    inputSchema: { type: 'object', required: ['kind', 'cwd'], properties: { kind: { enum: ['shell', 'claude', 'codex', 'agy'] }, cwd: { type: 'string' } } }, call: (api, a) => api.start(a.kind, a.cwd) },
  { name: 'hermit_cancel', description: '실행을 끝냄(터미널 닫기·독립 작업 취소). 자기 터미널은 못 끝냄.', inputSchema: { type: 'object', required: ['id'], properties: { id } }, call: (api, a) => api.cancel(a.id) },
  { name: 'hermit_events', description: '정해진 시간(최대 30초) 동안 사건(시작·상태·종료, 원하면 출력)을 모아 돌려줌.',
    inputSchema: { type: 'object', properties: { seconds: { type: 'integer', minimum: 1, maximum: 30 }, kinds: { type: 'array', items: { enum: ['pty', 'chat', 'job'] } }, id: { type: 'string' }, output: { type: 'boolean' } } },
    call: async (api, a) => {
      const collected = [];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(30, a.seconds ?? 10) * 1000);
      const done = await api.events({ kinds: a.kinds ?? null, id: a.id ?? null, output: a.output === true, signal: controller.signal, onEvent: e => { if (collected.length < 500) collected.push(e); } });
      clearTimeout(timer);
      return done.ok ? { ok: true, via: done.via, events: collected, truncated: collected.length >= 500 } : done;
    } },
  { name: 'hermit_doctor', description: 'Hermit 연결·실행 서비스·제어 설정 진단.', inputSchema: { type: 'object', properties: {} }, call: api => api.doctor() }
];

function createMcpServer({ api, allowed, write, log = () => {} }) {
  let initialized = false;
  const send = message => write(JSON.stringify({ jsonrpc: '2.0', ...message }));
  const reply = (msgId, result) => send({ id: msgId, result });
  const error = (msgId, code, message) => send({ id: msgId, error: { code, message } });
  const text = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError: value?.ok === false });

  async function handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      if (message && message.id != null) error(message.id, -32600, 'Invalid Request');
      return;
    }
    const { id: msgId, method, params = {} } = message;
    const notification = msgId === undefined || msgId === null;
    try {
      switch (method) {
        case 'initialize': {
          const asked = params.protocolVersion;
          initialized = true;
          return reply(msgId, { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER,
            instructions: 'Hermit 터미널·실행을 다룹니다. 입력·시작·끝내기는 사용자가 Hermit 설정(또는 hermit control)에서 켠 경우에만 됩니다. 자기 터미널(HERMIT_PANE_ID)에는 입력할 수 없습니다.' });
        }
        case 'notifications/initialized': case 'notifications/cancelled': return;
        case 'ping': return notification ? undefined : reply(msgId, {});
        case 'tools/list':
          return reply(msgId, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
        case 'tools/call': {
          const tool = TOOLS.find(t => t.name === params.name);
          if (!tool) return error(msgId, -32602, '알 수 없는 도구: ' + String(params.name).slice(0, 60));
          if (!allowed()) return reply(msgId, text({ ok: false, via: 'local', error: { code: 'control-off', message: 'Hermit MCP가 꺼져 있습니다(Hermit 설정 또는 hermit control set mcp on).', retryable: false, exit: 5 } }));
          const value = await tool.call(api, params.arguments ?? {});
          return reply(msgId, text(value));
        }
        default:
          if (!notification) error(msgId, -32601, 'Method not found: ' + method.slice(0, 60));
      }
    } catch (e) {
      log('mcp ' + method + ': ' + (e?.stack ?? e));
      if (!notification) error(msgId, -32603, String(e?.message ?? e).slice(0, 300));
    }
  }
  return { handle, tools: TOOLS, get initialized() { return initialized; } };
}

// stdin을 줄 단위로 읽어 처리한다. stdin이 닫히면 끝낸다.
function runStdio({ api, allowed, input = process.stdin, output = process.stdout, log = line => process.stderr.write(line + '\n') }) {
  const server = createMcpServer({ api, allowed, write: line => output.write(line + '\n'), log });
  return new Promise(resolve => {
    let buffer = '';
    let chain = Promise.resolve();
    input.setEncoding('utf8');
    input.on('data', chunk => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        let message = null;
        try { message = JSON.parse(line); } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); continue; }
        // 도구 호출(대기·사건 모으기)은 오래 걸릴 수 있어 서로 막지 않게 동시에 처리한다. 응답 순서는 id로 맞춘다.
        if (message?.method === 'tools/call') server.handle(message);
        else chain = chain.then(() => server.handle(message));
      }
    });
    input.on('end', () => chain.then(() => resolve(0)));
  });
}

module.exports = { createMcpServer, runStdio, TOOLS, PROTOCOLS };
