// 앱 창과 실행 서비스가 함께 쓰는 연결 만들기. 어느 쪽에서 돌든 같은 CLI를 같은 방법으로 띄운다.
const os = require('node:os');
const { createLinks } = require('./links.cjs');
const { codexProvider } = require('./codex.cjs');
const { agyProvider } = require('./agy.cjs');
const { agentProvider } = require('./agent.cjs');

/** agents: 등록한 ACP 에이전트의 이름 → 등록({ command, args }) 또는 null. 창에서만 준다(서비스는 등록을 읽지 않는다). fakes: 시험용 ACP 서버(개발 실행에서만). 설치된 CLI를 찾지 않고 이 파일을 Node로 띄운다. */
function buildLinks({ emit, probe, shellExe, agents = _name => null, fakes = { codex: process.env.HERMIT_TALK_FAKE_AGENT, agy: process.env.HERMIT_TALK_FAKE_AGY } }) {
  const find = name => async executable => (await probe(shellExe, name, os.homedir(), executable))?.file ?? null;
  const providers = { codex: codexProvider({ find: find('codex') }), agy: agyProvider({ find: find('agy') }) };
  if (process.env.AGENT_WORKBENCH_PROFILE) for (const [name, fake] of Object.entries(fakes)) {
    if (fake) providers[name].command = async () => ({ file: process.execPath, args: [fake], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  }
  return createLinks({ emit, providers, agents: name => agents(name) ? agentProvider({ find: () => agents(name) }) : null });
}

module.exports = { buildLinks };
