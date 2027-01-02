// 늘 실리는 글의 크기와 걸린 훅(main/agent-load.cjs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listLoaded, skillHead, importsOf } = require('../main/agent-load.cjs');

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-load-')), home = path.join(base, 'home'), project = path.join(base, 'project');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const put = (root, file, text) => { const at = path.join(root, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text)); };
  fs.mkdirSync(project, { recursive: true }); fs.mkdirSync(home, { recursive: true });
  return { home, project, put, list: () => listLoaded(project, { homeDir: home }) };
}

test('지침은 큰 것부터, 불러오는 파일까지 센다. 코드로 적은 @는 부르는 것이 아니다', async t => {
  const { home, project, put, list } = setup(t);
  put(home, '.claude/CLAUDE.md', '# 나\r\n짧게\r\n');
  put(project, 'CLAUDE.md', '@AGENTS.md\n`@none.md`\n@없는파일.md user@example.com\n');
  put(project, 'AGENTS.md', '가'.repeat(100) + '\n둘\n');
  const { instructions, problems } = await list();
  assert.deepEqual(instructions.map(({ agent, label, via, chars, lines }) => [agent, label, via, chars, lines]).slice(0, 2), [['claude', 'AGENTS.md', 'CLAUDE.md', 103, 2], ['codex', 'AGENTS.md', '', 103, 2]]);
  assert.ok(instructions.some(item => item.label === '~/.claude/CLAUDE.md' && item.chars === 7 && item.lines === 2), 'CRLF는 한 글자로 센다');
  assert.deepEqual(problems, []);
  assert.deepEqual(importsOf('```\n@a.md\n```\n@./b.md @~/c.md'), ['./b.md', '~/c.md']);
  put(project, 'CLAUDE.md', '@AGENTS.md'); put(project, 'AGENTS.md', '@CLAUDE.md');
  assert.equal((await list()).instructions.filter(item => item.agent === 'claude').length, 3, '서로 불러도 한 번씩만');
});

test('스킬은 늘 실리는 설명과 부를 때 실리는 본문을 나눈다', async t => {
  const { home, project, put, list } = setup(t);
  put(project, '.claude/skills/a/SKILL.md', '---\nname: deploy\ndescription: >-\n  배포할 때\n  쓴다\nmodel: x\n---\n본문 글\n');
  put(project, '.claude/skills/b/SKILL.md', '---\nname: manual\ndescription: 긴 설명이지만 직접 부를 때만 쓴다\ndisable-model-invocation: true\n---\n본문\n');
  put(home, 'plug/skills/c/SKILL.md', '---\nname: lint\ndescription: "검사"\n---\n');
  put(home, 'off/skills/d/SKILL.md', '---\nname: never\ndescription: x\n---\n');
  put(home, '.claude/plugins/installed_plugins.json', { plugins: { 'tool@m': [{ installPath: path.join(home, 'plug') }], 'off@m': [{ installPath: path.join(home, 'off') }] } });
  put(home, '.claude/settings.json', { enabledPlugins: { 'tool@m': true, 'off@m': false } });
  const { skills } = await list();
  assert.deepEqual(skills.map(({ name, always, body }) => [name, always, body.chars]), [['deploy', 14, 5], ['tool:lint', 6, 0], ['manual', 0, 3]]);
  assert.deepEqual([skillHead('머리말 없음').description, skillHead('머리말 없음').body], ['', '머리말 없음']);
});

test('훅은 사건과 명령과 자리를 보이고, 비밀 값을 가리고, 읽지 못한 파일을 알린다', async t => {
  const { home, project, put, list } = setup(t);
  put(home, '.claude/settings.json', { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `${path.join(home, 'x.sh')} --token=abcd1234 Bearer abcdefghijkl` }] }] } });
  put(project, '.claude/settings.json', { disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo ok' }] }] } });
  put(project, '.claude/settings.local.json', '{ 잘못');
  put(home, '.codex/hooks.json', { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'start' }] }], Bad: 'x' } });
  put(home, '.codex/config.toml', 'model = "x"\n[[hooks.Stop]]\n');
  const { hooks, problems, tomlHooks } = await list();
  assert.deepEqual(hooks.map(({ agent, event, matcher, source, off }) => [agent, event, matcher, source, off]), [
    ['claude', 'PreToolUse', 'Bash', '~/.claude/settings.json', false], ['claude', 'Stop', '', '.claude/settings.json', true], ['codex', 'SessionStart', '', '~/.codex/hooks.json', false]]);
  assert.ok(!/abcd1234|abcdefghijkl/.test(hooks[0].command) && hooks[0].command.startsWith('~'), hooks[0].command);
  assert.deepEqual(problems, [{ label: '.claude/settings.local.json', why: 'JSON이 올바르지 않습니다.' }]);
  assert.equal(tomlHooks, true);
});

test('아무것도 없는 폴더에서도 빈 목록을 준다', async t => {
  const { list } = setup(t), { instructions, skills, hooks, problems } = await list();
  assert.deepEqual([instructions, skills, hooks, problems], [[], [], [], []]);
  assert.equal((await listLoaded(null, { homeDir: path.join(os.tmpdir(), 'hermit-none-' + process.pid) })).cwd, null);
});

test('프로젝트에 CLAUDE.md가 없으면 Claude에도 AGENTS.md를 센다', async t => {
  const { project, put, list } = setup(t), claude = async () => (await list()).instructions.filter(item => item.agent === 'claude').map(item => item.label);
  put(project, 'AGENTS.md', '규칙');
  assert.deepEqual(await claude(), ['AGENTS.md']);
  put(project, 'CLAUDE.md', '따로 적은 것');
  assert.deepEqual(await claude(), ['CLAUDE.md']);
});
