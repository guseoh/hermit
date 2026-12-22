// 상태 파이프(설계 §3.7, §14 6단계, M1 에이전트 오케스트레이션 확장):
// 앱 안·밖 PowerShell의 `hermit` 명령이 앱에 묻고·대기하고·제어하는 로컬 이름 있는 파이프 서버.
//  - 인증·범위: 사용자 데이터 폴더(status\connection.json)에 파이프 이름과 앱 실행마다 바뀌는 토큰을 적는다.
//  - 권한 구분: status·spaces·pipeline·resolve·wait(읽기/이벤트 대기)와 외부 실행 알림(run-start·run-end)은 늘 받는다.
//    터미널 제어(input·prompt·send-keys·agent-start·rename·close·spawn·focus·layout·tail)는 설정에서 켰을 때만 받는다.
//    에이전트 터미널은 별도로 '에이전트 터미널도 허용' 또는 개별 터미널 '허용' 규칙이 있어야 제어를 받는다.
//  - 이벤트 기반 wait: sleep 폴링 없이 snapshot 갱신 시 notify()로 즉시 깨워 응답한다.
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const protocol = require('./service/protocol.cjs');

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const agents = new Set(['claude', 'codex', 'agy']);
const validStates = new Set(['waiting', 'failed', 'done', 'working', 'running', 'idle']);
const maxLine = 64 * 1024;
const ansiPattern = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function stripAnsi(text) {
  return String(text ?? '').replace(ansiPattern, '');
}

const keyMap = Object.freeze({
  esc: '\x1b', escape: '\x1b',
  enter: '\r', return: '\r', cr: '\r',
  tab: '\t', 'shift+tab': '\x1b[Z', btab: '\x1b[Z',
  up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D',
  home: '\x1b[H', end: '\x1b[F',
  backspace: '\x7f', bs: '\x7f', delete: '\x1b[3~', del: '\x1b[3~',
  space: ' ',
  'ctrl+c': '\x03', 'ctrl+d': '\x04', 'ctrl+l': '\x0c', 'ctrl+u': '\x15', 'ctrl+z': '\x1a', 'ctrl+a': '\x01', 'ctrl+e': '\x05', 'ctrl+w': '\x17'
});

function resolveKeySequence(key) {
  const raw = String(key ?? '');
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(keyMap, lower)) return keyMap[lower];
  if (raw.length === 1) return raw;
  return null;
}

// 대상 식별자(정확한 ID, ID 앞부분, 정확한 탭/작업 이름, "Space:agent", 유일한 Space 이름)를 터미널 하나로 해석한다.
function resolveTerminalTarget(terminals, query) {
  const list = Array.isArray(terminals) ? terminals : [];
  const raw = String(query ?? '').trim();
  if (!raw) return { pane: null, error: 'unknown-pane' };
  const lower = raw.toLowerCase();

  // 1) 정확한 ID
  const exactId = list.find(t => String(t.id ?? '').toLowerCase() === lower);
  if (exactId) return { pane: exactId, error: null };

  // 2) ID 앞부분
  const prefixIds = list.filter(t => String(t.id ?? '').toLowerCase().startsWith(lower));
  if (prefixIds.length === 1) return { pane: prefixIds[0], error: null };
  if (prefixIds.length > 1) return { pane: null, error: 'ambiguous' };

  // 3) 정확한 이름(별칭/작업명/탭명)
  const exactName = list.filter(t => String(t.name ?? '').trim().toLowerCase() === lower);
  if (exactName.length === 1) return { pane: exactName[0], error: null };
  if (exactName.length > 1) return { pane: null, error: 'ambiguous' };

  // 4) Space:agent 형식 (예: api:claude, hermit:codex, web:shell)
  const colon = lower.indexOf(':');
  if (colon > 0 && colon < lower.length - 1) {
    const spacePart = lower.slice(0, colon).trim();
    const agentPart = lower.slice(colon + 1).trim();
    const matched = list.filter(t => {
      const proj = String(t.project ?? '').trim().toLowerCase();
      const agId = String(t.agentId ?? '').trim().toLowerCase();
      const agLabel = String(t.agent ?? '').trim().toLowerCase();
      const projMatch = proj === spacePart || proj.includes(spacePart);
      const agMatch = agId === agentPart || agLabel === agentPart || (agentPart === 'shell' && (agId === 'shell' || agLabel === '셸'));
      return projMatch && agMatch;
    });
    if (matched.length === 1) return { pane: matched[0], error: null };
    if (matched.length > 1) return { pane: null, error: 'ambiguous' };
  }

  // 5) 유일한 Space(프로젝트) 이름
  const byProject = list.filter(t => String(t.project ?? '').trim().toLowerCase() === lower);
  if (byProject.length === 1) return { pane: byProject[0], error: null };
  if (byProject.length > 1) return { pane: null, error: 'ambiguous' };

  return { pane: null, error: 'unknown-pane' };
}

