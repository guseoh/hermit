// T25 모의 외부 CLI(hermit-ndjson-v1). node.exe + 이 파일로 등록해 쓴다(네트워크·비용 없음).
// 첫 인수가 동작: ok | reorder | tool | disconnect | refuse | limit | slow | badline. 두 번째 인수가 {prompt-file}이면 그 내용을 되돌려 준다.
const fs = require('node:fs');
const mode = process.argv[2] || 'ok';
const promptFile = process.argv[3];
const out = value => process.stdout.write(JSON.stringify(value) + '\n');
let start = null, buffer = '';
const waiters = [];
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (line.type === 'start') { start = line; run(); }
    else if (line.type === 'tool-result') waiters.shift()?.(line);
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function run() {
  const fromFile = promptFile && fs.existsSync(promptFile) ? fs.readFileSync(promptFile, 'utf8') : null;
  const echo = 'echo:' + (fromFile ?? start.prompt) + ':history=' + start.history.length;
  if (mode === 'refuse') { out({ seq: 1, type: 'error', value: { code: 'NOT_ACCEPTED', message: 'busy' } }); return process.exit(0); }
  if (mode === 'limit') { out({ seq: 1, type: 'limit', value: { resetAt: null } }); return process.exit(0); }
  if (mode === 'badline') { process.stdout.write('not json\n'); return; }
  if (mode === 'reorder') { out({ seq: 2, type: 'text', value: 'B' }); out({ seq: 1, type: 'text', value: 'A' }); out({ seq: 3, type: 'text', value: 'C' }); }
  else out({ seq: 1, type: 'text', value: echo });
  if (mode === 'tool') {
    out({ seq: 2, type: 'tool', value: { name: 'write_file', summary: 'a.txt에 쓰기' } });
    const answer = await new Promise(resolve => waiters.push(resolve));
    out({ seq: 3, type: 'text', value: answer.allowed ? ' tool:allowed' : ' tool:denied' });
    out({ seq: 4, type: 'usage', value: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 } });
    out({ seq: 5, type: 'done' });
    return process.exit(0);
  }
  if (mode === 'disconnect') return process.exit(1);
  if (mode === 'slow') { for (let i = 2; i < 200; i++) { await sleep(50); out({ seq: i, type: 'text', value: '.' }); } }
  out({ seq: mode === 'reorder' ? 4 : 2, type: 'usage', value: { inputTokens: 12, outputTokens: 7 } });
  out({ seq: mode === 'reorder' ? 5 : 3, type: 'done' });
  process.exit(0);
}
