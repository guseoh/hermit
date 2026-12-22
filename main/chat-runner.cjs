// M3: 네이티브 채팅 UI 백엔드 러너 (Claude Code stream-json & Codex exec --json).
// 순수 NDJSON 파서(parseClaudeStreamEvent, parseCodexJsonEvent)는 node --test로 검증한다.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { killProcessTree } = require('../process-tree.cjs');
const agents = require('../agents.js');
const { cmdShellSpawn } = require('./cmd-shell.cjs');
const { createAdapter, BUILTIN } = require('./provider-adapter.cjs');
const { channel } = require('./provider-transports.cjs');

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeValuePattern = /^[A-Za-z0-9._:-]{1,64}$/;

function validateModel(provider, value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !safeValuePattern.test(trimmed)) return null;
  const known = agents.models?.(provider) ?? [];
  if (known.some(m => m.id === trimmed)) return trimmed;
  return trimmed;
}

function validateEffort(value, capabilities) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !safeValuePattern.test(trimmed)) return null;
  const allowed = capabilities?.effort?.values;
  if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(trimmed)) return null;
  return trimmed;
}

function pickParentId(...sources) {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const key of ['parent_tool_use_id', 'parentToolUseId', 'parent_call_id', 'parent_item_id', 'parent_id', 'parentId']) {
      const val = src[key];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed) return trimmed.slice(0, 128);
      }
    }
  }
  return null;
}

function parseClaudeStreamEvent(line) {
  const raw = String(line ?? '').trim();
  if (!raw || raw[0] !== '{') return [];
  let obj;
  try { obj = JSON.parse(raw); } catch { return []; }
  const out = [];
  if (typeof obj.session_id === 'string' && obj.session_id) {
    out.push({ type: 'session', sessionId: obj.session_id });
  }
  if (obj.type === 'stream_event' && obj.event) {
    const ev = obj.event;
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
      out.push({ type: 'delta', text: ev.delta.text });
    }
    if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
      const parentId = pickParentId(ev.content_block, ev, obj);
      out.push({
        type: 'tool-start',
        id: ev.content_block.id || ('tool-' + Date.now()),
        name: ev.content_block.name || 'tool',
        input: '',
        ...(parentId ? { parentId } : {})
      });
    }
    return out;
  }
  if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
    for (const block of obj.message.content) {
      if (block.type === 'tool_use') {
        const inputText = typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {}, null, 2);
        const parentId = pickParentId(block, obj.message, obj);
        out.push({
          type: 'tool-start',
          id: block.id || ('tool-' + Date.now()),
          name: block.name || 'tool',
          input: inputText.slice(0, 2000),
          ...(parentId ? { parentId } : {})
        });
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
        out.push({ type: 'message-text', text: block.text });
      }
    }
    return out;
  }
  if (obj.type === 'user' && Array.isArray(obj.message?.content)) {
    for (const block of obj.message.content) {
      if (block.type === 'tool_result') {
        const content = typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? block.content.map(c => c.text ?? '').join('\n')
            : JSON.stringify(block.content ?? '');
        out.push({
          type: 'tool-result',
          id: block.tool_use_id || '',
          output: String(content).slice(0, 4000),
          isError: Boolean(block.is_error)
        });
      }
    }
    return out;
  }
  if (obj.type === 'result') {
    if (obj.is_error) {
      out.push({ type: 'error', message: String(obj.result || obj.error || 'Claude 실행 오류') });
    } else {
      out.push({
        type: 'done',
        sessionId: obj.session_id || null,
        resultText: typeof obj.result === 'string' ? obj.result : '',
        costUsd: Number.isFinite(obj.total_cost_usd) ? obj.total_cost_usd : null,
        durationMs: Number.isFinite(obj.duration_ms) ? obj.duration_ms : null
      });
    }
  }
  return out;
}

