// 새 왼쪽 패널(설계 H-2)의 순수 계산. DOM 없이 node --test로 검사한다.
//  - 작업 띠: 최근 한 시간을 일함·기다림·끝남·실패·쉼으로 나눈다.
//  - 지금 하는 일: 실행 기록의 마지막 도구에서 한 줄로 쓴다(없는 것을 지어내지 않는다).
//  - 보기 셋(프로젝트·상태·최근), 찾기, 순서, 줄 높이 정하기.
import { stateName, waitName } from './state-names.mjs';
import { isDismissed } from './run-attention.mjs';
import { spanText } from './time-format.mjs';
import { nameFromPrompt } from './work-name.mjs';
import { statusGroups, statusOf, workState } from './work-state.mjs';

export const LANE_WINDOW_MS = 60 * 60 * 1000;
const RANK = { idle: 0, work: 1, done: 2, wait: 3, fail: 4 };

// run: { startedAt, turns, turn, waits } (main/runs.cjs). 끝난 자리에는 창의 2.5% 너비로 표를 남긴다.
export function laneSegments(run, now = Date.now(), windowMs = LANE_WINDOW_MS) {
  const start = now - windowMs;
  const marks = [];
  const put = (kind, from, to) => {
    const a = Math.max(start, from), b = Math.min(now, to);
    if (b > a) marks.push({ kind, from: a, to: b });
  };
  const seen = new Set();
  for (const turn of [...(run?.turns ?? []), run?.turn].filter(Boolean)) {
    const id = turn.turnId ?? turn.startedAt;
    if (seen.has(id) || !Number.isFinite(turn.startedAt)) continue;
    seen.add(id);
    put('work', turn.startedAt, turn.endedAt ?? now);
    if (turn.endedAt && (turn.status === 'done' || turn.status === 'failed')) {
      const from = Math.min(turn.endedAt, now - windowMs * 0.025);
      put(turn.status === 'done' ? 'done' : 'fail', from, from + windowMs * 0.025);
    }
  }
  for (const wait of run?.waits ?? []) if (Number.isFinite(wait?.from)) put('wait', wait.from, wait.to ?? now);
  if (!marks.length) return [];
  const cuts = [...new Set([start, now, ...marks.flatMap(mark => [mark.from, mark.to])])].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i], to = cuts[i + 1];
    let kind = 'idle';
    for (const mark of marks) if (mark.from <= from && mark.to >= to && RANK[mark.kind] > RANK[kind]) kind = mark.kind;
    if (out.at(-1)?.kind === kind) out.at(-1).to = to;
    else out.push({ kind, from, to });
  }
  return out;
}

// 화면에 쓰는 값: 너비 %를 0.5 단위로 맞춰, 구간이 바뀌거나 1분이 지나야 그림이 달라진다.
export function lanePercents(segments) {
  if (!segments.length) return [];
  const total = segments.at(-1).to - segments[0].from;
  return segments.map(segment => ({ kind: segment.kind, pct: Math.max(0.5, Math.round((segment.to - segment.from) / total * 200) / 2) }));
}

export function laneText(segments) {
  const sum = kind => segments.filter(segment => segment.kind === kind).reduce((all, segment) => all + segment.to - segment.from, 0);
  const minutes = ms => Math.round(ms / 60000);
  const parts = [['일함', sum('work')], ['기다림', sum('wait')]].filter(([, ms]) => minutes(ms) > 0).map(([label, ms]) => `${label} ${minutes(ms)}분`);
  return parts.length ? '최근 한 시간: ' + parts.join(' · ') : '';
}

export { spanText };

