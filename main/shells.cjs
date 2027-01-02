// 추가 터미널 프로필: PowerShell 7(pwsh), WSL, Git Bash, 명령 프롬프트(cmd). 설치돼 있을 때만 프로필 목록에 나온다.
// 렌더러는 이 셸들의 실행 파일 경로를 넘기지 않고, 여기서 찾은 것만 실행한다(사용자 정의 프로필은 customSpec이 따로 검사한다).
// - pwsh: 5.1과 같은 prompt.ps1을 붙여 명령 기록(OSC 777)과 작업 폴더 표시가 그대로 동작한다.
// - WSL: 셸 통합 없이 배포판의 기본 셸을 연다(Docker Desktop 내부 배포판은 뺀다).
// - Git Bash: 로그인 셸(--login -i), cmd: 기본 명령 프롬프트. 둘 다 셸 통합(명령 기록)은 없다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

// 앱 실행 별칭(%LOCALAPPDATA%\Microsoft\WindowsApps\pwsh.exe)은 stat이 EACCES라 lstat으로 확인한다.
function present(file) {
  try {
    const entry = fs.lstatSync(file);
    return entry.isFile() || entry.isSymbolicLink();
  } catch { return false; }
}

// PATH에 있는 것을 먼저, 그다음 MSI 기본 위치와 Microsoft Store 별칭.
function pwshCandidates(env = process.env) {
  const list = [];
  for (const directory of String(env.PATH ?? env.Path ?? '').split(';')) {
    const trimmed = directory.trim().replace(/^"(.*)"$/, '$1');
    if (trimmed && path.isAbsolute(trimmed)) list.push(path.join(trimmed, 'pwsh.exe'));
  }
  for (const base of [env.ProgramFiles, env.ProgramW6432]) {
    if (!base) continue;
    list.push(path.join(base, 'PowerShell', '7', 'pwsh.exe'), path.join(base, 'PowerShell', '7-preview', 'pwsh.exe'));
  }
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe'));
  const seen = new Set();
  return list.filter(file => {
    const key = file.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Git for Windows의 bash: PATH의 Git\cmd 옆(..\bin\bash.exe), 기본 설치 위치, 사용자 설치 위치 순서.
function gitBashCandidates(env = process.env) {
  const list = [];
  for (const directory of String(env.PATH ?? env.Path ?? '').split(';')) {
    const trimmed = directory.trim().replace(/^"(.*)"$/, '$1');
    if (!trimmed || !path.isAbsolute(trimmed)) continue;
    if (/[\\/]git[\\/]cmd$/i.test(trimmed)) list.push(path.join(trimmed, '..', 'bin', 'bash.exe'));
  }
  for (const base of [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)']]) {
    if (base) list.push(path.join(base, 'Git', 'bin', 'bash.exe'));
  }
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
  const seen = new Set();
  return list.map(entry => path.normalize(entry)).filter(entry => {
    const key = entry.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// "$PSVersionTable.PSVersion" 출력에서 7 이상만 받는다(PATH의 pwsh가 6 이하이면 쓰지 않는다).
function parsePwshVersion(text) {
  const match = /(\d+)\.(\d+)\.(\d+)(?:[-.][\w.]+)?/.exec(String(text ?? ''));
  return match && Number(match[1]) >= 7 ? match[0] : null;
}

// wsl.exe --list --quiet는 UTF-16LE로 이름을 한 줄씩 낸다. Docker Desktop 내부 배포판과 빈 줄은 뺀다.
function parseWslList(output) {
  const text = Buffer.isBuffer(output)
    ? (output.includes(0) ? output.toString('utf16le') : output.toString('utf8'))
    : String(output ?? '');
  return [...new Set(text.replace(/^\uFEFF/, '').replace(/\0/g, '').split(/\r?\n/)
    .map(line => line.trim())
    .filter(name => name && /^[\w.-]{1,64}$/.test(name) && !/^docker-desktop(?:-data)?$/i.test(name)))];
}

function run(file, args, options = {}) {
  return new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout: 10000, ...options }, (error, stdout) => resolve(error ? null : stdout));
  });
}

// pwsh 버전 확인은 PowerShell을 한 번 띄운다(약 0.4초). 실행 파일이 그대로면 지난번에 확인한 버전을 쓴다.
let cacheFile = null;
function useShellCache(file) { cacheFile = file; }

// Store 별칭은 파일이 바뀌지 않아도 링크 대상 경로에 버전이 들어 있다. 알아볼 수 없는 파일은 null(기억하지 않는다).
function shellStamp(file) {
  try {
    const entry = fs.lstatSync(file);
    const target = entry.isSymbolicLink() ? fs.readlinkSync(file) : '';
    if (!entry.size || (entry.isSymbolicLink() && !target)) return null;
    return [entry.size, Math.round(entry.mtimeMs), target].join('|');
  } catch { return null; }
}

async function pwshVersion(file, refresh, runFile) {
  const stamp = cacheFile ? shellStamp(file) : null;
  if (stamp && !refresh) {
    try {
      const hit = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8')).pwsh;
      if (hit.file === file && hit.stamp === stamp && parsePwshVersion(hit.version) === hit.version) return hit.version;
    } catch { /* 없거나 깨진 캐시는 다시 확인한다. */ }
  }
  const version = parsePwshVersion(await runFile(file, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()']));
  if (stamp && version) await fs.promises.writeFile(cacheFile, JSON.stringify({ pwsh: { file, stamp, version } })).catch(() => {});
  return version;
}

let cache = null;
async function detectShells({ refresh = false, env = process.env, runFile = run } = {}) {
  if (cache && !refresh) return cache;
  const findPwsh = async () => {
    for (const file of pwshCandidates(env)) {
      if (!present(file)) continue;
      const version = await pwshVersion(file, refresh, runFile);
      if (version) return { file, version };
    }
    return null;
  };
  const findWsl = async () => {
    const file = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');
    if (!present(file)) return null;
    const listed = await runFile(file, ['--list', '--quiet'], { encoding: 'buffer' });
    const distros = listed ? parseWslList(listed) : [];
    return distros.length ? { file, distros } : null;
  };
  const pending = (async () => {
    const [pwsh, wsl] = await Promise.all([findPwsh(), findWsl()]);
    const gitbash = gitBashCandidates(env).find(present) ?? null;
    const cmdFile = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    return { pwsh, wsl, gitbash: gitbash ? { file: gitbash } : null, cmd: present(cmdFile) ? { file: cmdFile } : null };
  })();
  cache = pending;
  pending.catch(() => { if (cache === pending) cache = null; });
  return pending;
}

// 렌더러에 보낼 메뉴 항목(경로는 보내지 않는다).
function profileEntries(found) {
  const entries = [];
  if (found?.pwsh) entries.push({ launcher: 'pwsh', name: 'PowerShell 7', detail: found.pwsh.version });
  for (const distro of found?.wsl?.distros ?? []) entries.push({ launcher: 'wsl', name: 'WSL · ' + distro, detail: distro, option: distro });
  if (found?.gitbash) entries.push({ launcher: 'gitbash', name: 'Git Bash', detail: 'Git for Windows' });
  if (found?.cmd) entries.push({ launcher: 'cmd', name: '명령 프롬프트', detail: 'cmd.exe' });
  return entries;
}

// spawn에 넘길 실행 파일과 인자. option은 WSL 배포판 이름이고, 찾은 목록에 있어야 한다.
function launchSpec(launcher, option, promptScript, found, { noProfile = false } = {}) {
  if (launcher === 'pwsh') {
    if (!found?.pwsh) throw new Error('PowerShell 7(pwsh)을 찾지 못했습니다.');
    return { file: found.pwsh.file, args: ['-NoLogo', ...(noProfile ? ['-NoProfile'] : []), '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', promptScript] };
  }
  if (launcher === 'wsl') {
    if (!found?.wsl) throw new Error('WSL 배포판을 찾지 못했습니다.');
    const distro = option ?? found.wsl.distros[0];
    if (typeof distro !== 'string' || !found.wsl.distros.includes(distro)) throw new Error('알 수 없는 WSL 배포판입니다.');
    return { file: found.wsl.file, args: ['-d', distro] };
  }
  if (launcher === 'gitbash') {
    if (!found?.gitbash) throw new Error('Git Bash를 찾지 못했습니다.');
    return { file: found.gitbash.file, args: ['--login', '-i'] };
  }
  if (launcher === 'cmd') {
    if (!found?.cmd) throw new Error('명령 프롬프트(cmd.exe)를 찾지 못했습니다.');
    return { file: found.cmd.file, args: [] };
  }
  throw new Error('Unknown terminal launcher.');
}

// 사용자 정의 프로필: 렌더러가 넘긴 실행 파일·인자·환경 변수를 그대로 믿지 않고 확인한다.
// 실행 파일은 실제로 있는 절대 경로의 .exe·.cmd·.bat·.com이어야 하고, 인자는 32개·각 500자, 환경 변수는 50개까지.
const controlCharacters = /[\u0000\r\n]/;
function customSpec(spec, exists = present) {
  const file = typeof spec?.file === 'string' ? spec.file.trim() : '';
  if (!file || !path.isAbsolute(file) || !/\.(exe|cmd|bat|com)$/i.test(file) || !exists(file)) {
    throw new Error('사용자 정의 프로필의 실행 파일을 찾지 못했습니다: ' + (file || '(비어 있음)'));
  }
  const args = Array.isArray(spec.args) ? spec.args : [];
  if (args.length > 32 || args.some(arg => typeof arg !== 'string' || arg.length > 500 || controlCharacters.test(arg))) {
    throw new Error('사용자 정의 프로필의 인자가 올바르지 않습니다.');
  }
  const env = spec.env && typeof spec.env === 'object' && !Array.isArray(spec.env) ? spec.env : {};
  const entries = Object.entries(env);
  if (entries.length > 50 || entries.some(([name, value]) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) ||
      typeof value !== 'string' || value.length > 2000 || value.includes('\u0000'))) {
    throw new Error('사용자 정의 프로필의 환경 변수가 올바르지 않습니다.');
  }
  return { file, args: [...args], env: Object.fromEntries(entries) };
}

module.exports = { pwshCandidates, gitBashCandidates, parsePwshVersion, parseWslList, useShellCache, shellStamp, detectShells, profileEntries, launchSpec, customSpec, present };
