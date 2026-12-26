// 스모크 시나리오용 가짜 에이전트 CLI 도우미(T01). 프로필 안에 고정물 복사본을 만들어 시나리오마다 설정과 기록을 분리한다.
//   const fake = setupFakeAgent(profile, 'name');  fake.executable('claude') → claude.cmd 절대 경로
//   fake.config({ mode: 'no-ack' }); fake.log() → [{ event, text, ... }]; fake.submits() → 제출된 본문 목록
const fs = require('node:fs');
const path = require('node:path');

// npm 설치본의 모양. 앱은 래퍼(.cmd) 옆의 package.json을 읽어 셸 없이 바로 띄운다(main/cli-executable.cjs). agy는 npm으로 깔지 않아 래퍼뿐이다.
const packages = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' };
const source = path.join(__dirname, 'fixtures', 'fake-agent');

/** wrapper: 진입점을 알 수 없는 래퍼만 둔다(PowerShell을 거쳐 뜬다). */
function setupFakeAgent(profile, name = 'fake-agent', { wrapper = false } = {}) {
  const dir = path.join(profile, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ['fake-agent.cjs', 'claude.cmd', 'codex.cmd', 'agy.cmd']) fs.copyFileSync(path.join(source, file), path.join(dir, file));
  if (!wrapper) for (const [tool, id] of Object.entries(packages)) {
    const pack = path.join(dir, 'node_modules', ...id.split('/'));
    fs.mkdirSync(pack, { recursive: true });
    fs.writeFileSync(path.join(pack, 'package.json'), JSON.stringify({ bin: { [tool]: 'cli.js' } }));
    fs.writeFileSync(path.join(pack, 'cli.js'), `process.argv.splice(2, 0, '${tool}'); require('../../../fake-agent.cjs');\n`);
  }
  const logFile = path.join(dir, 'log.jsonl');
  const api = {
    dir,
    executable: tool => path.join(dir, tool + '.cmd'),
    config(value = {}) { fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(value)); return api; },
    reset() { fs.rmSync(logFile, { force: true }); return api; },
    log() {
      try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); }
      catch { return []; }
    },
    submits: () => api.log().filter(entry => entry.event === 'submit').map(entry => entry.text),
    events: kind => api.log().filter(entry => entry.event === kind)
  };
  return api.config({}).reset();
}

module.exports = { setupFakeAgent };
