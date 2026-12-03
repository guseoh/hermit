// 핸드오프 맥락 수집 IPC: Claude/Codex 세션 기록(JSONL) + Git 상태 요약.
const { collectHandoffContext } = require('../handoff-context.cjs');

module.exports = ({ handle }) => {
  handle('handoff-context', options => collectHandoffContext(options && typeof options === 'object' ? options : {}));
};
