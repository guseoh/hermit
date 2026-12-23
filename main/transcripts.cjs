// 6단계: 지난 대화 보기. Claude Code(~/.claude/projects)와 Codex(~/.codex/sessions)가 남긴 대화 기록을 읽기만 한다.
//  - list(): 파일마다 앞·뒤 일부만 읽어 제목·폴더·시각을 뽑는다(기록은 하나에 수십 MB까지 커진다).
//  - read(): 한 대화를 처음부터 끝까지 흘려 읽어, 사람과 에이전트의 글과 도구 실행만 남긴다.
// 화면은 에이전트 이름과 대화 ID만 넘기고 파일 경로는 이 모듈이 찾은 것만 쓴다.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readJsonlIncremental } = require('./jsonl-chunk-reader.cjs');

const ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CODEX_FILE_RE = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 64 * 1024;
const MAX_TEXT = 200000;
const MAX_TOOL_TEXT = 4000;
const MAX_TOTAL = 24 * 1024 * 1024;   // 화면으로 넘기는 글의 합(글자). 넘으면 오래된 도구 출력부터 뺀다.
const LANES = 8;

const cut = (text, max) => (text.length > max ? text.slice(0, max) + '\n…[' + (text.length - max).toLocaleString() + '자 생략]' : text);
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
const parse = text => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? value : null; } catch { return null; } };
const timeOf = value => { const at = typeof value === 'number' ? value : Date.parse(String(value ?? '')); return Number.isFinite(at) ? at : null; };

// 글 블록 배열·문자열에서 사람이 읽을 글만 잇는다.
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : /image/.test(part?.type ?? '') ? '[이미지]' : '')).filter(Boolean).join('\n');
}

