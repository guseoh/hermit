// Hermit 스킬 설치·해제(F11): Codex와 agy는 ~/.agents/skills를 함께 쓴다. 한쪽 해제가 다른 쪽과 사용자가 고친 파일을 지우지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SKILL_NAME, skillMarkdown, skillStatus, installSkill, uninstallSkill } = require('../main/hermit-skill.cjs');

function world(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-skill-home-'));
  const file = dir => path.join(home, dir, 'skills', SKILL_NAME, 'SKILL.md');
  const put = (dir, text) => { fs.mkdirSync(path.dirname(file(dir)), { recursive: true }); fs.writeFileSync(file(dir), text); };
  const has = dir => fs.existsSync(file(dir));
  const of = (id, list = skillStatus(home)) => list.find(item => item.id === id);
  try { return run({ home, file, put, has, of }); } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('설치·상태 조회·제거', () => world(({ home, has }) => {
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
  assert.deepEqual([has('.claude'), has('.agents'), has('.codex')], [true, true, false], 'Codex는 공유 폴더를 읽는다');

  assert.ok(uninstallSkill(null, home).status.every(item => !item.installed));
  assert.deepEqual([has('.claude'), has('.agents')], [false, false]);
  assert.equal(fs.existsSync(path.join(home, '.agents', 'skills', SKILL_NAME)), false, '빈 폴더와 표식도 남기지 않는다');
}));

test('한쪽을 해제해도 같은 파일을 쓰는 다른 쪽은 남는다', () => {
  for (const [drop, keep] of [['codex', 'agy'], ['agy', 'codex']]) world(({ home, has, of }) => {
    installSkill(['codex', 'agy'], home);
    const res = uninstallSkill([drop], home);
    assert.equal(has('.agents'), true);
    assert.deepEqual([of(drop, res.status).installed, of(keep, res.status).installed], [false, true]);
    uninstallSkill([keep], home);
    assert.equal(has('.agents'), false);
  });
});

test('사용자가 고친 파일은 설치도 해제도 건드리지 않고 알린다', () => world(({ home, file, put, of }) => {
  installSkill(['agy', 'claude'], home);
  const edited = skillMarkdown() + '\n내 메모\n';
  put('.agents', edited);
  const again = installSkill(null, home);
  assert.equal(fs.readFileSync(file('.agents'), 'utf8'), edited);
  assert.ok(again.kept.some(item => item.file === file('.agents')));
  assert.equal(of('agy', again.status).modified, true);
  const gone = uninstallSkill(null, home);
  assert.equal(fs.readFileSync(file('.agents'), 'utf8'), edited);
  assert.deepEqual(gone.kept.map(item => item.file), [file('.agents')]);
  assert.equal(fs.existsSync(file('.claude')), false);
}));

test('옛 판이 ~/.codex에 깐 파일: 그대로면 공유 폴더로 옮기고, 고쳤으면 남긴다', () => {
  world(({ home, put, has, of }) => {
    put('.codex', skillMarkdown());
    assert.equal(of('codex').installed, true);
    installSkill(['codex'], home);
    assert.deepEqual([has('.codex'), has('.agents')], [false, true]);
  });
  world(({ home, put, has }) => {
    put('.codex', '직접 쓴 스킬');
    const res = installSkill(['codex'], home);
    assert.deepEqual([has('.codex'), has('.agents')], [true, true]);
    assert.equal(res.kept.length, 1);
    assert.equal(uninstallSkill(['codex'], home).kept.length, 1);
    assert.equal(has('.codex'), true);
  });
});

test('표식이 없는 옛 설치는 agy 것으로 보고, Codex 해제로 지우지 않는다', () => world(({ home, put, has }) => {
  put('.agents', skillMarkdown().replaceAll('\n', '\r\n'));
  uninstallSkill(['codex'], home);
  assert.equal(has('.agents'), true);
  uninstallSkill(['agy'], home);
  assert.equal(has('.agents'), false, '줄바꿈만 다른 파일은 Hermit 것이다');
}));

test('파일을 못 쓰면 성공으로 적지 않는다', () => world(({ home }) => {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'skills'), '폴더가 아님');
  const res = installSkill(['claude', 'agy'], home);
  assert.equal(res.ok, false);
  assert.equal(res.errors.length, 1);
  assert.equal(res.status.find(item => item.id === 'agy').installed, true);
}));