/** @type {[RegExp, string][]} */
const VERBS = [
  [/^(?:edit|multiedit|apply_?patch|notebookedit|patch|replace)/i, '고치는 중'],
  [/^(?:write|create)/i, '쓰는 중'],
  [/^(?:read|view|cat|notebookread)/i, '읽는 중'],
  [/^(?:grep|search|glob|find|ls|list)/i, '찾는 중'],
  [/^(?:web|fetch|browser)/i, '웹에서 찾는 중'],
  [/^(?:task|agent|spawn)/i, '하위 에이전트가 하는 중'],
  [/^(?:bash|shell|exec|run|powershell|command|local_shell)/i, '실행 중']
];
const baseName = value => String(value ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '';

export function toolText(tool, { done = false } = {}) {
  if (!tool) return '';
  const verb = VERBS.find(([pattern]) => pattern.test(tool.name ?? ''))?.[1] ?? '하는 중';
  const what = tool.file ? baseName(tool.file) : tool.command || tool.target || tool.name || '';
  if (done) return what || tool.name || '';
  return what ? `${what} ${verb}` : verb;
}

/** 채팅의 도구 기록({ name, input })에서 무엇을 하는지 읽는다. input은 글이거나 JSON 글이다. */
export function toolOf(tool) {
  if (!tool) return null;
  let input = tool.input;
  if (typeof input === 'string' && input.trim().startsWith('{')) { try { input = JSON.parse(input); } catch { return { name: tool.name }; } }
  const name = tool.name === 'file_change' ? 'edit' : tool.name;
  if (input && typeof input === 'object') return { name, file: input.file_path ?? input.path ?? input.notebook_path, command: input.command, target: input.pattern ?? input.query ?? input.description };
  const text = String(input ?? '').trim().split(/\r?\n/, 1)[0];
  return /^(?:bash|shell|exec|run|powershell|command)/i.test(name ?? '') ? { name, command: text } : /^(?:edit|write|read|multiedit|notebook)/i.test(name ?? '') ? { name, file: text } : { name, target: text };
}

// 무엇을 허용해 달라는지: 화면의 승인 창 → 기록에 남은 도는 도구 → 훅이 준 설명 → 화면의 질문 한 줄.
export function askText(item, run = null) {
  if (!item) return '';
  const tool = [...(run?.tools ?? [])].reverse().find(entry => !entry.done);
  if (item.waitKind === 'question' && tool?.ask) return tool.ask.text;
  const approval = ['approval', 'permission'].includes(item.waitKind) || Boolean(item.pane?.detectedCommand);
  return (approval ? item.pane?.detectedCommand || tool?.command || tool?.target : '') || run?.waitDetail || item.detectedSummary || item.text || waitName(item.waitKind);
}

export function nowText(item, run = null) {
  if (!item) return '';
  const { id, reason } = workState(item);
  // 끝난 답 뒤에 남은 일은 답을 가리지 않고 앞에 붙인다.
  if (reason && (id === 'done' || id === 'idle')) return [reason, (id === 'done' ? run?.reply?.text : '') || run?.prompt?.text].filter(Boolean).join(' · ');
  if (reason) return reason;
  if (item.state === 'waiting') return askText(item, run);
  if (item.state === 'failed') return item.detectedSummary || (Number.isInteger(item.exitCode) && item.exitCode !== 0 ? `종료 코드 ${item.exitCode}` : item.text || stateName('failed'));
  if (item.agent === 'shell') return item.commandRunning?.text || (item.lastResult?.command ?? '');
  if (item.state === 'working') {
    const tool = [...(run?.tools ?? [])].reverse().find(entry => !entry.done);
    return tool ? toolText(tool) : item.doing ? toolText(item.doing) : run?.prompt?.text || '답을 쓰는 중';
  }
  if (item.state === 'done') return run?.reply?.text || run?.prompt?.text || '';
  return run?.prompt?.text || '';
}

// 작업의 이름: 사람이 붙인 이름 → 보낸 요청의 첫 줄 → 원래 이름.
export function rowTitle(item, run = null, label = value => value) {
  if (item.customName) return item.customName;
  if (item.task?.named) return item.task.name;
  // 채팅 탭은 탭 이름이 곧 이름이다(목록의 겹침 풀이 이름은 도구 이름으로 줄어 있다).
  const plain = String((!item.isChat && item.resolvedName) || item.name || '').trim();
  // 셸에서 띄운 에이전트의 탭은 폴더 이름("hermit 2")을 물려받는다. 무슨 일인지 말하지 않으므로 이름으로 치지 않는다(U03).
  const bare = plain.replace(/ \d+$/, '').toLowerCase();
  const folder = [item.project, String(item.cwd ?? '').split(/[\\/]/).filter(Boolean).at(-1)].some(name => name && (name.toLowerCase() === bare || name.toLowerCase() === plain.toLowerCase()));
  const generic = !plain || folder || plain === label(item.agent) || /^(?:claude(?: code)?|codex(?: cli)?|antigravity|agy)(?: \d+)?$/i.test(plain);
  // 첫 요청이 이름이다. 뒤에 시킨 일로 이름이 바뀌지 않는다. 1판 기록에는 첫 요청이 없어 마지막 요청을 쓴다.
  const asked = nameFromPrompt(run?.firstPrompt ?? run?.prompt?.text);
  if (generic && item.agent !== 'shell' && asked) return asked;
  return (folder && item.agent !== 'shell' ? label(item.agent) : plain) || label(item.agent);
}

export function matches(item, run, query, label = value => value) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [item.name, item.resolvedName, item.customName, item.project, item.branch, item.cwd, item.text, label(item.agent), run?.prompt?.text, ...(run?.files ?? [])].join(' ').toLowerCase();
  return words.every(word => text.includes(word));
}

// 저장한 순서가 앞서고, 새로 생긴 것은 뒤에 원래 순서대로 붙는다.
export function applyOrder(items, saved = [], keyOf = item => item.id) {
  if (!saved.length) return items;
  const rank = new Map(saved.map((key, index) => [key, index]));
  return items.map((item, index) => ({ item, index, rank: rank.get(keyOf(item)) ?? Infinity }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank)).map(entry => entry.item);
}
export function moveKey(keys, key, target, after = false) {
  if (key === target) return keys;
  const rest = keys.filter(entry => entry !== key);
  const at = rest.indexOf(target);
  if (at < 0) return keys;
  rest.splice(at + (after ? 1 : 0), 0, key);
  return rest;
}