// caps: main/cap-tokens.cjs. message.cap이 있으면 앱 토큰 대신 능력 토큰으로 묻는다(그 리드의 스레드 패인만).
// audit(entry): 실행·창 명령의 결과를 제어 감사 기록에 남긴다(H2). 입력 글은 넘기지 않는다.
function createStatusServer({ folder, runs, snapshot, control, executionSnapshot, executionRuntime, caps = null, service = null, audit = null, isAlive = alive, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const token = randomBytes(24).toString('hex');
  const name = 'hermit-status-' + process.pid + '-' + randomBytes(6).toString('hex');
  const pipe = '\\\\.\\pipe\\' + name;
  const file = path.join(folder, 'connection.json');
  const expected = Buffer.from(token);
  const waiters = new Set();

  // 셸이 사라진 외부 실행을 끝낸다(앱이 꺼져 있는 동안 끝난 셸, 창을 닫아 run-end를 못 보낸 셸).
  function sweep() {
    for (const run of runs.list()) {
      if (run.source !== 'shell' || run.status === 'ended' || !Number.isInteger(run.shellPid)) continue;
      if (!isAlive(run.shellPid)) runs.report({ kind: 'run-end', runId: run.id, at: now() });
    }
  }

  function externalRuns() {
    return runs.list().filter(run => run.source === 'shell' && run.status !== 'ended')
      .map(run => ({ id: run.id, agent: run.agent, status: run.status, cwd: run.cwd, startedAt: run.startedAt, shellPid: run.shellPid }));
  }

  // 능력 토큰 범위의 터미널만.
  const scopedTerminals = scope => ((snapshot() ?? {}).terminals ?? []).filter(t => scope.panes.has(t.id));

  // T21 범위: 요청에 project를 주면 대상 터미널의 프로젝트(실행 세대의 cwd, 없으면 목록의 cwd)와 같아야 한다.
  // 주지 않으면 예전(v1)처럼 검사하지 않는다. 거절은 실행 함수를 부르기 전이다.
  function paneProject(id) {
    const entry = executionRuntime?.inspect().executions.find(e => e.kind === 'pty' && e.id === id);
    if (entry?.project) return entry.project;
    return ((snapshot() ?? {}).terminals ?? []).find(t => t.id === id)?.cwd ?? null;
  }
  function resolvePaneId(message, scope = null) {
    const found = resolvePaneTarget(message, scope);
    if (!found.id || message.project == null) return found;
    if (typeof message.project !== 'string' || !protocol.sameProject(paneProject(found.id), message.project)) return { id: null, error: 'out-of-scope' };
    return found;
  }

  function resolvePaneTarget(message, scope = null) {
    const raw = message.pane ?? message.target ?? '';
    if (scope) {
      if (typeof raw !== 'string' || !raw.trim()) return { id: null, error: 'unknown-pane' };
      if (scope.panes.has(raw) && control.isPane(raw)) return { id: raw, error: null };
      const { pane, error } = resolveTerminalTarget(scopedTerminals(scope), raw);
      if (pane && control.isPane(pane.id)) return { id: pane.id, error: null };
      // 다른 대화(또는 앱 전체)의 패인이면 있다는 것만 알리고 거부한다.
      const outside = control.isPane(raw) || resolveTerminalTarget((snapshot() ?? {}).terminals ?? [], raw).pane;
      return { id: null, error: outside ? 'cap-denied' : (error || 'unknown-pane') };
    }
    if (typeof raw !== 'string' || !raw.trim()) return { id: null, error: 'unknown-pane' };
    if (control.isPane(raw)) return { id: raw, error: null };
    const terms = (snapshot() ?? {}).terminals ?? [];
    const { pane, error } = resolveTerminalTarget(terms, raw);
    if (pane && control.isPane(pane.id)) return { id: pane.id, error: null };
    return { id: null, error: error || 'unknown-pane' };
  }

  const paneExecution = id => executionRuntime?.inspect().executions.find(e => e.kind === 'pty' && e.id === id);
  function checkPaneControl(paneId, scope = null, leased = false) {
    const entry = paneExecution(paneId);
    if (entry?.state === 'stopping') return 'busy';
    if(!leased && owners.size) {
      if(owners.get(entry?.generation)?.until>now())return 'busy';
    }
    if (scope) {
      if (!paneId || !control.isPane(paneId)) return 'unknown-pane';
      if (!scope.panes.has(paneId)) return 'cap-denied';
      return control.paneRule?.(paneId) === 'deny' ? 'pane-denied' : null;
    }
    if (!control.enabled()) return 'control-disabled';
    if (!paneId || !control.isPane(paneId)) return 'unknown-pane';
    const rule = control.paneRule?.(paneId) ?? null;
    if (rule === 'deny') return 'pane-denied';
    if (rule !== 'allow' && !control.agentsAllowed?.() && control.isAgentPane?.(paneId) !== false) return 'agent-pane';
    return null;
  }

  function evaluateWait(spec) {
    const terms = spec.scope ? scopedTerminals(spec.scope) : (snapshot() ?? {}).terminals ?? [];
    const resolved = [];
    for (const q of spec.targets) {
      const { pane, error } = resolveTerminalTarget(terms, q);
      if (!pane) return { done: true, result: { ok: false, error: error || 'unknown-pane', target: q } };
      resolved.push(pane);
    }
    const hits = resolved.filter(t => spec.until.has(t.state));
    const satisfied = spec.mode === 'all' ? hits.length === resolved.length : hits.length > 0;
    if (!satisfied) return { done: false, resolved };
    return {
      done: true,
      result: {
        ok: true,
        timedOut: false,
        waitedMs: Math.max(0, now() - spec.startedAt),
        matched: hits.map(t => ({ id: t.id, name: t.name, project: t.project, agent: t.agent, state: t.state, text: t.text }))
      }
    };
  }

  function notify() {
    if (!waiters.size) return;
    for (const waiter of [...waiters]) {
      const check = evaluateWait(waiter.spec);
      if (check.done) {
        waiters.delete(waiter);
        clearTimer(waiter.timer);
        waiter.finish(check.result);
      }
    }
  }

  // U6-D: `hermit spawn -Parent`. 능력 토큰의 실행(-Run, 없으면 가장 최근)에 임시 노드(kind 'cli')를 더하게 렌더러에 넘긴다.
  function capSpawn(message, scope) {
    if (!scope) return { ok: false, error: 'cap-required' };
    if (message.parent !== true) return { ok: false, error: 'cap-denied', op: 'spawn' };
    const runs = [...scope.runIds];
    const runId = typeof message.run === 'string' && message.run ? message.run : runs.at(-1);
    if (!runId || !scope.runIds.has(runId)) return { ok: false, error: 'cap-denied' };
    const provider = String(message.launcher ?? message.agent ?? '').trim().toLowerCase();
    if (!agents.has(provider)) return { ok: false, error: 'invalid' };
    const instruction = typeof message.instruction === 'string' ? message.instruction.trim().slice(0, 4000) : '';
    if (!instruction) return { ok: false, error: 'invalid' };
    const title = typeof message.title === 'string' ? message.title.trim().slice(0, 60) : '';
    if (typeof control.capSpawn !== 'function') return { ok: false, error: 'unsupported' };
    control.capSpawn({ conversationId: scope.conversationId, runId, provider, title, instruction });
    return { ok: true, run: runId, queued: true };
  }

  const owners = new Map();
  // 이 파이프가 실제로 처리하는 명령(hello 응답의 operations).
  const known = new Set(['hello', 'status', 'resolve', 'wait', 'pipeline', 'spaces', 'runtime', 'runtime-events', 'runtime-negotiate', 'tail',
    'run-start', 'run-end', 'input', 'prompt', 'send-keys', 'agent-start', 'close', 'runtime-command', 'focus', 'focus-direction', 'browser', 'layout', 'rename', 'spawn', 'pipeline-control']);
  function answer(message, { onAsync = undefined } = {}) {
    let scope = null;
    if (message && Object.prototype.hasOwnProperty.call(message, 'cap')) {
      scope = caps?.lookup?.(message.cap) ?? null;
      if (!scope) return { ok: false, error: 'cap-unknown' };
      if (!scope.ops.has(String(message.op ?? ''))) return { ok: false, error: 'cap-denied', op: String(message.op ?? '').slice(0, 40) };
    } else {
      const given = Buffer.from(String(message?.token ?? ''));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, error: 'unauthorized' };
    }
    if (message.version != null && message.version !== 1) return {ok:false, error:'unsupported-version', version:1};
    // T21 협상: 이 파이프는 요청마다 연결하는 v1이다. 지속 연결·구독(v2)은 실행 서비스가 켜져 있을 때 그쪽 연결 파일로 안내한다.
    if (message.op === 'hello') {
      const version = protocol.negotiate(message.versions, [1]);
      if (!version) return { ok: false, error: 'unsupported-version', versions: [1] };
      const svc = scope ? null : service?.() ?? null;
      return { ok: true, version, epoch: name, operations: [...protocol.classes.read, ...protocol.classes.report, ...protocol.classes.exec, ...protocol.classes.gui].filter(op => known.has(op)).sort(),
        control: scope ? true : control.enabled(), service: svc ? { enabled: true, protocols: [2], file: svc.file ?? null } : { enabled: false } };
    }
    // 창이 없으면(트레이로 숨긴 것이 아니라 창 자체가 닫힘) 창이 해야 하는 명령은 실행 전에 거절한다.
    if (protocol.classify(message.op) === 'gui' && control.hasGui && !control.hasGui()) return { ok: false, error: 'no-gui', op: message.op };
    switch (message.op) {
      case 'runtime-negotiate': {
        if (scope || !executionRuntime) return {ok:false,error:'unavailable'};
        if (!Array.isArray(message.versions) || !message.versions.includes(1))
          return {ok:false,error:'unsupported-version',versions:[1]};
        return {ok:true,version:1,epoch:name,operations:['runtime','runtime-events','runtime-command'],
          control:control.enabled(), leaseMs:30000};
      }
      case 'runtime-events':
        if (scope || !executionRuntime || message.version !== 1) return {ok:false,error:'unavailable'};
        return {ok:true,version:1,epoch:name,...executionRuntime.reconnect(message.epoch!=null && message.epoch!==name ? -1 : message.after)};
      case 'runtime-command': {
        if (scope || !executionRuntime || message.version !== 1) return {ok:false,error:'unavailable'};
        const {id,generation,project,expectedSeq,owner,action,expiresAt,data,requestId}=message;
        const denied=checkPaneControl(id,null,true);
        if (denied) return {ok:false,error:denied};
        const entry=executionRuntime.inspect().executions.find(e=>e.kind==='pty' && e.id===id);
        if (!entry || !project || entry.project!==project || generation!==entry.generation ||
            expectedSeq!==entry.seq || entry.state!=='alive') return {ok:false,error:'stale-target'};
        const time=now();
        if (!Number.isSafeInteger(expiresAt) || expiresAt<=time || expiresAt>time+30000 ||
            typeof owner!=='string' || !/^[a-z0-9-]{16,64}$/i.test(owner)) return {ok:false,error:'invalid-lease'};
        for(const [key,value] of owners) if(value.until<=time)owners.delete(key);
        const current=owners.get(generation);
        if (action==='claim') {
          if(current && current.owner!==owner)return {ok:false,error:'busy'};
          owners.set(generation,{owner,until:expiresAt,last:current?.last??0});
          return {ok:true};
        }
        if(!current || current.owner!==owner || expiresAt>current.until)return {ok:false,error:'not-owner'};
        if(!Number.isSafeInteger(requestId) || requestId!==current.last+1)return {ok:false,error:'bad-sequence'};
        if (action==='release') {
          owners.delete(generation);
          return {ok:true,requestId};
        }
        if (!entry.capabilities?.includes(action)) return {ok:false,error:'unsupported-command'};
        if (!['interrupt','input'].includes(action) || (action==='input' &&
            (typeof data!=='string'||!data.length||data.length>8192)))return {ok:false,error:'invalid-command'};
        current.last=requestId;
        executionRuntime.command({id,generation,kind:'pty',op:action,args:action==='input'?[data]:[]});
        return {ok:true,requestId};
      }
      case 'runtime':
        if (scope || !executionSnapshot) return {ok:false,error:'unavailable'};
        return {ok:true, version:1, epoch:name, at:now(), ...executionSnapshot()};
      case 'status': {
        if (scope) return { ok: true, at: now(), terminals: scopedTerminals(scope), pipelines: [], external: [], control: true, scope: 'cap' };
        sweep();
        const view = snapshot() ?? {};
        const pipelines = (view.pipelines ?? []).map(({ steps, events, ...rest }) => rest);
        return { ok: true, at: now(), terminals: view.terminals ?? [], pipelines, external: externalRuns(), control: control.enabled() };
      }
      case 'resolve': {
        const terms = (snapshot() ?? {}).terminals ?? [];
        const { pane, error } = resolveTerminalTarget(terms, message.target ?? message.pane);
        return pane ? { ok: true, terminal: pane } : { ok: false, error: error || 'unknown-pane' };
      }
      case 'wait': {
        const rawTargets = Array.isArray(message.targets) ? message.targets : (message.target || message.pane ? [message.target ?? message.pane] : []);
        const targets = rawTargets.map(t => String(t ?? '').trim()).filter(Boolean);
        if (!targets.length) return { ok: false, error: 'invalid' };
        const rawUntil = Array.isArray(message.until) ? message.until : (typeof message.until === 'string' ? message.until.split(',') : ['done', 'idle', 'waiting', 'failed']);
        const until = new Set(rawUntil.map(s => String(s ?? '').trim().toLowerCase()).filter(s => validStates.has(s)));
        if (!until.size) return { ok: false, error: 'invalid' };
        const mode = message.mode === 'all' ? 'all' : 'any';
        const timeoutMs = Math.max(100, Math.min(300000, Number(message.timeoutMs) || 60000));
        const spec = { targets, until, mode, timeoutMs, startedAt: now(), scope };
        const immediate = evaluateWait(spec);
        if (immediate.done || !onAsync) return immediate.done ? immediate.result : { ok: true, timedOut: true, waitedMs: 0, matched: [] };
        onAsync(spec);
        return null;
      }
      case 'pipeline': {
        const id = String(message.id ?? '');
        if (!id || id.length > 80) return { ok: false, error: 'invalid' };
        const list = (snapshot() ?? {}).pipelines ?? [];
        const found = list.filter(item => String(item.id).toLowerCase().startsWith(id.toLowerCase()));
        if (found.length > 1 && !found.some(item => item.id === id)) return { ok: false, error: 'ambiguous' };
        const pipeline = found.find(item => item.id === id) ?? found[0];
        return pipeline ? { ok: true, at: now(), pipeline } : { ok: false, error: 'unknown-pipeline' };
      }
      // T24-b: 파이프라인 제어(순차 파이프라인·DAG). 실행기는 창(렌더러)에 있어 창이 있어야 한다(E단계 전).
      // 결과는 받아들임(accepted)까지만: 실제 반영은 hermit pipeline <ID>로 본다.
      case 'pipeline-control': {
        if (scope) return { ok: false, error: 'cap-denied', op: message.op };
        if (!control.pipelinesAllowed?.()) return { ok: false, error: 'control-disabled', item: 'pipelines' };
        const action = String(message.action ?? '');
        if (!['cancel', 'approve', 'resume', 'pause'].includes(action)) return { ok: false, error: 'invalid' };
        if (action === 'pause') return { ok: false, error: 'unsupported', message: '파이프라인 실행기에 일시정지가 없습니다(취소 뒤 다시 실행·재개를 쓰세요).' };
        const id = String(message.id ?? '');
        if (!id || id.length > 80) return { ok: false, error: 'invalid' };
        const list = (snapshot() ?? {}).pipelines ?? [];
        const found = list.filter(item => String(item.id).toLowerCase().startsWith(id.toLowerCase()));
        if (found.length > 1 && !found.some(item => item.id === id)) return { ok: false, error: 'ambiguous' };
        const pipeline = found.find(item => item.id === id) ?? found[0];
        if (!pipeline) return { ok: false, error: 'unknown-pipeline' };
        const finished = ['completed', 'aborted', 'failed'].includes(pipeline.status);
        const ready = action === 'cancel' ? !finished
          : action === 'approve' ? (pipeline.kind === 'dag' ? (pipeline.steps ?? []).some(step => step.status === 'blocked' && step.reason === 'gate') : pipeline.status === 'awaiting_gate')
          : pipeline.kind === 'dag' ? false : pipeline.status === 'interrupted';
        if (!ready) return { ok: false, error: action === 'resume' && pipeline.kind === 'dag' ? 'unsupported' : 'not-ready', status: pipeline.status };
        const node = typeof message.node === 'string' ? message.node.slice(0, 80) : null;
        control.pipeline?.({ id: pipeline.id, kind: pipeline.kind ?? 'pipeline', action, node });
        return { ok: true, pipeline: pipeline.id, kind: pipeline.kind ?? 'pipeline', action, accepted: true };
      }
      case 'run-start': {
        if (!agents.has(message.agent) || !Number.isInteger(message.shellPid) || message.shellPid <= 0) return { ok: false, error: 'invalid' };
        sweep();
        const existing = runs.list().find(run => run.source === 'shell' && run.status !== 'ended' && run.shellPid === message.shellPid);
        if (existing) return { ok: true, runId: existing.id, duplicate: true };
        const runId = idPattern.test(message.runId ?? '') ? message.runId : undefined;
        const result = runs.report({
          kind: 'run-start', source: 'shell', agent: message.agent, runId,
          cwd: typeof message.cwd === 'string' ? message.cwd : undefined,
          shellPid: message.shellPid, shellStartedAt: Number.isFinite(message.shellStartedAt) ? message.shellStartedAt : undefined
        });
        return result ? { ok: true, runId: result.run.id, duplicate: false } : { ok: false, error: 'rejected' };
      }
      case 'run-end': {
        const run = idPattern.test(message.runId ?? '') ? runs.get(message.runId.toLowerCase()) : null;
        if (!run || run.source !== 'shell') return { ok: false, error: 'unknown-run' };
        runs.report({ kind: 'run-end', runId: run.id, exitCode: Number.isInteger(message.exitCode) ? message.exitCode : undefined });
        return { ok: true };
      }
      case 'spaces': {
        sweep();
        const terms = (snapshot() ?? {}).terminals ?? [];
        const byProject = new Map();
        for (const t of terms) {
          const name = t.project || '기타';
          if (!byProject.has(name)) byProject.set(name, { project: name, total: 0, counts: {}, terminals: [] });
          const g = byProject.get(name);
          g.total++;
          if (t.state && t.state !== 'idle') g.counts[t.state] = (g.counts[t.state] ?? 0) + 1;
          g.terminals.push({ id: t.id, name: t.name, agent: t.agent, agentId: t.agentId, state: t.state, branch: t.branch });
        }
        return { ok: true, at: now(), spaces: [...byProject.values()] };
      }
      case 'spawn':
        if (scope || message.parent === true) return capSpawn(message, scope);
        // fallthrough: 앱 토큰의 일반 spawn
      case 'focus':
      case 'focus-direction':
      case 'browser':
      case 'layout': {
        if (scope) return { ok: false, error: 'cap-denied', op: message.op };
        // T24: 새 터미널 열기(spawn)는 '실행 시작' 제어로도 허용한다(hermit run start가 창에 맡길 때).
        // 포커스는 보이기만 바꾸므로 읽기 권한으로 받는다(설계 6단계 §4: hermit focus [-Open]).
        if (!control.enabled() && message.op !== 'focus' && !(message.op === 'spawn' && control.startAllowed?.())) return { ok: false, error: 'control-disabled' };
        if (message.op === 'layout') {
          const mode = String(message.mode ?? '');
          if (!['mux', 'board', 'mission', 'review'].includes(mode)) return { ok: false, error: 'invalid' };
          control.layout?.(mode);
          return { ok: true, mode };
        }
        if (message.op === 'focus-direction') {
          const direction = String(message.direction ?? '').toLowerCase();
          if (!['left', 'right', 'up', 'down'].includes(direction)) return { ok: false, error: 'invalid' };
          control.focusDirection?.(direction);
          return { ok: true, direction };
        }
        if (message.op === 'browser') {
          const url = String(message.url ?? '').trim();
          if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) return { ok: false, error: 'invalid' };
          const split = ['right', 'down', 'tab'].includes(message.split) ? message.split : 'right';
          control.browser?.({ url, split });
          return { ok: true, url, split };
        }
        if (message.op === 'focus') {
          const { id, error } = resolvePaneId(message);
          if (!id) return { ok: false, error };
          control.focus?.(id);
          return { ok: true, pane: id };
        }
        const launcher = String(message.launcher ?? 'shell');
        if (!['shell', 'pwsh', 'claude', 'codex', 'agy'].includes(launcher)) return { ok: false, error: 'invalid' };
        const split = ['tab', 'right', 'down'].includes(message.split) ? message.split : 'tab';
        const cwd = typeof message.cwd === 'string' && message.cwd.length <= 400 ? message.cwd : '';
        control.spawn?.({ launcher, split, cwd, worktree: message.worktree === true });
        return { ok: true };
      }
      case 'tail': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        const lines = Math.max(1, Math.min(300, Number(message.lines) || 25));
        let text = control.tail?.(id, lines) ?? '';
        if (message.clean === true) text = stripAnsi(text);
        return { ok: true, pane: id, text };
      }
      case 'rename': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        const nextName = String(message.name ?? '').trim().slice(0, 80);
        if (!nextName) return { ok: false, error: 'invalid' };
        control.rename?.(id, nextName);
        return { ok: true, pane: id, name: nextName };
      }
      case 'prompt': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        const text = typeof message.text === 'string' ? message.text : '';
        if (!text || text.length > 32000) return { ok: false, error: 'invalid' };
        const bracketed = message.bracketed !== false;
        const submit = message.submit !== false;
        const payload = bracketed ? '\x1b[200~' + text + '\x1b[201~' : text;
        const original = submit && paneExecution(id);
        control.input(id, payload);
        if (submit) {
          const delay = Math.max(0, Math.min(500, Number.isFinite(Number(message.submitDelayMs)) ? Number(message.submitDelayMs) : 60));
          if (delay === 0) control.input(id, '\r');
          else setTimer(() => {
            // 붙여넣기 이후 권한이 사라지거나 실행·턴이 바뀌면 Enter를 보내지 않는다.
            const currentScope = scope && caps.lookup(message.cap);
            if (scope && !currentScope?.ops.has('prompt')) return;
            if (checkPaneControl(id, currentScope)) return;
            const current = paneExecution(id);
            if (executionRuntime && (!original || current?.generation !== original.generation || current.seq !== original.seq)) return;
            control.input(id, '\r');
          }, delay);
        }
        return { ok: true, pane: id, bracketed, submitted: submit };
      }
      case 'send-keys': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        const rawKeys = Array.isArray(message.keys) ? message.keys : (typeof message.keys === 'string' ? message.keys.split(/\s+/).filter(Boolean) : []);
        if (!rawKeys.length || rawKeys.length > 32) return { ok: false, error: 'invalid' };
        const seqs = [];
        for (const k of rawKeys) {
          const seq = resolveKeySequence(k);
          if (seq === null) return { ok: false, error: 'unknown-key', key: k };
          seqs.push(seq);
        }
        control.input(id, seqs.join(''));
        return { ok: true, pane: id, count: seqs.length };
      }
      case 'agent-start': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        // U6-D: -Run·-Node는 능력 토큰으로만, 그 패인이 그 노드의 스레드일 때만.
        if (scope || message.run || message.node) {
          if (!scope) return { ok: false, error: 'cap-required' };
          const bound = scope.nodes?.get(id);
          if (!bound || bound.runId !== message.run || bound.nodeId !== message.node) return { ok: false, error: 'cap-denied' };
        }
        const agent = String(message.agent ?? '').trim().toLowerCase();
        if (!agents.has(agent)) return { ok: false, error: 'invalid' };
        const extra = typeof message.args === 'string' ? message.args.trim().slice(0, 400) : '';
        if (/[\r\n]/.test(extra)) return { ok: false, error: 'invalid' };
        control.input(id, (extra ? `${agent} ${extra}` : agent) + '\r');
        return { ok: true, pane: id, agent };
      }
      case 'input':
      case 'close': {
        const { id, error: resErr } = resolvePaneId(message, scope);
        if (!id) return { ok: false, error: resErr };
        const err = checkPaneControl(id, scope);
        if (err) return { ok: false, error: err };
        if (message.op === 'close') { control.close(id); return { ok: true, pane: id }; }
        if (typeof message.text !== 'string' || !message.text || message.text.length > 8000) return { ok: false, error: 'invalid' };
        control.input(id, message.text);
        return { ok: true, pane: id };
      }
      default:
        return { ok: false, error: 'unknown-op' };
    }
  }

  // allowHalfOpen: true — 클라이언트가 요청을 보내고 쓰기 쪽을 닫아도(socket.end) 비동기 wait 응답을 보낼 때까지 소켓을 열어 둔다.
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    let buffer = '';
    let done = false;
    let activeWaiter = null;
    socket.setEncoding('utf8');
    socket.setTimeout(3000, () => { if (!activeWaiter) socket.destroy(); });

    const sendResult = result => {
      if (done) return;
      done = true;
      try { socket.end(JSON.stringify(result) + '\n'); } catch {}
    };

    const reply = line => {
      if (done || activeWaiter) return;
      let message = null;
      try { message = JSON.parse(line.replace(/^\ufeff/, '')); } catch {}
      if (!message) { sendResult({ ok: false, error: 'invalid' }); return; }
      let result;
      try {
        result = answer(message, {
          onAsync: spec => {
            socket.setTimeout(spec.timeoutMs + 5000, () => socket.destroy());
            activeWaiter = {
              spec,
              finish: payload => { activeWaiter = null; sendResult(payload); },
              timer: setTimer(() => {
                if (!activeWaiter) return;
                waiters.delete(activeWaiter);
                const w = activeWaiter;
                activeWaiter = null;
                const terms = (snapshot() ?? {}).terminals ?? [];
                const states = spec.targets.map(q => {
                  const found = resolveTerminalTarget(terms, q).pane;
                  return found ? { id: found.id, name: found.name, state: found.state } : { target: q, state: 'missing' };
                });
                sendResult({ ok: true, timedOut: true, waitedMs: Math.max(0, now() - w.spec.startedAt), matched: [], states });
              }, spec.timeoutMs)
            };
            waiters.add(activeWaiter);
          }
        });
      } catch (error) {
        result = { ok: false, error: String(error?.message ?? error) };
      }
      if (result !== null) sendResult(result);
      // H2 감사: 실행·창 명령(입력·닫기·열기·포커스·파이프라인)의 결과. 읽기·보고는 남기지 않는다.
      const kind = message && protocol.classify(message.op);
      if (audit && result !== null && (kind === 'exec' || kind === 'gui') && message.op !== 'hello') {
        try {
          audit({ origin: Object.prototype.hasOwnProperty.call(message, 'cap') ? 'cap' : 'cli', op: String(message.op),
            target: result?.pane ?? message.pane ?? message.target ?? message.id ?? null, project: typeof message.cwd === 'string' ? message.cwd : null,
            ok: result?.ok === true, code: result?.ok ? null : protocol.canonical(result?.error ?? 'failed'), via: 'gui' });
        } catch {}
      }
    };

    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > maxLine) { socket.destroy(); return; }
      const newline = buffer.indexOf('\n');
      if (newline >= 0) reply(buffer.slice(0, newline).trim());
    });
    socket.on('end', () => {
      if (done || activeWaiter) return;
      if (buffer.trim()) reply(buffer.trim());
      else socket.end();
    });
    socket.on('close', () => {
      if (activeWaiter) {
        waiters.delete(activeWaiter);
        clearTimer(activeWaiter.timer);
        activeWaiter = null;
      }
    });
    socket.on('error', () => {});
  });
  server.on('error', () => {});
  server.listen(pipe);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, pipe: name, token, pid: process.pid, startedAt: now() }), { mode: 0o600 });

  return {
    pipe, name, token, file, answer, sweep, notify,
    close() {
      for (const waiter of [...waiters]) {
        clearTimer(waiter.timer);
        waiter.finish({ ok: false, error: 'server-closed' });
      }
      waiters.clear();
      server.close();
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }); } catch {}
    }
  };
}

module.exports = { createStatusServer, alive, resolveTerminalTarget, resolveKeySequence, stripAnsi };
