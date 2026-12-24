// 작업 저장소(설계 H-16): 터미널마다 신호를 한 기록에 모으고, 상태는 여기 모인 것만으로 정한다.
//   신호(실행 기록·화면 읽기·셸 명령·종료) → reduceSessionEvent(session-state.mjs) → classify(terminal-model.mjs) → 화면
// 지금은 화면이 아직 옛 길(paneItem이 pane·runtime·liveRuns를 그때그때 읽음)로 상태를 정한다. 그동안 둘을 나란히 돌려
// 판정이 다르면 앱 로그에 남긴다. 다른 때가 없다는 것이 확인되면 화면을 이 저장소로 옮긴다.
import { createStateObserver } from './state-observer.mjs';
import { createSessionState, reduceSessionEvent, selectTerminalView } from './session-state.mjs';

// 두 길은 같은 신호를 조금 다른 순간에 읽는다. 이 시간 넘게 어긋나 있을 때만 다른 것으로 본다.
export const MISMATCH_DWELL_MS = 2000;
const MISMATCH_MAX = 50;

// 실행 기록(main/runs.cjs의 snapshot) 하나가 말하는 것을 사건으로 바꾼다. 상태 전체를 읽으므로 중간 사건을 놓쳐도 맞춰진다.
// generation은 이 프로세스, attemptId는 이 프로세스가 맡은 단계의 시도다. 단계가 아니면 시도는 프로세스와 같다.
export function runEvents(run, { previousRunId = null, attemptId = null } = {}) {
  if (!run) return [];
  const base = { generation: run.id, attemptId: attemptId ?? run.id, source: run.hook ? 'hook' : 'process', at: run.lastEventAt ?? run.startedAt };
  const events = [];
  if (previousRunId !== run.id) events.push({ ...base, kind: 'process-start', provider: run.agent, at: run.startedAt });
  const turn = { ...base, source: run.evidence === 'osc' ? 'osc' : 'hook' };
  if (run.signal !== undefined) events.push({ ...base, kind: 'program-signal', signal: run.signal ?? null, told: run.evidence ?? null });
  if (run.status === 'working') events.push({ ...turn, kind: 'turn-start', turnId: run.turnId ?? undefined, at: run.turnStartedAt ?? base.at });
  // 훅이 까닭을 말하지 않으면 '모름'(waiting)으로 둔다. 비워 두면 상태 모델이 '입력'으로 채운다.
  else if (run.status === 'waiting') events.push({ ...turn, kind: 'turn-wait', waitKind: run.waitKind ?? 'waiting', waitSeq: run.waitSeq, detail: run.waitDetail ?? '' });
  else if (run.status === 'done') events.push({ ...turn, kind: 'turn-done', seen: !run.unseen });
  else if (run.status === 'failed') events.push({ ...turn, kind: 'turn-fail', seen: !run.unseen });
  else if (run.status === 'running' && previousRunId === run.id) events.push({ ...turn, kind: 'turn-idle', settled: true });
  return events;
}

const sameWait = kind => (kind === 'permission' ? 'approval' : kind ?? 'waiting');

