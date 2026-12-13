// H2 범위 토큰 저장소: 만들기(비밀값 한 번)·검증·만료·회수·이름 충돌·프로젝트 안 판정. 파일에는 해시만.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTokenStore, within, parseExpires } = require('../main/token-store.cjs');
const audit = require('../main/control-audit.cjs');

test('만들기·검증·회수, 파일에는 비밀값이 없다', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-tok-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-tok-p-'));
  let clock = 1_000_000;
  const store = createTokenStore(root, { now: () => clock });
  const made = store.create({ name: 'ci', project, allow: ['read', 'input'], expires: '15m' });
  assert.match(made.secret, /^hmt_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
  assert.equal(made.token.status, 'active');
  assert.ok(!fs.readFileSync(store.file, 'utf8').includes(made.secret.slice(13)), '비밀값은 저장하지 않는다');
  assert.deepEqual(store.verify(made.secret).allow, ['read', 'input']);
  assert.equal(store.verify(made.secret.slice(0, -1) + (made.secret.endsWith('A') ? 'B' : 'A')), null, '한 글자 틀리면 거절');
  assert.equal(store.verify('nope'), null);
  assert.equal(store.create({ name: 'ci', allow: ['read'] }).error.code, 'conflict');
  assert.equal(store.create({ allow: ['root'] }).error.code, 'usage');
  assert.equal(store.create({ allow: ['read'], project: 'relative' }).error.code, 'usage');
  assert.equal(store.create({ allow: ['read'], expires: '99y' }).error.code, 'usage');
  clock += 16 * 60e3;
  assert.equal(store.verify(made.secret), null, '만료');
  assert.equal(store.list()[0].status, 'expired');
  const second = store.create({ name: 'ci', allow: ['start'] });
  assert.ok(store.verify(second.secret));
  assert.equal(store.revoke('ci').status, 'revoked');
  assert.equal(store.verify(second.secret), null, '회수');
  assert.equal(store.revoke('ci'), null);
});

test('프로젝트 안 판정과 만료 읽기', () => {
  const base = path.join(os.tmpdir(), 'Proj');
  assert.equal(within(base, path.join(base, 'sub', 'x')), true);
  assert.equal(within(base, base), true);
  assert.equal(within(base, base + '-other'), false, '이름이 앞부분만 같은 폴더는 밖');
  assert.equal(within(null, 'C:\\anything'), true);
  if (process.platform === 'win32') assert.equal(within(base.toUpperCase(), path.join(base.toLowerCase(), 'a')), true);
  assert.equal(parseExpires('90m'), 90 * 60e3);
  assert.equal(parseExpires(''), 60 * 60e3);
  assert.equal(parseExpires('0m'), null);
});

test('감사 기록: 돌림 파일까지 최근 순서로 읽고 거른다', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-audit-'));
  audit.append(root, { origin: 'cli', op: 'pty-input', target: 'a', ok: true, code: 'x' });
  audit.append(root, { origin: 'mcp', op: 'pty-launch', target: 'b', ok: false, code: 'control-off', token: 'ci' });
  fs.appendFileSync(audit.file(root), '{broken\n');
  const all = audit.read(root);
  assert.deepEqual(all.map(e => [e.origin, e.op, e.code]), [['cli', 'pty-input', null], ['mcp', 'pty-launch', 'control-off']]);
  assert.deepEqual(audit.read(root, { origin: 'mcp' }).map(e => e.token), ['ci']);
  fs.renameSync(audit.file(root), audit.file(root) + '.1');
  audit.append(root, { origin: 'cli', op: 'pty-close', ok: true });
  assert.deepEqual(audit.read(root, { last: 2 }).map(e => e.op), ['pty-launch', 'pty-close']);
});
