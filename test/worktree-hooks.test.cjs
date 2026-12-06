const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeWorktreeHooks, readWorktreeHooks, runWorktreeHooks } = require('../main/worktree-hooks.cjs');

test('normalizeWorktreeHooks & readWorktreeHooks: .hermit/worktree.json 정규화 및 안전 필터링', () => {
  const norm = normalizeWorktreeHooks({
    copyFiles: ['.env.local', 'bad\nline'],
    shareDirs: ['node_modules'],
    postCreate: ['pnpm install', 'drop\r\nnewline', ''],
    preRemove: 'docker compose down'
  });
  assert.deepEqual(norm.copyFiles, ['.env.local']);
  assert.deepEqual(norm.shareDirs, ['node_modules']);
  assert.deepEqual(norm.postCreate, ['pnpm install']);
  assert.deepEqual(norm.preRemove, ['docker compose down']);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-wt-hooks-'));
  try {
    assert.equal(readWorktreeHooks(repo).exists, false);
    fs.mkdirSync(path.join(repo, '.hermit'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.hermit', 'worktree.json'), JSON.stringify({
      postCreate: ['Write-Output hook-ok'],
      preRemove: ['Write-Output bye']
    }), 'utf8');
    const loaded = readWorktreeHooks(repo);
    assert.equal(loaded.exists, true);
    assert.deepEqual(loaded.postCreate, ['Write-Output hook-ok']);
    assert.deepEqual(loaded.preRemove, ['Write-Output bye']);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('runWorktreeHooks: PowerShell 훅 명령 순차 실행', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-wt-run-'));
  try {
    const res = await runWorktreeHooks(dir, ['Write-Output "m4-hook-pass"']);
    assert.equal(res.ok, true);
    assert.match(res.results[0].stdout, /m4-hook-pass/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
