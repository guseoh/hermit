// CLI가 남긴 대화 기록 한 줄에서 "무엇을 시켰고, 지금 무엇을 하고, 무엇이라 답했나"를 꺼낸다(감사 F-25, 설계 H-16, 결정 D12).
// 파일은 session-info.cjs가 이미 줄마다 읽는다. 여기는 순수 함수라 test/session-work.test.cjs에서 실제 기록 모양으로 시험한다.
//  - 글은 첫 줄만 200자까지 둔다. 비밀 값처럼 보이는 것이 요청 어디에라도 있으면 요청을 남기지 않는다.
//  - 모르는 줄은 건너뛴다. 형식이 바뀌면 그 칸만 비고, 상태는 훅이 정하므로 영향이 없다.
// Antigravity는 대화 기록이 없어 여기로 오지 않는다(빈칸을 지어내지 않는다).
const path = require('node:path');
const { hasSecret } = require('./secret-rules.cjs');

const TEXT_MAX = 200;
const TARGET_MAX = 160;
const TOOL_MAX = 30;
const FILE_MAX = 40;
const REQUEST_MAX = 4000;
const HIDDEN = '(비밀 값이 있어 가림)';

function emptyWork() {
  return { prompt: null, reply: null, tools: [], files: [], edits: [], pr: null };
}

const timeOf = value => {
  const at = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
  return Number.isFinite(at) && at > 0 ? Math.round(at) : null;
};

