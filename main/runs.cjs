// 실행 기록 저장소(main 프로세스). 에이전트 CLI를 시작할 때마다 실행 하나를 만들고, 훅·터미널 마커에서 온
// 이벤트를 한 곳에서 정상화해 상태를 바꾼다. 목록·탭·보드는 이 결과(run-update)만 읽는다.
//  - 같은 실행에서 다시 온 이벤트는 상태가 같으면 바꾸지 않는다(중복 알림 없음).
//  - 끝난 실행에 늦게 온 이벤트는 버린다(새 실행을 바꾸지 않는다).
//  - 앱을 다시 켜면 이전 세션의 Hermit 터미널 실행은 끝난 것으로, 외부 셸 실행은 상태 미확인으로 읽는다.
// 설계 문서(D1~D3, 01.1~01.3)는 남아 있지 않다.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// 2판(2026-12-23): 마지막 요청·답·바뀐 파일·PR(prompt·reply·files·pr)과 기다린 구간(waits)을 더했다. 1판 기록은 읽을 때 빈 값으로 채운다.
const version = 2;
const readable = new Set([1, 2]);
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const agents = new Set(['claude', 'codex', 'agy', 'custom']);
const sources = new Set(['pty', 'shell', 'hook', 'input']);
const kinds = new Set(['run-start', 'run-end', 'run-missing', 'turn-start', 'turn-wait', 'turn-idle', 'turn-done', 'turn-fail']);
const turnStatus = { 'turn-start': 'working', 'turn-wait': 'waiting', 'turn-idle': 'running', 'turn-done': 'done', 'turn-fail': 'failed' };
const waitKinds = new Set(['permission', 'question', 'auth', 'other', 'unknown']);
const active = status => status !== 'ended';
// 같은 패널에서 이 시간 안에 같은 에이전트로 다시 온 시작 신호는 같은 실행으로 본다.
const restartGraceMs = 5000;
// 완료·실패가 이 시간 안에 다시 오면 같은 알림의 중복으로 본다. 더 늦게 오면 다음 턴의 결과다
// (Codex는 턴 완료만 알려 주므로 작업 중 신호 없이 완료가 이어서 온다).
const duplicateMs = 2000;
const limits = { perTask: 20, taskless: 7 * 24 * 60 * 60 * 1000, total: 500 };
// 훅이 먼저 와 실행 ID 없이 연 임시 실행을, 이 시간 안에 온 실제 시작 신호(실행 ID 있음)에 붙인다.
const provisionalMs = 30000;
// 실행마다 남기는 최근 턴 요약 수(현재 턴은 run.turn). 성과 기록(E-3)이 7일을 세므로 기다린 구간만큼 남긴다.
const turnHistory = 60;
// 실행마다 남기는 기다린 구간 수.
const waitHistory = 60;
const openTurn = status => status === 'working' || status === 'waiting';
const finished = status => status === 'done' || status === 'failed';
// 상태 신호(OSC 7501, main/program-status.cjs). 터미널에 찍히는 글이라 화면에 보이는 상태에만 쓴다.
// 실행마다 evidence(지금 상태를 누가 알렸나: 'hook' | 'osc' | null)를 남겨, 자동으로 움직이는 곳이 신호뿐인 상태를 거르게 한다.
const signalAgents = { 'claude-code': 'claude', codex: 'codex', antigravity: 'agy' };
const signalKinds = { working: 'turn-start', blocked: 'turn-wait', done: 'turn-done', error: 'turn-fail', idle: 'turn-idle' };
// 실행이 시작되기 전에 온 신호를 이 시간까지 기억한다.
const signalStartMs = 30000;
// 훅이 방금 정한 상태와 다른 신호는 이만큼 기다렸다가, 그때도 마지막 신호이면 반영한다.
const hookHoldMs = 2000;

function clean(value, max = 260) {
  return typeof value === 'string' && value && value.length <= max && !/[\x00-\x1f]/.test(value) ? value : undefined;
}

