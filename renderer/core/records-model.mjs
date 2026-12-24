// 기록 한 화면(설계 G-11)의 순수 계산: 여섯 자료를 같은 모양의 줄로 바꾸고, 거르고, 날짜로 묶는다.
// 줄: { key, kind, at, title, note, agent, folder, taskId, state, ref } — ref는 원래 자료 그대로다.
import { folderLabel } from './transcript-rules.mjs';

export const recordKinds = [
  { id: 'all', label: '전체' }, { id: 'task', label: '닫은 작업' }, { id: 'request', label: '요청' },
  { id: 'talk', label: '대화' }, { id: 'change', label: '변경' }, { id: 'notice', label: '알림' }
];
export const normalizeRecordKind = kind => (recordKinds.some(item => item.id === kind) ? kind : 'all');
export const recordKindName = kind => recordKinds.find(item => item.id === kind)?.label ?? '';

const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const time = value => (Number.isFinite(value) ? value : typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0);
// 본문을 저장하지 않은 요청은 폴더와 에이전트로 알아본다.
const unsavedTitle = (run, agentName) => [folderLabel(run.cwd), `${agentName(run.provider ?? run.agent) || '에이전트'} 요청`].filter(Boolean).join(' · ');
const runState = status => ({ working: 'working', running: 'working', waiting: 'waiting', failed: 'failed', error: 'failed', crashed: 'failed' }[status] ?? null);

// 복사했다는 알림은 다시 볼 일이 없다. 전체에서는 빼고 '알림'에는 둔다(v3 6.3).
const copyNotice = /복사(?:했습니다|했어요|됨|함)/;

export function buildRecords({ closedTasks = [], runs = [], conversations = [], chats = [], tasks = [], checkpoints = () => [], notices = [], meta = () => null, agentName = agent => agent } = {}) {
  const rows = [];
  const names = new Map(tasks.map(task => [task.id, task]));
  for (const task of closedTasks) { const own = meta(task.id) ?? {}; rows.push({ key: 'task:' + task.id, kind: 'task', at: time(task.closedAt ?? task.activeAt ?? task.createdAt), title: text(task.name), note: [task.worktree?.branch, ...(own.tags ?? []).map(tag => '#' + tag)].filter(Boolean).join(' · '), agent: task.provider ?? null, folder: task.cwd ?? '', taskId: task.id, state: null, ref: task, pinned: !!own.pinned, archived: !!own.archived, tags: own.tags ?? [] }); }
  const talks = new Map(conversations.map(item => [item.id, item]));
  const covered = new Set();
  for (const run of runs) {
    const asked = text(run.prompt?.text), turns = run.turns?.length ?? 0;
    // 요청도 턴도 없는 실행은 CLI를 켰다 끈 것뿐이라 기록에 올리지 않는다.
    if (!asked && !turns && !run.turn) continue;
    const talk = talks.get(run.sessionId) ?? null;
    if (talk) covered.add(talk.id);
    rows.push({ key: 'run:' + run.id, kind: 'request', at: time(run.prompt?.at) || time(run.updatedAt) || time(run.startedAt), title: asked || text(names.get(run.taskId)?.name) || unsavedTitle(run, agentName), note: text(run.reply?.text) || (asked ? '' : '내용은 저장하지 않았습니다'), agent: run.provider ?? run.agent ?? names.get(run.taskId)?.provider ?? null, folder: run.cwd ?? '', taskId: run.taskId ?? null, state: runState(run.status), ref: run, talk });
  }
  for (const item of conversations) rows.push({ key: 'talk:' + item.provider + item.id, kind: 'talk', at: time(item.updatedAt), title: text(item.title), note: item.prompt === item.title ? '' : text(item.prompt), agent: item.provider, folder: item.cwd ?? '', taskId: null, state: null, ref: item, covered: covered.has(item.id) });
  for (const item of chats) rows.push({ key: 'chat:' + item.id, kind: 'talk', at: time(item.updatedAt), title: text(item.title) || '새 대화', note: '앱 채팅', agent: item.provider ?? null, folder: item.cwd ?? '', taskId: null, state: null, ref: item, chat: true });
  for (const task of tasks) {
    (task.history ?? []).forEach((entry, index, list) => rows.push({ key: `diff:${task.id}:${entry.at}:${index}`, kind: 'change', at: time(entry.at), title: text(entry.label) || '변경', note: `${entry.files?.length ?? 0}개 파일` + (entry.verification ? ' · ' + entry.verification : ''), agent: task.provider ?? null, folder: task.cwd ?? '', taskId: task.id, state: null, ref: entry, last: index === list.length - 1 }));
    for (const entry of checkpoints(task.id) ?? []) rows.push({ key: `turn:${task.id}:${entry.ref}`, kind: 'change', at: time(entry.at), title: text(entry.label) || '되돌리기 지점', note: '이 턴 전으로 되돌릴 수 있음', agent: task.provider ?? null, folder: task.cwd ?? '', taskId: task.id, state: null, ref: entry, checkpoint: true });
  }
  notices.forEach((item, index) => rows.push({ key: 'notice:' + (item.id ?? index), kind: 'notice', at: time(item.at), title: text(item.text) + (item.count > 1 ? ` ×${item.count}` : ''), note: item.resolved ? '해결됨' : item.read ? '' : '새 알림', agent: null, folder: '', taskId: item.target?.taskId ?? null, state: item.kind === 'error' ? 'failed' : null, ref: item, quiet: copyNotice.test(text(item.text)) && item.kind !== 'error' }));
  return rows.sort((a, b) => b.at - a.at);
}

