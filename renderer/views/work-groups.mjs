// 작업에 세션 붙이기·떼기(v3 7단계). 왼쪽 목록의 묶음과 줄 메뉴가 이것을 읽는다. 규칙은 core/work-groups.mjs.
import { groupByWork, normalizeWorkGroups, roleName, workGroupsKey, workRoles } from '../core/work-groups.mjs';
import { idsOf } from '../core/work-ids.mjs';

let saved;
try { saved = normalizeWorkGroups(JSON.parse(localStorage.getItem(workGroupsKey) ?? '{}')); } catch { saved = normalizeWorkGroups({}); }
const save = () => { saved = normalizeWorkGroups(saved); localStorage.setItem(workGroupsKey, JSON.stringify(saved)); window.scheduleTerminalList?.(); };
const on = () => window.hermitFeatures?.isOn('workGroups') === true;

// 셸은 기록 번호(다시 켜도 같다), 채팅은 대화 번호로 알아본다.
const keyOf = ({ task, tab, isChat }) => (task ? 'task:' + task.id
  : isChat || tab?.isAgentChat ? 'chat:' + (tab.conversationId || tab.chatId) : tab ? 'tab:' + (tab.shellEntry?.historyId ?? tab.historyId ?? window.historyIdFor(tab)) : null);
const entryOf = item => saved.sessions[keyOf(item)] ?? null;
const workIdOf = item => (item.task ? idsOf(item.task).workId : entryOf(item)?.workId ?? null);
const roleOf = item => entryOf(item)?.role ?? (item.agent === 'shell' ? 'shell' : null);
const titleOf = item => window.hermitSidePanel?.title(item) ?? item.name;
const nameOf = (workId, members) => saved.names[workId] ?? titleOf(members.find(item => item.task?.id === workId) ?? members[0]);

function join(item, workId, role = null) {
  const key = keyOf(item);
  if (!key) return;
  if (item.task) { item.task.workId = workId; persist(); }
  saved.sessions[key] = { ...saved.sessions[key], ...(item.task ? {} : { workId }), ...(role ? { role } : {}) };
  save();
}
function leave(item) {
  const key = keyOf(item);
  if (item.task) { item.task.workId = crypto.randomUUID(); persist(); }
  delete saved.sessions[key];
  save();
}
function setRole(item, role) {
  const key = keyOf(item), { role: _old, ...rest } = saved.sessions[key] ?? {};
  saved.sessions[key] = role ? { ...rest, role } : rest;
  save();
}
// 아직 작업이 없는 셸에서 시작하면 그때 작업 번호를 만든다.
function ensure(item) {
  const id = workIdOf(item);
  if (id) return id;
  const next = crypto.randomUUID();
  join(item, next);
  return next;
}
/** 새로 연 것(pane·tab·{ task, tab })을 작업에 붙인다. */
function attach(result, workId, role) {
  const tab = result?.tab ?? (result?.host ? result : null);
  if (!tab) return false;
  join({ task: result.task ?? tab.task ?? null, tab, isChat: Boolean(tab.isAgentChat) }, workId, role);
  return true;
}

async function addShell(item) {
  const workId = ensure(item);
  attach(await window.newShellTab(item.cwd, window.workAreaFor()), workId, 'shell');
}
function addAgent(item, role) {
  const workId = ensure(item);
  window.hermitStart.open({ surface: 'tab', folder: item.cwd, title: `작업에 ${roleName(role)} 세션 추가`, onStarted: result => attach(result, workId, role) });
}

/** 줄 메뉴의 '작업 묶기'. 끄면 항목이 없다. */
function menu(item) {
  if (!on() || !item.cwd) return null;
  const items = window.terminalItems(), groups = groupByWork(items, workIdOf);
  const mine = workIdOf(item), grouped = groups.has(mine);
  const others = new Map();
  for (const other of items) {
    const id = other.id !== item.id && other.projectFolder === item.projectFolder ? workIdOf(other) : null;
    if (id && id !== mine && !others.has(id)) others.set(id, nameOf(id, items.filter(entry => workIdOf(entry) === id)));
  }
  const role = roleOf(item);
  return ['작업 묶기', [
    ['구현 세션 추가…', () => addAgent(item, 'build')],
    ['리뷰 세션 추가…', () => addAgent(item, 'review')],
    ['셸 추가', () => addShell(item)],
    ...(others.size ? [null, ['다른 작업에 넣기', [...others].slice(0, 12).map(([id, name]) => [name, () => join(item, id)])]] : []),
    null,
    ['이 세션의 역할', [...workRoles.map(([id, name]) => [(role === id ? '✓ ' : '') + name, () => setRole(item, id)]), ['정하지 않음', () => setRole(item, null)]]],
    ...(grouped ? [['작업에서 빼기', () => leave(item)]] : [])
  ]];
}

window.hermitWorkGroups = {
  isOn: on, menu, join, leave, attach, workIdOf, roleOf, roleName, nameOf,
  groups: items => (on() ? groupByWork(items, workIdOf) : new Map()),
  rename(workId, name) { if (name?.trim()) saved.names[workId] = name.trim().slice(0, 80); else delete saved.names[workId]; save(); }
};
