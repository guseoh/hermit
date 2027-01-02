// 에이전트에게 늘 실리는 글의 크기와 걸려 있는 훅. 파일을 읽기만 하고, 훅의 명령은 실행하지 않는다.
// 글자 수와 줄 수로만 적는다. CLI마다 세는 법이 달라 토큰 수로 바꾸지 않는다.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { maskSecrets } = require('./preview-inspect.cjs');

const MAX_BYTES = 1024 * 1024, MAX_SKILLS = 400, MAX_HOOKS = 200, MAX_IMPORTS = 20;
const plain = text => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const size = text => ({ chars: [...text].length, lines: text ? text.replace(/\n$/, '').split('\n').length : 0 });
const keyOf = file => path.resolve(file).toLowerCase();

/** 글 파일. 없으면 null. 너무 크거나 읽지 못하면 까닭을 던진다. */
async function readText(file) {
  const stat = await fs.stat(file).catch(error => { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null; throw error; });
  if (!stat?.isFile()) return null;
  if (stat.size > MAX_BYTES) throw new Error('1MB가 넘어 읽지 않았습니다.');
  return plain(await fs.readFile(file, 'utf8'));
}

// CLAUDE.md의 @경로. 코드로 적은 것은 부르는 것이 아니다.
function importsOf(text) {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/(?:^|\s)@((?:~\/|\.{0,2}\/)?[\w.\-/\\]+\.\w+)/g)].map(match => match[1]);
}
/** 스킬 머리말의 이름과 설명. 설명은 여러 줄일 수 있다(YAML의 >, |, 들여쓰기). */
function skillHead(text) {
  const [, head = '', body = text] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text) ?? [];
  const value = name => {
    const lines = head.split('\n'), at = lines.findIndex(line => line.startsWith(name + ':'));
    if (at < 0) return '';
    const more = lines.slice(at + 1), end = more.findIndex(line => line.trim() && !/^\s/.test(line));
    return [lines[at].slice(name.length + 1).trim().replace(/^[>|][+-]?\d?$/, ''), ...more.slice(0, end < 0 ? undefined : end).map(line => line.trim())].join(' ').trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  };
  return { name: value('name'), description: value('description'), manual: /^disable-model-invocation:\s*true\s*$/m.test(head), body };
}

/** 켜 둔 Claude 플러그인의 폴더. */
async function claudePlugins(claude, settings) {
  const raw = await readText(path.join(claude, 'plugins', 'installed_plugins.json')).catch(() => null);
  if (!raw) return [];
  let installed; try { installed = JSON.parse(raw).plugins ?? {}; } catch { return []; }
  return Object.entries(installed).filter(([id]) => settings?.enabledPlugins?.[id] === true)
    .flatMap(([id, places]) => (Array.isArray(places) ? places : []).filter(place => typeof place?.installPath === 'string').slice(-1).map(place => ({ name: id.split('@')[0], root: place.installPath })));
}

function hooksIn(config, { agent, source, home }) {
  const rows = [], short = text => maskSecrets(text).replaceAll(home, '~').replace(/\s+/g, ' ').trim().slice(0, 240);
  for (const [event, groups] of Object.entries(config?.hooks && typeof config.hooks === 'object' ? config.hooks : {}))
    for (const group of Array.isArray(groups) ? groups : [])
      for (const hook of Array.isArray(group?.hooks) ? group.hooks : [])
        rows.push({ agent, source, event: event.slice(0, 60), matcher: String(group.matcher ?? '').slice(0, 120), type: String(hook?.type ?? 'command').slice(0, 20),
          command: short(String(hook?.command ?? hook?.url ?? hook?.prompt ?? '').slice(0, 4000)), off: config.disableAllHooks === true });
  return rows;
}

/**
 * instructions: 늘 실리는 지침, skills: 설명은 늘 실리고 본문은 부를 때 실린다, hooks, problems: 읽지 못한 파일. 모두 큰 것부터.
 * @param {string | null} cwd
 */
