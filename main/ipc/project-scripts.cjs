// 프로젝트 스크립트 바로가기 IPC(N3): package.json scripts, 루트 *.ps1, Makefile 타깃을 읽는다.
const fs = require('node:fs/promises');
const path = require('node:path');

async function listProjectScripts(cwd) {
  if (!cwd || typeof cwd !== 'string') return [];
  const results = [];
  // 1. package.json scripts
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf8'));
    if (pkg?.scripts && typeof pkg.scripts === 'object') {
      for (const [name, cmd] of Object.entries(pkg.scripts).slice(0, 40)) {
        if (typeof cmd !== 'string') continue;
        results.push({ id: 'npm:' + name, label: 'npm run ' + name, command: 'npm run ' + name, detail: cmd.slice(0, 80), source: 'package.json' });
      }
    }
  } catch {}
  // 2. 루트 *.ps1
  try {
    const entries = await fs.readdir(cwd, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && /\.ps1$/i.test(entry.name)) {
        results.push({ id: 'ps1:' + entry.name, label: '.\\' + entry.name, command: '.\\' + entry.name, detail: 'PowerShell 스크립트', source: entry.name });
      }
    }
  } catch {}
  // 3. Makefile targets
  try {
    const mk = await fs.readFile(path.join(cwd, 'Makefile'), 'utf8');
    const seen = new Set();
    for (const line of mk.split(/\r?\n/)) {
      const m = /^([a-zA-Z0-9_-]+)\s*:/.exec(line);
      if (m && !m[1].startsWith('.') && !seen.has(m[1])) {
        seen.add(m[1]);
        results.push({ id: 'make:' + m[1], label: 'make ' + m[1], command: 'make ' + m[1], detail: 'Makefile', source: 'Makefile' });
      }
    }
  } catch {}
  return results.slice(0, 60);
}

module.exports = context => {
  context.handle('project-scripts-list', cwd => listProjectScripts(cwd));
};

module.exports.listProjectScripts = listProjectScripts;
