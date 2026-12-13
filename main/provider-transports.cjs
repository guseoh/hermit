// T25 외부 공급자 전송(설계 6단계 §4.3·§4.4). 어댑터(provider-adapter.cjs)가 이 open()의 사건을 순번대로 받아 처리한다.
//  - 외부 CLI: hermit-ndjson-v1. 셸 없이 띄우고 stdout 한 줄에 {seq,type:text|usage|tool|limit|done|error,value}.
//    stdin 첫 줄은 {type:'start',protocol,prompt,session,model,history}. 도구 사건이면 stdin에 {type:'tool-result',seq,allowed} 한 줄로 답한다.
//    인수에 {prompt-file}을 쓰면 프롬프트를 임시 파일로도 넘긴다(실행이 끝나면 지운다).
//  - 외부 API: openai-compatible /chat/completions 스트림(SSE). Hermit이 그 채팅의 대화 기록을 보낸다(세션 재개 없음).
// 오류 코드: NOT_ACCEPTED(받기 전 거절, 다시 보내도 됨) · LIMIT(한도) · AUTH · STREAM_DISCONNECTED(받던 중 끊김) · FAILED.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { killProcessTree } = require('../process-tree.cjs');

const coded = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });

// 밀어 넣는 쪽(이벤트 처리기)과 꺼내는 쪽(for await)을 잇는 작은 큐.
function channel() {
  const items = [];
  let waiting = null, done = false, failure = null;
  const wake = () => { if (waiting) { const w = waiting; waiting = null; w(); } };
  return {
    push(item) { items.push(item); wake(); },
    end(error = null) { done = true; failure = error; wake(); },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (items.length) { yield items.shift(); continue; }
        if (done) { if (failure) throw failure; return; }
        await new Promise(resolve => { waiting = resolve; });
      }
    }
  };
}

function cliTransport(spec, { spawnImpl = spawn, tmpdir = os.tmpdir(), onOutbound = null } = {}) {
  return {
    capabilities: spec.capabilities,
    async *open({ input, session, signal, id }) {
      const promptFile = path.join(tmpdir, 'hermit-prompt-' + crypto.randomBytes(6).toString('hex') + '.txt');
      fs.writeFileSync(promptFile, String(input?.prompt ?? ''), { encoding: 'utf8', mode: 0o600 });
      const args = spec.args.map(a => a.split('{prompt-file}').join(promptFile).split('{session}').join(session ?? ''));
      const child = spawnImpl(spec.command, args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HERMIT_ENV: '1', NO_COLOR: '1' } });
      onOutbound?.({ kind: 'cli', target: path.basename(spec.command), bytes: Buffer.byteLength(String(input?.prompt ?? '')), id });
      const queue = channel();
      let stderr = '', sawDone = false, sawOutput = false, buffer = '';
      // 취소·잘못된 줄: 외부 CLI가 띄운 하위 프로세스까지 끝낸다.
      const kill = () => { killProcessTree(child).catch(() => { try { child.kill(); } catch {} }); };
      signal?.addEventListener('abort', kill, { once: true });
      child.stdin.on('error', () => {});
      child.stdin.write(JSON.stringify({ type: 'start', protocol: 'hermit-ndjson-v1', prompt: String(input?.prompt ?? ''), session: session ?? null,
        model: input?.model ?? null, history: Array.isArray(input?.history) ? input.history : [] }) + '\n');
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, at).trim();
          buffer = buffer.slice(at + 1);
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch { queue.end(coded('공급자가 형식에 맞지 않는 줄을 보냈습니다.', 'FAILED')); kill(); return; }
          const seq = Number.isSafeInteger(event.seq) ? event.seq : undefined;
          if (event.type === 'done') { sawDone = true; continue; }
          if (event.type === 'error') {
            const code = ['NOT_ACCEPTED', 'LIMIT', 'AUTH'].includes(event.value?.code) && !(event.value.code === 'NOT_ACCEPTED' && sawOutput) ? event.value.code : 'FAILED';
            queue.end(coded(String(event.value?.message ?? '공급자 오류').slice(0, 300), code));
            kill();
            return;
          }
          if (event.type === 'tool') {
            queue.push({ seq, type: 'tool', request: event.value, respond: allowed => { try { child.stdin.write(JSON.stringify({ type: 'tool-result', seq, allowed: allowed === true }) + '\n'); } catch {} } });
            continue;
          }
          if (['text', 'usage', 'limit'].includes(event.type)) { if (event.type === 'text') sawOutput = true; queue.push({ seq, type: event.type, value: event.value }); }
        }
      });
      child.on('error', error => queue.end(coded('외부 CLI를 실행하지 못했습니다: ' + error.message, 'NOT_ACCEPTED')));
      child.on('close', code => {
        if (signal?.aborted) return queue.end(Object.assign(new Error('취소됨'), { name: 'AbortError' }));
        if (sawDone) return queue.end();
        if (code === 0 && !sawOutput) return queue.end();
        queue.end(sawOutput ? coded('외부 CLI가 끝 표시 없이 끝났습니다(결과 미확인).', 'STREAM_DISCONNECTED') : coded(stderr.trim() || '외부 CLI 종료 코드 ' + code, 'FAILED'));
      });
      try { yield* queue; }
      finally {
        signal?.removeEventListener?.('abort', kill);
        if (child.exitCode === null) kill();
        fs.rmSync(promptFile, { force: true });
      }
    }
  };
}