const norm = value => String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
/** 전체에서는 요청 줄이 이미 보여 주는 대화를 한 번 더 늘어놓지 않는다. */
export function filterRecords(rows, { kind = 'all', query = '', folder = null, agent = '', taskId = null, archived = false, tag = '' } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), root = folder ? norm(folder) : '';
  return rows.filter(row => {
    if (kind === 'all' && row.quiet && !words.length) return false;
    if (kind === 'all' ? row.covered && !words.length : row.kind !== kind) return false;
    // 보관한 작업은 '보관한 작업'을 켰거나 찾을 때만 나온다.
    if (row.kind === 'task' && (kind === 'task' && archived ? !row.archived : row.archived && !words.length)) return false;
    if (tag && kind === 'task' && !row.tags?.includes(tag)) return false;
    if (agent && row.agent !== agent) return false;
    if (taskId && row.taskId !== taskId) return false;
    if (root) { const cwd = norm(row.folder); if (cwd !== root && !cwd.startsWith(root + '\\')) return false; }
    if (!words.length) return true;
    const hay = (row.title + '\n' + row.note + '\n' + row.folder).toLowerCase();
    return words.every(word => hay.includes(word));
  });
}

export function countKinds(rows, filter = {}) {
  return Object.fromEntries(recordKinds.map(({ id }) => [id, filterRecords(rows, { ...filter, kind: id }).length]));
}

/** 날짜 제목을 끼운 목록: { day } 또는 줄. */
export function withDays(rows, now = Date.now()) {
  const start = value => new Date(value).setHours(0, 0, 0, 0), today = start(now);
  const label = at => {
    if (!at) return '때를 모름';
    const days = Math.round((today - start(at)) / 86400000);
    if (days <= 0) return '오늘';
    if (days === 1) return '어제';
    const date = new Date(at), own = `${date.getMonth() + 1}월 ${date.getDate()}일`;
    return date.getFullYear() === new Date(now).getFullYear() ? own : `${date.getFullYear()}년 ${own}`;
  };
  const pinned = rows.filter(row => row.pinned), out = pinned.length ? [{ day: '고정', key: 'day:pinned' }, ...pinned] : [];
  let last = null;
  for (const row of rows) {
    if (row.pinned) continue;
    const day = label(row.at);
    if (day !== last) out.push({ day, key: 'day:' + day });
    last = day;
    out.push(row);
  }
  return out;
}
export const recordWhere = row => [recordKindName(row.kind), folderLabel(row.folder)].filter(Boolean).join(' · ');
