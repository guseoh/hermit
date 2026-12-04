// 사용량 팝오버의 Claude Code CLI 로컬 집계(대화 기록 JSONL). 처음 한 번은 전체를, 그 뒤로는 늘어난 끝부분만 읽는다.
const { createClaudeUsageScanner } = require('../claude-usage-scanner.cjs');

module.exports = ({ handle }) => {
  const claudeUsage = createClaudeUsageScanner();
  handle('claude-usage-scan', () => claudeUsage.scan());
};
