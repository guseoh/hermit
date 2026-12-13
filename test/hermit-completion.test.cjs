// H4 자동 완성: hermit-completion.ps1을 실제 PowerShell에서 불러 TabExpansion2로 후보를 본다.
// 명령·하위 명령·매개변수 값·제어 항목·토큰 이름(만료·회수 제외)·독립 작업 ID. 창·서비스가 없어도 빠르게 끝난다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createTokenStore } = require('../main/token-store.cjs');

const script = path.join(__dirname, '..', 'hermit-completion.ps1');

test('hermit 자동 완성 후보', { skip: process.platform !== 'win32', timeout: 60000 }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-comp-'));
  const store = createTokenStore(root);
  store.create({ name: 'ci-bot', allow: ['read'] });
  store.create({ name: 'old-bot', allow: ['read'] });
  store.revoke('old-bot');
  fs.mkdirSync(path.join(root, 'runs', 'background', '0d6f3a7e-1111-4222-8333-444455556666'), { recursive: true });
  const cases = { cmd: 'hermit ru', run: 'hermit run ', start: 'hermit run start c', set: 'hermit control set p', onoff: 'hermit control set input ', revoke: 'hermit token revoke ',
    until: 'hermit run wait x -Until ', job: 'hermit run output 0d6' };
  const lines = Object.entries(cases).map(([key, input]) =>
    `$r = TabExpansion2 -inputScript '${input}' -cursorColumn ${input.length}; '${key}=' + (($r.CompletionMatches | ForEach-Object CompletionText) -join ',')`);
  const ps = `function global:hermit { }\n. '${script}'\n${lines.join('\n')}`;
  const started = Date.now();
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', env: { ...process.env, HERMIT_ROOT: root, HERMIT_STATUS_FILE: '' }, windowsHide: true });
  const got = Object.fromEntries(out.trim().split(/\r?\n/).map(line => { const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)]; }));
  assert.equal(got.cmd, 'runs,run,runtime');
  assert.ok(got.run.startsWith('output,result,wait,input,start,cancel'), got.run);
  assert.ok(got.run.includes('0d6f3a7e-1111-4222-8333-444455556666'), '실행 ID 후보에 독립 작업');
  assert.equal(got.start, 'claude,codex');
  assert.equal(got.set, 'pipelines,providers');
  assert.equal(got.onoff, 'on,off');
  assert.equal(got.revoke, 'ci-bot', '회수한 토큰은 빠진다');
  assert.ok(got.until.startsWith('exit,done,idle,waiting,failed'));
  assert.equal(got.job, '0d6f3a7e-1111-4222-8333-444455556666');
  assert.ok(Date.now() - started < 30000);
});
