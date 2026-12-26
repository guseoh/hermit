// 사용자가 설정에서 등록한 ACP 에이전트(명세 7절 F-2). 규격은 v1이다. 무엇을 띄울지는 등록만 정하고, 화면이 준 실행 파일은 쓰지 않는다.
const { coded } = require('./rpc.cjs');
const { cleanEnv } = require('./agy.cjs');

/** find: 등록을 읽는다({ command, args }). 등록을 지웠거나 껐으면 오류를 던지거나 null. */
function agentProvider({ find, env = process.env }) {
  return {
    version: 1,
    own: true, // 여러 대화를 한 프로세스에서 잘 다루는지 모른다. 대화마다 따로 띄운다
    options: () => ({}), // 모드와 모델의 이름과 뜻이 에이전트마다 다르다. 짐작해 고르지 않고 에이전트의 설정에 맡긴다
    reopen: (/** @type {{ agentCapabilities?: Record<string, any> }} */ { agentCapabilities: can = {} }) => ({ load: Boolean(can.loadSession), resume: Boolean(can.sessionCapabilities?.resume) }),
    capabilities: (/** @type {{ agentCapabilities?: Record<string, any> }} */ { agentCapabilities: can = {} }) => ({ stream: true, cancel: true, approval: true, plan: true, diff: true, usage: true,
      resume: Boolean(can.loadSession || can.sessionCapabilities?.resume), reconnect: Boolean(can.sessionCapabilities?.resume), images: Boolean(can.promptCapabilities?.image), fork: Boolean(can.sessionCapabilities?.fork) }),
    async command() {
      const spec = await find();
      if (!spec) throw coded('등록되지 않은 에이전트입니다.', 'AGENT');
      return { file: spec.command, args: [...spec.args], env: cleanEnv(env) };
    }
  };
}

module.exports = { agentProvider };
