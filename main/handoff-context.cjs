// 구조화 핸드오프 맥락 수집기:
// Claude(~/.claude/projects/*/*.jsonl) / Codex(~/.codex/sessions/**/*.jsonl) 세션 기록과
// 현재 작업 폴더의 Git 상태(브랜치, 최근 커밋, 변경 파일, shortstat)를 경량 파싱해
// 다른 에이전트가 즉시 이어서 작업할 수 있는 요약 데이터를 만든다.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_HEAD_BYTES = 64 * 1024;
const MAX_TAIL_BYTES = 512 * 1024;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit_file', 'write_file', 'apply_patch']);
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const ADMIN_COMMAND_RE = /^\/(?:usage|status|cost|context|model|permissions|help|clear|compact|config|doctor)\s*$/i;
const isAdminCommand = text => ADMIN_COMMAND_RE.test(String(text ?? '').trim());

function clip(value, max) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  return text.length > max ? text.slice(0, max).trimEnd() + '…' : text;
}

function encodeClaudeProjectDir(cwd) {
  return path.resolve(cwd).replace(/[^a-z0-9]/gi, '-');
}

function normalizePathKey(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  return path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
}

async function readHeadAndTail(filePath) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size === 0) return { head: '', tail: '', split: false };
  if (stat.size <= MAX_HEAD_BYTES + MAX_TAIL_BYTES) {
    const full = await fs.readFile(filePath, 'utf8');
    return { head: full, tail: full, split: false };
  }
  const fh = await fs.open(filePath, 'r');
  try {
    const headBuf = Buffer.alloc(MAX_HEAD_BYTES);
    const tailBuf = Buffer.alloc(MAX_TAIL_BYTES);
    const { bytesRead: hr } = await fh.read(headBuf, 0, MAX_HEAD_BYTES, 0);
    const { bytesRead: tr } = await fh.read(tailBuf, 0, MAX_TAIL_BYTES, Math.max(0, stat.size - MAX_TAIL_BYTES));
    const headRaw = headBuf.subarray(0, hr).toString('utf8');
    const tailRaw = tailBuf.subarray(0, tr).toString('utf8');
    const headEnd = headRaw.lastIndexOf('\n');
    const tailStart = tailRaw.indexOf('\n');
    return {
      head: headEnd >= 0 ? headRaw.slice(0, headEnd) : headRaw,
      tail: tailStart >= 0 ? tailRaw.slice(tailStart + 1) : tailRaw,
      split: true
    };
  } finally {
    await fh.close();
  }
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block) continue;
    if (typeof block === 'string' && block.trim()) parts.push(block.trim());
    // Claude는 text, Codex(0.174~)는 output_text·input_text 블록이다.
    else if (['text', 'output_text', 'input_text'].includes(block.type) && typeof block.text === 'string' && block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function parseClaudeJsonlText(headText, tailText, split) {
  const userMessages = [];
  const assistantMessages = [];
  const editedFiles = [];
  const seenFiles = new Set();
  const commands = [];

  function isNoiseUserText(text) {
    if (!text) return true;
    return /^<(?:command-name|local-command|system-reminder)/i.test(text) || isAdminCommand(text);
  }

  let initialGoal = '';
  if (split) {
    for (const line of headText.split('\n')) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (rec?.type === 'user' && !rec.isMeta) {
        const text = extractTextFromContent(rec.message?.content);
        if (!isNoiseUserText(text)) {
          initialGoal = clip(text, 1500);
          break;
        }
      }
    }
  }

  let skipAdminReply = false;
  for (const line of tailText.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (rec?.type === 'user' && !rec.isMeta) {
      const text = extractTextFromContent(rec.message?.content);
      if (isAdminCommand(text) || /^<command-name>\/(?:usage|status|cost|context|model|permissions|help|clear|compact|config|doctor)<\/command-name>/i.test(text)) {
        skipAdminReply = true;
        continue;
      }
      if (!isNoiseUserText(text)) {
        skipAdminReply = false;
        if (!initialGoal) initialGoal = clip(text, 1500);
        userMessages.push(clip(text, 600));
      }
    } else if (rec?.type === 'assistant' && rec.message?.content) {
      if (skipAdminReply) continue;
      const content = rec.message.content;
      const text = extractTextFromContent(content);
      if (text) assistantMessages.push(text);
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type !== 'tool_use') continue;
          const name = String(block.name ?? '');
          const input = block.input ?? {};
          if (EDIT_TOOLS.has(name)) {
            const target = input.file_path || input.path || input.notebook_path;
            if (typeof target === 'string' && target.trim() && !seenFiles.has(target.trim())) {
              seenFiles.add(target.trim());
              editedFiles.push(target.trim());
            }
          } else if (name === 'Bash' && typeof input.command === 'string' && input.command.trim()) {
            commands.push(clip(input.command.trim(), 200));
          }
        }
      }
    }
  }

  const recentUserMessages = userMessages
    .filter((msg, idx) => !(idx === 0 && msg === initialGoal))
    .slice(-4);
  const lastAssistantSummary = clip(assistantMessages.slice(-2).join('\n\n'), 3500);

  return {
    initialGoal,
    recentUserMessages,
    lastAssistantSummary,
    editedFiles: editedFiles.slice(-40),
    recentCommands: commands.slice(-6)
  };
}