function parseCodexJsonEvent(line) {
  const raw = String(line ?? '').trim();
  if (!raw || raw[0] !== '{') return [];
  let obj;
  try { obj = JSON.parse(raw); } catch { return []; }
  const out = [];
  if (obj.type === 'thread.started' && typeof obj.thread_id === 'string') {
    out.push({ type: 'session', sessionId: obj.thread_id });
    return out;
  }
  if (obj.type === 'item.delta' || obj.type === 'agent_message.delta') {
    const text = obj.delta?.text ?? obj.delta ?? obj.text ?? '';
    if (typeof text === 'string' && text) out.push({ type: 'delta', text });
    return out;
  }
  if (obj.type === 'item.started' && obj.item) {
    const it = obj.item;
    if (it.type === 'command_execution' || it.type === 'mcp_tool_call' || it.type === 'file_change') {
      const parentId = pickParentId(it, obj);
      out.push({
        type: 'tool-start',
        id: it.id || ('tool-' + Date.now()),
        name: it.type === 'command_execution' ? 'command' : (it.tool || it.type),
        input: String(it.command ?? it.arguments ?? '').slice(0, 2000),
        ...(parentId ? { parentId } : {})
      });
    }
    return out;
  }
  if (obj.type === 'item.completed' && obj.item) {
    const it = obj.item;
    if (it.type === 'agent_message' && typeof it.text === 'string' && it.text) {
      out.push({ type: 'message-text', text: it.text });
    } else if (it.type === 'command_execution' || it.type === 'mcp_tool_call' || it.type === 'file_change') {
      out.push({
        type: 'tool-result',
        id: it.id || '',
        output: String(it.aggregated_output ?? it.output ?? it.result ?? '').slice(0, 4000),
        isError: (Number.isInteger(it.exit_code) && it.exit_code !== 0) || ['failed', 'declined', 'cancelled'].includes(it.status)
      });
    }
    return out;
  }
  if (obj.type === 'turn.completed') {
    out.push({ type: 'done', sessionId: obj.thread_id || null, resultText: '' });
    return out;
  }
  if (obj.type === 'turn.failed' || obj.type === 'error') {
    out.push({ type: 'error', message: String(obj.error?.message ?? obj.message ?? 'Codex 실행 오류') });
  }
  return out;
}

// Antigravity는 같은 step_index로 도구 시작과 종료를 보낸다.
function parseAgyStreamEvent(line) {
  let obj;
  try { obj = JSON.parse(line); } catch { return []; }
  if (obj?.event === 'init' && obj.conversation_id) return [{ type: 'session', sessionId: obj.conversation_id }];
  if (obj?.event === 'result' && obj.result) {
    const r = obj.result;
    if (r.status !== 'SUCCESS') return [{ type: 'error', message: String(r.error || r.status || 'Antigravity 실행 오류') }];
    return [{ type: 'done', sessionId: r.conversation_id || null, resultText: r.response || '',
      durationMs: Number.isFinite(r.duration_seconds) ? Math.round(r.duration_seconds * 1000) : null }];
  }
  const step = obj?.event === 'step_update' && obj.step_update;
  if (step?.step_type === 'agent_response' && typeof step.text_delta === 'string') return [{ type: 'delta', text: step.text_delta }];
  if (step?.step_type !== 'tool') return [];
  const id = 'agy-' + step.step_index;
  const info = step.tool_info ?? {};
  const start = { type: 'tool-start', id, name: step.tool_name || info.name || 'tool',
    input: JSON.stringify(info.parameters ?? {}).slice(0, 2000) };
  if (['DONE','ERROR','FAILED','CANCELLED'].includes(step.state)) {
    return [start, { type: 'tool-result', id, isError: step.state !== 'DONE' || Boolean(info.error),
      output: String(info.error || info.output || step.error || '').slice(0, 8000) }];
  }
  return [start];
}

const streamParsers = { claude: parseClaudeStreamEvent, codex: parseCodexJsonEvent, agy: parseAgyStreamEvent };

