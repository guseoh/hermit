// 작업 저장소(설계 H-16): 터미널마다 신호를 한 기록에 모으고, 상태는 여기 모인 것만으로 정한다.
//   신호(실행 기록·화면 읽기·셸 명령·종료) → reduceSessionEvent(session-state.mjs) → classify(terminal-model.mjs) → 화면
// 지금은 화면이 아직 옛 길(paneItem이 pane·runtime·liveRuns를 그때그때 읽음)로 상태를 정한다. 그동안 둘을 나란히 돌려
// 판정이 다르면 앱 로그에 남긴다. 다른 때가 없다는 것이 확인되면 화면을 이 저장소로 옮긴다.
import { createSessionState, reduceSessionEvent, selectTerminalView } from './session-state.mjs';

// 두 길은 같은 신호를 조금 다른 순간에 읽는다. 이 시간 넘게 어긋나 있을 때만 다른 것으로 본다.
export const MISMATCH_DWELL_MS = 2000;
const MISMATCH_MAX = 50;

// 실행 기록(main/runs.cjs의 snapshot) 하나가 말하는 것을 사건으로 바꾼다. 상태 전체를 읽으므로 중간 사건을 놓쳐도 맞춰진다.
export function runEvents(run, { previousRunId = null } = {}) {
  if (!run) return [];
  const base = { generation: run.id, attemptId: run.id, source: run.hook ? 'hook' : 'process', at: run.lastEventAt ?? run.startedAt };
  const events = [];
  if (previousRunId !== run.id) events.push({ ...base, kind: 'process-start', provider: run.agent, at: run.startedAt });
  const turn = { ...base, source: 'hook' };
  if (run.status === 'working') events.push({ ...turn, kind: 'turn-start', turnId: run.turnId ?? undefined, at: run.turnStartedAt ?? base.at });
  else if (run.status === 'waiting') events.push({ ...turn, kind: 'turn-wait', waitKind: run.waitKind ?? undefined, waitSeq: run.waitSeq, detail: run.waitDetail ?? '' });
  else if (run.status === 'done') events.push({ ...turn, kind: 'turn-done', seen: !run.unseen });
  else if (run.status === 'failed') events.push({ ...turn, kind: 'turn-fail', seen: !run.unseen });
  else if (run.status === 'running' && previousRunId === run.id) events.push({ ...turn, kind: 'turn-idle', settled: true });
  return events;
}

export function createWorkStore({ now = Date.now, onMismatch = () => {}, wait = (fn, ms) => setTimeout(fn, ms) } = {}) {
  const records = new Map(); // 패널 id → { state, runId, suspect }
  const mismatches = [];

  function record(id) {
    let found = records.get(id);
    if (!found) records.set(id, found = { state: createSessionState({ id, provider: 'shell' }), runId: null, suspect: null });
    return found;
  }

  function signal(id, event) {
    if (!id || !event) return;
    const entry = record(id);
    // 실행 ID는 실행 기록에서 온 사건에만 있다. 셸·화면 신호는 지금 실행의 것이다.
    entry.state = reduceSessionEvent(entry.state, { at: now(), ...event }, now());
  }

  function run(id, snapshot, change = null) {
    if (!snapshot || snapshot.status === 'ended') return;
    const entry = record(id);
    if (change?.kind === 'work' && entry.runId === snapshot.id) return;
    for (const event of runEvents(snapshot, { previousRunId: entry.runId })) signal(id, event);
    entry.runId = snapshot.id;
  }

  const view = (id, facts) => (records.has(id) ? selectTerminalView(records.get(id).state, now(), facts) : null);

  // 옛 판정과 견준다. 어긋남이 이어질 때만 한 번 남긴다. recheck는 옛 판정을 다시 읽는 함수다.
  function compare(id, oldState, facts, recheck) {
    const entry = records.get(id);
    const mine = view(id, facts);
    if (!entry || !mine) return true;
    if (mine.state === oldState) { entry.suspect = null; return true; }
    const key = oldState + '→' + mine.state;
    if (entry.suspect?.key === key) return false;
    const suspect = entry.suspect = { key };
    wait(() => {
      if (entry.suspect !== suspect || records.get(id) !== entry) return;
      const current = recheck?.();
      if (current === undefined || current === null) { entry.suspect = null; return; }
      const latest = view(id, facts);
      if (latest.state === current) { entry.suspect = null; return; }
      const item = { at: now(), old: current, next: latest.state, agent: latest.agent, turn: entry.state.turnState, screen: entry.state.screen?.state ?? null };
      mismatches.push(item);
      if (mismatches.length > MISMATCH_MAX) mismatches.shift();
      onMismatch(item);
    }, MISMATCH_DWELL_MS);
    return false;
  }

  return {
    signal, run, view, compare,
    remove: id => records.delete(id),
    state: id => records.get(id)?.state ?? null,
    mismatches: () => mismatches.map(item => ({ ...item })),
    size: () => records.size
  };
}

if (typeof window !== 'undefined') {
  // 이름·폴더·글은 남기지 않는다. 상태 이름만 적는다.
  const store = createWorkStore({
    onMismatch: item => window.workbench?.logError?.({ kind: 'state-mismatch', message: `화면 ${item.old} / 저장소 ${item.next} · ${item.agent} · 턴 ${item.turn ?? '-'} · 화면 읽기 ${item.screen ?? '-'}`, stack: '' })
  });
  window.hermitWork = store;
}
