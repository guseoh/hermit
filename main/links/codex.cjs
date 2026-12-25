// Codex 연결: 저장소에 실은 어댑터(vendor/acp)가 사용자가 설치한 Codex CLI를 띄운다.
const path = require('node:path');
const { directTarget, spawnable } = require('../cli-executable.cjs');
const { coded } = require('./rpc.cjs');

const ADAPTER = path.join(__dirname, '..', '..', 'vendor', 'acp', 'codex-acp.mjs');
// 앱 안에서만 쓰는 열쇠와, 모르는 사이에 어댑터의 동작을 바꾸는 값은 물려주지 않는다.
const HIDDEN = ['HERMIT_CAP', 'HERMIT_STATUS_FILE', 'HERMIT_PANE_ID', 'CODEX_WINDOWS_REGISTERED_CORE',
  'APP_SERVER_LOGS', 'CODEX_CONFIG', 'DEFAULT_AUTH_REQUEST', 'INITIAL_AGENT_MODE', 'MODEL_PROVIDER'];

// 닫은 대화를 바로 내려놓게 한다. 그냥 두면 서버가 사는 동안 Codex의 쓰기 잠금이 남아, 같은 대화를 터미널에서 열 수 없다(0.180.0에서 확인).
const CONFIG = JSON.stringify({ thread_unload_delay_secs: 0 });

/** find: 설치된 codex의 자리를 찾는다(없으면 null). 사용자가 정한 자리가 있으면 그것을 받는다. */
function codexProvider({ find, adapter = ADAPTER, env = process.env }) {
  return {
    version: 2,
    // 어댑터가 할 수 있다고 밝힌 것은 그 말대로, 밝히지 않으면 못 하는 것으로 둔다.
    capabilities: hello => ({ stream: true, cancel: true, approval: true, question: true, plan: true, diff: true, usage: true, resume: true, reconnect: true, models: true, effort: true,
      images: Boolean(hello.capabilities?.session?.prompt?.image), fork: Boolean(hello.capabilities?.session?.fork), steer: hello._meta?.steering?.supported === true }),
    async command(chosen) {
      const file = await find(chosen);
      if (!file) throw coded('Codex CLI를 찾지 못했습니다.', 'START');
      const target = directTarget('codex', file), direct = target.file && !target.prefix.length;
      const executable = direct ? target.file : spawnable(file);
      if (!executable) throw coded('이 방식으로 설치한 Codex는 대화 화면에서 쓸 수 없습니다. 터미널에서 실행하세요.', 'START');
      /** @type {NodeJS.ProcessEnv} */
      const next = { ...env, ...(direct ? target.env : {}), CODEX_PATH: executable, HERMIT_ENV: '1', NO_COLOR: '1', NO_BROWSER: '1' };
      for (const key of [...HIDDEN, 'ELECTRON_RUN_AS_NODE']) delete next[key];
      next.CODEX_CONFIG = CONFIG;
      if (process.versions.electron) next.ELECTRON_RUN_AS_NODE = '1';
      return { file: process.execPath, args: [path.join(__dirname, 'adapter-entry.cjs'), adapter], env: next };
    }
  };
}

module.exports = { codexProvider };
