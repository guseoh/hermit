// 터미널 모델: 왼쪽 목록·탭·검토 패널 머리줄·세션 현황이 같은 규칙으로 터미널 하나의 상태를 읽는다(설계 §3.1·§14).
// 네 축을 따로 받는다.
//   프로세스: exited·exitCode·commandRunning(셸에서 지금 도는 명령)
//   에이전트: agent·tui(훅이 알린 working/waiting/done/failed)·runStatus(실행 기록: running 등)
//   주의:     unseen(확인하지 않은 완료·실패)
//   결과:     lastResult(셸에서 마지막으로 끝난 명령 { ok, at, duration, seen })
// 이 파일은 DOM 없이 node --test로 검사한다. 앱에서는 window.hermitTerminalModel로 쓴다.

import { STATE_NAMES, waitName } from './state-names.mjs';

// 정렬 순서: 입력 대기 → 실패 → 완료(안 봄) → 작업 중 → 실행 중 → 시작 중 → 유휴(사용자 결정: 유휴 셸은 맨 아래).
export const stateOrder = ['waiting', 'failed', 'done', 'working', 'running', 'starting', 'idle'];
export const SORT_DWELL_MS = 700;
export const stateLabels = { ...STATE_NAMES, waiting: STATE_NAMES.input };
// 셸에서 이만큼 넘게 돈 명령이 보지 않는 사이 끝나면 완료(안 봄)로 알린다. 짧은 명령까지 알리면 목록이 늘 흔들린다.
export const longCommandMs = 10000;
// CLI를 띄운 직후 프롬프트가 나올 때까지로 보는 시간. 이 동안 신호가 없으면 '시작 중', 지나면 '유휴'다(F-04).
export const agentStartMs = 4000;

const agentNames = { shell: '셸', codex: 'codex', claude: 'claude', agy: 'agy', custom: 'CLI' };
export function agentLabel(agent) { return agentNames[agent] ?? String(agent || '셸'); }

// 터미널 하나의 표시 상태와 글자, 시간 기준.
export function agentFailure({missing, exitCode, previous, reason}) {
  if (missing) return {kind:'launch',label:'시작 실패'};
  if (reason === 'replaced') return null;
  if (Number.isInteger(exitCode) && exitCode !== 0)
    return {kind:'process',label:'실행 실패 · 종료 코드 ' + exitCode};
  return previous === 'failed' ? {kind:'turn',label:'요청 실패'} : null;
}

