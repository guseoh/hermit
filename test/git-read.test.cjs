// 현재 브랜치를 읽는 git이 밖에서 끝나면(릴리스 CI에서 한 번 있었다) 답을 받지 못한 것이다. 그때만 한 번 다시 묻는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { runGit, endedOutside } = require('../main/git-read.cjs');

const branch = ['branch', '--show-current'];
const failure = (code, rest = {}) => Object.assign(new Error('Command failed: git'), { code, signal: null, killed: false, stdout: '', stderr: '', ...rest });
// 답을 차례로 준다. 오류면 던진다.
const answers = (...list) => { const run = async () => { run.calls++; const next = list.shift(); if (next instanceof Error) throw next; return next; }; run.calls = 0; return run; };

test('말없이 코드 1로 끝난 현재 브랜치 읽기는 한 번 다시 묻는다', async () => {
  const run = answers(failure(1), 'main\n');
  assert.equal(await runGit(branch, run), 'main\n');
  assert.equal(run.calls, 2);
});

test('두 번 이어 끝나면 그 오류를 그대로 던진다', async () => {
  const last = failure(1), run = answers(failure(1), last, 'main\n');
  await assert.rejects(runGit(branch, run), error => error === last);
  assert.equal(run.calls, 2);
});

test('git이 스스로 실패했거나 시간이 넘은 것은 다시 묻지 않는다', async () => {
  for (const error of [failure(128, { stderr: 'fatal: not a git repository' }), failure(129, { stderr: 'usage' }), failure(1, { stderr: 'error' }), failure(null, { signal: 'SIGTERM', killed: true }), failure('ENOENT')]) {
    const run = answers(error, 'main\n');
    await assert.rejects(runGit(branch, run), thrown => thrown === error);
    assert.equal(run.calls, 1);
  }
});

test('코드 1이 답인 명령과 저장소를 바꾸는 명령은 다시 부르지 않는다', async () => {
  for (const args of [['rev-parse', '--verify', '--quiet', 'none'], ['show-ref', '--verify', '--quiet', 'refs/heads/x'], ['merge-base', '--is-ancestor', 'a', 'b'], ['merge', '--ff-only', 'x'], ['commit', '-m', 'x'], ['branch', '-D', '--', 'x']]) {
    const run = answers(failure(1), 'x');
    await assert.rejects(runGit(args, run));
    assert.equal(run.calls, 1, args.join(' '));
  }
});

test('실제로 밖에서 끝낸 git은 말없는 코드 1이고, 스스로 실패한 git과 구별된다', { skip: process.platform !== 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-git-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  await assert.rejects(promisify(execFile)('git', ['-C', dir, ...branch], { windowsHide: true, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) } }),
    error => error.code === 128 && !endedOutside(branch, error));
  execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
  // 입력을 기다리는 git을 띄워 두고 끝낸다.
  const ended = await new Promise(resolve => {
    const child = execFile('git', ['-C', dir, 'cat-file', '--batch'], { windowsHide: true }, error => resolve(error));
    child.once('spawn', () => execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}));
  });
  assert.equal(endedOutside(branch, ended), true, JSON.stringify(ended));
});