async function findClaudeTranscript(cwd, sessionId, configDir) {
  const base = configDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const projects = path.join(base, 'projects');
  const encoded = cwd ? encodeClaudeProjectDir(cwd) : '';

  if (typeof sessionId === 'string' && UUID_RE.test(sessionId)) {
    const fileName = sessionId + '.jsonl';
    if (encoded) {
      const direct = path.join(projects, encoded, fileName);
      if ((await fs.stat(direct).catch(() => null))?.isFile()) return direct;
    }
    // A saved session must never fall back to an unrelated checkout or thread.
    return null;
  }

  if (sessionId || !encoded) return null;
  const dir = path.join(projects, encoded);
  const entries = await fs.readdir(dir).catch(() => []);
  const cutoff = Date.now() - MAX_AGE_MS;
  let newest = null;
  for (const name of entries) {
    if (!name.endsWith('.jsonl')) continue;
    const full = path.join(dir, name);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat?.isFile() || stat.mtimeMs < cutoff) continue;
    if (!newest || stat.mtimeMs > newest.mtimeMs) newest = { path: full, mtimeMs: stat.mtimeMs };
  }
  return newest?.path ?? null;
}

async function walkRecentJsonl(rootDir, maxDepth = 4) {
  const found = [];
  const cutoff = Date.now() - MAX_AGE_MS;
  async function visit(dir, depth) {
    if (depth > maxDepth) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        const stat = await fs.stat(full).catch(() => null);
        if (stat?.isFile() && stat.mtimeMs >= cutoff) found.push({ path: full, name: entry.name, mtimeMs: stat.mtimeMs });
      }
    }
  }
  await visit(rootDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found;
}

async function findCodexTranscript(cwd, threadId, codexHome, omissions=[], not = null) {
  const base = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const sessionsDir = path.join(base, 'sessions');
  const files = await walkRecentJsonl(sessionsDir, 4);
  if (!files.length) return null;

  if (threadId && !UUID_RE.test(threadId)) return null;
  const candidates = threadId ? files.filter(f => f.name.includes(threadId)) : files.filter(f => !not || !f.name.includes(not)).slice(0, 15);
  const targetCwd = normalizePathKey(cwd);
  if (!targetCwd) return null;
  for (const file of candidates) {
    const fh = await fs.open(file.path, 'r').catch(() => null);
    if (!fh) continue;
    try {
      // 첫 줄(session_meta)은 기본 지침을 담아 수십 KB일 수 있다(0.174~). 줄 전체를 JSON으로 풀지 않고 앞부분에서 cwd만 찾는다.
      const buf = Buffer.alloc(16384);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const firstLine = buf.subarray(0, bytesRead).toString('utf8').split('\n')[0];
      const found = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(firstLine);
      const recCwd = found ? JSON.parse(found[1]) : null;
      if (normalizePathKey(recCwd) === targetCwd) return file.path;
      if (threadId && recCwd) omissions.push('worktree-mismatch');
    } catch {} finally {
      await fh.close();
    }
  }
  return null;
}

