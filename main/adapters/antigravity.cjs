// Google Antigravity (agy) CLI 채팅 어댑터.
// agy --print --input-format stream-json --output-format stream-json 프로세스를 세션 동안 유지하며
// 턴마다 NDJSON 사용자 메시지를 보내고, 응답 이벤트를 Hermit 공용 이벤트 형식으로 정규화한다.
const { killProcessTree } = require('../../process-tree.cjs');
const { spawn, execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');
const fs = require('node:fs');
const { saveHistory } = require('../claude-history-sync.cjs');

const execFileAsync = promisify(execFile);
const idleShutdownMs = 15 * 60 * 1000;
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];

// `agy models` 출력("id\tDisplay Name")을 Hermit 모델 목록으로 파싱한다.
function parseModels(stdout) {
  const models = [];
  const seen = new Set();
  for (const raw of String(stdout ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const parts = line.split(/\t+/);
    const id = parts[0]?.trim();
    if (!id || !/^[\w.:\-\[\]]{1,80}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name = parts[1]?.trim() || id;
    models.push({ id, name, efforts });
  }
  return { models, defaultModel: models[0] ?? null };
}

async function probeModels(file, cwd) {
  const { stdout } = await execFileAsync(file, ['models'], { cwd, windowsHide: true, timeout: 12000 });
  return parseModels(stdout);
}

// agy 채팅 기록 읽기(저장 형식은 Claude 채팅 기록과 같은 { sessionId, items }).
function loadAgyHistory(historyFile) {
  try {
    const data = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    if (data && typeof data === 'object') {
      return {
        sessionId: typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null,
        items: Array.isArray(data.items) ? data.items : []
      };
    }
  } catch { /* 새 작업 */ }
  return { sessionId: null, items: [] };
}

class AntigravitySession {
  constructor(file, cwd, historyFile, history, emit) {
    this.provider = 'agy';
    this.file = file;
    this.cwd = cwd;
    this.historyFile = historyFile;
    this.history = history ?? { sessionId: null, items: [] };
    this.emit = emit;
    this.threadId = this.history.sessionId ?? null;
    this.approvals = new Map();
    this.child = null;
    this.turn = null;
    this.turnId = null;
    this.sending = false;
    this.idleTimer = null;
    this.closed = false;
    this.stopped = false;
    this.options = '';
  }

  sendTurn(text, userId, { model, effort, images = [] } = {}) {
    if (this.turn) throw new Error('A turn is already active.');
    if (this.closed) throw new Error('Antigravity 세션이 닫혔습니다.');
    clearTimeout(this.idleTimer);
    const turnId = randomUUID();
    this.turnId = turnId;
    this.stopped = false;
    const imageNote = images.length
      ? '\n\n[첨부 이미지]\n' + images.map(img => '- ' + img.path).join('\n')
      : '';
    const promptText = String(text ?? '') + imageNote;
    this.turn = {
      id: turnId,
      text: promptText,
      items: [{ id: userId, type: 'userMessage', content: [{ text }, ...images.map(img => ({ type: 'image', path: img.path }))] }],
      streamId: undefined,
      streamText: '',
      thinkingId: undefined,
      result: null
    };
    this.emit({ method: 'turn/started', params: { turn: { id: turnId } } });
    const options = JSON.stringify([model ?? '', effort ?? '']);
    if (!this.child || this.options !== options) this.spawn(options, model, effort);
    else this.writeTurn();
    return turnId;
  }

  spawn(options, model, effort) {
    if (this.child) this.retire(this.child);
    const args = ['--print', '--input-format', 'stream-json', '--output-format', 'stream-json'];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    if (this.threadId) args.push('--conversation', this.threadId);
    const child = spawn(this.file, args, { cwd: this.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    this.options = options;
    child.diagnostic = '';
    createInterface({ input: child.stdout }).on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (this.child !== child) return;
      this.receive(child, message);
    });
    child.stderr.on('data', chunk => { child.diagnostic = (child.diagnostic + chunk).slice(-2000); });
    child.stdin.on('error', error => { child.diagnostic ||= error.message; });
    child.on('error', error => { child.diagnostic ||= error.message; });
    child.on('close', code => {
      if (this.child !== child) return;
      this.child = null;
      if (this.turn) this.finishTurn(code === 0 && this.turn.result ? null : child.diagnostic.trim());
    });
    this.writeTurn();
  }

  writeTurn() {
    if (!this.child || !this.turn || this.turn.written) return;
    this.turn.written = true;
    this.write({
      type: 'user',
      session_id: this.threadId ?? '',
      message: { role: 'user', content: [{ type: 'text', text: this.turn.text }] }
    });
  }

  receive(_child, message) {
    if (!message || typeof message !== 'object') return;
    const convId = message.conversation_id ?? message.session_id;
    if (typeof convId === 'string' && convId && !this.threadId) {
      this.threadId = convId;
    }
    if (message.type === 'system' && message.subtype === 'init') return;
    const turn = this.turn;
    if (!turn) return;

    const emitItem = item => {
      turn.items.push(item);
      this.emit({ method: 'item/completed', params: { item } });
    };
    const finishText = text => {
      if (text) emitItem({ id: turn.streamId ?? randomUUID(), type: 'agentMessage', text });
      turn.streamId = undefined;
      turn.streamText = '';
    };

    if (message.type === 'stream_event' && message.event?.delta?.type === 'thinking_delta') {
      turn.thinkingId ??= randomUUID();
      this.emit({ method: 'item/reasoning/textDelta', params: { itemId: turn.thinkingId, delta: message.event.delta.thinking ?? '' } });
    } else if (message.type === 'thought' || message.type === 'thinking') {
      const delta = String(message.text ?? message.delta ?? '');
      if (delta) {
        turn.thinkingId ??= randomUUID();
        this.emit({ method: 'item/reasoning/textDelta', params: { itemId: turn.thinkingId, delta } });
      }
    } else if (message.type === 'stream_event' && message.event?.delta?.type === 'text_delta') {
      turn.streamId ??= randomUUID();
      const delta = message.event.delta.text ?? '';
      turn.streamText += delta;
      this.emit({ method: 'item/agentMessage/delta', params: { itemId: turn.streamId, delta } });
    } else if (message.type === 'delta' && typeof message.text === 'string') {
      turn.streamId ??= randomUUID();
      turn.streamText += message.text;
      this.emit({ method: 'item/agentMessage/delta', params: { itemId: turn.streamId, delta: message.text } });
    } else if (message.type === 'assistant') {
      const usage = message.message?.usage;
      if (usage) {
        turn.contextTokens = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
          + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0);
      }
      const blocks = Array.isArray(message.message?.content) ? message.message.content : [];
      const thinking = blocks.filter(b => b.type === 'thinking').map(b => b.thinking ?? '').join('\n\n').trim();
      if (thinking) emitItem({ id: turn.thinkingId ?? randomUUID(), type: 'reasoning', summary: [], content: [thinking] });
      turn.thinkingId = undefined;
      const text = blocks.filter(b => b.type === 'text').map(b => b.text ?? '').join('\n\n');
      if (text || turn.streamText) finishText(text || turn.streamText);
      for (const block of blocks.filter(b => b.type === 'tool_use')) {
        emitItem({ id: block.id ?? randomUUID(), type: 'toolUse', title: block.name ?? 'tool', input: block.input ?? {} });
      }
    } else if (message.type === 'user') {
      for (const block of (message.message?.content ?? []).filter(v => v?.type === 'tool_result')) {
        const index = turn.items.findIndex(item => item.id === block.tool_use_id);
        if (index < 0) continue;
        const content = typeof block.content === 'string'
          ? block.content
          : (block.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n');
        turn.items[index] = {
          ...turn.items[index],
          output: content.length > 20000 ? content.slice(0, 20000) + '\n… (잘림)' : content,
          isError: block.is_error === true
        };
        this.emit({ method: 'item/completed', params: { item: turn.items[index] } });
      }
    } else if (message.type === 'control_request') {
      const request = message.request;
      if (request?.subtype !== 'can_use_tool' || this.stopped) {
        this.write({
          type: 'control_response',
          response: { subtype: 'error', request_id: message.request_id, error: 'This request is unavailable in Hermit.' }
        });
        return;
      }
      this.approvals.set(message.request_id, request);
      this.emit({
        method: 'approval',
        params: {
          id: message.request_id,
          method: 'agy/approval',
          reason: request.title ?? request.tool_name,
          tool: request.tool_name,
          input: request.input ?? {},
          command: JSON.stringify(request.input ?? {}, null, 2)
        }
      });
    } else if (message.type === 'control_cancel_request') {
      this.approvals.delete(message.request_id);
      this.emit({ method: 'approval/cancelled', params: { id: message.request_id } });
    } else if (message.type === 'result') {
      turn.result = message;
      const fallback = message.is_error || turn.items.some(item => item.type === 'agentMessage') ? '' : String(message.result ?? '');
      finishText(turn.streamText || fallback);
      this.finishTurn(null);
    }
  }

  async finishTurn(failure) {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    this.turnId = null;
    const result = turn.result;
    if (turn.streamText) {
      turn.items.push({ id: turn.streamId ?? randomUUID(), type: 'agentMessage', text: turn.streamText });
      this.emit({ method: 'item/completed', params: { item: turn.items.at(-1) } });
    }
    if (result?.usage) {
      const contextWindow = Object.values(result?.modelUsage ?? {}).map(entry => entry?.contextWindow).find(Number.isFinite);
      const context = Number.isFinite(turn.contextTokens) ? { used: turn.contextTokens, window: contextWindow ?? null } : undefined;
      this.emit({ method: 'usage/agy', params: { tokens: result.usage, turnId: turn.id, context } });
    }
    const status = this.stopped ? 'interrupted' : result && !result.is_error && failure === null ? 'completed' : 'failed';
    let error = status === 'failed'
      ? result?.errors?.join('\n') || (result?.is_error ? result?.result : '') || failure || 'Antigravity가 응답을 완료하지 못했습니다.'
      : '';
    this.approvals.clear();
    if (!this.closed) {
      this.history = { sessionId: this.threadId, items: [...this.history.items, ...turn.items].slice(-100) };
      if (this.historyFile) {
        try {
          await saveHistory(this.historyFile, this.history);
        } catch (saveError) { error ||= 'Antigravity 채팅 기록 저장 실패 · ' + saveError.message; }
      }
    }
    this.emit({ method: 'turn/completed', params: { turn: { id: turn.id, status, threadId: this.threadId, error: error ? { message: error } : undefined } } });
    if (status === 'failed') { if (this.child) this.retire(this.child); }
    else this.scheduleIdle();
  }

  scheduleIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.turn && this.child) this.retire(this.child); }, idleShutdownMs);
  }

  retire(child) {
    if (this.child === child) this.child = null;
    try { child.stdin.end(); } catch { /* 이미 닫힘 */ }
    const timer = setTimeout(() => killProcessTree(child), 3000);
    child.once('close', () => clearTimeout(timer));
  }

  write(message) {
    if (this.child?.stdin.writable) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  resolve(id, decision) {
    const request = this.approvals.get(id);
    if (!request) throw new Error('승인 요청이 이미 종료되었습니다.');
    this.approvals.delete(id);
    const allow = decision === true || decision === 'accept' || decision === 'session';
    this.write({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: id,
        response: allow
          ? { behavior: 'allow', updatedInput: request.input }
          : { behavior: 'deny', message: '사용자가 이번 도구 실행을 거절했습니다.' }
      }
    });
  }

  stopTurn() {
    if (!this.turn || this.stopped) return;
    this.stopped = true;
    const turn = this.turn;
    this.write({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } });
    setTimeout(() => {
      if (this.turn === turn && this.child) killProcessTree(this.child);
      else if (this.turn === turn) this.finishTurn('중단했습니다.');
    }, 5000);
  }

  close() {
    this.closed = true;
    clearTimeout(this.idleTimer);
    const child = this.child;
    this.child = null;
    return killProcessTree(child);
  }
}

module.exports = { AntigravitySession, parseModels, probeModels, loadAgyHistory };