async function listLoaded(cwd, { homeDir = os.homedir(), env = homeDir === os.homedir() ? process.env : {} } = {}) {
  const home = path.resolve(homeDir), claude = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), codex = env.CODEX_HOME || path.join(home, '.codex'), root = typeof cwd === 'string' && cwd.trim() && !cwd.includes('\0') ? path.resolve(cwd) : null;
  const problems = [], instructions = [], skills = [], hooks = [];
  const label = file => root && keyOf(file).startsWith(keyOf(root) + path.sep) ? path.relative(root, file).replaceAll('\\', '/') : file.replace(home, '~').replaceAll('\\', '/');
  const tried = async (file, run) => { try { return await run(); } catch (error) { problems.push({ label: label(file), why: error instanceof SyntaxError ? 'JSON이 올바르지 않습니다.' : String(error.message).slice(0, 200) }); return null; } };
  const under = (...parts) => (root ? [path.join(root, ...parts)] : []);

  // ── 지침
  const seen = new Set();
  async function instruction(agent, file, via = '') {
    const key = agent + keyOf(file);
    if (seen.has(key)) return;
    seen.add(key);
    const text = await tried(file, () => readText(file));
    if (text === null) return;
    instructions.push({ agent, label: label(file), path: file, via, ...size(text) });
    if (agent !== 'claude') return;
    for (const target of importsOf(text)) {
      if (instructions.length >= MAX_IMPORTS + 10) return;
      await instruction(agent, target.startsWith('~/') ? path.join(home, target.slice(2)) : path.resolve(path.dirname(file), target), label(file));
    }
  }
  for (const file of [path.join(claude, 'CLAUDE.md'), ...under('CLAUDE.md'), ...under('.claude', 'CLAUDE.md'), ...under('CLAUDE.local.md')]) await instruction('claude', file);
  // 프로젝트에 CLAUDE.md가 없으면 Claude Code는 AGENTS.md를 읽는다(2.1.358에서 확인)
  if (root && !instructions.some(item => item.agent === 'claude' && ['CLAUDE.md', '.claude/CLAUDE.md'].includes(item.label))) await instruction('claude', path.join(root, 'AGENTS.md'));
  for (const file of [path.join(codex, 'AGENTS.md'), ...under('AGENTS.md')]) await instruction('codex', file);

  // ── 설정과 훅
  const config = async file => tried(file, async () => { const text = await readText(file); return text === null ? null : JSON.parse(text); });
  const userSettings = path.join(claude, 'settings.json'), settings = await config(userSettings), plugins = await claudePlugins(claude, settings);
  hooks.push(...hooksIn(settings, { agent: 'claude', source: label(userSettings), home }));
  for (const [agent, file] of [...under('.claude', 'settings.json').map(file => ['claude', file]), ...under('.claude', 'settings.local.json').map(file => ['claude', file]),
    ...plugins.map(plugin => ['claude', path.join(plugin.root, 'hooks', 'hooks.json')]), ['codex', path.join(codex, 'hooks.json')], ...under('.codex', 'hooks.json').map(file => ['codex', file])])
    hooks.push(...hooksIn(await config(file), { agent, source: label(file), home }));

  // ── 스킬
  const folders = [['claude', path.join(claude, 'skills'), ''], ...under('.claude', 'skills').map(dir => ['claude', dir, '']), ...plugins.map(plugin => ['claude', path.join(plugin.root, 'skills'), plugin.name]),
    ['codex', path.join(codex, 'skills'), ''], ['codex', path.join(codex, 'skills', '.system'), ''], ['codex', path.join(home, '.agents', 'skills'), ''], ...under('.agents', 'skills').map(dir => ['codex', dir, ''])];
  const synced = path.join(claude, 'skills', 'synced'); // claude.ai에서 내려받은 스킬은 한 겹 더 안에 있다
  for (const name of await fs.readdir(synced).catch(() => [])) folders.push(['claude', path.join(synced, name), 'claude.ai']);
  for (const [agent, dir, from] of folders)
    for (const name of await fs.readdir(dir).catch(() => [])) {
      if (skills.length >= MAX_SKILLS) break;
      const file = path.join(dir, name, 'SKILL.md'), text = await tried(file, () => readText(file));
      if (text === null) continue;
      const head = skillHead(text);
      skills.push({ agent, name: (from && from !== 'claude.ai' ? from + ':' : '') + (head.name || name).slice(0, 80), label: label(file), path: file, always: head.manual ? 0 : size(head.name + head.description).chars, body: size(head.body) });
    }
  const codexToml = await tried(path.join(codex, 'config.toml'), () => readText(path.join(codex, 'config.toml')));
  return {
    cwd: root, problems,
    instructions: instructions.sort((a, b) => b.chars - a.chars),
    skills: skills.sort((a, b) => b.always - a.always || b.body.chars - a.body.chars),
    hooks: hooks.slice(0, MAX_HOOKS), moreHooks: Math.max(0, hooks.length - MAX_HOOKS),
    tomlHooks: /^\s*\[+hooks/m.test(codexToml ?? '') // config.toml에 적은 훅은 읽지 않고 있다는 것만 알린다
  };
}

module.exports = { listLoaded, skillHead, importsOf };
