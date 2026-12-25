// 앱 창과 실행 서비스가 함께 쓰는 연결 만들기. 어느 쪽에서 돌든 같은 CLI를 같은 방법으로 띄운다.
const os = require('node:os');
const { createLinks } = require('./links.cjs');
const { codexProvider } = require('./codex.cjs');

/** fake: 시험용 ACP 서버(개발 실행에서만). 설치된 CLI를 찾지 않고 이 파일을 Node로 띄운다. */
function buildLinks({ emit, probe, shellExe, fake = process.env.HERMIT_TALK_FAKE_AGENT }) {
  const codex = codexProvider({ find: async executable => (await probe(shellExe, 'codex', os.homedir(), executable))?.file ?? null });
  if (fake && process.env.AGENT_WORKBENCH_PROFILE) codex.command = async () => ({ file: process.execPath, args: [fake], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  return createLinks({ emit, providers: { codex } });
}

module.exports = { buildLinks };