// .ps1 래퍼는 PowerShell 5.1에서 UTF-8 stdin 전달이 멈추거나 깨진다. 같은 폴더의 .exe·.cmd·.bat을 먼저 고른다.
function resolveChatExecutable(file) {
  if (!file || !/\.ps1$/i.test(file)) return file;
  const stem = file.slice(0, -4);
  for (const ext of ['.exe', '.cmd', '.bat']) {
    const candidate = stem + ext;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  throw new Error('채팅 모드 미지원: .ps1 래퍼는 stdin 전달을 지원하지 않습니다(.exe 또는 .cmd 설치를 사용하세요).');
}

function buildSpawnSpec(provider, executable, { prompt, sessionId, permissionMode, model = null, effort = null, capabilities = null }) {
  const safeSession = typeof sessionId === 'string' && uuidPattern.test(sessionId) ? sessionId : null;
  const stdin = String(prompt ?? '');
  const safeModel = capabilities?.model?.supported === true ? validateModel(provider, model) : null;
  const safeEffort = capabilities?.effort?.supported === true ? validateEffort(effort, capabilities) : null;

  if (provider === 'agy') {
    const mode = permissionMode === 'acceptEdits' ? 'accept-edits' : permissionMode === 'auto' ? 'auto' : 'plan';
    const args = ['--no-server', '--mode', mode, '--input-format', 'stream-json', '--output-format', 'stream-json'];
    if (safeSession) args.push('--conversation', safeSession);
    return { command: executable, args, stdin: JSON.stringify({ event: 'user', message: { content: stdin } }) + '\n' };
  }

  if (provider === 'claude') {
    // 프롬프트는 명령줄(argv)이 아니라 stdin으로 넘긴다(-p는 프롬프트 인수가 없으면 stdin을 읽는다).
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
    if (safeSession) args.push('--resume', safeSession);
    if (safeModel) args.push(capabilities.model.flag || '--model', safeModel);
    if (safeEffort) args.push(capabilities.effort.flag || '--effort', safeEffort);

    const permMap = { plan: 'plan', auto: 'acceptEdits', acceptEdits: 'acceptEdits', 'claude-auto': 'auto' };
    const mappedPerm = permMap[permissionMode] || null;
    if (mappedPerm) {
      const capValues = capabilities?.permissionModes?.values;
      if (!capabilities || (capabilities.permissionModes?.supported === true && (!capValues?.length || capValues.includes(mappedPerm)))) {
        args.push('--permission-mode', mappedPerm);
      }
    }
    return { command: executable, args, stdin };
  }
  if (provider === 'codex') {
    // Codex exec / exec resume 모두 '-'로 stdin에서 프롬프트를 읽는다.
    const args = safeSession ? ['exec', 'resume', safeSession, '--json', '-'] : ['exec', '--json', '-'];
    const insertAt = 1;
    const extra = [];
    if (safeModel) extra.push(capabilities.model.flag || '-m', safeModel);
    if (safeEffort) {
      if (capabilities.effort.flag === '-c' && capabilities.effort.key) {
        extra.push('-c', `${capabilities.effort.key}=${safeEffort}`);
      } else if (capabilities.effort.flag) {
        extra.push(capabilities.effort.flag, safeEffort);
      }
    }
    if (permissionMode === 'plan' || permissionMode === 'read-only') {
      const capValues = capabilities?.permissionModes?.values;
      if (!capabilities || (capabilities.permissionModes?.supported === true && (!capValues?.length || capValues.includes('read-only')))) {
        extra.push('--sandbox', 'read-only');
      }
    } else if (permissionMode === 'auto' || permissionMode === 'full-auto') {
      if (!capabilities || capabilities.permissionModes?.fullAuto === true) {
        extra.push('--full-auto');
      } else if (capabilities.permissionModes?.approveForMe === true) {
        extra.push('--approve-for-me');
      } else if (capabilities.permissionModes?.values?.includes('workspace-write')) {
        extra.push('--sandbox', 'workspace-write');
      }
    }
    if (extra.length) args.splice(insertAt, 0, ...extra);
    return { command: executable, args, stdin };
  }
  throw new Error('지원하지 않는 채팅 에이전트입니다: ' + provider);
}

// U6-C: 채팅 프로세스에 더할 수 있는 env는 능력 토큰과 상태 파일 위치뿐이다.
function pickChatEnv(extra) {
  if (!extra || typeof extra !== 'object') return {};
  const out = {};
  if (/^[0-9a-f]{64}$/.test(String(extra.HERMIT_CAP ?? ''))) out.HERMIT_CAP = extra.HERMIT_CAP;
  if (typeof extra.HERMIT_STATUS_FILE === 'string' && extra.HERMIT_STATUS_FILE.length < 500) out.HERMIT_STATUS_FILE = extra.HERMIT_STATUS_FILE;
  return out;
}

function chatProcessEnv(provider, extra, base = process.env, platform = process.platform) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...base, HERMIT_ENV: '1', NO_COLOR: '1', ...pickChatEnv(extra) };
  // 독립 codex exec에는 Desktop 전용 프로비저닝 연결이 없다. 샌드박스 정책과 CLI 인수는 유지한다.
  if (platform === 'win32' && provider === 'codex') delete env.CODEX_WINDOWS_REGISTERED_CORE;
  return env;
}