export function createWorkStore({ now = Date.now, onMismatch = () => {}, observer = null, intended = null, wait = (fn, ms) => setTimeout(fn, ms) } = {}) {
  const records = new Map(); // 패널 id → { state, runId, suspect }
  const mismatches = [];

  function record(id) {
    let found = records.get(id);
    if (!found) records.set(id, found = { state: createSessionState({ id, provider: 'shell' }), runId: null, suspect: null, agreed: null });
    return found;
  }

  function signal(id, event) {
    if (!id || !event) return;
    const entry = record(id);
    // 실행 ID는 실행 기록에서 온 사건에만 있다. 셸·화면 신호는 지금 실행의 것이다.
    entry.state = reduceSessionEvent(entry.state, { at: now(), ...event }, now());
  }

  function run(id, snapshot, change = null, { attemptId = null } = {}) {
    if (!snapshot || snapshot.status === 'ended') return;
    const entry = record(id);
    if (change?.kind === 'work' && entry.runId === snapshot.id) return;
    for (const event of runEvents(snapshot, { previousRunId: entry.runId, attemptId })) signal(id, event);
    entry.runId = snapshot.id;
  }

  const view = (id, facts) => (records.has(id) ? selectTerminalView(records.get(id).state, now(), facts) : null);

  // 두 판정이 같은 사건을 말하는가. 상태가 같으면 기다리는 까닭과 시작 시각까지 본다(시각은 도는 중·대기 중일 때만 뜻이 있다).
  function differs(old, mine) {
    if (old.state !== mine.state) return ['state'];
    const fields = [];
    if (old.state === 'waiting' && old.waitKind !== undefined && sameWait(old.waitKind) !== sameWait(mine.waitKind)) fields.push('waitKind');
    if (['waiting', 'working', 'running'].includes(old.state) && Number.isFinite(old.since) && Number.isFinite(mine.since) && Math.abs(old.since - mine.since) > MISMATCH_DWELL_MS) fields.push('since');
    return fields;
  }
  const asView = old => (typeof old === 'string' ? { state: old } : old);

  // 옛 판정과 견준다. 돌려주는 값: true 같다, false 다르다, null 비교할 기록이 없다(같다고 치지 않는다).
  // 어긋남과 누락은 이어질 때만 한 번 남긴다. recheck는 옛 판정을 다시 읽는 함수다.
  function compare(id, oldView, facts, recheck, { kind = 'terminal' } = {}) {
    const entry = records.get(id);
    if (!entry) { lookForMissing(id, recheck, kind); return null; }
    const old = asView(oldView), mine = view(id, facts);
    const fields = differs(old, mine);
    if (!fields.length) {
      entry.suspect = null;
      const key = old.state + '/' + (old.state === 'waiting' ? old.waitKind : '') + '/' + (['waiting', 'working', 'running'].includes(old.state) ? old.since : '');
      if (entry.agreed !== key) { entry.agreed = key; observer?.count(kind, id, 'matched'); } // 같은 상태를 여러 번 읽어도 한 번만 센다
      return true;
    }
    const key = fields.join() + ':' + old.state + '→' + mine.state;
    if (entry.suspect?.key === key) return false;
    const suspect = entry.suspect = { key };
    wait(() => {
      if (entry.suspect !== suspect || records.get(id) !== entry) return;
      const again = recheck?.();
      if (again === undefined || again === null) { entry.suspect = null; return; }
      const current = asView(again), latest = view(id, facts), still = differs(current, latest);
      if (!still.length) { entry.suspect = null; return; }
      entry.agreed = null;
      const item = { at: now(), old: current.state, next: latest.state, agent: latest.agent, turn: entry.state.turnState, screen: entry.state.screen?.state ?? null };
      if (still[0] !== 'state') item.fields = still;
      if (kind !== 'terminal') item.kind = kind;
      const why = intended?.({ ...item, kind, fields: still, turnCount: entry.state.turnCount }) ?? null;
      observer?.count(kind, id, why ? 'intended' : 'unknown', why ?? `${kind} ${still.join('+')} ${current.state}→${latest.state}`);
      if (why) return;
      mismatches.push(item);
      if (mismatches.length > MISMATCH_MAX) mismatches.shift();
      onMismatch(item);
    }, MISMATCH_DWELL_MS);
    return false;
  }
  // 화면에는 있는데 저장소에 기록이 없는 대상. 막 연 터미널은 첫 신호가 오기 전이라 잠깐 기다렸다가 센다.
  const absent = new Map();
  function lookForMissing(id, recheck, kind) {
    if (absent.has(id)) return;
    absent.set(id, 'pending');
    wait(() => {
      const again = recheck?.();
      if (records.has(id) || again === undefined || again === null) { absent.delete(id); return; }
      absent.set(id, 'counted');
      observer?.count(kind, id, 'missing', `${kind} ${asView(again).state}`);
    }, MISMATCH_DWELL_MS);
  }

  // 파이프라인: 단계가 '실행 중'이라고 적혀 있으면 그 단계의 세션도 일하고 있어야 한다.
  function compareStep(id, step, recheck) {
    const read = value => (value?.status === 'running' ? 'active' : null);
    if (!read(step)) return null;
    const active = () => ({ state: ['starting', 'working', 'running', 'waiting'].includes(view(id)?.state) ? 'active' : view(id)?.state ?? 'none' });
    const key = 'step:' + step.key;
    const entry = records.get(id);
    if (!entry) { lookForMissing(key, () => (read(recheck?.()) ? 'running' : null), 'pipeline'); return null; }
    if (active().state === 'active') { if (entry.step !== key) { entry.step = key; observer?.count('pipeline', key, 'matched'); } return true; }
    if (entry.stepSuspect === key) return false;
    entry.stepSuspect = key;
    wait(() => {
      entry.stepSuspect = null;
      if (records.get(id) !== entry || !read(recheck?.()) || active().state === 'active' || entry.stepCounted === key) return;
      entry.stepCounted = key;
      const why = entry.state.turnCount === 0 ? '첫 요청을 보내기 전' : null;
      observer?.count('pipeline', key, why ? 'intended' : 'unknown', why ?? 'pipeline running→' + active().state);
    }, MISMATCH_DWELL_MS);
    return false;
  }

  return {
    signal, run, view, compare, compareStep,
    report: () => observer?.report() ?? null,
    remove: id => { absent.delete(id); return records.delete(id); },
    state: id => records.get(id)?.state ?? null,
    mismatches: () => mismatches.map(item => ({ ...item })),
    size: () => records.size
  };
}

if (typeof window !== 'undefined') {
  // 이름·폴더·글은 남기지 않는다. 상태 이름만 적는다.
  const key = 'hermit-state-observe-v1';
  const read = () => { try { return localStorage.getItem(key); } catch { return null; } };
  let saving = 0;
  const flush = () => { window.clearTimeout(saving); saving = 0; try { localStorage.setItem(key, observer.serialize()); } catch { /* 저장 공간 부족: 이번 실행의 집계만 잃는다 */ } };
  const observer = createStateObserver({ saved: read(), onChange: () => { saving ||= window.setTimeout(flush, 30000); } });
  window.addEventListener('beforeunload', () => { if (saving) flush(); });
  const store = createWorkStore({
    observer,
    onMismatch: item => window.workbench?.logError?.({ kind: 'state-mismatch', message: `${item.kind ?? 'terminal'} ${(item.fields ?? ['state']).join('+')} · 화면 ${item.old} / 저장소 ${item.next} · ${item.agent} · 턴 ${item.turn ?? '-'} · 화면 읽기 ${item.screen ?? '-'}`, stack: '' })
  });
  window.hermitWork = store;
}
