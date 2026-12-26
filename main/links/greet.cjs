// 등록한 ACP 에이전트의 점검: 띄워서 인사만 하고 끝낸다. 대화를 열지도 요청을 보내지도 않는다.
const os = require('node:os');
const { connect } = require('./rpc.cjs');
const { agentProvider } = require('./agent.cjs');
const { HELLO } = require('./hello.cjs');

async function greet(spec, { timeoutMs = 20000 } = {}) {
  const provider = agentProvider({ find: () => spec });
  let rpc = null;
  try {
    rpc = connect({ ...await provider.command(), cwd: os.homedir(), graceMs: 2000, onMessage: () => {}, onClose: () => {} });
    const hello = await rpc.call('initialize', { protocolVersion: provider.version, ...HELLO[provider.version] }, { timeoutMs });
    if (hello?.protocolVersion !== provider.version) return { ok: false, items: [{ ok: false, text: `연결 규격의 판이 다릅니다(에이전트 ${hello?.protocolVersion}, Hermit ${provider.version}).` }] };
    const { name = '', version = '' } = hello.agentInfo ?? {}, can = provider.capabilities(hello);
    const list = [[can.resume, '지난 대화 이어 열기'], [can.fork, '대화 복사'], [can.images, '이미지']];
    return { ok: true, items: [{ ok: true, text: `연결됨${name ? ` · ${String(name).slice(0, 60)} ${String(version).slice(0, 30)}` : ''}` },
      ...list.map(([on, text]) => ({ ok: true, text: `${text}: ${on ? '할 수 있음' : '못 함'}` })), { ok: true, text: '요청은 보내지 않았습니다. 로그인이 되어 있는지는 첫 요청에서 압니다.' }] };
  } catch (error) {
    return { ok: false, items: [{ ok: false, text: '연결하지 못했습니다: ' + String(error.message).split('\n', 1)[0].slice(0, 200) }] };
  } finally { await rpc?.stop(); }
}

module.exports = { greet };
