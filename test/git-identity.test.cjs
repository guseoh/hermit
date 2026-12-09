const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const identity = require('../main/git-identity.cjs');

test('gh auth status: 계정·프로토콜·범위만 읽고 토큰은 남기지 않는다', () => {
  const text = 'github.com\n  ✓ Logged in to github.com account octo-cat (keyring)\n  - Active account: true\n' +
    '  - Git operations protocol: https\n  - Token: gho_************************************\n  - Token scopes: \'gist\', \'read:org\', \'repo\'\n';
  const parsed = identity.parseGhAuthStatus(text, 0);
  assert.deepEqual(parsed, { loggedIn: true, account: 'octo-cat', protocol: 'https', scopes: ['gist', 'read:org', 'repo'] });
  assert.ok(!JSON.stringify(parsed).includes('gho_'));
  const out = identity.parseGhAuthStatus('You are not logged into any GitHub hosts. To log in, run: gh auth login', 1);
  assert.equal(out.loggedIn, false);
  assert.equal(out.account, null);
});

test('원격 URL: https 사용자 정보(토큰)는 버리고 호스트·프로토콜·소유자를 읽는다', () => {
  assert.deepEqual(identity.parseRemoteUrl('https://user:secret@github.com/guseoh/hermit.git'),
    { host: 'github.com', protocol: 'https', owner: 'guseoh', repo: 'hermit' });
  assert.deepEqual(identity.parseRemoteUrl('git@github.com:guseoh/hermit.git'), { host: 'github.com', protocol: 'ssh', owner: 'guseoh', repo: 'hermit' });
  assert.deepEqual(identity.parseRemoteUrl('ssh://git@gitlab.example.com:2222/a/b.git'), { host: 'gitlab.example.com', protocol: 'ssh', owner: 'a', repo: 'b' });
  assert.equal(identity.parseRemoteUrl('C:/repos/x').protocol, 'file');
  assert.equal(identity.parseRemoteUrl(''), null);
  assert.ok(!JSON.stringify(identity.parseRemoteUrl('https://user:secret@github.com/a/b')).includes('secret'));
});

test('설정 출처: scope·origin·값을 나눈다', () => {
  assert.deepEqual(identity.parseConfigOrigin('local\tfile:.git/config\ta@b.io\n'), { value: 'a@b.io', scope: 'local', origin: '.git/config' });
  assert.equal(identity.parseConfigOrigin(''), null);
});

test('경고: 기대 이메일은 비어 있으면 검사하지 않고, 다르면 경고만 한다', () => {
  const base = { gh: { installed: true, loggedIn: true, scopes: ['repo'] }, remote: { host: 'github.com', protocol: 'https' }, commit: { email: 'Me@Example.com' } };
  assert.deepEqual(identity.identityWarnings(base, ''), []);
  assert.deepEqual(identity.identityWarnings(base, 'me@example.com'), []);
  assert.deepEqual(identity.identityWarnings(base, 'noreply@users.noreply.github.com').map(item => item.id), ['email-rule']);
  assert.deepEqual(identity.identityWarnings({ ...base, workflowFiles: true }, '').map(item => item.id), ['gh-scope']);
  assert.deepEqual(identity.identityWarnings({ ...base, gh: { installed: true, loggedIn: false } }, '').map(item => item.id), ['gh-login']);
  assert.deepEqual(identity.identityWarnings({ ...base, remote: { host: 'github.com', protocol: 'ssh' }, ssh: { ok: false } }, '').map(item => item.id), ['ssh']);
});

test('이메일 가리기와 상태 한 줄', () => {
  assert.equal(identity.maskEmail('guseoh@example.com'), 'gu…@example.com');
  assert.equal(identity.redact('author a.b@x.io failed'), 'author a.…@x.io failed');
  const line = identity.summaryLine({ gh: { loggedIn: true, account: 'octo' }, remote: { host: 'github.com', protocol: 'https' }, commit: { email: 'octo@example.com' } });
  assert.equal(line, 'github.com · octo · https · 커밋 octo…');
});

test('서비스: 실행기를 인자 배열로만 부르고 5분 캐시를 쓴다, SSH는 BatchMode', async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-identity-')));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'local@example.com']);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/a/b.git']);
  const calls = [];
  let clock = 0;
  const real = (file, args, options) => new Promise(resolve => require('node:child_process').execFile(file, args, { windowsHide: true },
    (error, stdout, stderr) => resolve({ code: error ? 1 : 0, stdout: String(stdout), stderr: String(stderr), missing: error?.code === 'ENOENT' })));
  const runner = async (file, args, options) => {
    calls.push([file, ...args]);
    assert.ok(Array.isArray(args));
    if (file === 'gh') return { code: 0, stdout: '', stderr: '✓ Logged in to github.com account octo (keyring)\n- Git operations protocol: https\n- Token scopes: \'repo\'' };
    if (file === 'ssh') return { code: 1, stdout: '', stderr: 'Hi octo! You\'ve successfully authenticated, but GitHub does not provide shell access.' };
    return real(file, args, options);
  };
  const service = identity.createIdentityService({ runner, now: () => clock, env: {} });
  const first = await service.identity(dir);
  assert.equal(first.commit.email, 'local@example.com');
  assert.equal(first.commit.emailScope, 'local');
  assert.equal(first.remote.host, 'github.com');
  assert.equal(first.remoteVia, 'gh');
  assert.equal(first.remoteAccount, 'octo');
  const count = calls.length;
  await service.identity(dir);
  assert.equal(calls.length, count, '5분 안에는 다시 실행하지 않는다');
  clock += identity.CACHE_MS + 1;
  await service.identity(dir);
  assert.ok(calls.length > count);
  const ssh = await service.sshCheck(dir, 'github.com');
  assert.deepEqual([ssh.ok, ssh.account], [true, 'octo']);
  const sshCall = calls.find(call => call[0] === 'ssh');
  assert.ok(sshCall.includes('BatchMode=yes'));
  await assert.rejects(service.sshCheck(dir, '-oProxyCommand=x'));
  await assert.rejects(service.identity('relative/path'));
  fs.rmSync(dir, { recursive: true, force: true });
});