export function classify(entry = {}) {
  const agent = entry.agent || 'shell';
  const isShell = agent === 'shell';
  const result = entry.lastResult;
  const resultUnseen = !!(result && !result.seen);
  let state = 'idle';
  let text = '';
  // 프로세스가 끝났으면 늦게 남은 훅 신호(입력 대기·작업 중)보다 종료가 앞선다(끝난 터미널은 기다리지도 일하지도 않는다).
  const live = !entry.exited;
  // 떠 있지만 아직 아무 신호도 보내지 않은 CLI. 프롬프트에서 첫 요청을 기다리는 것이므로 작업 중이 아니다(F-04).
  const noSignal = live && !isShell && entry.runStatus === 'running' && !entry.tui;
  if (entry.exited && entry.exitCode) state = 'failed';
  else if (live && entry.tui === 'waiting') state = 'waiting';
  else if (entry.tui === 'failed') state = 'failed';
  else if (isShell && !entry.commandRunning && resultUnseen && result.ok === false) state = 'failed';
  else if (entry.tui === 'done' && entry.unseen) state = 'done';
  else if (isShell && !entry.commandRunning && resultUnseen && result.ok !== false && (result.duration ?? 0) >= longCommandMs) state = 'done';
  else if (live && entry.tui === 'working') state = 'working';
  else if (entry.commandRunning && isShell) state = 'running';
  else if (noSignal && entry.agentStartElapsedMs < agentStartMs) state = 'starting';
  // 셸이 아직 뜨는 중이다. 에이전트 탭도 셸 위에서 뜨므로 실행 기록이 열리기 전까지는 같다.
  else if (live && !entry.runStatus && entry.shellStartPending && !entry.shellReady) state = 'starting';

  // T06: 받은 인계가 실패했으면(그 뒤 새 실행이 없으면) 셸이 살아 있어도 실패다. 문구는 인계 표시 규칙(handoff-status.mjs) 그대로.
  if (entry.handoffFailed) state = 'failed';
  if (state === 'failed') {
    if (entry.handoffFailed && entry.handoff?.label) text = entry.handoff.label;
    else if (entry.failure?.label) text = entry.failure.label;
    else if (entry.exited && entry.exitCode) text = '종료 코드 ' + entry.exitCode;
    else if (isShell && result && result.ok === false) text = '명령 실패' + (result.command ? ' · ' + result.command : '');
    else text = stateLabels.failed;
  } else if (state === 'running') text = entry.commandRunning?.text || '명령 실행 중';
  else if (state === 'starting') text = isShell && (entry.shellStartElapsedMs ?? 0) >= 3000 ? '첫 프롬프트 대기' : stateLabels.starting;
  else if (state === 'done' && isShell) text = '완료' + (result?.command ? ' · ' + result.command : '');
  else if (state === 'waiting') text = waitName(entry.waitKind);
  else if (state === 'idle' && entry.exited) text = STATE_NAMES.exited;
  // 사용자 정의 CLI는 훅이 없어 일하는지 알 수 없다. 유휴라고 단정하지 않고 까닭을 적는다.
  else if (state === 'idle' && noSignal && agent === 'custom') text = '작업 신호 없음';
  else text = stateLabels[state];

  // v2 D1: 정렬 상태는 그대로 두고 두 신호만 글자로 알린다. 백그라운드 작업이 끊김 표시보다 앞선다(아직 일이 돈다).
  //   bgwait: 에이전트가 입력을 받는 중이지만 뒤에서 작업이 돈다. interrupted: 사용자가 턴을 끊었다(실패 아님).
  let signal = null;
  if (!isShell && live && (state === 'idle' || state === 'starting')) {
    if ((entry.backgroundTasks ?? 0) > 0) { signal = 'bgwait'; text = '백그라운드 작업 ' + entry.backgroundTasks; }
    else if (entry.interrupted) { signal = 'interrupted'; text = '중단됨'; }
  }

  // 시간: 도는 중이면 시작부터 경과, 대기 중이면 대기 시작부터, 아니면 마지막 활동부터.
  const elapsed = state === 'working' || state === 'running' || state === 'waiting' || state === 'starting';
  const since = elapsed
    ? (state === 'waiting'
      ? (entry.waitingSince ?? entry.turnStartedAt ?? entry.startedAt ?? entry.lastActivityAt ?? null)
      : (entry.commandRunning?.at ?? entry.turnStartedAt ?? entry.startedAt ?? entry.lastActivityAt ?? null))
    : (entry.lastActivityAt ?? result?.at ?? entry.startedAt ?? null);
  return { state, text, since, timeKind: elapsed ? 'elapsed' : 'activity', ...(signal ? { signal } : {}), ...(noSignal ? { noSignal } : {}) };
}

// 02·L03·C01: 셸 준비 신호, 명령 실행 여부, 직전 종료 코드를 독립 축으로 분리한다.
// 직전 종료 1과 현재 입력 가능이 동시에 참일 수 있으며, 종료 코드로 입력 가능 여부를 추론하지 않는다.
export function shellReadiness(entry = {}) {
  const exited = Boolean(entry.exited);
  const running = Boolean(entry.commandRunning);
  const hasPrompt = Boolean(entry.shellReady || entry.atPrompt);
  const starting = !exited && !running && Boolean(entry.shellStartPending && !entry.shellReady);
  const elapsedMs = Number.isFinite(entry.shellStartElapsedMs) ? Math.max(0, entry.shellStartElapsedMs) : 0;
  const inputReady = !exited && !running && Boolean(entry.atPrompt);
  const result = entry.lastResult ?? null;
  const lastExitCode = Number.isInteger(result?.exitCode) ? result.exitCode : (result?.ok === false ? 1 : (result?.ok === true ? 0 : null));
  const lastFailed = Boolean(result && (result.ok === false || (Number.isInteger(result.exitCode) && result.exitCode !== 0)));
  let phase = 'unknown';
  if (exited) phase = 'exited';
  else if (running) phase = 'running';
  else if (starting) phase = elapsedMs >= 3000 ? 'delayed' : 'starting';
  else if (inputReady) phase = 'ready';
  else if (hasPrompt) phase = 'ready';
  return { phase, inputReady, hasPrompt, starting, delayed: starting && elapsedMs >= 3000, recoverReady: starting && elapsedMs >= 10000, elapsedMs, lastExitCode, lastFailed, noProfile: Boolean(entry.noProfile) };
}

