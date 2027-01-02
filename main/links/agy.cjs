// Antigravity 연결: 사용자가 설치한 agy가 스스로 ACP 서버가 된다(`agy acp`). 규격은 v1이고 어댑터가 없다. 1.6.4에서 확인했다.
const { directTarget } = require('../cli-executable.cjs');
const { effortLevels, effortLabel } = require('../../renderer/core/efforts.cjs');
const { coded } = require('./rpc.cjs');

// 앱 안에서만 쓰는 열쇠와 표시는 물려주지 않는다.
const HIDDEN = ['HERMIT_CAP', 'HERMIT_STATUS_FILE', 'HERMIT_PANE_ID', 'ELECTRON_RUN_AS_NODE'];
const JOINED = new RegExp(`^(.+)-(${effortLevels('agy').join('|')})$`);

/** 에이전트에게 물려줄 환경. 앱의 열쇠를 뺀다. @returns {NodeJS.ProcessEnv} */
function cleanEnv(env) {
  /** @type {NodeJS.ProcessEnv} */
  const next = { ...env, HERMIT_ENV: '1', NO_COLOR: '1' };
  for (const key of HIDDEN) delete next[key];
  return next;
}

/**
 * 앱의 값을 agy의 값으로. agy는 추론 수준을 thought_level이라 부른다.
 * `agy models`는 'gemini-4-carbon-low'처럼 합친 이름을 주지만 연결은 나눠서 답한다. 나눠 보내야 바뀐 것을 확인할 수 있다.
 */
function agyOptions({ reasoning_effort: effort, ...rest }) {
  // 이름의 수준과 따로 고른 수준이 다르면 어느 쪽인지 모른다. 하나를 버리고 보내지 않는다.
  const joined = typeof rest.model === 'string' ? JOINED.exec(rest.model) : null, level = joined ? joined[2] : effort;
  if (joined && effort && effort !== joined[2]) throw coded(`모델 이름의 추론 수준(${effortLabel(joined[2])})과 따로 고른 수준(${effortLabel(effort)})이 다릅니다. 하나를 고르고 다시 보내세요.`, 'OPTION_CONFLICT');
  return { ...rest, ...(joined ? { model: joined[1] } : {}), ...(level === undefined ? {} : { thought_level: level }) };
}

// 메시지 번호로 갈라내기는 인사에 적혀 있지 않고 변경 기록에만 있다. 판 번호로 안다.
const FORK_AT = [1, 5, 28];
function since(version, want) {
  const found = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''))?.slice(1).map(Number);
  if (!found) return false;
  const at = want.findIndex((part, i) => part !== found[i]);
  return at < 0 || found[at] > want[at];
}

/** find: 설치된 agy의 자리를 찾는다(없으면 null). 사용자가 정한 자리가 있으면 그것을 받는다. */
function agyProvider({ find, env = process.env }) {
  return {
    version: 1,
    options: agyOptions,
    // 끼워 넣기(_session/steering)는 없다. 질문(question)은 할 수 있다고 밝히지 않아 못 하는 것으로 둔다. 오면 보이고 답할 수 있다.
    capabilities: (/** @type {{ agentCapabilities?: Record<string, any>, agentInfo?: { version?: string } }} */ { agentCapabilities: can = {}, agentInfo }) => ({ stream: true, cancel: true, approval: true, plan: true, diff: true, usage: true, models: true, effort: true,
      resume: Boolean(can.loadSession && can.sessionCapabilities?.resume), reconnect: Boolean(can.sessionCapabilities?.resume),
      images: Boolean(can.promptCapabilities?.image), fork: Boolean(can.sessionCapabilities?.fork), forkAt: Boolean(can.sessionCapabilities?.fork) && since(agentInfo?.version, FORK_AT) }),
    async command(chosen) {
      const file = await find(chosen);
      if (!file) throw coded('Antigravity CLI를 찾지 못했습니다.', 'START');
      const target = directTarget('agy', file);
      if (!target.file) throw coded('이 방식으로 설치한 Antigravity는 대화 화면에서 쓸 수 없습니다. 터미널에서 실행하세요.', 'START');
      return { file: target.file, args: [...target.prefix, 'acp'], env: cleanEnv(env) };
    }
  };
}

module.exports = { agyProvider, agyOptions, cleanEnv };