function apiTransport(spec, { fetchImpl = globalThis.fetch, secret = () => null, onOutbound = null, maxHistory = 40 } = {}) {
  const history = new Map();  // 채팅 ID → 보낸·받은 대화(이번 실행 동안 메모리에만)
  const url = /\/chat\/completions$/.test(spec.endpoint) ? spec.endpoint : spec.endpoint + '/chat/completions';
  return {
    capabilities: spec.capabilities,
    history,
    async *open({ input, signal, id }) {
      const prompt = String(input?.prompt ?? '');
      // 채팅 탭이 대화 기록을 넘기면 그것을(다시 켠 창에서도 이어짐), 없으면 이번 실행 동안 모은 기록을 쓴다.
      const prior = Array.isArray(input?.history) ? input.history : (history.get(id) ?? []);
      const messages = [...prior, { role: 'user', content: prompt }];
      const body = JSON.stringify({ model: input?.model || spec.model, messages, stream: true, stream_options: { include_usage: true } });
      const key = secret();
      onOutbound?.({ kind: 'api', target: new URL(url).host, bytes: Buffer.byteLength(body), id });
      let response;
      try {
        response = await fetchImpl(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw coded('공급자에 연결하지 못했습니다: ' + error.message, 'NOT_ACCEPTED');
      }
      if (!response.ok) {
        const retryAfter = Number(response.headers?.get?.('retry-after'));
        const after = Number.isFinite(retryAfter) ? retryAfter : null;
        if (response.status === 429 && after != null && after > 60) throw coded('공급자 한도(다시 시도 ' + after + '초 뒤)', 'LIMIT', { retryAfter: after });
        if ([408, 429, 503].includes(response.status)) throw coded('공급자가 지금 받지 않습니다(HTTP ' + response.status + ').', 'NOT_ACCEPTED', { retryAfter: after, status: response.status });
        if ([401, 403].includes(response.status)) throw coded('공급자 인증 실패(HTTP ' + response.status + '). 키를 확인하세요.', 'AUTH', { status: response.status });
        throw coded('공급자 오류(HTTP ' + response.status + ')', 'FAILED', { status: response.status });
      }
      const decoder = new TextDecoder();
      let buffer = '', seq = 0, text = '', finished = false;
      const reader = response.body.getReader();
      try {
        for (;;) {
          let chunk;
          try { chunk = await reader.read(); }
          catch (error) { if (signal?.aborted) throw error; throw coded('스트림이 끊겼습니다(결과 미확인).', text ? 'STREAM_DISCONNECTED' : 'NOT_ACCEPTED'); }
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let at;
          while ((at = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, at).trim();
            buffer = buffer.slice(at + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') { finished = true; continue; }
            let json;
            try { json = JSON.parse(data); } catch { continue; }
            const delta = json.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) { text += delta; yield { seq: ++seq, type: 'text', value: delta }; }
            if (json.usage) yield { seq: ++seq, type: 'usage', value: { inputTokens: json.usage.prompt_tokens ?? null, outputTokens: json.usage.completion_tokens ?? null,
              cachedTokens: json.usage.prompt_tokens_details?.cached_tokens ?? null, costUsd: Number.isFinite(json.usage.cost) ? json.usage.cost : undefined } };
          }
        }
      } finally { try { reader.releaseLock(); } catch {} }
      if (!finished && text) throw coded('스트림이 끝 표시 없이 끝났습니다(결과 미확인).', 'STREAM_DISCONNECTED');
      history.set(id, [...messages, { role: 'assistant', content: text }].slice(-maxHistory));
    }
  };
}

module.exports = { cliTransport, apiTransport, channel };