// 상태 순, 같은 상태는 최근 신호 순. 같으면 원래 순서(패널 순)를 지킨다.
export function sortTerminals(items) {
  const rank = state => { const index = stateOrder.indexOf(state); return index < 0 ? stateOrder.length : index; };
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.state) - rank(b.item.state)
      || (b.item.signalAt ?? 0) - (a.item.signalAt ?? 0)
      || a.index - b.index)
    .map(({ item }) => item);
}

// 왼쪽 목록의 기본 순서(F-22): 만든 순서. 상태가 바뀌어도 줄이 움직이지 않는다(급한 것은 위쪽 상자가 맡는다).
// 작업은 만든 때, 그 밖의 터미널은 이 목록에 처음 나타난 때를 쓴다. 잠든 작업을 열거나 다시 열어도 같은 자리다.
export function createFixedOrder() {
  const seen = new Map(); // 항목 → 처음 나타난 차례
  return (items, now = Date.now()) => {
    const keyOf = item => (item.task?.id ? 'task:' + item.task.id : item.id);
    const present = new Set(items.map(keyOf));
    for (const key of seen.keys()) if (!present.has(key)) seen.delete(key);
    items.forEach((item, index) => {
      const key = keyOf(item);
      if (!seen.has(key)) seen.set(key, { at: item.task?.createdAt ?? now, index });
    });
    return items
      .map((item, index) => ({ item, index, first: seen.get(keyOf(item)) }))
      .sort((a, b) => a.first.at - b.first.at || a.first.index - b.first.index || a.index - b.index)
      .map(({ item }) => item);
  };
}

// '긴급 상태 우선순위 보기'(사용자가 고른 보기)에서만 쓴다. B8 정렬 흔들림 방지: 상태순과 '유휴는 맨 아래'를 유지하되, 상태가 dwellMs(기본 700ms) 이상 유지되어야
// 행의 정렬 순위를 바꾼다. 각 행의 아이콘·이유 표시는 즉시 반영되고, 순서만 700ms 유예한다.
export function createSortStabilizer({ dwellMs = SORT_DWELL_MS } = {}) {
  const waitMs = Math.max(0, Number(dwellMs) || 0);
  const tracked = new Map(); // id -> { stableState, stableSignalAt, pendingState, pendingSince }

  function stabilize(items, now = Date.now()) {
    const list = Array.isArray(items) ? items : [];
    const activeIds = new Set(list.map(item => item.id));
    for (const id of tracked.keys()) {
      if (!activeIds.has(id)) tracked.delete(id);
    }

    let nextDueMs = null;
    const rank = state => { const idx = stateOrder.indexOf(state); return idx < 0 ? stateOrder.length : idx; };

    const decorated = list.map((item, index) => {
      let entry = tracked.get(item.id);
      if (!entry) {
        entry = {
          stableState: item.state,
          stableSignalAt: item.signalAt ?? 0,
          pendingState: null,
          pendingSince: 0
        };
        tracked.set(item.id, entry);
      } else if (item.state === entry.stableState) {
        entry.pendingState = null;
        entry.pendingSince = 0;
      } else {
        if (entry.pendingState !== item.state) {
          entry.pendingState = item.state;
          entry.pendingSince = now;
        }
        const elapsed = now - entry.pendingSince;
        if (elapsed >= waitMs) {
          entry.stableState = item.state;
          entry.stableSignalAt = item.signalAt ?? now;
          entry.pendingState = null;
          entry.pendingSince = 0;
        } else {
          const remaining = Math.max(1, waitMs - elapsed);
          nextDueMs = nextDueMs === null ? remaining : Math.min(nextDueMs, remaining);
        }
      }
      return { item, index, sortState: entry.stableState, sortSignalAt: entry.stableSignalAt };
    });

    decorated.sort((a, b) => rank(a.sortState) - rank(b.sortState)
      || (b.sortSignalAt ?? 0) - (a.sortSignalAt ?? 0)
      || a.index - b.index);

    return { ordered: decorated.map(d => d.item), nextDueMs };
  }

  return {
    stabilize,
    reset() { tracked.clear(); },
    peek(id) { return tracked.get(id) ?? null; }
  };
}