function createChatRunner({ probe, shellExe, sendEvent, providers=require('./provider-adapter.cjs').providers, onUsage=null }) {
  const streams=new Map();
  // 승인 대기: 요청 ID → {chatId, resolve, timer}. 답이 없으면 APPROVAL_MS 뒤 거절(기본 거절, 설계 §4.4).
  const approvals=new Map();
  const APPROVAL_MS=Number(process.env.HERMIT_APPROVAL_MS)||60000;
  function settleApprovals(chatId){
    for(const [rid,w] of approvals)if(w.chatId===chatId){clearTimeout(w.timer);approvals.delete(rid);w.resolve(false);}
  }
  function approve(chatId,requestId,allowed){
    const waiting=approvals.get(requestId);
    if(!waiting||waiting.chatId!==chatId)return false;
    clearTimeout(waiting.timer);
    approvals.delete(requestId);
    waiting.resolve(allowed===true);
    return true;
  }
  // 외부 API 공급자에 보낼 대화 기록: 채팅 탭이 넘긴 것만, 역할 두 가지·최근 40개·각 2만 자.
  function cleanHistory(history){
    if(!Array.isArray(history))return undefined;
    return history.filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string')
      .slice(-40).map(m=>({role:m.role,content:m.content.slice(0,20000)}));
  }
  function sendStream(req,provider) {
    const {chatId,sessionId,provider:name}=req;
    if(!chatId||!req.prompt?.trim()||streams.has(chatId)||active.has(chatId)||pending.has(chatId))
      throw Error('채팅 실행을 시작할 수 없습니다.');
    if(req.lead?.cliControl || req.permissionMode && req.permissionMode!=='default')
      throw Error('공급자에서 이 권한 설정을 지원하지 않습니다.');
    if(sessionId&&!provider.capabilities.resume)throw Error('이 공급자는 세션 재개를 지원하지 않습니다.');
    const controller=new AbortController();
    const entry={controller,cancel:provider.capabilities.cancel};
    streams.set(chatId,entry);
    const usage={events:0,costUsd:null,inputTokens:null,outputTokens:null,cachedTokens:null};
    const add=(key,value)=>{ if(Number.isFinite(value)&&value>=0)usage[key]=(usage[key]??0)+value; };
    let asked=0;
    const execution=provider.execute({id:chatId,session:sessionId||undefined,retry:true,
      input:{prompt:req.prompt,model:req.model,effort:req.effort,history:cleanHistory(req.history)},
      signal:entry.cancel?controller.signal:undefined,
      approve:request=>new Promise(resolve=>{
        if(streams.get(chatId)!==entry||controller.signal.aborted)return resolve(false);
        const requestId=chatId+':'+(++asked);
        const timer=setTimeout(()=>{approvals.delete(requestId);resolve(false);sendEvent({chatId,type:'approval-expired',requestId});},APPROVAL_MS);
        approvals.set(requestId,{chatId,resolve,timer});
        const tool=request&&typeof request==='object'?request:{name:String(request??'')};
        sendEvent({chatId,type:'approval',requestId,timeoutMs:APPROVAL_MS,
          tool:{name:String(tool.name??'도구').slice(0,80),summary:String(tool.summary??JSON.stringify(tool.input??'')).slice(0,400)}});
      }),
      onEvent:event=>{
        if(streams.get(chatId)!==entry||controller.signal.aborted)return;
        if(event.type==='text')sendEvent({chatId,type:'delta',text:String(event.value)});
        if(event.type==='usage'){
          const cost=event.value?.costUsd;
          usage.costUsd=Number.isFinite(cost)&&cost>=0&&(usage.events===0||usage.costUsd!==null)?
            (usage.costUsd??0)+cost:null;
          add('inputTokens',event.value?.inputTokens); add('outputTokens',event.value?.outputTokens); add('cachedTokens',event.value?.cachedTokens);
          usage.events++;
        }
      }});
    execution.then(()=>({type:'done',resultText:'',provider:name,sessionId:sessionId||null,...usage}),
      error=>controller.signal.aborted||error.name==='AbortError'?{type:'aborted'}:
        {type:'error',message:error.message,...(error.code?{code:error.code}:{})}
    ).then(result=>{
      settleApprovals(chatId);
      if(streams.get(chatId)!==entry)return;
      streams.delete(chatId);
      if(result.type==='done')onUsage?.({provider:name,chatId,model:req.model||null,inputTokens:usage.inputTokens,
        outputTokens:usage.outputTokens,cachedTokens:usage.cachedTokens,costUsd:usage.costUsd});
      sendEvent({chatId,...result});
    });
    return {ok:true,chatId};
  }
  const { runtime } = require('./execution-runtime.cjs');
  const pending = new Map();
  const active = new Map(); // chatId -> child

  async function abort(chatId) {
    const stream=streams.get(chatId);
    if(stream){
      if(!stream.cancel)return false;
      settleApprovals(chatId);
      stream.controller.abort();
      // 내장 CLI: 예전처럼 프로세스 닫힘이 확인될 때(최대 5초) 돌려준다. 확인 못 하면 false(소유권은 닫힐 때까지 유지).
      if(stream.builtin){
        let timer;
        const closed=await Promise.race([stream.settled.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})]);
        clearTimeout(timer);
        return closed;
      }
      return true;
    }
    if (pending.has(chatId)) {
      pending.get(chatId).finish('cancelled');
      pending.delete(chatId);
      return true;
    }
    const child = active.get(chatId);
    if (!child) return false;
    return child.lease.stopping ? false : child.lease.cancel();
  }

  async function stopChild(chatId,child) {
    if (active.get(chatId)!==child || !child.lease.beginStop()) return false;
    const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
    try { await killProcessTree(child); } catch { try { child.kill(); } catch {} }
    // 종료가 확인되지 않으면 소유권을 유지하고 중복 실행을 막는다.
    let timer;
    try { return await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})]); }
    finally { clearTimeout(timer); }
  }

  // T25(설계 6단계 §4.1): 내장 claude·codex도 공급자 어댑터를 거친다. 파서·실행 인수·소유권 종류('chat')는 그대로고,
  // HERMIT_PROVIDER_BUILTIN=0(또는 어댑터 전체를 끄는 HERMIT_PROVIDER_ADAPTER=0)이면 예전 launch 경로로 돌아간다.
  function builtinTransport(req, onSpawn) {
    const { provider } = req;
    return {
      capabilities: BUILTIN[provider].capabilities, lateStart: true, passthrough: true,
      async *open({ signal, started }) {
        const found = await probe(shellExe, provider, req.cwd, req.executable);
        signal?.throwIfAborted();
        if (!found?.file) throw new Error(`${provider} CLI를 찾지 못했습니다. 설치 상태를 확인하세요.`);
        const spec = buildSpawnSpec(provider, resolveChatExecutable(found.file), { prompt: String(req.prompt).trim(), sessionId: req.sessionId,
          permissionMode: req.permissionMode ?? 'default', model: req.model ?? null, effort: req.effort ?? null, capabilities: req.capabilities ?? null });
        const shell = cmdShellSpawn(spec.command);
        const child = spawn(shell.command, spec.args, { cwd: req.cwd, windowsHide: true, shell: shell.shell,
          env: chatProcessEnv(provider, req.extraEnv) });
        if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(spec.stdin, 'utf8'); }
        const queue = channel();
        const parser = streamParsers[provider];
        let sawDone = false, stderrBuf = '', closed = false;
        const closedP = new Promise(resolve => child.once('close', resolve));
        // 취소: 프로세스 트리를 끝내고 닫힘이 확인될 때 끝난다(그 전까지 소유권 유지 — 예전 stopChild와 같다).
        const stop = () => { killProcessTree(child).catch(() => { try { child.kill(); } catch {} }); };
        signal?.addEventListener('abort', stop, { once: true });
        createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
          if (signal?.aborted) return;
          for (const ev of parser(line)) {
            if (provider !== 'codex' && ev.type === 'error') return queue.end(new Error(ev.message));
            if (ev.type === 'done') sawDone = true;
            queue.push({ type: 'passthrough', value: ev });
          }
        });
        child.stderr.on('data', chunk => { stderrBuf = (stderrBuf + chunk).slice(-4000); });
        child.on('error', err => queue.end(new Error(String(err?.message ?? err))));
        child.on('close', code => {
          closed = true;
          if (signal?.aborted) return queue.end(Object.assign(new Error('취소됨'), { name: 'AbortError' }));
          if (code !== 0 && !sawDone) return queue.end(new Error(stderrBuf.trim() || `${provider} 종료 코드 ${code}`));
          // 끝 표시 뒤 0이 아닌 코드: 예전처럼 소유권은 failed, 화면 사건은 더 내지 않는다.
          if (code !== 0) return queue.end(Object.assign(new Error(`${provider} 종료 코드 ${code}`), { code: 'EXIT_AFTER_DONE' }));
          if (!sawDone && provider === 'agy') return queue.end(new Error('Antigravity 결과가 도착하기 전에 종료되었습니다.'));
          if (!sawDone) queue.push({ type: 'passthrough', value: { type: 'done', sessionId: req.sessionId || null, resultText: '' } });
          queue.end();
        });
        started(child.pid, { interrupt: true });
        onSpawn(child.pid);
        try { yield* queue; }
        finally {
          signal?.removeEventListener?.('abort', stop);
          if (!closed) { stop(); await closedP; }
        }
      }
    };
  }
  const builtinOn = () => process.env.HERMIT_PROVIDER_BUILTIN !== '0' && process.env.HERMIT_PROVIDER_ADAPTER !== '0';
  function sendBuiltin(req) {
    const { chatId, provider } = req;
    if (!chatId || !Object.hasOwn(streamParsers, provider)) throw new Error('잘못된 채팅 요청입니다.');
    if (!String(req.prompt ?? '').trim()) throw new Error('프롬프트를 입력하세요.');
    if (streams.has(chatId) || active.has(chatId) || pending.has(chatId)) throw new Error('이미 응답을 생성 중입니다.');
    let spawned = null, failStart = null, didStart = false;
    const startedP = new Promise((resolve, reject) => { spawned = resolve; failStart = reject; });
    const adapter = createAdapter(builtinTransport(req, pid => { didStart = true; spawned(pid); }), runtime, { owner: 'chat', doneState: 'exited' });
    const controller = new AbortController();
    const entry = { controller, cancel: true, builtin: true };
    streams.set(chatId, entry);
    const usage = { provider };
    const execution = adapter.execute({ id: chatId, project: req.cwd || null, session: req.sessionId || undefined, signal: controller.signal,
      onEvent: event => {
        if (streams.get(chatId) !== entry || controller.signal.aborted || event.type !== 'passthrough') return;
        if (event.value?.type === 'done') { usage.costUsd = event.value.costUsd ?? null; usage.sessionId = event.value.sessionId ?? null; }
        sendEvent({ chatId, ...event.value });
      } });
    // 띄우기 전(찾기 실패, 그 사이 취소)에 끝나면 예전처럼 send()가 거절된다.
    entry.settled = execution.then(() => null, error => error).then(error => {
      if (streams.get(chatId) !== entry) return;
      streams.delete(chatId);
      if (!didStart) return failStart(controller.signal.aborted ? new Error('취소된 실행입니다.') : error ?? new Error('실행하지 못했습니다.'));
      if (!error || error.code === 'EXIT_AFTER_DONE') return onUsage?.({ ...usage, chatId });
      sendEvent(controller.signal.aborted || error.name === 'AbortError' ? { chatId, type: 'aborted' } : { chatId, type: 'error', message: error.message });
    });
    return startedP.then(pid => ({ ok: true, chatId, pid }));
  }

  async function send(req) {
    if (req?.provider === 'agy' || (['claude', 'codex'].includes(req?.provider) && builtinOn())) return sendBuiltin(req);
    const provider=providers.get(req.provider);
    if(provider)return sendStream(req,provider);
    if(streams.has(req.chatId))throw Error('이미 실행 중인 대상입니다.');
    const lease = runtime.reserve('chat', req.chatId, req.cwd);
    pending.set(req.chatId, lease);
    try { return await launch(req, lease); }
    catch (error) { lease.finish('failed'); throw error; }
    finally { if (pending.get(req.chatId) === lease) pending.delete(req.chatId); }
  }

  async function launch({ chatId, provider, cwd, prompt, sessionId, permissionMode = 'default', model = null, effort = null, capabilities = null, executable, extraEnv = null }, lease) {
    if (!chatId || !['claude', 'codex'].includes(provider)) throw new Error('잘못된 채팅 요청입니다.');
    const text = String(prompt ?? '').trim();
    if (!text) throw new Error('프롬프트를 입력하세요.');
    if (active.has(chatId)) throw new Error('이미 응답을 생성 중입니다.');

    const found = await probe(shellExe, provider, cwd, executable);
    if (!found?.file) throw new Error(`${provider} CLI를 찾지 못했습니다. 설치 상태를 확인하세요.`);

    if (!lease.current()) throw new Error('취소된 실행입니다.');
    const executablePath = resolveChatExecutable(found.file);
    const spec = buildSpawnSpec(provider, executablePath, { prompt: text, sessionId, permissionMode, model, effort, capabilities });
    // .cmd/.bat은 Node 보안 패치(CVE-2024-27980) 때문에 shell: true로 띄운다. 경로는 따옴표로 감싸고(cmd-shell),
    // args에는 고정 플래그와 검사한 값(UUID·허용 문자 모델명)만 넣는다.
    const launch = cmdShellSpawn(spec.command);
    const child = /** @type {any} */ (spawn(launch.command, spec.args, {
      cwd, windowsHide: true, shell: launch.shell,
      env: chatProcessEnv(provider, extraEnv)
    }));
    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(spec.stdin, 'utf8');
    }

    child.lease = lease;
    lease.start(child.pid,{cancel:()=>stopChild(chatId,child),interrupt:()=>stopChild(chatId,child)});
    active.set(chatId, child);
    const parser = provider === 'claude' ? parseClaudeStreamEvent : parseCodexJsonEvent;
    let sawDone = false;
    let stderrBuf = '';

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', line => {
      if (!lease.current() || lease.stopping) return;
      const events = parser(line);
      for (const ev of events) {
        if (ev.type === 'done') sawDone = true;
        sendEvent({ chatId, ...ev });
      }
    });
    child.stderr.on('data', chunk => {
      stderrBuf += String(chunk);
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });
    child.on('error', err => {
      if (!lease.current() || lease.stopping) return;
      lease.finish('failed');
      if (active.get(chatId) === child) active.delete(chatId);
      sendEvent({ chatId, type: 'error', message: String(err?.message ?? err) });
    });
    child.on('close', code => {
      const cancelled=lease.stopping;
      lease.finish(cancelled ? 'cancelled' : code === 0 ? 'exited' : 'failed');
      const wasActive = active.get(chatId) === child;
      if (wasActive) active.delete(chatId);
      if (!wasActive) return;
      if (cancelled) return sendEvent({chatId,type:'aborted'});
      if (code !== 0 && !sawDone) {
        sendEvent({ chatId, type: 'error', message: stderrBuf.trim() || `${provider} 종료 코드 ${code}` });
      } else if (!sawDone) {
        sendEvent({ chatId, type: 'done', sessionId: sessionId || null, resultText: '' });
      }
    });

    return { ok: true, chatId, pid: child.pid };
  }

  function shutdown() {
    for (const [id] of [...pending, ...active, ...streams]) abort(id).catch(() => {});
  }

  return { send, abort, approve, shutdown, activeCount: () => active.size+streams.size };
}

module.exports = { parseClaudeStreamEvent, parseCodexJsonEvent, parseAgyStreamEvent, buildSpawnSpec, resolveChatExecutable, createChatRunner, pickChatEnv, chatProcessEnv };
