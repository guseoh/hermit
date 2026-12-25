// 멈춤 기록 시험용. NODE_OPTIONS=--require로 앱의 메인 프로세스에 실린다. 신호 파일이 생기면 오류 한 줄을 남기고 메인을 통째로 세운다.
const fs = require('node:fs');
const path = require('node:path');

if (process.type === 'browser' && process.env.AGENT_WORKBENCH_PROFILE) {
  const signal = path.join(process.env.AGENT_WORKBENCH_PROFILE, 'stall-now');
  const timer = setInterval(() => {
    if (!fs.existsSync(signal)) return;
    clearInterval(timer);
    fs.writeSync(2, 'STALL-MARK 메인을 세움 ' + signal + ' token=' + 'ghp_' + 'x'.repeat(36) + '\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 60 * 1000);
  }, 100);
}
