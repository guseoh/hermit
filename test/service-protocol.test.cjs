// T21: 공통 형식·버전 협상·명령 분류·오류표·요청 ID 중복 응답·프로젝트 범위·단일 입력 소유권.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const p = require('../main/service/protocol.cjs');

const id = () => p.newId();

test('버전 협상: 가장 높은 공통 버전, 공통이 없으면 null', () => {
  assert.equal(p.negotiate([1, 2]), 2);
  assert.equal(p.negotiate([1]), 1);
  assert.equal(p.negotiate([3, 4]), null);
  assert.equal(p.negotiate('2'), null);
  assert.deepEqual(p.PROTOCOLS, [2, 1]);
});

test('명령 분류: 읽기·보고·실행·GUI 전용이 겹치지 않고, hermit.ps1의 v1 명령 16개가 모두 분류된다', () => {
  const all = Object.values(p.classes).flatMap(set => [...set]);
  assert.equal(new Set(all).size, all.length, '한 명령은 한 분류에만');
  const v1 = ['agent-start', 'browser', 'focus', 'focus-direction', 'layout', 'pipeline', 'prompt', 'rename', 'resolve', 'runtime', 'send-keys', 'spaces', 'spawn', 'status', 'tail', 'wait'];
  for (const op of v1) assert.ok(p.classify(op), op);
  assert.equal(p.classify('focus'), 'gui');
  assert.equal(p.classify('input'), 'exec');
  assert.equal(p.classify('status'), 'read');
  assert.equal(p.classify('run-start'), 'report');
  assert.equal(p.classify('teleport'), null);
});

test('v2 형식 검사: 버전·ID·분류·범위(실행 명령은 project 필수)', () => {
  assert.equal(p.validate({ v: 1, id: id(), op: 'status' }), 'unsupported-version');
  assert.equal(p.validate({ v: 2, id: 'x', op: 'status' }), 'invalid');
  assert.equal(p.validate({ v: 2, id: id(), op: 'teleport' }), 'unknown-op');
  assert.equal(p.validate({ v: 2, id: id(), op: 'status' }), null);
  assert.equal(p.validate({ v: 2, id: id(), op: 'pty-input', data: { text: 'x' } }), 'invalid', '범위 없음');
  assert.equal(p.validate({ v: 2, id: id(), op: 'pty-input', scope: { project: 'C:\\repo' }, data: { text: 'x' } }), null);
  assert.equal(p.validate({ v: 2, id: id(), op: 'pty-input', scope: { project: 'C:\\repo' }, data: [] }), 'invalid');
  assert.equal(p.validate({ v: 2, id: id(), op: 'pty-input', scope: { project: 'C:\\repo' }, expect: { seq: 'a' } }), 'invalid');
  assert.equal(p.validate({ v: 2, id: id(), op: 'shutdown' }), null, 'shutdown은 서비스 전체 명령');
});

test('오류표: 코드마다 재시도 가능 여부, 모르는 코드는 failed', () => {
  assert.equal(p.error('busy').retryable, true);
  assert.equal(p.error('out-of-scope').retryable, false);
  assert.equal(p.error('nope').code, 'failed');
  const response = p.fail('r1', 'no-gui');
  assert.deepEqual(response, { v: 2, re: 'r1', ok: false, error: { code: 'no-gui', message: '연결된 창이 없습니다.', retryable: true, exit: 4 } });
  assert.deepEqual(p.reply('r2', { a: 1 }), { v: 2, re: 'r2', ok: true, result: { a: 1 } });
});

test('프로젝트 키: 구분자·대소문자·끝 구분자를 맞추고 다른 폴더는 다르다', () => {
  assert.ok(p.sameProject('C:\\Repo\\App\\', 'c:/repo/app'));
  assert.ok(!p.sameProject('C:\\repo\\app', 'C:\\repo\\app2'));
  assert.ok(!p.sameProject('', ''));
  assert.equal(p.projectKey('C:'), 'c:\\');
});

test('요청 ID 응답 캐시: 같은 ID는 같은 응답, 만료·개수 상한', () => {
  let time = 0;
  const cache = p.createReplayCache({ max: 2, ttl: 100, now: () => time });
  cache.set('a', { ok: 1 });
  assert.deepEqual(cache.get('a'), { ok: 1 });
  cache.set('b', 2); cache.set('c', 3);
  assert.equal(cache.get('a'), null, '가장 오래된 것부터 밀려난다');
  time = 200;
  assert.equal(cache.get('c'), null, '만료');
});

test('입력 소유권: 하나만, 만료되면 풀리고, 넘겨받기는 takeover로만, 연결이 끊기면 모두 푼다', () => {
  let time = 0;
  const leases = p.createLeases({ now: () => time, leaseMs: 1000 });
  assert.equal(leases.claim('g1', 'gui').ok, true);
  assert.deepEqual(leases.claim('g1', 'cli'), { ok: false, code: 'busy', owner: 'gui' });
  assert.equal(leases.check('g1', 'cli').ok, false);
  assert.equal(leases.check('g1', 'gui').ok, true);
  assert.equal(leases.claim('g1', 'cli', { takeover: true }).ok, true);
  assert.equal(leases.owner('g1'), 'cli');
  time = 2000;
  assert.equal(leases.owner('g1'), null, '만료');
  leases.claim('g2', 'cli'); leases.claim('g3', 'cli');
  leases.drop('cli');
  assert.equal(leases.owner('g2'), null);
  assert.equal(leases.release('g3', 'gui'), true, '없는 소유권 해제는 성공');
});

test('줄 읽기: 조각으로 와도 줄마다 한 번, BOM 제거, 깨진 줄은 null, 상한 초과는 알림', () => {
  const lines = [];
  let overflow = 0;
  const read = p.lineReader(m => lines.push(m), { maxLine: 20, onOverflow: () => overflow++ });
  read('{"a":'); read('1}\n\ufeff{"b":2}\n'); read('nope\n');
  assert.deepEqual(lines, [{ a: 1 }, { b: 2 }, null]);
  read('x'.repeat(30));
  assert.equal(overflow, 1);
});