// 목록에 포커스가 있는 동안은 눈앞에서 줄이 뛰지 않게 이전 순서를 지킨다. 새로 생긴 줄은 끝에, 사라진 줄은 뺀다.
export function keepOrder(items, previousIds) {
  if (!previousIds?.length) return items;
  const byId = new Map(items.map(item => [item.id, item]));
  const kept = previousIds.filter(id => byId.has(id)).map(id => byId.get(id));
  const seen = new Set(kept.map(item => item.id));
  return [...kept, ...items.filter(item => !seen.has(item.id))];
}

// 같은 프로젝트에 같은 에이전트가 둘 이상이면 구별할 이름(작업 이름, 없으면 탭 이름)을 붙인다.
export function distinguish(items) {
  const counts = new Map();
  const key = item => (item.project ?? '') + '\u0000' + (item.agent ?? 'shell');
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  // 이름이 프로젝트 이름과 같으면 둘째 줄과 겹치므로 위치(패널 N·스크래치)를 붙인다.
  // 좁은 패널에서 둘째 줄 끝(위치)이 잘려도 첫 줄에서 구별된다.
  const label = item => item.name && item.name !== item.project ? item.name : (item.location ?? '');
  return items.map(item => ({ ...item, suffix: counts.get(key(item)) > 1 ? label(item) : '' }));
}

// 둘째 줄: 프로젝트 · 브랜치 · 위치(설정에서 고른 칸만). 브랜치가 프로젝트 이름과 같거나(깃이 아닌 폴더) 없으면 뺀다.
export const lineFields = ['project', 'branch', 'location'];
export function secondLine(item, fields = lineFields) {
  const parts = [];
  if (fields.includes('project')) parts.push(item.project);
  if (fields.includes('branch') && item.branch && item.branch !== item.project) parts.push(item.branch);
  if (fields.includes('location')) parts.push(item.location);
  return parts.filter(Boolean).join(' · ');
}

// 설정 > 작업공간의 '터미널 목록'(설계 §3.2): 일반 셸 보이기(기본 켬), 유휴 셸 숨기기, 둘째 줄 칸, 넓을 때 한 줄.
export const listPrefsKey = 'hermit-terminal-list-v1';
export const listDefaults = Object.freeze({ showShells: true, hideIdleShells: false, fields: lineFields, wideOneLine: false });
export function normalizeListPrefs(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const fields = Array.isArray(value.fields) ? lineFields.filter(field => value.fields.includes(field)) : lineFields;
  return {
    showShells: value.showShells !== false,
    hideIdleShells: value.hideIdleShells === true,
    fields,
    wideOneLine: value.wideOneLine === true
  };
}

// §3.4 진행 표시 및 애니메이션 설정(T-D16): 진행 링 기본값은 C11 CPU 측정 결과(≤3%p)에 따라 확정.
export const motionPrefsKey = 'hermit-motion-prefs-v1';
export const motionDefaults = Object.freeze({ progressRing: true, strongProgress: false, disableAnimations: false });
export function normalizeMotionPrefs(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    progressRing: typeof value.progressRing === 'boolean' ? value.progressRing : motionDefaults.progressRing,
    strongProgress: value.strongProgress === true,
    disableAnimations: value.disableAnimations === true
  };
}
// 일반 셸 줄을 거른다. 실패·완료(안 봄)·실행 중인 셸은 알릴 것이 있으므로 '일반 셸 숨김'에서도 남긴다.
export function filterTerminals(items, prefs = listDefaults) {
  return items.filter(item => {
    if (item.agent !== 'shell') return true;
    if (!prefs.showShells) return ['failed', 'done', 'running', 'waiting', 'starting'].includes(item.state);
    return !(prefs.hideIdleShells && item.state === 'idle');
  });
}

