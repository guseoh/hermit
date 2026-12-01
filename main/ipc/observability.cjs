// Stage C 트랙 2: 관측성(일별·프로젝트별 예상 비용 리포트 및 localhost 포트 현황) IPC.
const path = require('node:path');
const { createUsageLedger, scanListeningPorts } = require('../observability.cjs');
const { createClaudeUsageScanner } = require('../claude-usage-scanner.cjs');

module.exports = ({ handle, app }) => {
  let ledger = null;
  function getLedger() {
    if (!ledger) {
      const file = path.join(app.getPath('userData'), 'usage-ledger.jsonl');
      ledger = createUsageLedger(file);
    }
    return ledger;
  }

  handle('observability-usage-record', entry => getLedger().record(entry));
  handle('observability-ports', () => scanListeningPorts());
  // Claude Code CLI 사용량(대화 기록 JSONL 집계). 처음 한 번은 전체를, 그 뒤로는 늘어난 끝부분만 읽는다.
  const claudeUsage = createClaudeUsageScanner();
  handle('claude-usage-scan', () => claudeUsage.scan());
  // 비용 리포트 = 원장(Codex 등) + Claude Code CLI 기록(최근 30일).
  handle('observability-usage-report', async options => {
    await claudeUsage.scan().catch(() => null);
    return getLedger().summarize(options ?? {}, claudeUsage.records());
  });
};