function firstLine(text, max) {
  const line = String(text ?? '').split(/\r?\n/).map(item => item.replace(/[\x00-\x1f\x7f]/g, ' ').trim()).find(Boolean) ?? '';
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

// 사용자가 쓴 글만. 알림·훅·명령 출력처럼 CLI가 끼워 넣은 글은 요청이 아니다.
function promptText(text) {
  const value = String(text ?? '').replace(/<(system-reminder|local-command-caveat)>[\s\S]*?<\/\1>/g, '').trim();
  if (!value) return null;
  const command = /^<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(value) ?? /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(value.slice(0, 400));
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(value)?.[1] ?? '';
    return (command[1] + ' ' + args).trim();
  }
  if (/^<[a-z][\w-]*[\s>]/i.test(value) || /^\[(?:Request interrupted|SYSTEM NOTIFICATION|Usage limit|Earlier usage|Image)/.test(value) || /^# AGENTS\.md/.test(value)) return null;
  return value;
}

function setPrompt(work, text, at) {
  const value = promptText(text);
  if (!value) return false;
  // 새 요청이 오면 앞 요청의 답과 바뀐 파일은 지난 일이다.
  work.prompt = hasSecret(value) ? { text: null, hidden: true, at } : { text: firstLine(value, TEXT_MAX), at };
  work.reply = null;
  work.files = [];
  return true;
}

function setReply(work, text, at) {
  const line = firstLine(String(text ?? '').replace(/^\s*(?:#{1,6}|>|[-*])\s+/gm, '').replace(/\*\*|`/g, ''), TEXT_MAX);
  if (line) work.reply = hasSecret(text) ? { text: null, hidden: true, at } : { text: line, at };
}

function addFile(work, file) {
  if (!file) return;
  work.files = [...work.files.filter(item => item !== file), file].slice(-FILE_MAX);
}

// 어느 파일을 언제 고쳤는지(동시 수정 경고). 폴더 밖 파일도 구별해야 해서 전체 경로를 쓴다.
// 실행 기록 파일에는 쓰지 않고 메모리에만 둔다. 요청이 바뀌어도 지우지 않는다(최근 10분을 본다).
function addEdit(work, file, cwd, at, tool = null) {
  const value = String(file ?? '').trim();
  if (!value || !at) return;
  const full = path.win32.isAbsolute(value) ? path.win32.normalize(value) : cwd ? path.win32.resolve(cwd, value) : null;
  if (!full || full.length > 400) return;
  work.edits = [...work.edits.filter(item => item.path !== full), { path: full, at, tool }].slice(-FILE_MAX);
}

function shortPath(file, cwd) {
  const value = String(file ?? '').trim();
  if (!value) return '';
  if (cwd && path.win32.isAbsolute(value)) {
    const relative = path.win32.relative(cwd, value);
    if (relative && !relative.startsWith('..') && !path.win32.isAbsolute(relative)) return relative.replace(/\\/g, '/').slice(0, TARGET_MAX);
    return path.win32.basename(value).slice(0, TARGET_MAX);
  }
  return value.replace(/\\/g, '/').slice(0, TARGET_MAX);
}

function commandTarget(command) {
  return hasSecret(command) ? HIDDEN : firstLine(command, TARGET_MAX);
}

// 승인할 때 볼 원문. 도구가 도는 동안만 메모리에 두고 끝나면 지운다(파일에는 쓰지 않는다).
function requestText(value) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim();
  if (!text) return null;
  if (hasSecret(text)) return { text: null, hidden: true };
  return text.length > REQUEST_MAX ? { text: text.slice(0, REQUEST_MAX), cut: true } : { text };
}

// 고르기 질문(AskUserQuestion)의 글과 항목(E-2). 도구가 도는 동안만 메모리에 둔다.
// 항목은 질문 하나에서 하나만 고를 때만 남긴다. 그때만 숫자 키 하나로 답이 끝난다(Claude Code 2.1.358에서 확인).
const ASK_LABEL_MAX = 120;
function questionAsk(questions) {
  const list = Array.isArray(questions) ? questions.filter(one => typeof one?.question === 'string' && one.question.trim()) : [];
  if (!list.length || hasSecret(JSON.stringify(list))) return null;
  const options = (Array.isArray(list[0].options) ? list[0].options : []).map(one => ({ label: String(one?.label ?? '').trim(), hint: firstLine(one?.description, TEXT_MAX) }));
  const simple = questions.length === 1 && !list[0].multiSelect && options.length <= 9 && options.every(one => one.label && one.label.length <= ASK_LABEL_MAX);
  return { text: list.map(one => firstLine(one.question, TEXT_MAX)).join('\n'), options: simple ? options : [] };
}

const EDIT_TOOL = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;

function startTool(work, { id, name, target = '', command = null, files = [], request = null, ask = null, at }) {
  if (!id || work.tools.some(tool => tool.id === id)) return;
  work.tools.push({ id: String(id).slice(0, 80), name: String(name || '도구').slice(0, 60), target, command, file: files.at(-1) ?? null, startedAt: at, endedAt: null, done: false, isError: null, request: requestText(request), ...(ask ? { ask } : {}) });
  if (work.tools.length > TOOL_MAX) work.tools.splice(0, work.tools.length - TOOL_MAX);
  if (EDIT_TOOL.test(name)) for (const file of files) addFile(work, file);
}

// isError: 기록이 성공·실패를 알려 주지 않으면 null(모름)이다. 완료를 통과로 읽지 않게 한다.
function endTool(work, id, { at, isError = null }) {
  const tool = work.tools.find(item => item.id === id);
  if (!tool || tool.done) return;
  tool.done = true;
  delete tool.request;
  delete tool.ask;
  tool.isError = isError;
  if (isError === true) work.edits = work.edits.filter(edit => edit.tool !== id); // 실패한 수정은 파일을 바꾸지 않았다
  tool.endedAt = at;
}

// 턴이 끝나면 닫히지 않은 도구는 돌고 있지 않다(중단하면 결과 줄이 오지 않는다).
function endOpenTools(work, at) {
  for (const tool of work.tools) if (!tool.done) { tool.done = true; delete tool.request; delete tool.ask; tool.endedAt = at; }
}

const toolName = name => {
  const value = String(name ?? '');
  return value.startsWith('mcp__') ? value.split('__').filter(Boolean).at(-1) : value;
};

function applyClaudeWork(work, rec, { cwd = '' } = {}) {
  if (!rec || typeof rec !== 'object' || rec.isSidechain) return;
  const at = timeOf(rec.timestamp);
  if (rec.type === 'pr-link' && Number.isInteger(rec.prNumber)) {
    work.pr = { number: rec.prNumber, url: /^https:\/\/\S{1,300}$/.test(rec.prUrl ?? '') ? rec.prUrl : null };
    return;
  }
  const content = rec.message?.content;
  if (rec.type === 'user') {
    const blocks = Array.isArray(content) ? content : [];
    for (const block of blocks) if (block?.type === 'tool_result') endTool(work, block.tool_use_id, { at, isError: Boolean(block.is_error) });
    if (blocks.some(block => block?.type === 'text' && /^\[Request interrupted/.test(block.text ?? ''))) { endOpenTools(work, at); return; }
    if (rec.isMeta || rec.isCompactSummary || (rec.origin?.kind && rec.origin.kind !== 'human')) return;
    const texts = typeof content === 'string' ? [content] : blocks.filter(block => block?.type === 'text').map(block => block.text);
    if (texts.length && setPrompt(work, texts.map(text => promptText(text)).filter(Boolean).join('\n'), at)) endOpenTools(work, at);
    return;
  }
  if (rec.type !== 'assistant' || !Array.isArray(content)) return;
  for (const block of content) {
    if (block?.type === 'text') setReply(work, block.text, at);
    else if (block?.type === 'tool_use') {
      const input = block.input ?? {};
      const file = shortPath(input.file_path ?? input.notebook_path, cwd);
      const target = file || (typeof input.command === 'string' ? commandTarget(input.description || input.command)
        : commandTarget(input.pattern ?? input.query ?? input.url ?? input.description ?? ''));
      startTool(work, { id: block.id, name: toolName(block.name), target, command: typeof input.command === 'string' ? commandTarget(input.command) : null, files: file ? [file] : [],
        request: input.command ?? input.file_path ?? input.notebook_path ?? input.url ?? input.pattern ?? input.query ?? null, ask: block.name === 'AskUserQuestion' ? questionAsk(input.questions) : null, at });
      if (EDIT_TOOL.test(toolName(block.name))) addEdit(work, input.file_path ?? input.notebook_path, cwd, at, block.id);
    }
  }
}

// "*** Update File: a.js" — 패치가 그대로 오거나(옛 CLI) JS 문자열 안에 \n으로 묶여 온다(새 CLI의 exec).
function patchPaths(text) {
  const value = String(text ?? '');
  const escaped = /\*\*\* Begin Patch\\n/.test(value);
  const regex = escaped ? /\*\*\* (?:Update|Add|Delete) File: ((?:\\\\|[^\\\r\n"'`])+)/g : /\*\*\* (?:Update|Add|Delete) File: ([^\r\n]+)/g;
  return [...value.matchAll(regex)].map(match => (escaped ? match[1].replace(/\\\\/g, '\\') : match[1]).trim());
}
const patchFiles = (text, cwd) => [...new Set(patchPaths(text).map(file => shortPath(file, cwd)).filter(Boolean))];

function codexCall(payload, cwd) {
  const input = String(payload.input ?? payload.arguments ?? '');
  if (/\*\*\* Begin Patch/.test(input)) {
    const files = patchFiles(input, cwd);
    return { name: 'Edit', target: files.join(', ').slice(0, TARGET_MAX), files, request: files.join('\n') };
  }
  let args = null;
  try { args = JSON.parse(input); } catch { /* exec의 입력은 JS 글이다 */ }
  const direct = args && (args.cmd ?? args.command);
  if (direct) return { name: 'Bash', target: commandTarget(Array.isArray(direct) ? direct.at(-1) : direct), files: [], request: Array.isArray(direct) ? direct.join(' ') : direct };
  const command = /\bcmd["']?\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/.exec(input);
  if (command) {
    const text = command[2].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
    return { name: 'Bash', target: commandTarget(text), files: [], request: text };
  }
  const tool = /\btools\.(\w+)/.exec(input)?.[1];
  return { name: toolName(tool || payload.name), target: commandTarget(args?.title ?? ''), files: [] };
}

function applyCodexWork(work, rec, { cwd = '' } = {}) {
  if (!rec || typeof rec !== 'object') return;
  const payload = rec.payload ?? rec;
  const at = timeOf(rec.timestamp ?? payload?.timestamp);
  const type = payload?.type;
  if (rec.type === 'response_item') {
    if (type === 'custom_tool_call' || type === 'function_call') {
      const call = codexCall(payload, cwd);
      startTool(work, { id: payload.call_id, ...call, command: call.name === 'Bash' ? call.target : null, at });
      if (call.name === 'Edit') for (const file of patchPaths(payload.input ?? payload.arguments)) addEdit(work, file, cwd, at, payload.call_id);
    } else if (type === 'custom_tool_call_output' || type === 'function_call_output') endTool(work, payload.call_id, { at });
    return;
  }
  if (rec.type !== 'event_msg') return;
  if (type === 'user_message') setPrompt(work, payload.message, at);
  else if (type === 'agent_message') setReply(work, payload.message, at);
  else if (type === 'item_completed') {
    const item = payload.item ?? {};
    const texts = Array.isArray(item.content) ? item.content.map(part => part?.text).filter(text => typeof text === 'string') : [];
    if (item.type === 'UserMessage') setPrompt(work, texts.map(text => promptText(text)).filter(Boolean).join('\n'), at);
    else if (item.type === 'AgentMessage') setReply(work, texts.join('\n'), at);
    else if (item.type === 'FileChange' && item.changes && typeof item.changes === 'object') for (const file of Object.keys(item.changes)) { addFile(work, shortPath(file, cwd)); addEdit(work, file, cwd, at); }
  } else if (type === 'task_complete') {
    if (payload.last_agent_message) setReply(work, payload.last_agent_message, at);
    endOpenTools(work, at);
  } else if (type === 'turn_aborted') endOpenTools(work, at);
}

const snapshotWork = work => ({ prompt: work.prompt, reply: work.reply, pr: work.pr, files: [...work.files], edits: work.edits.map(({ path: file, at }) => ({ path: file, at })), tools: work.tools.map(tool => ({ ...tool })) });

module.exports = { emptyWork, applyClaudeWork, applyCodexWork, snapshotWork, promptText, patchFiles, TEXT_MAX };