function createRunStore({ file = undefined, now = Date.now, newId = randomUUID, onChange = () => {}, saveDelay = 500,
  setTimer = (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; }, clearTimer = clearTimeout } = {}) {
  const runs = new Map();
  const signals = new Map(); // 패널 → 마지막 신호 { record, at, runId, timer }
  let saveTimer = null;

  // run-update로 나가는 값. 기존 필드(status·turnId·turnStartedAt 등)는 그대로 두고 executionId·turn·turns를 더한다.
  function snapshot(run) {
    return { ...run, executionId: run.id, turn: run.turn ? { ...run.turn } : null, turns: (run.turns ?? []).map(turn => ({ ...turn })), waits: (run.waits ?? []).map(wait => ({ ...wait })) };
  }

  function emit(run, change) {
    run.seq = (run.seq ?? 0) + 1;
    if (change.turnId === undefined && run.turn) change.turnId = run.turn.turnId;
    schedule();
    try { onChange(snapshot(run), change); } catch {}
  }

  // T02 턴 기록: 실행 상태(run.status)와 별개로 턴마다 turnId·상태·시각을 둔다. turnId는 실행 안에서 단조 증가한다.
  // source: 'hook'·'input'(실제 턴 시작 신호) 또는 'implicit'(Codex처럼 끝 신호만 오는 턴).
  function beginTurn(run, at, source) {
    if (run.turn && openTurn(run.turn.status)) closeTurn(run, run.turn.status === 'waiting' ? 'cancelled' : 'cancelled', at, 'superseded');
    run.turnCount = (Number.isInteger(run.turnCount) ? run.turnCount : 0) + 1;
    run.turn = { turnId: run.id + ':t' + run.turnCount, index: run.turnCount, status: 'working', source, startedAt: at, endedAt: null, reason: null };
    run.turnId = run.turn.turnId;
    return run.turn;
  }

  function closeTurn(run, status, at, reason = null) {
    const turn = run.turn;
    if (!turn || !openTurn(turn.status)) return null;
    turn.status = status;
    turn.endedAt = at;
    turn.reason = reason;
    run.turns = [...(run.turns ?? []), { ...turn }].slice(-turnHistory);
    return turn;
  }

  // 기다린 구간: 입력·승인을 기다리기 시작한 때와 답을 받은 때(H-16). 작업 띠와 "얼마나 기다렸나"가 읽는다.
  function openWait(run, at) {
    closeWait(run, at);
    run.waits = [...(run.waits ?? []), { from: at, to: null, kind: run.waitKind }].slice(-waitHistory);
  }
  function closeWait(run, at) {
    const last = run.waits?.at(-1);
    if (last && last.to === null) last.to = at;
  }

  // Claude는 고르기 질문(AskUserQuestion)을 띄울 때도 훅으로 '승인 필요'라고 알린다. 승인 단추(Enter)를 켜면 첫 항목이 골라진다.
  function openQuestion(run) {
    const tool = run.tools?.findLast(entry => !entry.done);
    return tool?.name === 'AskUserQuestion' ? tool : null;
  }
  // 이미 물은 질문은 빼고 본다. 도구 기록은 훅보다 늦어, 답한 질문이 아직 열린 것으로 남아 있을 수 있다.
  function newQuestion(run) {
    const tool = openQuestion(run);
    return tool && tool.id !== run.asked ? tool : null;
  }

  function activeForPane(paneId) {
    let found = null;
    for (const run of runs.values()) {
      if (run.paneId === paneId && active(run.status) && (!found || run.startedAt >= found.startedAt)) found = run;
    }
    return found;
  }

  function end(run, { at, exitCode = undefined, reason }) {
    if (!active(run.status)) return null;
    const from = run.status;
    // 실행이 끝나면 열린 턴도 끝낸다(CLI 없음은 실패, 나머지는 끝나지 못한 턴).
    closeTurn(run, reason === 'missing' ? 'failed' : 'cancelled', at, 'run-' + reason);
    closeWait(run, at);
    run.status = 'ended';
    run.endedAt = at;
    run.turnStartedAt = null;
    run.waitKind = null;
    run.waitDetail = null;
    run.evidence = null;
    run.signal = null;
    run.lastEventAt = at;
    if (Number.isInteger(exitCode)) run.exitCode = exitCode;
    run.endReason = reason;
    return { from, to: 'ended' };
  }

  function start(input, at) {
    const paneId = clean(input.paneId, 120);
    const agent = agents.has(input.agent) ? input.agent : 'custom';
    const runId = idPattern.test(input.runId ?? '') ? input.runId.toLowerCase() : null;
    const known = runId && runs.get(runId);
    if (known) {
      if (paneId && known.paneId && known.paneId !== paneId) return null;
      // 같은 실행 ID로 다시 온 시작 신호: 빠진 정보만 채운다.
      known.taskId ??= clean(input.taskId, 120);
      known.cwd ??= clean(input.cwd);
      // 앱이 다시 켜질 때 끝난 것으로 적었지만(load) 실행 서비스가 살려 둔 터미널에 다시 붙었다. 같은 실행을 이어 간다.
      // 꺼져 있던 동안 턴이 어떻게 됐는지는 모르므로 닫은 턴은 그대로 두고, 다음 신호부터 센다.
      if (known.status === 'ended' && known.endReason === 'app-restart' && paneId) {
        Object.assign(known, { status: 'running', paneId, endedAt: null, endReason: null, lastEventAt: at });
        return { run: known, change: { from: 'ended', to: 'running' } };
      }
      return active(known.status) ? { run: known, change: null } : null;
    }
    const current = paneId ? activeForPane(paneId) : null;
    if (current && runId && current.provisional && (current.agent === agent || current.agent === 'custom') && at - current.startedAt < provisionalMs) {
      // 훅이 먼저 와 만든 임시 실행이 이 실행이다: 실행 ID를 실제 값으로 바꾸고 상태·턴은 이어 간다.
      runs.delete(current.id);
      current.previousId = current.id;
      current.id = runId;
      current.provisional = false;
      current.agent = agent;
      current.taskId ??= clean(input.taskId, 120) ?? null;
      current.cwd ??= clean(input.cwd) ?? null;
      runs.set(runId, current);
      return { run: current, change: { from: current.status, to: current.status, relinked: current.previousId } };
    }
    if (current) {
      if (at < current.startedAt) return null;
      if (!runId && current.agent === agent && current.status === 'running' && at - current.startedAt < restartGraceMs) {
        return { run: current, change: null };
      }
      const ended = end(current, { at, reason: 'replaced' });
      if (ended) emit(current, { kind: 'run-end', ...ended, changed: true });
    }
    const run = {
      id: runId ?? newId(),
      source: sources.has(input.source) ? input.source : 'pty',
      paneId: paneId ?? null,
      taskId: clean(input.taskId, 120) ?? null,
      agent,
      // 사용자 정의 CLI의 표시 이름(프로필 이름이나 실행 파일 이름)
      label: clean(input.label, 60) ?? null,
      cwd: clean(input.cwd) ?? null,
      status: 'running',
      startedAt: at,
      endedAt: null,
      turnStartedAt: null,
      lastEventAt: at,
      hook: false,
      evidence: null,
      signal: null,
      lastEvent: null,
      session: null,
      unseen: false,
      waitSeq: 0,
      waitKind: null,
      waitDetail: null,
      waits: [],
      prompt: null,
      firstPrompt: null,
      reply: null,
      files: [],
      pr: null,
      exitCode: null,
      endReason: null
    };
    if (Number.isInteger(input.shellPid)) run.shellPid = input.shellPid;
    if (Number.isFinite(input.shellStartedAt)) run.shellStartedAt = input.shellStartedAt;
    runs.set(run.id, run);
    return { run, change: { from: null, to: 'running' } };
  }

  // 이벤트가 가리키는 실행: 실행 ID가 있으면 그것(모르는 ID면 없음), 없으면 그 패널에서 지금 돌고 있는 실행.
  function resolve(input) {
    const runId = idPattern.test(input.runId ?? '') ? input.runId.toLowerCase() : null;
    if (runId) return runs.get(runId) ?? null;
    const paneId = clean(input.paneId, 120);
    return paneId ? activeForPane(paneId) : null;
  }

  // 이벤트 하나를 반영한다. 돌려주는 값: { run, change } 또는 null(버린 이벤트).
  // change: { kind, from, to, changed, event } — changed가 false면 상태는 그대로다(중복).
  function report(input = {}) {
    const kind = input.kind;
    if (!kinds.has(kind)) return null;
    const at = Number.isFinite(input.at) ? input.at : now();
    const event = clean(input.event, 60);
    if (kind === 'run-start') {
      const started = start(input, at);
      if (!started) return null;
      const change = started.change ? { kind, ...started.change, changed: true, event } : { kind, from: started.run.status, to: started.run.status, changed: false, event };
      if (!started.change?.relinked) delete started.run.previousId;
      if (change.changed) emit(started.run, change);
      signalAfterStart(started.run);
      return { run: snapshot(started.run), change };
    }
    let run = resolve(input);
    if (run && ((input.paneId && input.paneId !== run.paneId) || at < run.startedAt || (input.turnId && input.turnId !== run.turnId && kind !== 'turn-start'))) return null;
    const osc = input.source === 'osc';
    if (!run && !osc && turnStatus[kind] && clean(input.paneId, 120)) {
      // 시작 신호보다 훅이 먼저 왔다(또는 감지하지 못한 실행): 그 패널에 실행을 새로 연다.
      // 실행 ID가 없으면 임시 실행으로 표시해, 뒤에 온 실제 시작 신호가 이 실행을 이어받게 한다.
      run = start(input, at)?.run;
      if (run && !idPattern.test(input.runId ?? '')) run.provisional = true;
      if (run) emit(run, { kind: 'run-start', from: null, to: 'running', changed: true, event });
    }
    if (!run || !active(run.status)) return null;
    if (kind === 'run-end' || kind === 'run-missing') {
      const ended = end(run, { at, exitCode: input.exitCode, reason: kind === 'run-missing' ? 'missing' : 'exited' });
      const change = { kind, ...ended, changed: true, event };
      emit(run, change);
      return { run: snapshot(run), change };
    }
    const to = turnStatus[kind];
    const from = run.status;
    const previousAt = run.lastEventAt;
    const previousEvent = run.lastEvent;
    const told = run.evidence ?? null; // 지금 상태를 알린 쪽
    let waitKind = waitKinds.has(input.waitKind) ? input.waitKind : null, waitDetail = input.waitDetail;
    const question = !osc && waitKind === 'permission' ? newQuestion(run) : null;
    if (question) { run.asked = question.id; waitKind = 'question'; waitDetail = null; }
    const same = () => ({ run: snapshot(run), change: { kind, from, to: from, changed: false, event } });
    if (osc) {
      // 훅이 알린 결과는 신호가 바꾸지 않는다. 신호의 완료가 턴 없이 되풀이되어도 같은 턴이다.
      if (finished(from) && finished(to) && (told !== 'osc' || from === to)) return same();
      // 완료 뒤에 까닭 없이 기다린다는 말은 유휴 알림일 수 있다.
      if (finished(from) && to === 'waiting' && !waitKind) return same();
      if (from === to && !(to === 'waiting' && told !== 'hook' && waitKind !== run.waitKind)) return same();
    } else if (input.source === 'screen' && run.signal && run.signal !== 'clear' && openTurn(from)) return same(); // CLI가 알리는 동안은 화면 추정으로 끝내지 않는다
    // 질문 창에서 항목을 고르는 Enter도 '턴 시작'으로 온다. 신호로 안 기다림은 신호나 훅이 푼다.
    else if (told === 'osc' && from === 'waiting' && to === 'working' && input.source !== 'hook') return same();
    // Codex는 제목을 짓는 보조 대화가 끝날 때도 끝 훅을 부른다. CLI가 아직 돈다고 하면 이 턴의 끝이 아니다(그 대화의 번호도 적지 않는다).
    if (event === 'codex-turn' && ['working', 'blocked'].includes(run.signal)) return same();
    if (event && !osc) run.lastEvent = event;
    const session = clean(input.session, 80);
    if (session && idPattern.test(session)) run.session = session;
    if (told !== 'osc' || to !== 'waiting' || from !== to) run.lastEventAt = at; // 신호가 먼저 알린 기다림은 그때부터 센다
    if (input.source === 'hook') { run.hook = true; run.evidenceAt = at; }
    // 완료·실패 뒤에 온 입력 대기·유휴 알림은 결과 상태를 덮지 않는다.
    if (!osc && to === 'waiting' && finished(from)) return { run: snapshot(run), change: { kind, from, to: from, changed: false, event } };
    // turn-idle은 working이나 waiting일 때만 running(턴 없음)으로 돌린다.
    const source = osc ? 'osc' : input.source === 'hook' ? 'hook' : null;
    if (!osc && told === 'osc' && (from === to || (finished(to) && String(run.turn?.reason).startsWith('signal')))) return confirm(run, { kind, from, to, at, event, source, input: input.source === 'input', waitKind, waitDetail: clean(waitDetail, 120) });
    if (kind === 'turn-idle' && from !== 'working' && from !== 'waiting') return { run: snapshot(run), change: { kind, from, to: from, changed: false, event } };
    // 같은 상태라도 늦게 온 완료·실패(다음 턴)나 다른 이벤트(agy-error 뒤 agy-quota)는 새 변화로 본다.
    const nextResult = from === to && finished(to) && (at - previousAt >= duplicateMs || (!!event && event !== previousEvent));
    if (from === to && !nextResult && !osc) {
      if (source) run.evidence = source;
      schedule();
      return { run: snapshot(run), change: { kind, from, to, changed: false, event } };
    }
    run.status = to;
    run.evidence = source;
    if (!osc && run.signal === 'clear') run.signal = null;
    if (from === 'waiting') closeWait(run, at);
    // 턴 기록: 작업 중·입력 대기는 열린 턴이 없으면 새 턴, 완료·실패는 열린 턴을 닫는다(없으면 끝 신호만 온 턴).
    if (to === 'working' && !(run.turn && openTurn(run.turn.status) && from === 'waiting')) beginTurn(run, at, osc ? 'osc' : input.source === 'input' ? 'input' : 'hook');
    else if (to === 'waiting') {
      // 시작할 때 로그인이나 폴더 신뢰를 묻는 것은 사용자가 시킨 턴이 아니다.
      if (!osc && !(run.turn && openTurn(run.turn.status))) beginTurn(run, at, 'hook');
      if (run.turn && openTurn(run.turn.status)) run.turn.status = 'waiting';
    } else if (to === 'working') run.turn.status = 'working';
    else if (to === 'done' || to === 'failed') {
      if (!run.turn || !openTurn(run.turn.status)) beginTurn(run, at, 'implicit');
      closeTurn(run, to, at, osc ? 'signal' : event ?? null);
    } else if (to === 'running' && run.turn && openTurn(run.turn.status)) closeTurn(run, 'cancelled', at, osc ? 'signal-idle' : 'idle');
    if (to === 'working') {
      run.turnStartedAt = at;
      run.unseen = false;
      run.waitKind = null;
      run.waitDetail = null;
    } else if (to === 'waiting') {
      run.turnStartedAt ??= at;
      run.waitSeq = (Number.isInteger(run.waitSeq) ? run.waitSeq : 0) + 1;
      run.waitKind = waitKind;
      run.waitDetail = clean(waitDetail, 120) ?? null;
      openWait(run, at);
    } else if (to === 'running') {
      // turn-idle: 턴 시작 시각과 waiting 정보만 지우고 unseen은 유지한다.
      run.turnStartedAt = null;
      run.waitKind = null;
      run.waitDetail = null;
    } else {
      run.turnStartedAt = null;
      run.waitKind = null;
      run.waitDetail = null;
      run.unseen = true;
    }
    const change = { kind, from, to, changed: true, event };
    emit(run, change);
    return { run: snapshot(run), change };
  }

  // 신호가 먼저 알린 상태를 훅이나 입력이 뒤따라 알렸다: 같은 턴이다. 근거를 올리고, 결과가 다르면 훅의 것으로 바로잡는다.
  // change.confirmed: 상태는 그대로여도 이제 자동으로 움직이는 곳이 믿어도 된다.
  function confirm(run, { kind, from, to, at, event, source, input, waitKind, waitDetail }) {
    run.evidence = source;
    if (run.turn?.source === 'osc') run.turn.source = input ? 'input' : 'hook';
    if (to === 'waiting') {
      // 신호가 말한 '승인'을 훅의 말로 올리지 않는다(승인 단추가 켜진다).
      run.waitKind = waitKind ?? (run.waitKind === 'permission' ? null : run.waitKind);
      run.waitDetail = waitDetail ?? null;
      const wait = run.waits?.at(-1);
      if (wait) wait.kind = run.waitKind;
    } else if (finished(to)) {
      run.turn.status = to;
      run.turn.reason = event ?? null;
      run.turns = [...(run.turns ?? []).slice(0, -1), { ...run.turn }];
      if (from !== to) { run.status = to; run.unseen = true; }
    }
    const change = { kind, from, to, changed: from !== to, confirmed: true, event };
    emit(run, change);
    return { run: snapshot(run), change };
  }

  // ── 상태 신호 ──
  function forgetSignal(paneId) {
    const entry = signals.get(paneId);
    if (entry?.timer) clearTimer(entry.timer);
    signals.delete(paneId);
  }
  // 터미널이 알린 상태 하나 { state, kind, app }. 도는 실행이 없으면 새로 열지 않고 마지막 것만 기억한다.
  function signal(paneId, record) {
    const id = clean(paneId, 120);
    if (!id || !record) return null;
    forgetSignal(id);
    const entry = { record, at: now(), runId: null, timer: null };
    signals.set(id, entry);
    const run = activeForPane(id);
    return run ? applySignal(run, entry) : null;
  }
  function signalAfterStart(run) {
    const entry = run.paneId ? signals.get(run.paneId) : null;
    if (!entry || entry.runId) return;
    // 시작하기 전에 끝난 것은 이 실행의 결과가 아니다.
    if (now() - entry.at > signalStartMs || ['done', 'error', 'clear'].includes(entry.record.state)) forgetSignal(run.paneId);
    else applySignal(run, entry);
  }
  function applySignal(run, entry) {
    entry.runId = run.id;
    const { state, kind, app } = entry.record;
    // 실제 CLI는 clear에 이름을 붙이지 않는다.
    if ((app || state !== 'clear') && !(Object.hasOwn(signalAgents, app ?? '') && signalAgents[app] === run.agent)) return null;
    const type = signalKinds[state], to = turnStatus[type];
    const before = run.signal;
    if (state === 'clear') {
      if (run.evidence === 'osc') {
        run.evidence = null;
        if (run.waitKind === 'permission') run.waitKind = null; // 훅이 말하지 않은 승인에 답하는 단추가 켜지지 않게 한다
      }
    } else {
      if (!type) return null;
      const wait = run.evidence === 'hook' ? (run.evidenceAt ?? 0) + hookHoldMs - now() : 0;
      if (wait > 0 && to !== run.status && !(to === 'waiting' && run.status === 'working')) {
        entry.timer = setTimer(() => {
          entry.timer = null;
          const current = activeForPane(run.paneId);
          if (current === run && signals.get(run.paneId) === entry) applySignal(run, entry);
        }, wait);
        return null;
      }
    }
    run.signal = state;
    const result = type ? report({ kind: type, paneId: run.paneId, source: 'osc', waitKind: kind, event: 'program-status' }) : null;
    // 상태는 그대로여도 '이 실행은 신호를 보낸다'는 것이 바뀌면 화면에 알린다.
    if (!result?.change.changed && before !== state) emit(run, { kind: 'signal', from: run.status, to: run.status, changed: false });
    return result;
  }

  // 대화 기록에서 읽은 것을 그 패널에서 도는 실행에 적는다(main/session-work.cjs). 상태는 바꾸지 않는다.
  // tools(지금 하는 일)와 edits(어느 파일을 언제 고쳤는지)는 메모리에만 두고 파일에 쓰지 않는다. keepText가 false면 요청과 답의 글도 파일에 쓰지 않는다.
  function note(paneId, work, { keepText = true } = {}) {
    const run = activeForPane(paneId);
    if (!run || !work) return false;
    // 이어받은 대화의 옛 요청은 이 실행에서 시킨 것이 아니다.
    const fresh = item => (item && (item.at === null || item.at >= run.startedAt - 5000) ? item : null);
    const next = {
      firstPrompt: run.firstPrompt ?? (fresh(work.prompt)?.text?.slice(0, 200) || null),
      prompt: fresh(work.prompt), reply: fresh(work.reply), pr: work.pr ?? null,
      files: fresh(work.prompt) ? work.files ?? [] : [], tools: (work.tools ?? []).filter(tool => (tool.startedAt ?? 0) >= run.startedAt - 5000),
      edits: (work.edits ?? []).filter(edit => edit.at >= run.startedAt - 5000)
    };
    const before = JSON.stringify([run.prompt ?? null, run.reply ?? null, run.pr ?? null, run.files ?? [], run.tools ?? [], run.edits ?? []]);
    if (run.keepText === keepText && before === JSON.stringify([next.prompt, next.reply, next.pr, next.files, next.tools, next.edits])) return false;
    Object.assign(run, next, { keepText });
    // 도구 기록이 훅보다 늦게 왔다: 승인으로 적은 것이 고르기 질문이었다.
    const question = run.status === 'waiting' && run.waitKind === 'permission' ? newQuestion(run) : null;
    if (question) {
      run.asked = question.id;
      run.waitKind = 'question';
      run.waitDetail = null;
      const wait = run.waits?.at(-1);
      if (wait) wait.kind = 'question';
    }
    emit(run, { kind: 'work', from: run.status, to: run.status, changed: false });
    return true;
  }

  // 요청 글 저장을 껐을 때: 남아 있는 요청과 답의 글을 모두 지운다.
  function forgetText() {
    let count = 0;
    for (const run of runs.values()) {
      if (active(run.status)) run.keepText = false;
      if (!run.prompt && !run.reply && !run.firstPrompt) continue;
      run.prompt = null;
      run.firstPrompt = null;
      run.reply = null;
      count++;
    }
    save();
    return count;
  }

  // 패널(PTY)이 끝났다: 그 패널의 실행을 끝낸다.
  function endPane(paneId, exitCode) {
    forgetSignal(paneId);
    const run = activeForPane(paneId);
    if (!run) return null;
    const ended = end(run, { at: now(), exitCode, reason: 'pane-exited' });
    const change = { kind: 'run-end', ...ended, changed: true };
    emit(run, change);
    return { run: snapshot(run), change };
  }

  // 사용자가 결과를 봤다(확인 필요에서 뺀다).
  function seen(runId) {
    const run = runs.get(runId);
    if (!run || !run.unseen) return false;
    run.unseen = false;
    schedule();
    return true;
  }

  function prune(at = now()) {
    const ended = [...runs.values()].filter(run => !active(run.status)).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
    const perTask = new Map();
    for (const run of ended) {
      if (run.taskId) {
        const count = (perTask.get(run.taskId) ?? 0) + 1;
        perTask.set(run.taskId, count);
        if (count > limits.perTask) runs.delete(run.id);
      } else if (at - (run.endedAt ?? 0) > limits.taskless) runs.delete(run.id);
    }
    if (runs.size > limits.total) {
      const oldest = [...runs.values()].filter(run => !active(run.status)).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
      for (const run of oldest.slice(0, runs.size - limits.total)) runs.delete(run.id);
    }
  }

  function schedule() {
    if (!file || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, saveDelay);
    saveTimer.unref?.();
  }

  function save() {
    if (!file) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    prune();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = file + '.' + process.pid + '.tmp';
    const stored = [...runs.values()].map(({ tools: _tools, edits: _edits, signal: _signal, evidenceAt: _evidenceAt, asked: _asked, keepText, ...run }) => (keepText === false ? { ...run, prompt: null, firstPrompt: null, reply: null } : run));
    fs.writeFileSync(temporary, JSON.stringify({ version, runs: stored }));
    fs.renameSync(temporary, file);
  }

  // 이전 세션의 기록을 읽는다. Hermit 터미널은 앱과 함께 끝났고, 외부 셸 실행은 살아 있을 수 있어 상태 미확인이다.
  function load() {
    if (!file) return 0;
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 0; }
    if (!readable.has(data?.version) || !Array.isArray(data.runs)) return 0;
    const at = now();
    for (const run of data.runs) {
      if (!run || !idPattern.test(run.id ?? '') || typeof run.status !== 'string') continue;
      if (run.turn && openTurn(run.turn.status)) {
        run.turn.status = run.source === 'shell' ? 'unknown' : 'cancelled';
        run.turn.endedAt ??= at;
        run.turn.reason = 'app-restart';
      }
      if (active(run.status)) {
        if (run.source === 'shell') {
          run.status = 'unknown';
          run.turnStartedAt = null;
        } else {
          run.status = 'ended';
          run.endedAt = at;
          run.turnStartedAt = null;
          run.endReason = 'app-restart';
        }
      }
      run.waits = Array.isArray(run.waits) ? run.waits : [];
      closeWait(run, run.endedAt ?? at);
      run.files = Array.isArray(run.files) ? run.files : [];
      run.prompt ??= null;
      run.firstPrompt ??= null;
      run.reply ??= null;
      run.pr ??= null;
      run.evidence ??= null;
      run.paneId = null;
      runs.set(run.id, run);
    }
    prune(at);
    return runs.size;
  }

  return {
    report, signal, endPane, seen, note, forgetText, load, save, prune,
    get: id => (runs.has(id) ? snapshot(runs.get(id)) : null),
    list: () => [...runs.values()].map(snapshot),
    activeForPane: paneId => { const run = activeForPane(paneId); return run ? snapshot(run) : null; },
    dispose: () => { for (const id of [...signals.keys()]) forgetSignal(id); if (saveTimer) save(); }
  };
}

module.exports = { createRunStore, kinds, limits };
