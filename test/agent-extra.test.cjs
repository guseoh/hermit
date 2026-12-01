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
