// 검사 판정(설계 5.1): 종료 코드 0이 곧 통과는 아니다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/check-report.mjs')).href);
const same = { head: 'a'.repeat(40), tree: 'b'.repeat(40) };

test('시험 실행기마다 건수를 읽고, 읽지 못한 것과 0건을 나눈다', async () => {
  const { parseTestCounts } = await load();
  const of = text => { const c = parseTestCounts(text); return c && [c.total, c.failed, c.skipped, c.ran]; };
  assert.deepEqual(of('\x1b[34mℹ tests 12\x1b[39m\nℹ pass 10\nℹ fail 1\nℹ cancelled 0\nℹ skipped 1\nℹ todo 0\n'), [12, 1, 1, 11]);
  assert.deepEqual(of('# tests 0\r\n# pass 0\r\n# fail 0\r\n'), [0, 0, 0, 0]);
  assert.deepEqual(of('Tests:       1 failed, 2 skipped, 3 passed, 6 total\nTime: 1 s'), [6, 1, 2, 4]);
  assert.deepEqual(of('      Tests  1 failed | 3 passed (4)\n'), [4, 1, 0, 4]);
  assert.deepEqual(of('[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 1, Time elapsed: 0.1 s\n[INFO] Tests run: 5, Failures: 1, Errors: 1, Skipped: 1\n'), [5, 2, 1, 4]);
  assert.deepEqual(of('Passed!  - Failed:     0, Passed:     3, Skipped:     1, Total:     4, Duration: 1 s'), [4, 0, 1, 3]);
  assert.deepEqual(of('test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured\ntest result: ok. 0 passed; 0 failed; 0 ignored'), [4, 0, 1, 3]);
  assert.deepEqual(of('===== 1 failed, 3 passed, 2 skipped in 0.12s ====='), [6, 1, 2, 4]);
  assert.deepEqual(of('===== no tests ran in 0.01s ====='), [0, 0, 0, 0]);
  assert.deepEqual(of('  5 passing (20ms)\n  2 pending\n'), [7, 0, 2, 5]);
  assert.deepEqual(of('No tests found, exiting with code 0'), [0, 0, 0, 0]);
  assert.equal(parseTestCounts('Build succeeded.'), null);
});

test('시험 명령인지는 명령에서 알아본다', async () => {
  const { isTestCommand } = await load();
  for (const command of ['npm test', 'npm run test:unit', 'node --test test/a.cjs', 'npx vitest run', '.\\gradlew.bat test', './mvnw -q verify', 'python -m pytest', 'cd api; npm test']) assert.equal(isTestCommand(command), true, command);
  for (const command of ['npm run build', 'npm run lint', 'npx tsc --noEmit', 'node build-tests.js', 'npm run testing-server', 'dotnet build']) assert.equal(isTestCommand(command), false, command);
});

test('종료 코드 0이어도 코드가 바뀌었거나 시험이 0건이면 통과가 아니다', async () => {
  const { judgeCheck } = await load();
  const run = extra => { const r = judgeCheck({ exitCode: 0, before: same, after: same, command: 'npm run lint', ...extra }); return [r.result, r.reason]; };
  assert.deepEqual(run({}), ['통과', '']);
  assert.deepEqual(run({ after: { ...same, tree: 'c'.repeat(40) } }), ['판정 불가', 'changed']);
  assert.deepEqual(run({ after: { ...same, head: 'c'.repeat(40) } }), ['판정 불가', 'changed'], '내용이 같아도 커밋이 옮겨졌으면 다른 대상이다');
  assert.deepEqual(run({ before: null }), ['판정 불가', 'no-target']);
  assert.deepEqual(run({ after: null }), ['판정 불가', 'no-target']);
  assert.deepEqual(run({ command: 'npm test', output: '# tests 0' }), ['판정 불가', 'no-tests']);
  assert.deepEqual(run({ command: 'npm test', output: '# tests 3\n# skipped 3' }), ['판정 불가', 'no-tests'], '모두 건너뛴 것도 0건이다');
  assert.deepEqual(run({ command: 'npm test', output: '# tests 3' }), ['통과', '']);
  assert.deepEqual(run({ command: 'npm test', output: 'ok' }), ['통과', ''], '요구하지 않았으면 건수를 못 읽어도 종료 코드를 따른다');
  assert.deepEqual(run({ command: './run.ps1', needs: 'tests', output: 'ok' }), ['판정 불가', 'no-counts']);
  assert.deepEqual(run({ exitCode: 1, after: { ...same, tree: 'c'.repeat(40) } }), ['실패', 'changed']);
  assert.deepEqual(run({ exitCode: 125 }), ['판정 불가', 'not-run']);
  assert.deepEqual(run({ exitCode: null, timedOut: true }), ['판정 불가', 'timeout']);
});

test('화면의 검사 상태는 일곱 가지이고, 대조하기 전에는 통과라고 하지 않는다', async () => {
  const { checkState, profileVersion } = await load();
  const ok = { result: '통과', tree: same.tree, command: 'npm test' };
  const of = (...args) => checkState(...args).state;
  assert.equal(of(null), 'none');
  assert.equal(of(null, { registered: true }), 'pending');
  assert.equal(of(ok, { running: true }), 'running');
  assert.equal(of(ok, { current: same.tree }), 'passed');
  assert.deepEqual([of(ok), checkState(ok).reason], ['unknown', 'comparing']);
  assert.equal(of(ok, { current: 'd'.repeat(40) }), 'changed');
  assert.equal(of({ ...ok, result: '실패' }, { current: same.tree }), 'failed');
  assert.equal(of({ ...ok, result: '실패' }, { current: 'd'.repeat(40) }), 'changed');
  assert.equal(of({ ...ok, tree: undefined }, { current: same.tree }), 'unknown', '무엇을 검사했는지 모르는 옛 기록');
  assert.equal(of({ ...ok, result: '판정 불가', reason: 'no-tests' }, { current: same.tree }), 'unknown');
  assert.equal(of({ result: '건너뜀' }), 'none');
  assert.equal(of(ok, { current: same.tree, profile: { command: 'npm test' } }), 'passed');
  assert.equal(checkState(ok, { current: same.tree, profile: { command: 'npm run lint' } }).reason, 'profile-changed');
  assert.notEqual(profileVersion('npm test'), profileVersion('npm test', 'tests'));
});

test('삭제된 검사 프로필을 같은 폴더의 다른 명령으로 대체하지 않는다', async () => {
  const { selectCheckProfile } = await import('../renderer/core/check-report.mjs');
  const list = [{ name: '기본', command: 'first' }, { name: '전체', command: 'second' }];
  assert.equal(selectCheckProfile(list, '삭제됨'), null);
  assert.equal(selectCheckProfile([], ''), null);
  assert.equal(selectCheckProfile(list, ''), list[0]);
  assert.equal(selectCheckProfile(list, '전체'), list[1]);
  assert.equal(selectCheckProfile([...list, list[1]], '전체'), null);
});