// CLI가 사용자 이름으로 끼워 넣는 글(환경 정보, 훅·명령 출력, 지침 파일)은 사용자가 쓴 글이 아니다.
const INJECTED_RE = /^\s*(?:<(?:environment_context|recommended_plugins|user_instructions|permissions instructions|turn_aborted|skill|system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|task-notification|bash-stdout|bash-stderr|send_user_message_question_reply)\b|# AGENTS\.md)/;
function userText(raw) {
  const text = String(raw ?? '');
  // /명령: <command-name>/x</command-name>…<command-args>y</command-args>
  const name = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(text)?.[1];
  if (name) return (name + ' ' + (/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? '')).trim();
  return INJECTED_RE.test(text) ? '' : text.trim();
}

function toolInput(value) {
  if (typeof value === 'string') { const parsed = /^\s*\{/.test(value) ? parse(value) : null; return parsed ? toolInput(parsed) : value; }
  if (!value || typeof value !== 'object') return '';
  const main = value.command ?? value.cmd ?? value.file_path ?? value.path ?? value.pattern ?? value.query ?? value.url;
  if (main != null && Object.keys(value).length <= 4) return Array.isArray(main) ? main.join(' ') : String(main);
  return JSON.stringify(value, null, 2);
}

// 한 줄씩 받아 항목으로 만든다. 항목: { role: 'user'|'agent'|'note', text, at } 또는 { role: 'tool', name, input, output, failed, at }
function createBuilder(provider) {
  const items = [], tools = new Map(), seen = new Set();
  const info = { model: null, cwd: '' };
  const add = (role, text, at, source) => { if (text) items.push({ role, text: cut(text, MAX_TEXT), at, source }); };
  const startTool = (id, name, input, at) => {
    const item = { role: 'tool', name: String(name || '도구').slice(0, 80), input: cut(toolInput(input), MAX_TOOL_TEXT), output: '', failed: false, at };
    items.push(item);
    if (id) tools.set(id, item);
  };
  const endTool = (id, output, failed) => {
    const item = tools.get(id);
    if (!item) return;
    item.output = cut(textOf(output) || (typeof output === 'object' && output && !Array.isArray(output) ? JSON.stringify(output) : ''), MAX_TOOL_TEXT);
    item.failed = !!failed;
    tools.delete(id);
  };

  function claude(rec) {
    if (typeof rec.cwd === 'string' && rec.cwd) info.cwd ||= rec.cwd;
    if (rec.isSidechain || (rec.type !== 'user' && rec.type !== 'assistant')) return;
    // 이어 연 대화는 앞의 줄을 다시 적기도 한다.
    if (rec.uuid) { if (seen.has(rec.uuid)) return; seen.add(rec.uuid); }
    const at = timeOf(rec.timestamp), content = rec.message?.content;
    if (rec.type === 'user') {
      if (Array.isArray(content)) for (const part of content) if (part?.type === 'tool_result') endTool(part.tool_use_id, part.content, part.is_error);
      if (rec.isCompactSummary) { add('note', '대화가 길어 여기서 앞부분이 요약되었습니다.', at); return; }
      if (rec.isMeta) return;
      const own = Array.isArray(content) ? content.filter(part => part?.type !== 'tool_result') : content;
      add('user', userText(Array.isArray(own) ? textOf(own.filter(part => !INJECTED_RE.test(part?.text ?? ''))) : own), at);
      return;
    }
    if (typeof rec.message?.model === 'string' && rec.message.model !== '<synthetic>') info.model = rec.message.model;
    if (!Array.isArray(content)) { add('agent', textOf(content).trim(), at); return; }
    for (const part of content) {
      if (part?.type === 'text') add('agent', String(part.text ?? '').trim(), at);
      else if (part?.type === 'tool_use') startTool(part.id, part.name, part.input, at);
    }
  }

  // Codex는 같은 글을 사건(event_msg)과 모델 입력(response_item)에 두 번 적는다. 둘 다 모으고 finish에서 하나만 남긴다.
  function codex(rec) {
    const payload = rec.payload;
    if (!payload || typeof payload !== 'object') return;
    const at = timeOf(rec.timestamp);
    if (rec.type === 'session_meta') { if (typeof payload.cwd === 'string') info.cwd ||= payload.cwd; return; }
    if (rec.type === 'turn_context') { if (typeof payload.model === 'string') info.model = payload.model; return; }
    if (rec.type === 'compacted') { add('note', '대화가 길어 여기서 앞부분이 요약되었습니다.', at); return; }
    if (rec.type === 'event_msg') {
      const item = payload.type === 'item_completed' ? payload.item : null;
      if (payload.type === 'user_message') add('user', userText(payload.message) || (payload.images?.length || payload.local_images?.length ? '[이미지]' : ''), at, 'event');
      else if (payload.type === 'agent_message') add('agent', String(payload.message ?? '').trim(), at, 'event');
      else if (item?.type === 'UserMessage') add('user', userText(textOf(item.content)), at, 'event');
      else if (item?.type === 'AgentMessage') add('agent', textOf(item.content).trim(), at, 'event');
      return;
    }
    if (rec.type !== 'response_item') return;
    if (payload.type === 'message' && payload.role === 'user') add('user', userText(textOf(payload.content)), at, 'raw');
    else if (payload.type === 'message' && payload.role === 'assistant') add('agent', textOf(payload.content).trim(), at, 'raw');
    else if (payload.type === 'function_call' || payload.type === 'custom_tool_call') startTool(payload.call_id, payload.name, payload.arguments ?? payload.input, at);
    else if (payload.type === 'local_shell_call') startTool(payload.call_id, 'shell', payload.action, at);
    else if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') endTool(payload.call_id, payload.output, payload.output?.success === false);
  }

  function finish() {
    const evented = new Set(items.filter(item => item.source === 'event').map(item => item.role));
    const out = [];
    let lastText = null;
    for (const item of items) {
      if (item.source === 'raw' && evented.has(item.role)) continue;
      if (item.role !== 'tool') {
        if (lastText && lastText.role === item.role && lastText.text === item.text && out.at(-1) === lastText) continue;
        lastText = item;
      }
      delete item.source;
      out.push(item);
    }
    let total = out.reduce((sum, item) => sum + (item.text?.length ?? item.input.length + item.output.length), 0), trimmed = 0;
    for (const item of out) {
      if (total <= MAX_TOTAL) break;
      if (item.role !== 'tool' || !item.output) continue;
      total -= item.output.length; item.output = ''; trimmed++;
    }
    return { items: out, trimmed, ...info };
  }
  return { line: provider === 'claude' ? claude : codex, finish };
}

// 큰 줄(모델 요청 원문 등)까지 모두 JSON으로 풀지 않도록, 필요한 종류의 줄인지 바이트로 먼저 거른다.
const WANTED = {
  claude: ['"type":"user"', '"type":"assistant"'].map(text => Buffer.from(text)),
  codex: ['"type":"message"', '"type":"user_message"', '"type":"agent_message"', '"type":"UserMessage"', '"type":"AgentMessage"', '_call"', '_call_output"', '"type":"session_meta"', '"type":"turn_context"', '"type":"compacted"'].map(text => Buffer.from(text))
};

const WANTED_TEXT = { claude: [...WANTED.claude.map(String), '-title"'], codex: WANTED.codex.map(String) };

function createTranscripts({ claudeDir, codexHome } = {}) {
  const claudeBase = () => claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const codexBase = () => codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const heads = new Map();   // file → { stamp, entry }
  let files = new Map();     // 'provider:id' → 파일 경로
  let listing = null;

  async function claudeFiles() {
    const root = path.join(claudeBase(), 'projects');
    const folders = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(folders.filter(folder => folder.isDirectory()).map(async folder => {
      const names = await fs.readdir(path.join(root, folder.name)).catch(() => []);
      return names.filter(name => name.endsWith('.jsonl') && ID_RE.test(name.slice(0, -6))).map(name => ({ provider: 'claude', id: name.slice(0, -6), file: path.join(root, folder.name, name) }));
    }));
    return found.flat();
  }

  async function codexFiles(folder = path.join(codexBase(), 'sessions'), depth = 0) {
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(entries.map(async entry => {
      if (entry.isDirectory()) return depth < 3 ? codexFiles(path.join(folder, entry.name), depth + 1) : [];
      const id = CODEX_FILE_RE.exec(entry.name)?.[1];
      return id ? [{ provider: 'codex', id, file: path.join(folder, entry.name) }] : [];
    }));
    return found.flat();
  }

  // Codex 앱이 붙인 대화 이름. 같은 대화가 여러 번 나오면 마지막 줄이 지금 이름이다.
  async function codexNames() {
    const names = new Map();
    const text = await fs.readFile(path.join(codexBase(), 'session_index.jsonl'), 'utf8').catch(() => '');
    for (const line of text.split('\n')) { const rec = line && parse(line); if (rec?.id && rec.thread_name) names.set(rec.id, oneLine(rec.thread_name)); }
    return names;
  }

  // 앞·뒤 일부만 읽어 만든 목록 한 줄. 사람이 시작한 대화가 아니면(하위 에이전트, 빈 기록) null.
  async function summarize({ provider, id, file }, size) {
    const handle = await fs.open(file, 'r');
    try {
      const head = Buffer.alloc(Math.min(size, HEAD_BYTES));
      const headRead = (await handle.read(head, 0, head.length, 0)).bytesRead;
      const lines = head.subarray(0, headRead).toString('utf8').split('\n');
      if (headRead < size) lines.pop();   // 끊긴 줄
      const builder = createBuilder(provider);
      let title = '', cwd = '';
      const wanted = WANTED_TEXT[provider];
      for (const line of lines) {
        const rec = wanted.some(mark => line.includes(mark)) ? parse(line) : null;
        if (!rec) continue;
        if (provider === 'codex' && rec.type === 'session_meta' && (rec.payload?.source?.subagent || /subagent|review/.test(rec.payload?.thread_source ?? ''))) return null;
        if (rec.type === 'ai-title' && rec.aiTitle) title = rec.aiTitle;
        if (rec.type === 'custom-title' && rec.customTitle) title = rec.customTitle;
        builder.line(rec);
      }
      const built = builder.finish();
      cwd = built.cwd;
      if (provider === 'claude' && headRead < size) {
        const length = Math.min(TAIL_BYTES, size - headRead);
        const tail = Buffer.alloc(length);
        const { bytesRead } = await handle.read(tail, 0, length, size - length);
        let custom = '', ai = '';
        for (const line of tail.subarray(0, bytesRead).toString('utf8').split('\n').slice(1)) {
          if (!line.includes('-title"')) continue;
          const rec = parse(line);
          if (rec?.type === 'custom-title') custom = rec.customTitle || custom;
          else if (rec?.type === 'ai-title') ai = rec.aiTitle || ai;
        }
        title = custom || ai || title;
      }
      const first = built.items.find(item => item.role === 'user');
      if (!first && !title && headRead >= size) return null;
      return { provider, id, cwd, title: oneLine(title), prompt: oneLine(first?.text), startedAt: built.items[0]?.at ?? null };
    } finally { await handle.close(); }
  }

  async function scan() {
    const [claude, codex, names] = await Promise.all([claudeFiles(), codexFiles(), codexNames()]);
    const all = [...claude, ...codex], out = [], known = new Map(), alive = new Set();
    let next = 0;
    await Promise.all(Array.from({ length: LANES }, async () => {
      while (next < all.length) {
        const spec = all[next++];
        try {
          const stat = await fs.stat(spec.file);
          if (!stat.size) continue;
          alive.add(spec.file);
          const stamp = stat.size + ':' + stat.mtimeMs;
          let hit = heads.get(spec.file);
          if (hit?.stamp !== stamp) { hit = { stamp, entry: await summarize(spec, stat.size) }; heads.set(spec.file, hit); }
          if (!hit.entry) continue;
          const entry = { ...hit.entry, title: names.get(spec.id) || hit.entry.title || hit.entry.prompt || '제목 없는 대화', updatedAt: Math.round(stat.mtimeMs), size: stat.size };
          const key = spec.provider + ':' + spec.id, before = known.get(key);
          // worktree를 옮긴 대화는 같은 ID가 두 폴더에 있을 수 있다. 최근 것을 쓴다.
          if (before && before.updatedAt >= entry.updatedAt) continue;
          known.set(key, { ...entry, file: spec.file });
        } catch { /* 읽는 사이 지워졌거나 잠긴 파일은 목록에서 뺀다 */ }
      }
    }));
    for (const file of heads.keys()) if (!alive.has(file)) heads.delete(file);
    files = new Map([...known].map(([key, entry]) => [key, entry.file]));
    for (const { file, ...entry } of known.values()) out.push(entry);
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const list = () => (listing ??= scan().finally(() => { listing = null; }));

  async function read({ provider, id } = {}) {
    if (!Object.hasOwn(WANTED, provider) || !ID_RE.test(String(id ?? ''))) throw new Error('잘못된 대화입니다.');
    const key = provider + ':' + id;
    if (!files.has(key)) await list();
    const file = files.get(key);
    const stat = file && await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) throw new Error('대화 기록을 찾지 못했습니다. CLI가 오래된 기록을 지웠을 수 있습니다.');
    const builder = createBuilder(provider), wanted = WANTED[provider];
    await readJsonlIncremental({ file, fileSize: stat.size, onLineBuf: line => {
      if (!wanted.some(mark => line.includes(mark))) return;
      const rec = parse(line.toString('utf8'));
      if (rec) builder.line(rec);
    } });
    return { provider, id, updatedAt: Math.round(stat.mtimeMs), size: stat.size, ...builder.finish() };
  }

  /** 대화 하나의 파일만 찾는다. 목록을 만들지 않으므로 기록이 많아도 빠르다. 없으면 null. */
  async function locate({ provider, id } = {}) {
    if (!Object.hasOwn(WANTED, provider) || !ID_RE.test(String(id ?? ''))) return null;
    const same = (provider === 'claude' ? await claudeFiles() : await codexFiles()).filter(entry => entry.id === id);
    const dated = await Promise.all(same.map(async entry => ({ file: entry.file, at: (await fs.stat(entry.file).catch(() => null))?.mtimeMs ?? 0 })));
    return dated.sort((a, b) => b.at - a.at)[0]?.file ?? null;
  }

  return { list, read, locate };
}

module.exports = { createTranscripts, createBuilder, userText };
