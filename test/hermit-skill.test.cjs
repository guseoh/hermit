const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKILL_NAME, skillMarkdown, skillStatus, installSkill, uninstallSkill } = require('../main/hermit-skill.cjs');

test('hermit-orchestrator Skill 생성·설치·상태조회·제거', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-skill-home-'));
  try {
    const md = skillMarkdown();
    assert.match(md, /HERMIT_ENV/);
    assert.match(md, /hermit agent wait/);
    assert.match(md, /hermit agent prompt/);

    const before = skillStatus(home);
    assert.equal(before.length, 3);
    assert.ok(before.every(item => !item.installed));

    const res = installSkill(null, home);
    assert.equal(res.ok, true);
    assert.ok(res.status.every(item => item.installed && item.upToDate));
    assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', SKILL_NAME, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(home, '.codex', 'skills', SKILL_NAME, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', SKILL_NAME, 'SKILL.md')));

    const removed = uninstallSkill(['codex'], home);
    assert.equal(removed.status.find(i => i.id === 'codex').installed, false);
    assert.equal(removed.status.find(i => i.id === 'claude').installed, true);

    const allRemoved = uninstallSkill(null, home);
    assert.ok(allRemoved.status.every(item => !item.installed));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
