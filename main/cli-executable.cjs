// 에이전트 CLI의 실행 파일 해석 한 곳(설계 v3 §7.2-1). 채팅·App Server·터미널 직접 실행이 함께 쓴다.
//  - spawnable: .ps1 래퍼 대신 같은 폴더의 .exe·.cmd·.bat을 고른다(없으면 null).
//  - nativeCodex: npm 설치본 안의 codex.exe.
//  - directTarget: 셸 없이 터미널(ConPTY)에 바로 띄울 수 있는 것. 배치 파일은 cmd.exe가 인자를 다시 해석하므로 쓰지 않는다.
const fs = require('node:fs');
const path = require('node:path');

const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

function spawnable(file) {
  if (!file || !/\.ps1$/i.test(file)) return file;
  const stem = file.slice(0, -4);
  return ['.exe', '.cmd', '.bat'].map(ext => stem + ext).find(isFile) ?? null;
}

function nativeCodex(file, arch = process.arch) {
  const packageRoot = path.join(path.dirname(file), 'node_modules', '@openai', 'codex');
  const [platformPackage, triple] = arch === 'arm64'
    ? ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] : ['codex-win32-x64', 'x86_64-pc-windows-msvc'];
  for (const vendor of [path.join(packageRoot, 'node_modules', '@openai', platformPackage, 'vendor'), path.join(packageRoot, 'vendor')]) {
    const binary = path.join(vendor, triple, 'bin', 'codex.exe');
    if (isFile(binary)) return { binary, packageRoot, env: { CODEX_MANAGED_PACKAGE_ROOT: packageRoot, CODEX_MANAGED_BY_NPM: '1' } };
  }
  return null;
}

// npm 래퍼가 부르는 진입점(package.json의 bin). exe면 그대로, js면 진짜 node.exe로 띄운다.
// Electron을 Node 대신 쓰지 않는다: electron.exe는 창 프로그램이라 콘솔(TUI)에 붙지 못한다.
const npmPackages = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' };
function npmEntry(agent, file) {
  const name = npmPackages[agent];
  if (!name) return null;
  const folder = path.join(path.dirname(file), 'node_modules', ...name.split('/'));
  try {
    const bin = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).bin;
    const relative = typeof bin === 'string' ? bin : bin?.[agent];
    const entry = relative && path.resolve(folder, relative);
    return entry && entry.startsWith(folder + path.sep) && isFile(entry) ? entry : null;
  } catch { return null; }
}
function findNode(env = process.env) {
  const dirs = [path.join(env.ProgramFiles || 'C:\\Program Files', 'nodejs'), ...String(env.PATH ?? env.Path ?? '').split(path.delimiter)];
  return dirs.map(dir => path.join(dir.trim().replace(/^"|"$/g, ''), 'node.exe')).find(file => path.isAbsolute(file) && isFile(file)) ?? null;
}

// 돌려주는 값: { file, prefix, env } 또는 { reason }(PowerShell로 실행해야 하는 까닭). missing이면 CLI가 없는 것이라 PowerShell에서도 없다고 나온다.
function directTarget(agent, file, { arch = process.arch, node = findNode() } = {}) {
  if (!file || !isFile(file)) return { reason: '실행 파일을 찾지 못했습니다', missing: true };
  if (/\.exe$/i.test(file)) return { file, prefix: [], env: {} };
  if (agent === 'codex') {
    const native = nativeCodex(file, arch);
    if (native) return { file: native.binary, prefix: [], env: native.env };
  }
  const sibling = spawnable(file);
  if (sibling && /\.exe$/i.test(sibling)) return { file: sibling, prefix: [], env: {} };
  const entry = npmEntry(agent, file);
  if (entry && /\.exe$/i.test(entry)) return { file: entry, prefix: [], env: {} };
  if (entry && /\.[cm]?js$/i.test(entry)) return node ? { file: node, prefix: [entry], env: {} } : { reason: 'Node.js를 찾지 못했습니다' };
  return { reason: '래퍼 스크립트(' + path.extname(file) + ')라 셸이 필요합니다' };
}

module.exports = { spawnable, nativeCodex, npmEntry, findNode, directTarget };
