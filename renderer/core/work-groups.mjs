// 작업 하나에 여러 세션을 붙인다(v3 4.1, 7단계). 세션은 자기 식별자를 그대로 갖고, 어느 작업(workId)에 드는지만 따로 적는다.
// 터미널 작업은 task.workId가 근거다. 작업이 없는 셸·채팅은 여기 저장본에 적는다. 배치 저장본은 바꾸지 않는다.
export const workGroupsKey = 'hermit-work-groups-v1';
export const workRoles = Object.freeze([['build', '구현'], ['review', '리뷰'], ['research', '조사'], ['shell', '셸']]);
const MAX_SESSIONS = 400;
const roleIds = new Set(workRoles.map(([id]) => id));
const text = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);

export function normalizeWorkGroups(saved) {
  const value = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const sessions = {}, names = {};
  const entries = value.sessions && typeof value.sessions === 'object' ? Object.entries(value.sessions) : [];
  for (const [key, entry] of entries.slice(-MAX_SESSIONS)) {
    const workId = text(entry?.workId, 100), role = roleIds.has(entry?.role) ? entry.role : null;
    if (key.length <= 120 && (workId || role)) sessions[key] = { ...(workId ? { workId } : {}), ...(role ? { role } : {}) };
  }
  for (const [id, name] of Object.entries(value.names && typeof value.names === 'object' ? value.names : {}).slice(-MAX_SESSIONS)) if (id.length <= 100 && text(name, 80)) names[id] = text(name, 80);
  return { version: 1, sessions, names };
}

export const roleName = role => workRoles.find(([id]) => id === role)?.[1] ?? '';

/** 세션이 둘 이상인 작업만 묶는다. 순서는 처음 나온 자리를 지킨다. workOf(item)이 null이면 묶지 않는다. */
export function groupByWork(items, workOf) {
  const found = new Map();
  for (const item of items) {
    const id = workOf(item);
    if (id) found.set(id, [...(found.get(id) ?? []), item]);
  }
  return new Map([...found].filter(([, members]) => members.length > 1));
}

/** 묶음 줄에 적을 것: 상태마다 몇 개인지. 쉬는 것은 세지 않는다. */
export function workSummary(items, stateOf) {
  const order = ['failed', 'waiting', 'unconfirmed', 'working', 'done'];
  const counts = new Map();
  for (const item of items) { const state = stateOf(item); if (order.includes(state)) counts.set(state, (counts.get(state) ?? 0) + 1); }
  return { total: items.length, counts: order.filter(state => counts.has(state)).map(state => [state, counts.get(state)]), top: order.find(state => counts.has(state)) ?? 'idle' };
}
