// Codex 한도 조회 연결(codex-host.cjs) 테스트. 가짜 app-server로 조회·갱신 알림·재시작·유휴 종료를 확인한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { CodexHost } = require('../codex-host.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-codex-server.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, limit = 3000) {
  const start = Date.now();
  while (!check() && Date.now() - start < limit) await sleep(20);
  return check();
}

function createHost() {
  let starts = 0;
  const broadcasts = [];
  const host = new CodexHost({
    home: os.tmpdir(),
    clientInfo: { name: 'test', title: 'test', version: '0' },
    start: async () => { starts++; return [process.execPath, [fake], {}]; },
    broadcast: event => broadcasts.push(event)
  });
  return { host, broadcasts, starts: () => starts };
}

test('한도를 조회하면 서버를 띄우고, 갱신 알림은 broadcast로 보낸다', async () => {
  const { host, broadcasts, starts } = createHost();
  try {
    assert.equal((await host.request('account/rateLimits/read')).rateLimits.primary.usedPercent, 12);
    assert.ok(await until(() => broadcasts.some(event => event.method === 'account/rateLimits/updated')));
    assert.equal(broadcasts.at(-1).params.rateLimits.primary.usedPercent, 13);
    await host.request('account/rateLimits/read');
    assert.equal(starts(), 1, '띄운 서버를 다시 쓴다');
  } finally { await host.shutdown(); }
});

test('동시에 조회해도 서버는 한 번만 시작한다', async () => {
  const { host, starts } = createHost();
  try {
    await Promise.all([1, 2, 3].map(() => host.request('account/rateLimits/read')));
    assert.equal(starts(), 1);
  } finally { await host.shutdown(); }
});

test('서버가 끝나면 다음 조회 때 다시 띄운다', async () => {
  const { host, starts } = createHost();
  try {
    await host.request('account/rateLimits/read');
    host.request('fake/crash').catch(() => {});
    assert.ok(await until(() => !host.running), '끊김을 알아챈다');
    await host.request('account/rateLimits/read');
    assert.equal(starts(), 2);
  } finally { await host.shutdown(); }
});

test('쓰지 않으면 유휴 시간 뒤 내린다', async () => {
  const { host } = createHost();
  host.idleShutdownMs = 150;
  try {
    await host.request('account/rateLimits/read');
    assert.equal(host.running, true);
    assert.ok(await until(() => !host.running, 2000), '유휴 종료');
  } finally { await host.shutdown(); }
});
