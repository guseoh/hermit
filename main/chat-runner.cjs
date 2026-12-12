// M3: 네이티브 채팅 UI 백엔드 러너 (Claude Code stream-json & Codex exec --json).
// 순수 NDJSON 파서(parseClaudeStreamEvent, parseCodexJsonEvent)는 node --test로 검증한다.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { killProcessTree } = require('../process-tree.cjs');
const agents = require('../agents.js');
const { cmdShellSpawn } = require('./cmd-shell.cjs');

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
      out.push({
        type: 'tool-start',
        id: ev.content_block.id || ('tool-' + Date.now()),
        name: ev.content_block.name || 'tool',
        input: ''
      });
    }
    return out;
  }
  if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
    for (const block of obj.message.content) {
      if (block.type === 'tool_use') {
        const inputText = typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {}, null, 2);
        out.push({ type: 'tool-start', id: block.id || ('tool-' + Date.now()), name: block.name || 'tool', input: inputText.slice(0, 2000) });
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
      out.push({
        type: 'tool-start',
        id: it.id || ('tool-' + Date.now()),
        name: it.type === 'command_execution' ? 'command' : (it.tool || it.type),
        input: String(it.command ?? it.arguments ?? '').slice(0, 2000)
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
        isError: Number.isInteger(it.exit_code) && it.exit_code !== 0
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

function createChatRunner({ probe, shellExe, sendEvent, providers=require('./provider-adapter.cjs').providers }) {
  const streams=new Map();
  function sendStream(req,provider) {
    const {chatId,sessionId,provider:name}=req;
    if(!chatId||!req.prompt?.trim()||streams.has(chatId)||active.has(chatId)||pending.has(chatId))
      throw Error('채팅 실행을 시작할 수 없습니다.');
    if(req.lead?.cliControl || req.permissionMode && req.permissionMode!=='default')
      throw Error('공급자에서 이 권한 설정을 지원하지 않습니다.');
    const controller=new AbortController();
    const entry={controller,cancel:provider.capabilities.cancel};
    streams.set(chatId,entry);
    const usage={events:0,costUsd:null};
    const execution=provider.execute({id:chatId,session:sessionId||undefined,
      input:{prompt:req.prompt,model:req.model,effort:req.effort},
      signal:entry.cancel?controller.signal:undefined,
      onEvent:event=>{
        if(streams.get(chatId)!==entry||controller.signal.aborted)return;
        if(event.type==='text')sendEvent({chatId,type:'delta',text:String(event.value)});
        if(event.type==='usage'){
          const cost=event.value?.costUsd;
          usage.costUsd=Number.isFinite(cost)&&cost>=0&&(usage.events===0||usage.costUsd!==null)?
            (usage.costUsd??0)+cost:null;
          usage.events++;
        }
      }});
    execution.then(()=>({type:'done',resultText:'',provider:name,sessionId:sessionId||null,...usage}),
      error=>controller.signal.aborted||error.name==='AbortError'?{type:'aborted'}:{type:'error',message:error.message}
    ).then(result=>{
      if(streams.get(chatId)!==entry)return;
      streams.delete(chatId);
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
      stream.controller.abort();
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

  async function send(req) {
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
    const child = spawn(launch.command, spec.args, {
      cwd, windowsHide: true, shell: launch.shell,
      env: { ...process.env, HERMIT_ENV: '1', NO_COLOR: '1', ...pickChatEnv(extraEnv) }
    });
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

  return { send, abort, shutdown, activeCount: () => active.size+streams.size };
}

module.exports = { parseClaudeStreamEvent, parseCodexJsonEvent, buildSpawnSpec, resolveChatExecutable, createChatRunner, pickChatEnv };
