// T26 모의 원격 에이전트(HERMIT_REMOTE_TEST=1일 때만 실행기가 'fake' 종류로 띄움). 프롬프트(표준 입력)에
// slow가 있으면 느리게 40줄, fail이 있으면 종료 코드 2. 작업 폴더에 agent-output.txt를 만든다(H6 결과 회수 시험).
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', async () => {
  const slow = /slow/.test(input);
  fs.writeFileSync('agent-output.txt', 'made by fake agent: ' + input.split('\n')[0] + '\n');
  const n = slow ? 40 : 5;
  for (let i = 1; i <= n; i++) { process.stdout.write('line-' + i + '\n'); await new Promise(r => setTimeout(r, slow ? 150 : 30)); }
  process.exit(/fail/.test(input) ? 2 : 0);
});
