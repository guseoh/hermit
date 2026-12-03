// agy 상태 훅(main/ipc/agent-extra.cjs, agent-hooks.cjs) 설치·상태·제거 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { agyHooksStatus, agyHooksInstall, agyHooksRemove } = require('../main/ipc/agent-extra.cjs');
const { events } = require('../agent-hooks.cjs');

test('agy 상태 훅 묶음(hermit-status)을 기존 hooks.json을 보존하며 설치·제거한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agy-hooks-'));
  const filePath = path.join(dir, 'hooks.json');
  try {
    fs.writeFileSync(filePath, JSON.stringify({ 'other-tool': { Stop: [] } }));
    assert.equal(agyHooksStatus({ filePath }).installed, false);

    agyHooksInstall({ filePath, script: 'C:\\app\\agent-hook.ps1' });
    assert.equal(agyHooksStatus({ filePath }).installed, true);
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.ok(saved['other-tool'], '기존 다른 도구 훅은 보존돼야 한다');
    assert.ok(saved['hermit-status'].PreInvocation);
    assert.ok(saved['hermit-status'].Stop);

    agyHooksRemove({ filePath });
    assert.equal(agyHooksStatus({ filePath }).installed, false);
    const after = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.ok(after['other-tool']);
    assert.equal(after['hermit-status'], undefined);

    assert.equal(events.get('agy-start'), 'working');
    assert.equal(events.get('agy-stop'), 'done');
    assert.equal(events.get('agy-error'), 'failed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agy 훅 스크립트는 데이터 폴더의 고정 사본을 쓰고, 예전 경로를 가리키는 묶음은 시작할 때 고친다', () => {
  const { stableHookScript, refreshAgyHooks } = require('../main/ipc/agent-extra.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-stable-'));
  try {
    const source = path.join(dir, 'app', 'agent-hook.ps1');
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, 'v1');
    const userData = path.join(dir, 'data');
    const stable = stableHookScript(userData, source);
    assert.equal(stable, path.join(userData, 'shell', 'agent-hook.ps1'));
    assert.equal(fs.readFileSync(stable, 'utf8'), 'v1');
    fs.writeFileSync(source, 'v2');
    stableHookScript(userData, source);
    assert.equal(fs.readFileSync(stable, 'utf8'), 'v2', '앱이 바뀌면 사본도 맞춘다');

    const filePath = path.join(dir, 'hooks.json');
    assert.deepEqual(refreshAgyHooks({ filePath, userData, source }), { installed: false, rewritten: false }, '설치하지 않았으면 건드리지 않는다');
    agyHooksInstall({ filePath, script: path.join(dir, 'old-install', 'agent-hook.ps1') });
    assert.deepEqual(refreshAgyHooks({ filePath, userData, source }), { installed: true, rewritten: true });
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.match(saved['hermit-status'].Stop[0].command, /data\/shell\/agent-hook\.ps1" agy-stop$/);
    assert.deepEqual(refreshAgyHooks({ filePath, userData, source }), { installed: true, rewritten: false }, '이미 맞으면 다시 쓰지 않는다');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
