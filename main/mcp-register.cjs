// H3 Hermit MCP 등록: 설정의 버튼을 누를 때만 Claude Code·Codex의 공식 명령(claude mcp add·codex mcp add)으로
// Hermit MCP 서버(hermit-cli.cjs mcp, Hermit.exe를 Node로)를 사용자 범위에 등록·제거한다. 설정 파일을 직접 고치지 않는다.
// 이미 같은 이름이 있으면 먼저 지우고 다시 넣는다(경로가 바뀐 업데이트 뒤에도 맞게).
const path = require('node:path');
const { execFile } = require('node:child_process');
const { cmdShellSpawn } = require('./cmd-shell.cjs');

const NAME = 'hermit';

// MCP 서버를 띄우는 명령. 설치본: Hermit.exe + resources/app/hermit-cli.cjs, 개발: electron.exe + 저장소의 hermit-cli.cjs.
function serverSpec({ execPath, appDir, root }) {
  return { command: execPath, args: [path.join(appDir, 'hermit-cli.cjs'), '--root', root, 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function steps(action, spec) {
  if (action === 'remove') return [
    { tool: 'claude', label: 'Claude Code', args: ['mcp', 'remove', NAME, '-s', 'user'] },
    { tool: 'codex', label: 'Codex', args: ['mcp', 'remove', NAME] }];
  return [
    { tool: 'claude', label: 'Claude Code', remove: ['mcp', 'remove', NAME, '-s', 'user'], args: ['mcp', 'add', NAME, '-s', 'user', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', spec.command, ...spec.args] },
    { tool: 'codex', label: 'Codex', remove: ['mcp', 'remove', NAME], args: ['mcp', 'add', NAME, '--env', 'ELECTRON_RUN_AS_NODE=1', '--', spec.command, ...spec.args] }];
}

// cmd.exe로 넘길 인수: 공백이 있으면 큰따옴표로 감싸고, cmd가 해석하는 글자가 든 값은 거절한다.
function cmdArg(value) {
  const text = String(value);
  if (/["%&|<>^\r\n\0]/.test(text)) throw new Error('쓸 수 없는 글자가 든 인수입니다: ' + text.slice(0, 80));
  return /\s/.test(text) ? '"' + text + '"' : text;
}

function run(file, args, { timeout = 30000 } = {}) {
  return new Promise(resolve => {
    let spec;
    try { spec = cmdShellSpawn(file); } catch (error) { resolve({ code: 1, out: String(error.message) }); return; }
    const finalArgs = spec.shell ? args.map(cmdArg) : args;
    execFile(spec.command, finalArgs, { shell: spec.shell, timeout, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, out: (String(stdout ?? '') + String(stderr ?? '')).trim().slice(0, 600) }));
  });
}

// where.exe로 실행 파일을 찾는다(.exe → .cmd → .bat, .ps1 래퍼는 쓰지 않음). 없으면 null.
async function locate(tool, runImpl = run) {
  const found = await runImpl('where.exe', [tool], { timeout: 5000 });
  if (found.code !== 0) return null;
  const lines = found.out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const ext of ['.exe', '.cmd', '.bat']) { const hit = lines.find(l => l.toLowerCase().endsWith(ext)); if (hit) return hit; }
  return null;
}

// action: 'add'|'remove'. dryRun이면 실행하지 않고 부를 명령만 돌려준다(시험·미리 보기).
async function apply(action, spec, { dryRun = false, runImpl = run, locateImpl = tool => locate(tool, runImpl) } = {}) {
  const results = [];
  for (const step of steps(action, spec)) {
    const file = await locateImpl(step.tool);
    if (!file) { results.push({ tool: step.tool, label: step.label, ok: false, skipped: 'not-installed' }); continue; }
    if (dryRun) { results.push({ tool: step.tool, label: step.label, ok: true, dryRun: true, file, args: step.args }); continue; }
    if (step.remove) await runImpl(file, step.remove);  // 없으면 실패해도 괜찮다
    const done = await runImpl(file, step.args);
    results.push({ tool: step.tool, label: step.label, ok: done.code === 0, code: done.code, output: done.out });
  }
  return { action, name: NAME, results };
}

module.exports = { serverSpec, steps, apply, locate, cmdArg, NAME };
