// 앱이 정말 멈췄을 때 화면 시험의 기록에 이름·원래 오류·앱 출력이 남는지 본다. 실제 창을 띄우고 1분 반쯤 걸려 npm test에는 넣지 않는다.
// 실행: node test/smoke-stall-check.cjs
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const fixture = path.join(__dirname, 'fixtures', 'stall');
const env = { ...process.env, HERMIT_SMOKE_DIR: path.join(fixture, 'smoke'), HERMIT_SMOKE_ONLY: '',
  NODE_OPTIONS: '--require=' + JSON.stringify(path.join(fixture, 'main.cjs')) };
delete env.HERMIT_SMOKE_KEEP_GOING; // CI의 핵심 시험과 같은 방식(첫 실패에서 멈춤)
const run = spawnSync(process.execPath, [path.join(__dirname, 'ui-smoke.cjs')], { env, encoding: 'utf8', timeout: 5 * 60 * 1000, windowsHide: true });
const out = run.stdout + run.stderr;
console.log(out);

assert.equal(run.status, 1, '멈춘 시험은 실패로 끝나야 한다');
const at = pattern => { const index = out.search(pattern); assert.notEqual(index, -1, '기록에 없음: ' + pattern); return index; };
at(/^SMOKE-RUN hang\.cjs$/m);
at(/^SMOKE-STALL hang\.cjs 답 없음: "본문 명령"$/m);
at(/^SMOKE-STALL hang\.cjs 메인 프로세스: 살아 있음 · DevTools 답 없음\(3초\)/m);
at(/^ {2}\| STALL-MARK 메인을 세움 <프로필>\\stall-now token=/m);
const body = at(/^SMOKE-FAIL hang\.cjs :: DevTools command timed out: "본문 명령" @ .*hang\.cjs:6:/m);
const cleanup = at(/^SMOKE-FAIL hang\.cjs 정리 중 오류 :: DevTools command timed out: "정리 명령" @ .*hang\.cjs:8:/m);
assert.ok(body < cleanup, '원래 오류를 먼저 적는다');
at(/^화면 시험 실패: hang\.cjs$/m);
assert.doesNotMatch(out, /ghp_/, '토큰이 그대로 찍혔다');
assert.ok(!out.toLowerCase().includes(os.homedir().toLowerCase()), '홈 폴더가 그대로 찍혔다');
console.log('멈춤 기록 확인 통과');
