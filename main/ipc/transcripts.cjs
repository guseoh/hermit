// 6단계: 지난 대화 보기 IPC(transcript-list, transcript-read). 기록은 읽기만 한다.
const { createTranscripts } = require('../transcripts.cjs');
const { listSubagents } = require('../subagents.cjs');
const { traceInstructions } = require('../instruction-trace.cjs');

module.exports = ({ handle }) => {
  let transcripts = null;
  const get = () => (transcripts ??= createTranscripts());
  handle('transcript-list', () => get().list());
  handle('transcript-read', spec => get().read(spec ?? {}));
  handle('subagent-list', spec => listSubagents(spec ?? {}, { locate: get().locate }));
  handle('instruction-trace', spec => traceInstructions(spec ?? {}, { locate: get().locate }));
};