export { statusGroups, statusOf };

// 사람이 필요한 순서. held(직전 묶음)가 있으면 그 자리를 지킨다: 마우스나 포커스가 목록에 있는 동안 줄이 달아나지 않게.
export function groupByStatus(items, held = null) {
  const groups = statusGroups.map(group => ({ ...group, items: [] }));
  for (const item of items) groups.find(group => group.id === (held?.get(item.id) ?? statusOf(item))).items.push(item);
  return groups.filter(group => group.items.length);
}

// 닫은 작업의 시각(S10): 오늘은 시각만, 지난 날은 날짜까지, 해가 다르면 연도까지.
export const itemAt = item => Math.max(item.signalAt || 0, item.lastActivityAt || 0, item.since || 0); // 마지막으로 움직인 때
export function recentStamp(at, now = Date.now()) {
  if (!Number.isFinite(at) || at <= 0) return '';
  const date = new Date(at), today = new Date(now), two = value => String(value).padStart(2, '0');
  const clock = two(date.getHours()) + ':' + two(date.getMinutes());
  if (date.toDateString() === today.toDateString()) return clock;
  const day = two(date.getMonth() + 1) + '-' + two(date.getDate());
  return date.getFullYear() === today.getFullYear() ? day + ' ' + clock : date.getFullYear() + '-' + day;
}

export function recentGroups(entries, now = Date.now()) {
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const today = day.getTime();
  const groups = [{ id: 'today', title: '오늘', items: [] }, { id: 'yesterday', title: '어제', items: [] }, { id: 'week', title: '지난 7일', items: [] }, { id: 'older', title: '그 이전', items: [] }];
  for (const entry of [...entries].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    const at = entry.at ?? 0;
    groups[at >= today ? 0 : at >= today - 86400000 ? 1 : at >= today - 6 * 86400000 ? 2 : 3].items.push(entry);
  }
  return groups.filter(group => group.items.length);
}

// 끝난 지 오래된 파이프라인(살아 있는 단계가 없다)은 유휴 묶음에 함께 접는다.
// 승인을 기다리거나 막힌 실행, 아직 처리하지 않은 끊김은 아무리 오래돼도 접지 않는다(F3).
export const RUN_SETTLED = ['completed', 'failed', 'aborted'];
export function runSettled(run, items, now = Date.now(), keepMs = 30 * 60 * 1000) {
  if (!RUN_SETTLED.includes(run.status) && !isDismissed(run)) return false;
  if (items.some(item => statusOf(item) !== 'idle' || item.unseen)) return false;
  return now - (run.endedAt || run.updatedAt || run.createdAt || 0) > keepMs;
}

// 유휴는 둘 이상이면 한 줄로 접는다. 지금 고른 것은 늘 보인다.
export function splitIdle(items, isCurrent) {
  const idle = items.filter(item => statusOf(item) === 'idle' && !isCurrent(item) && !item.unseen);
  return idle.length < 2 ? { shown: items, idle: [] } : { shown: items.filter(item => !idle.includes(item)), idle };
}

// 고른 줄은 담은 줄 수만큼만 높다(S5): 이름만 32px, 하는 일·작업 띠·정보 줄이 생길 때마다 는다.
export const selectedShape = lines => 'selected' + Math.min(4, Math.max(1, lines));
export const rowHeights = { selected1: 33, selected2: 49, selected3: 63, selected4: 80, normal: 49, plain: 33, dense: 33, stage: 33, idle: 28, head: 36, headTags: 52, gap: 8 };
// 줄 높이를 자동으로 정한다(D5): 다 들어가면 보통, 모자라면 촘촘. 화면을 재지 않고 셈으로 정해 줄 높이가 오락가락하지 않는다.
export function pickDensity(cards, available) {
  if (!(available > 0)) return 'normal';
  const sum = cards.reduce((all, card) => all + (card.tags ? rowHeights.headTags : rowHeights.head) + rowHeights.gap + card.rows.reduce((rows, kind) => rows + rowHeights[kind], 0), 0);
  return sum > available ? 'dense' : 'normal';
}

export const sideViews = [{ id: 'project', title: '프로젝트' }, { id: 'status', title: '상태' }, { id: 'recent', title: '최근' }];
export function normalizeSidePrefs(raw) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const list = input => (Array.isArray(input) ? input.filter(key => typeof key === 'string' && key.length <= 400).slice(0, 200) : []);
  const orders = {};
  for (const [key, keys] of Object.entries(value.rows && typeof value.rows === 'object' ? value.rows : {}).slice(0, 100)) { const kept = list(keys); if (kept.length) orders[key] = kept; }
  // 분할 지도는 기본으로 보인다. 접은 것만 기억한다.
  return { view: sideViews.some(view => view.id === value.view) ? value.view : 'project', projects: list(value.projects), rows: orders, ...(value.mapFolded === true ? { mapFolded: true } : {}) };
}
