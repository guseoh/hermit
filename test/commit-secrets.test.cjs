// 커밋 전 비밀 값 검사(N4)와 대기열 저장소(A4)·프로젝트 스크립트(N3) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { listProjectScripts } = require('../main/ipc/project-scripts.cjs');

test('커밋 전 비밀 값 검사: 추가된 줄의 토큰·개인 키와 .env 파일을 탐지한다', async () => {
  const { scanSecretLines } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'commit-secrets.mjs')).href);
  const diff = [
    '+++ b/config.js',
    '+const aws = "AKIAIOSFODNN7EXAMPLE";',
    '+const key = "sk-ant-1234567890abcdefghijklmno";',
    '-const old = "AKIAIOSFODNN7EXAMPLE";',
    '+const ok = "normal value";'
  ].join('\n');
  const hits = scanSecretLines(diff, ['.env.local', '.env.example']);
  assert.equal(hits.length, 3);
  assert.equal(hits[0].kind, '.env 파일');
  assert.equal(hits[1].kind, 'AWS 액세스 키');
  assert.equal(hits[2].kind, 'API 키 (sk-)');
});

test('프로젝트 스크립트 목록: package.json과 루트 .ps1을 읽는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-scripts-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', build: 'esbuild' } }));
    fs.writeFileSync(path.join(dir, 'deploy.ps1'), 'Write-Host hi');
    const list = await listProjectScripts(dir);
    assert.ok(list.some(s => s.label === 'npm run test'));
    assert.ok(list.some(s => s.label === '.\\deploy.ps1'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