// 프로젝트 영역: 프로젝트마다 상태별 개수(유휴 제외).
// 묶는 기준은 폴더 경로다(대소문자·구분자·끝 구분자 무시). 이름만으로 묶으면 다른 위치의 같은 이름 저장소가 합쳐진다.
// 폴더를 모르는 항목만 이름으로 묶는다.
export function folderKey(folder) {
  return String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}
export function projectSummary(items) {
  const projects = new Map();
  for (const item of items) {
    const name = item.project || '';
    const folder = item.projectFolder ?? '';
    const key = folder ? 'folder:' + folderKey(folder) : 'name:' + name;
    if (!projects.has(key)) projects.set(key, { project: name, folder, total: 0, counts: {} });
    const entry = projects.get(key);
    entry.total++;
    if (item.state !== 'idle') entry.counts[item.state] = (entry.counts[item.state] ?? 0) + 1;
  }
  return [...projects.values()];
}

// 이름이 같은 프로젝트가 여럿이면 상위 폴더 이름을 붙여 구분한다(hermit · IdeaProjects, hermit · work).
// 상위 폴더 이름까지 같으면 전체 경로를 쓴다.
export function projectLabels(entries) {
  const parentOf = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] ?? '';
  const byName = new Map();
  for (const entry of entries) byName.set(entry.project, (byName.get(entry.project) ?? 0) + 1);
  const labels = entries.map(entry => (byName.get(entry.project) > 1 && entry.folder ? entry.project + ' · ' + parentOf(entry.folder) : entry.project));
  const byLabel = new Map();
  for (const label of labels) byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
  return labels.map((label, index) => (byLabel.get(label) > 1 && entries[index].folder ? entries[index].folder : label));
}

// 트레이와 유휴 자동 업데이트가 읽는 개수. 작업 세션만이 아니라 열린 터미널 전체(프로필로 연 에이전트·일반 셸)를 센다.
//  working: 에이전트 턴이 도는 터미널. waiting: 승인·입력 대기와 아직 확인하지 않은 에이전트 완료·실패.
//  busy: 앱을 다시 시작하면 끊기는 일. 셸에서 도는 명령, 턴 신호 없이 실행 중인 CLI, 끝나지 않은 파이프라인.
const finishedPipelines = new Set(['completed', 'failed', 'aborted']);
export function activityCounts(items = [], pipelines = []) {
  let working = 0, waiting = 0, busy = 0;
  for (const item of items ?? []) {
    const unseenAgentEnd = item?.agent !== 'shell' && (item?.state === 'done' || (item?.state === 'failed' && item?.unseen));
    if (item?.state === 'working') working++;
    else if (item?.state === 'waiting' || unseenAgentEnd) waiting++;
    else if (item?.state === 'running' || item?.noSignal) busy++;
  }
  for (const run of pipelines ?? []) if (run && !finishedPipelines.has(run.status)) busy++;
  return { working, waiting, busy };
}

// 상태 거르기(재분석 V2 UI-L03): 많은 터미널에서 손이 필요한 것만 본다.
//  attention: 입력 대기·실패·확인하지 않은 완료(사람이 봐야 하는 것), failed: 실패만, working: 작업 중·실행 중.
export const stateFilters = [
  { id: 'all', label: '전체', states: null },
  { id: 'attention', label: '주의', states: ['waiting', 'failed', 'done'] },
  { id: 'failed', label: '실패', states: ['failed'] },
  { id: 'working', label: '작업 중', states: ['working', 'progress'] },
  { id: 'running', label: '실행 중', states: ['running'] }
];
const extraStateFilters = {
  waiting: ['waiting'],
  done: ['done']
};
export function normalizeStateFilter(id) {
  return stateFilters.some(filter => filter.id === id) || Object.prototype.hasOwnProperty.call(extraStateFilters, id) ? id : 'all';
}
export function filterByState(items, id) {
  const filter = stateFilters.find(item => item.id === id);
  if (filter) return filter.states ? (items ?? []).filter(item => filter.states.includes(item?.state)) : [...(items ?? [])];
  const extra = extraStateFilters[id];
  return extra ? (items ?? []).filter(item => extra.includes(item?.state)) : [...(items ?? [])];
}
export function stateFilterCounts(items) {
  return Object.fromEntries(stateFilters.map(filter => [filter.id, filterByState(items, filter.id).length]));
}

