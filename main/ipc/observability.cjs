// Stage C 트랙 2: 관측성(일별·프로젝트별 예상 비용 리포트 및 localhost 포트 현황) IPC.
const path = require('node:path');
const { execFile } = require('node:child_process');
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
  handle('kill-port-process', async (port, pid) => {
    if (!Number.isInteger(port) || !Number.isInteger(pid) || pid <= 4) throw new Error('잘못된 포트 또는 PID입니다.');
    if (pid === process.pid) throw new Error('Hermit 자신은 끝낼 수 없습니다.');
    const listening = await scanListeningPorts();
    if (!listening.some(entry => entry.port === port && entry.pid === pid)) throw new Error(':' + port + '에서 PID ' + pid + '가 더는 대기하지 않습니다. 새로고침하세요.');
    await new Promise((resolve, reject) => execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 },
      error => error ? reject(new Error('프로세스를 끝내지 못했습니다: ' + error.message)) : resolve()));
    return true;
  });
  // Claude Code CLI 사용량(대화 기록 JSONL 집계). 처음 한 번은 전체를, 그 뒤로는 늘어난 끝부분만 읽는다.
  const claudeUsage = createClaudeUsageScanner();
  handle('claude-usage-scan', () => claudeUsage.scan());
  // 비용 리포트 = 원장(Codex 등) + Claude Code CLI 기록(최근 30일).
  handle('observability-usage-report', async options => {
    await claudeUsage.scan().catch(() => null);
    return getLedger().summarize(options ?? {}, claudeUsage.records());
  });
};