function parseCodexJsonlText(headText, tailText, split) {
  const userMessages = [];
  const assistantMessages = [];
  // 같은 답이 agent_message·response_item·task_complete로 여러 번 기록되므로 바로 앞과 같으면 한 번만 센다.
  const pushAssistant = text => { if (assistantMessages.at(-1) !== text) assistantMessages.push(text); };
  let initialGoal = '';
  let skipAdminReply = false;

  function inspectLine(line, collectAll) {
    let rec;
    try { rec = JSON.parse(line); } catch { return; }
    const payload = rec?.payload ?? rec;
    if (rec?.type === 'event_msg' && payload?.type === 'user_message' && typeof payload.message === 'string') {
      const text = payload.message.trim();
      if (text) {
        if (isAdminCommand(text)) { skipAdminReply = true; return; }
        skipAdminReply = false;
        if (!initialGoal) initialGoal = clip(text, 1500);
        if (collectAll) userMessages.push(clip(text, 600));
      }
      return;
    }
    if (rec?.type === 'event_msg' && payload?.type === 'agent_message' && typeof payload.message === 'string') {
      if (collectAll && !skipAdminReply && payload.message.trim()) pushAssistant(payload.message.trim());
      return;
    }
    // 0.174~: 턴 끝(task_complete)에 그 턴의 마지막 답이 함께 온다.
    if (rec?.type === 'event_msg' && payload?.type === 'task_complete' && typeof payload.last_agent_message === 'string') {
      if (collectAll && !skipAdminReply && payload.last_agent_message.trim()) pushAssistant(payload.last_agent_message.trim());
      return;
    }
    if (rec?.type === 'response_item' && payload?.type === 'message') {
      const text = extractTextFromContent(payload.content);
      if (!text) return;
      if (payload.role === 'user') {
        if (isAdminCommand(text)) { skipAdminReply = true; return; }
        skipAdminReply = false;
        if (!initialGoal) initialGoal = clip(text, 1500);
        if (collectAll) userMessages.push(clip(text, 600));
      } else if (payload.role === 'assistant' && collectAll && !skipAdminReply) {
        pushAssistant(text);
      }
    }
  }

  if (split) {
    for (const line of headText.split('\n')) {
      if (line.trim()) inspectLine(line, false);
      if (initialGoal) break;
    }
  }
  for (const line of tailText.split('\n')) {
    if (line.trim()) inspectLine(line, true);
  }

  return {
    initialGoal,
    recentUserMessages: userMessages.filter((msg, idx) => !(idx === 0 && msg === initialGoal)).slice(-4),
    lastAssistantSummary: clip(assistantMessages.slice(-2).join('\n\n'), 3500),
    editedFiles: [],
    recentCommands: []
  };
}

async function gitCommand(cwd, args, fallback = '') {
  try {
    const { stdout } = await exec('git', args, { cwd, windowsHide: true, timeout: 4000, maxBuffer: 512 * 1024 });
    return stdout.trim();
  } catch {
    return fallback;
  }
}

async function collectGitSummary(cwd, baseBranch) {
  if (typeof cwd !== 'string' || !cwd.trim()) return null;
  const stat = await fs.stat(cwd).catch(() => null);
  if (!stat?.isDirectory()) return null;
  const branch = await gitCommand(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch) return null;

  const base = typeof baseBranch === 'string' && baseBranch.trim() ? baseBranch.trim() : '';
  let commitsRaw = base ? await gitCommand(cwd, ['log', '--oneline', '-n', '12', `${base}..HEAD`]) : '';
  if (!commitsRaw) commitsRaw = await gitCommand(cwd, ['log', '--oneline', '-n', '5']);
  const commits = commitsRaw ? commitsRaw.split(/\r?\n/).filter(Boolean) : [];

  const [porcelain,headSha,shortstat] = await Promise.all([
    gitCommand(cwd, ['status', '--porcelain'], null),
    gitCommand(cwd, ['rev-parse','HEAD'], null),
    gitCommand(cwd, ['diff', '--shortstat'])
  ]);
  const statusFiles = porcelain
    ? porcelain.split(/\r?\n/).filter(Boolean).slice(0, 60).map(line => line.trim())
    : [];
  return { branch, headSha, commits, statusFiles, statusKnown:porcelain!==null, shortstat };
}

async function collectHandoffContext({
  cwd = '',
  provider = '',
  sessionId = '',
  threadId = '',
  baseBranch = '',
  claudeConfigDir = undefined,
  codexHomeDir = undefined
} = {}) {
  const git = await collectGitSummary(cwd, baseBranch);
  const omissions=[];
  let source = 'none';
  let transcriptPath = null;
  let parsed = {
    initialGoal: '',
    recentUserMessages: [],
    lastAssistantSummary: '',
    editedFiles: [],
    recentCommands: []
  };

  try {
    if (provider === 'claude') {
      transcriptPath = await findClaudeTranscript(cwd, sessionId, claudeConfigDir);
      if (transcriptPath) {
        const { head, tail, split } = await readHeadAndTail(transcriptPath);
        parsed = parseClaudeJsonlText(head, tail, split);
        source = 'claude-jsonl';
      }
    } else if (provider === 'codex') {
      transcriptPath = await findCodexTranscript(cwd, threadId, codexHomeDir, omissions);
      if (transcriptPath) {
        const { head, tail, split } = await readHeadAndTail(transcriptPath);
        parsed = parseCodexJsonlText(head, tail, split);
        source = 'codex-jsonl';
      }
    }
  } catch {
    omissions.push('read-failed');
    // 트랜스크립트 파싱 실패는 치명적이지 않으므로 Git·터미널 폴백으로 이어간다.
  }

  if (!transcriptPath && (threadId || sessionId) && !omissions.length) omissions.push('session-missing');
  return { source, transcriptPath, ...parsed, git, omissions:source==='none' ? omissions : [] };
}

module.exports = {
  collectHandoffContext,
  parseClaudeJsonlText,
  parseCodexJsonlText,
  findClaudeTranscript,
  findCodexTranscript,
  collectGitSummary,
  encodeClaudeProjectDir
};