// 다음 주의 터미널(재분석 V2 "다음 실패"): 실패 → 입력 대기 → 확인하지 않은 완료 순, 같은 상태는 목록 순서.
// 지금 터미널(currentId) 다음 것을 돌려주고 끝이면 처음으로 돈다. direction이 -1이면 거꾸로. 없으면 null.
const attentionRank = { failed: 0, waiting: 1, done: 2 };
export function nextAttention(items, currentId, direction = 1) {
  const list = (items ?? []).map((item, index) => ({ item, index }))
    .filter(({ item }) => item?.state in attentionRank)
    .sort((a, b) => attentionRank[a.item.state] - attentionRank[b.item.state] || a.index - b.index)
    .map(({ item }) => item);
  if (!list.length) return null;
  const at = list.findIndex(item => item.id === currentId);
  if (at < 0) return direction < 0 ? list.at(-1) : list[0];
  return list[(at + (direction < 0 ? -1 : 1) + list.length) % list.length];
}

// 짧은 시간: 방금, 5m, 3h, 2d, 6w.
export function shortAge(time, now = Date.now()) {
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 60 * 24) return Math.floor(minutes / 60) + 'h';
  if (minutes < 60 * 24 * 14) return Math.floor(minutes / 1440) + 'd';
  return Math.floor(minutes / 10080) + 'w';
}


if (typeof window !== 'undefined') {
  let prefs;
  try { prefs = normalizeListPrefs(JSON.parse(localStorage.getItem(listPrefsKey) ?? '{}')); } catch { prefs = normalizeListPrefs({}); }
  const listeners = new Set();
  const listPrefs = {
    get: () => prefs,
    update(patch) {
      prefs = normalizeListPrefs({ ...prefs, ...patch });
      localStorage.setItem(listPrefsKey, JSON.stringify(prefs));
      for (const listener of listeners) listener(prefs);
      return prefs;
    },
    onChange: listener => listeners.add(listener)
  };
  let motion;
  try { motion = normalizeMotionPrefs(JSON.parse(localStorage.getItem(motionPrefsKey) ?? '{}')); } catch { motion = normalizeMotionPrefs({}); }
  const motionListeners = new Set();
  const applyMotionAttrs = () => {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const root = document.documentElement;
    root.dataset.progressRing = String(motion.progressRing);
    root.dataset.strongProgress = String(motion.strongProgress);
    root.dataset.disableAnimations = String(motion.disableAnimations);
  };
  applyMotionAttrs();
  if (typeof document !== 'undefined' && document.documentElement) {
    const syncWindowActive = active => {
      document.documentElement.dataset.windowActive = String(Boolean(active) && !document.hidden);
    };
    syncWindowActive(true);
    window.addEventListener('focus', () => syncWindowActive(true));
    window.addEventListener('blur', () => syncWindowActive(false));
    document.addEventListener('visibilitychange', () => syncWindowActive(!document.hidden));
  }
  const motionPrefs = {
    get: () => motion,
    update(patch) {
      motion = normalizeMotionPrefs({ ...motion, ...patch });
      try { localStorage.setItem(motionPrefsKey, JSON.stringify(motion)); } catch {}
      applyMotionAttrs();
      for (const listener of motionListeners) listener(motion);
      return motion;
    },
    onChange: listener => motionListeners.add(listener)
  };
  window.hermitTerminalModel = { agentStartMs, agentFailure, stateOrder, stateLabels, SORT_DWELL_MS, classify, shellReadiness, sortTerminals, createFixedOrder, createSortStabilizer, keepOrder, distinguish, secondLine, projectSummary, projectLabels, folderKey, shortAge, agentLabel, filterTerminals, activityCounts, listPrefs,
    motionPrefsKey, motionDefaults, normalizeMotionPrefs, motionPrefs,
    stateFilters, normalizeStateFilter, filterByState, stateFilterCounts, nextAttention };
}
