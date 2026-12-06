// M4: 저장소별 Worktree Lifecycle Hooks (.hermit/worktree.json) 로더·정규화·실행기.
// postCreate(생성 직후) 및 preRemove(삭제 직전) 훅을 안전하게 검증하고 실행한다.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

const HOOK_FILE_REL = path.join('.hermit', 'worktree.json');
const MAX_COMMANDS = 10;
const MAX_CMD_LEN = 400;

function normalizeCommands(raw) {
  const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || clean.length > MAX_CMD_LEN || /[\x00\r\n]/.test(clean)) continue;
    out.push(clean);
    if (out.length >= MAX_COMMANDS) break;
  }
  return out;
}

function normalizeWorktreeHooks(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const listStr = arr => (Array.isArray(arr) ? arr : [])
    .map(v => String(v ?? '').trim())
    .filter(v => v && v.length <= 260 && !/[\x00\r\n]/.test(v))
    .slice(0, 30);
  return {
    copyFiles: listStr(input.copyFiles),
    shareDirs: listStr(input.shareDirs),
    postCreate: normalizeCommands(input.postCreate),
    preRemove: normalizeCommands(input.preRemove)
  };
}

function readWorktreeHooks(repoRoot) {
  if (!repoRoot || typeof repoRoot !== 'string') return { exists: false, file: null, ...normalizeWorktreeHooks({}) };
  const file = path.join(repoRoot, HOOK_FILE_REL);
  if (!fs.existsSync(file)) return { exists: false, file, ...normalizeWorktreeHooks({}) };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { exists: true, file, ...normalizeWorktreeHooks(parsed) };
  } catch (error) {
    return { exists: true, file, error: String(error?.message ?? error), ...normalizeWorktreeHooks({}) };
  }
}

async function runWorktreeHooks(cwd, commands, { shellExe = 'powershell.exe', timeoutMs = 60000 } = {}) {
  const list = normalizeCommands(commands);
  const results = [];
  for (const command of list) {
    try {
      const { stdout, stderr } = await exec(shellExe, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command
      ], { cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 });
      results.push({ command, ok: true, stdout: String(stdout ?? '').slice(0, 2000), stderr: String(stderr ?? '').slice(0, 2000) });
    } catch (error) {
      results.push({ command, ok: false, error: String(error?.stderr || error?.message || error).slice(0, 2000) });
      break;
    }
  }
  return { ok: results.every(r => r.ok), results };
}

module.exports = { HOOK_FILE_REL, normalizeWorktreeHooks, readWorktreeHooks, runWorktreeHooks };
