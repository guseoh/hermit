// 화면 시험이 실패하거나 멈췄을 때의 기록. 실제 창으로 보는 것은 test/smoke-stall-check.cjs다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createCleaner, failureLines, inspectMain, loadScenario, tail, traceFinally } = require('./smoke-trace.cjs');

const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-trace-')), 'smoke');
fs.mkdirSync(folder);
let count = 0;
async function runScenario(body, ctx = {}) {
  const file = path.join(folder, ++count + '.cjs');
  fs.writeFileSync(file, 'module.exports = async ctx => {\n' + body + '\n};\n');
  return loadScenario(file)(ctx).then(value => ({ value }), error => ({ error, file }));
}

test('finally에서 난 오류가 본문의 오류를 가리지 않는다', async () => {
  const { error } = await runScenario(`try { throw new Error('원래 오류'); } finally { await null; throw new Error('정리 오류'); }`);
  assert.equal(error.message, '정리 오류');
  assert.equal(error.bodyError.message, '원래 오류');
  const lines = failureLines('a.cjs', error);
  assert.match(lines[0], /^SMOKE-FAIL a\.cjs :: 원래 오류 @ .*smoke.\d+\.cjs:2:/);
  assert.match(lines[1], /^SMOKE-FAIL a\.cjs 정리 중 오류 :: 정리 오류 @ .*smoke.\d+\.cjs:2:/);
  assert.equal(lines.length, 2);
});

test('catch로 바꿔 던진 오류와 겹친 finally도 순서대로 모두 남는다', async () => {
  const { error } = await runScenario(`
    try {
      try { throw new Error('가'); } catch (e) { throw new Error(e.message + '나'); } finally { throw new Error('다'); }
    } finally { throw new Error('라'); }`);
  assert.deepEqual(failureLines('b.cjs', error).map(line => /:: (\S+)/.exec(line)[1]), ['가나', '다', '라']);
});

test('처리한 오류와 오류 없는 본문은 원래 오류로 남기지 않는다', async () => {
  const only = await runScenario(`try { await null; } finally { throw new Error('정리만'); }`);
  assert.equal(only.error.bodyError, undefined);
  const handled = await runScenario(`
    try { try { throw new Error('처리함'); } finally { ctx.cleaned = true; } } catch {}
    try { ctx.ran = true; } finally { throw new Error('뒤 정리'); }`, {});
  assert.deepEqual(failureLines('c.cjs', handled.error).length, 1);
  // 정리가 성공하면 원래 오류가 그대로 나온다.
  const plain = await runScenario(`try { throw new TypeError('그대로'); } finally { await null; }`);
  assert.ok(plain.error instanceof TypeError);
  // 값·return·루프 제어는 그대로다.
  assert.equal((await runScenario(`for (const n of [1, 2, 3]) { try { if (n < 2) continue; return n; } finally { ctx.n = n; } }`)).value, 2);
});

test('모든 시나리오를 그대로 읽을 수 있고, 페이지에서 도는 문자열 코드는 바뀌지 않는다', () => {
  const smoke = path.join(__dirname, 'smoke');
  for (const name of fs.readdirSync(smoke).filter(file => file.endsWith('.cjs'))) {
    const source = fs.readFileSync(path.join(smoke, name), 'utf8'), traced = traceFinally(source);
    assert.doesNotThrow(() => new vm.Script('(function (exports, require, module, __filename, __dirname) {' + traced + '\n})', { filename: name }));
    assert.equal(traced.split('\n').length, source.split('\n').length, name + ': 줄 번호가 달라졌다');
  }
  const page = 'await evaluate(`try { a(); } finally { b(); }`);';
  assert.equal(traceFinally('async () => { ' + page + ' }'), 'async () => { ' + page + ' }');
});

test('개인 경로와 비밀 값은 가린다', () => {
  const clean = createCleaner({ '<저장소>': 'C:\\Users\\someone\\work\\hermit', '<프로필>': 'C:\\Users\\someone\\AppData\\Local\\Temp\\ht-1\\hermit-ui-2' }, 'C:\\Users\\someone');
  const token = 'ghp_' + 'a'.repeat(36);
  const out = clean(['C:\\Users\\someone\\work\\hermit\\main.cjs:3', 'file:///C:/Users/someone/work/hermit/index.html', '{"cwd":"C:\\\\Users\\\\someone\\\\AppData\\\\Local\\\\Temp\\\\ht-1\\\\hermit-ui-2\\\\work"}',
    'C:\\Users\\someone\\Documents', 'C:\\Users\\SOMEON~1\\AppData', token].join('\n'));
  assert.doesNotMatch(out, /someone|SOMEON~1|ghp_/i);
  assert.match(out, /^<저장소>\\main\.cjs:3$/m);
  assert.match(out, /<저장소>\/index\.html/);
  assert.match(out, /"cwd":"<프로필>\\\\work"/);
});

test('tail은 마지막 줄만 남긴다', () => {
  assert.deepEqual(tail('1\n2\r\n3\n\n', 2), ['2', '3']);
  assert.deepEqual(tail('', 2), []);
});

// DevTools처럼 답하는 자식을 띄운다. 멈추라고 하면 이벤트 루프를 통째로 막는다.
async function fakeApp(t) {
  const child = spawn(process.execPath, ['-e', `
    const server = require('node:http').createServer((q, r) => r.end('{}'));
    server.listen(0, '127.0.0.1', () => console.log(server.address().port));
    process.stdin.once('data', () => { console.log('blocked'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); });`], { stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  const [port] = await once(child.stdout, 'data');
  return { child, port: Number(String(port)) };
}

test('메인 프로세스가 답하는지, 살아 있지만 멈췄는지, 끝났는지 가른다', async t => {
  const { child, port } = await fakeApp(t);
  assert.match(await inspectMain({ child, port, ms: 1000 }), /^살아 있음 · DevTools 답함/);
  child.stdin.write('x');
  await once(child.stdout, 'data');
  const stuck = await inspectMain({ child, port, ms: 1000 });
  assert.match(stuck, /^살아 있음 · DevTools 답 없음\(1초\)/);
  if (process.platform === 'win32') assert.match(stuck, /CPU 1초에 \d+ms · 메인 스레드 Wait\/\w+/);
  child.kill();
  await once(child, 'exit');
  assert.match(await inspectMain({ child, port, ms: 1000 }), /^끝남\(.+\)$/);
});
