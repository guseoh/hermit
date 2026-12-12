// 스모크 시나리오용 가짜 에이전트 CLI 도우미(T01). 프로필 안에 고정물 복사본을 만들어 시나리오마다 설정과 기록을 분리한다.
//   const fake = setupFakeAgent(profile, 'name');  fake.executable('claude') → claude.cmd 절대 경로
//   fake.config({ mode: 'no-ack' }); fake.log() → [{ event, text, ... }]; fake.submits() → 제출된 본문 목록
const fs = require('node:fs');
const path = require('node:path');

const source = path.join(__dirname, 'fixtures', 'fake-agent');

function setupFakeAgent(profile, name = 'fake-agent') {
  const dir = path.join(profile, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ['fake-agent.cjs', 'claude.cmd', 'codex.cmd', 'agy.cmd']) fs.copyFileSync(path.join(source, file), path.join(dir, file));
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
