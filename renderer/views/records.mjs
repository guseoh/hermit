// 기록 한 화면(설계 G-11, 새 화면): 닫은 작업·요청·대화·변경·알림을 한 목록에서 찾고 오른쪽에서 읽는다.
// 대화를 읽는 자리는 지난 대화(transcripts.mjs)의 것을 그대로 쓴다. 옛 입구 여덟은 알맞은 거르기로 여기를 연다.
/* global workAreaFor, attachWorkAreaTab, activateWorkAreaTab, panelTree, setPanelIcon, tasks, closedTasks, chooseTask, button, panes, selectTab, showContextMenu, agentMark, reviewCwd, liveRuns, openHandoff, loadToolSettings, runProfilesKey, terminalFolderKey, persist */
import { el } from '../ui/morph.mjs';
import { buildRecords, countKinds, filterRecords, normalizeRecordKind, recordKinds, recordWhere, withDays } from '../core/records-model.mjs';
import { folderLabel } from '../core/transcript-rules.mjs';
import { createReader, virtualRows } from './transcripts.mjs';

const api = window.workbench;
let view = null;
const clock = at => (at ? new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const hour = at => (at ? new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const iconBtn = (name, label, action) => { const node = button('', action); node.className = 'nx-icon'; node.title = node.ariaLabel = label; setPanelIcon(node, name); return node; };
const lineBtn = (label, action, primary) => { const node = button(label, action); node.className = primary ? 'nx-btn primary' : 'nx-btn'; return node; };

function createView(area) {
  const state = { rows: [], shown: [], kind: 'all', query: '', agent: '', folder: null, taskId: null, archived: false, tag: '', current: null, open: false, loading: false, runs: [], conversations: [], chats: [] };
  const search = el('input', { type: 'search', class: 'rc-search', placeholder: '요청, 대화, 파일, 폴더 찾기', 'aria-label': '기록 찾기', spellcheck: 'false' });
  const kinds = el('div', { class: 'ct-seg rc-kinds', role: 'group', 'aria-label': '기록 종류' });
  // 좁으면 여섯 단추 대신 선택 상자(S11). 고른 종류는 state.kind 하나라 어느 쪽에서 바꿔도 같다.
  const kindPick = el('select', { class: 'rc-kind-pick', 'aria-label': '기록 종류' });
  kindPick.onchange = () => { state.kind = kindPick.value; apply(); };
  const chips = el('div', { class: 'rc-chips' });
  const refresh = iconBtn('refresh', '다시 읽기', () => load());
  const count = el('p', { class: 'rc-count', role: 'status' });
  const list = el('div', { class: 'rc-list', role: 'listbox', tabindex: '0', 'aria-label': '기록 목록' });
  const side = el('div', { class: 'rc-side' }, el('div', { class: 'rc-find' }, search, refresh), kinds, kindPick, chips, count, list);
  const detail = el('div', { class: 'rc-detail' });
  const reader = createReader({ area: () => tab.workArea ?? workAreaFor() });
  const back = lineBtn('목록으로', () => { state.open = false; host.dataset.open = 'false'; list.focus(); });
  back.classList.add('rc-back');
  const main = el('div', { class: 'rc-main' }, back, detail, reader.main);
  const host = el('section', { class: 'work-document records', 'aria-label': '기록', data: { open: 'false' } }, el('div', { class: 'rc-body' }, side, main));

  const virtual = virtualRows({ scroller: list, estimate: item => (item.day ? 28 : 44), keyOf: item => item.key, render: rowNode });
  function rowNode(item) {
    if (item.day) return el('div', { class: 'rc-day', role: 'presentation' }, item.day);
    const row = el('div', { class: 'rc-row', role: 'option', data: { key: item.key }, 'aria-selected': String(state.current?.key === item.key) });
    const mark = el('span', { class: 'rc-mark' });
    if (item.agent) mark.append(agentMark(item.agent)); else setPanelIcon(mark, item.kind === 'notice' ? 'bell' : 'history');
    const title = el('span', { class: 'rc-title', title: item.title }, item.title);
    if (item.state) title.dataset.state = item.state;
    row.append(mark, el('span', { class: 'rc-text' }, title, el('small', { title: item.folder }, state.kind === 'all' ? recordWhere(item) : [folderLabel(item.folder), item.note].filter(Boolean).join(' · '))), el('time', {}, hour(item.at)));
    row.onclick = () => show(item);
    row.ondblclick = () => primary(item);
    row.oncontextmenu = event => {
      if (item.kind !== 'task') return;
      event.preventDefault();
      showContextMenu(taskMenu(item.ref), event.clientX, event.clientY, item.title);
    };
    return row;
  }

  // 고정·보관·지우기처럼 목록이 바뀌는 항목은 누른 뒤 다시 읽는다.
  const taskMenu = ref => window.hermitTaskMeta.taskMenuItems(ref).map(item => (Array.isArray(item) && typeof item[1] === 'function' ? [item[0], async () => { await item[1](); if (view) rebuild({ keep: true }); }, ...item.slice(2)] : item));

  function apply({ keep = false } = {}) {
    const filter = { query: state.query, folder: state.folder, agent: state.agent, taskId: state.taskId, archived: state.archived, tag: state.tag };
    const counts = countKinds(state.rows, filter), here = reviewCwd() || null;
    kindPick.replaceChildren(...recordKinds.map(kind => new Option(kind.label + ' ' + counts[kind.id].toLocaleString(), kind.id)));
    kindPick.value = state.kind;
    kinds.replaceChildren(...recordKinds.map(kind => {
      const node = button('', () => { state.kind = kind.id; apply(); });
      node.dataset.kind = kind.id;
      node.setAttribute('aria-pressed', String(kind.id === state.kind));
      node.append(kind.label, el('i', {}, counts[kind.id].toLocaleString()));
      return node;
    }));
    const chip = (label, on, action, title = '') => { const node = button(label, () => { action(); apply(); }); node.className = 'rc-chip'; node.title = title; node.setAttribute('aria-pressed', String(on)); return node; };
    const agents = [...new Set(state.rows.map(row => row.agent).filter(agent => ['claude', 'codex', 'agy'].includes(agent)))].sort();
    chips.replaceChildren(...[
      state.taskId && chip((tasks.find(task => task.id === state.taskId)?.name ?? '이 작업') + '만', true, () => { state.taskId = null; }, '누르면 모든 작업을 봅니다'),
      !state.taskId && (here || state.folder) && chip((state.folder ? folderLabel(state.folder) + '만' : '이 프로젝트만'), !!state.folder, () => { state.folder = state.folder ? null : here; }, state.folder ?? here),
      ...(agents.length > 1 && state.kind !== 'notice' ? agents.map(agent => chip({ claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }[agent], state.agent === agent, () => { state.agent = state.agent === agent ? '' : agent; })) : [])
      , ...(state.kind === 'task' ? [state.rows.some(row => row.archived) && chip('보관한 작업', state.archived, () => { state.archived = !state.archived; }), ...[...new Set(state.rows.flatMap(row => row.tags ?? []))].sort().map(tag => chip('#' + tag, state.tag === tag, () => { state.tag = state.tag === tag ? '' : tag; }))] : [])
    ].filter(Boolean));
    state.shown = filterRecords(state.rows, { ...filter, kind: state.kind });
    count.textContent = state.shown.length ? '' : state.loading ? '기록을 읽는 중…' : state.query || state.folder || state.agent || state.taskId ? '맞는 기록이 없습니다. 거르기를 풀어 보세요.' : emptyText[state.kind];
    if (!keep) list.scrollTop = 0;
    virtual.set(withDays(state.shown));
  }
  const emptyText = { all: '아직 기록이 없습니다. 에이전트에게 일을 시키면 여기에 쌓입니다.', task: '닫은 작업이 없습니다.', request: '에이전트에게 보낸 요청이 여기에 쌓입니다.', talk: 'Claude Code나 Codex와 나눈 대화가 여기에 나타납니다.', change: '별도 worktree에서 끝낸 요청의 변경과 되돌리기 지점이 여기에 쌓입니다.', notice: '앱을 켠 뒤 온 알림이 없습니다.' };

  function rebuild(options) {
    state.rows = buildRecords({ tasks, closedTasks: tasks.filter(task => closedTasks.has(task.id)), runs: state.runs, conversations: state.conversations, chats: state.chats, checkpoints: id => window.hermitAgentTurns?.getTurnCheckpoints?.(id) ?? [], notices: window.hermitNotices.list(), meta: id => window.hermitTaskMeta?.get(id), agentName: agent => window.hermitTerminalModel.agentLabel(agent) });
    apply(options);
  }
  async function load() {
    if (state.loading) return;
    state.loading = true; refresh.disabled = true;
    rebuild({ keep: state.rows.length > 0 });
    // 대화 기록이 많으면 오래 걸린다. 먼저 온 자료부터 보인다.
    const put = (name, work) => Promise.resolve().then(work).then(value => { state[name] = value ?? []; if (view) rebuild({ keep: true }); }, window.report);
    await Promise.all([put('runs', () => api.runsList()), put('chats', () => api.conversationList?.()), put('conversations', () => api.transcriptList())]);
    state.loading = false; refresh.disabled = false;
    if (view) apply({ keep: true });
  }

  // ── 오른쪽 ──
  const livePane = run => { const pane = run?.paneId && liveRuns.has(run.id) ? panes.get(run.paneId) : null; return pane && !pane.exited ? pane : null; };
  function primary(item) {
    if (item.kind === 'task') return chooseTask(item.ref);
    if (item.kind === 'request' && livePane(item.ref)) return selectTab(livePane(item.ref).tab, true);
    if (item.chat) return window.hermitAgentChat.open({ conversationId: item.ref.id, provider: item.ref.provider, cwd: item.ref.cwd, name: item.ref.title, tui: item.ref.tui });
    if (item.kind === 'notice' && item.ref.target) return window.hermitNotices.openTarget(item.ref.target);
    return undefined;
  }
  function show(item) {
    state.current = item; state.open = true; host.dataset.open = 'true';
    for (const row of list.querySelectorAll('.rc-row')) row.setAttribute('aria-selected', String(row.dataset.key === item.key));
    const talk = item.kind === 'talk' && !item.chat;
    detail.hidden = talk; reader.main.hidden = !talk;
    if (talk) return reader.openConversation(item.ref);
    detail.replaceChildren(...detailNodes(item));
    detail.scrollTop = 0;
    if (item.kind === 'notice' && !item.ref.read) { item.ref.read = true; item.note = ''; }
    return undefined;
  }
  const part = (title, ...nodes) => el('section', { class: 'rc-part' }, el('h3', {}, title), ...nodes);
  const task = item => tasks.find(entry => entry.id === item.taskId) ?? null;
  function detailNodes(item) {
    const acts = [], body = [], ref = item.ref;
    if (item.kind === 'task') {
      acts.push(lineBtn('다시 열기', () => chooseTask(ref), true), lineBtn('이어받기…', () => openHandoff(ref)));
      const more = iconBtn('more', '더 보기', () => { const rect = more.getBoundingClientRect(); showContextMenu(taskMenu(ref), rect.right - 200, rect.bottom + 2, ref.name); });
      acts.push(more);
      if (ref.prompt) body.push(part('첫 요청', el('p', { class: 'rc-say' }, ref.prompt)));
      if (ref.worktree?.branch) body.push(part('브랜치', el('p', {}, ref.worktree.branch)));
      const related = state.rows.filter(row => row.taskId === ref.id && ['request', 'change'].includes(row.kind)).slice(0, 12);
      if (related.length) body.push(part('이 작업에서 한 일', ...related.map(row => { const node = button(row.title, () => show(row)); node.className = 'rc-link'; node.append(el('time', {}, clock(row.at))); return node; })));
    } else if (item.kind === 'request') {
      const pane = livePane(ref);
      if (pane) acts.push(lineBtn('터미널로 가기', () => primary(item), true));
      else if (task(item)) acts.push(lineBtn('작업 열기', () => chooseTask(task(item)), true));
      if (item.talk) acts.push(lineBtn('대화 전체 보기', () => show({ key: 'talk:' + item.talk.provider + item.talk.id, kind: 'talk', ref: item.talk })));
      if (ref.prompt?.text) body.push(part('요청', el('p', { class: 'rc-say' }, ref.prompt.text)));
      else body.push(el('p', { class: 'rc-muted' }, '이 요청의 글은 기록에 없습니다. 터미널이나 대화에서 볼 수 있습니다.'));
      if (ref.reply?.text) body.push(part('마지막 답', el('p', { class: 'rc-say' }, ref.reply.text)));
      if (ref.files?.length) body.push(part(`바뀐 파일 ${ref.files.length}개`, el('ul', { class: 'rc-files' }, ref.files.map(file => el('li', {}, typeof file === 'string' ? file : file.path ?? file.name ?? '')))));
      if (ref.turns?.length) body.push(part('오간 횟수', el('p', {}, `요청 ${ref.turnCount ?? ref.turns.length}번, 시작 ${clock(ref.startedAt)}` + (ref.endedAt ? `, 끝 ${clock(ref.endedAt)}` : ''))));
    } else if (item.chat) {
      acts.push(lineBtn('채팅 열기', () => primary(item), true), lineBtn('삭제…', async () => {
        if (!await window.confirmAction({ title: '이 채팅을 지울까요?', target: item.title, note: '지운 채팅은 되살릴 수 없습니다.', confirmLabel: '지우기', danger: true })) return;
        await api.conversationDelete(ref.id); detail.replaceChildren(hint()); state.current = null; await load();
      }));
    } else if (item.checkpoint) {
      acts.push(lineBtn('이 턴 전으로 되돌리기…', () => window.hermitAgentTurns.revertTurn(task(item), ref).catch(window.report), true));
      body.push(el('p', { class: 'rc-muted' }, '누르면 바뀔 파일을 먼저 보여 주고, 되돌리기 전 상태를 백업합니다.'));
    } else if (item.kind === 'change') {
      const owner = task(item);
      for (const profile of item.last ? loadToolSettings(runProfilesKey)[terminalFolderKey(owner?.worktree?.root ?? '')] ?? [] : []) {
        const run = lineBtn(profile.name + ' 검증', async () => {
          run.disabled = true;
          try { const result = await api.verifyProfile(owner.cwd, profile.command, ref.tree, { needs: profile.needs }); ref.verification = [profile.name, result.result, window.hermitCheck.CHECK_REASONS[result.reason]].filter(Boolean).join(' · '); persist(); rebuild({ keep: true }); show({ ...item }); }
          catch (error) { window.report(error); } finally { run.disabled = false; }
        });
        acts.push(run);
      }
      body.push(part('검증', el('p', {}, ref.verification || '연결된 검증 없음')));
      if (ref.files?.length) body.push(part(`바뀐 파일 ${ref.files.length}개`, el('ul', { class: 'rc-files' }, ref.files.map(file => el('li', {}, file)))));
      if (ref.diff) body.push(part('변경 내용', el('pre', { class: 'rc-diff' }, ref.diff.split('\n').slice(0, 2000).map(line => el('span', { data: { sign: /^\+(?!\+\+)/.test(line) ? 'add' : /^-(?!--)/.test(line) ? 'del' : '' } }, line + '\n')))));
    } else if (item.kind === 'notice') {
      const run = action => () => Promise.resolve().then(action.run).catch(window.report);
      const list2 = [ref.action, ...(ref.actions ?? []).filter(action => action.run !== ref.action?.run)].filter(Boolean);
      if (ref.target && !list2.some(action => action.id === 'open' || ['이동', '작업 열기'].includes(action.label))) acts.push(lineBtn('이동', () => primary(item), true));
      for (const action of list2) acts.push(lineBtn(action.label, run(action)));
      if (!ref.resolved) acts.push(lineBtn('해결', () => { ref.resolved = true; rebuild({ keep: true }); show(state.rows.find(row => row.key === item.key) ?? item); }));
    }
    return [el('div', { class: 'rc-head' }, el('h2', {}, item.title), el('p', {}, [recordWhere(item), clock(item.at), ref.resolved ? '해결됨' : ''].filter(Boolean).join(' · ')), acts.length ? el('div', { class: 'rc-acts' }, ...acts) : null), ...body];
  }
  const hint = () => el('p', { class: 'rc-muted' }, '왼쪽에서 기록을 고르면 여기에 자세히 보입니다.');

  let typing = 0;
  search.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { state.query = search.value; apply(); }, 120); };
  list.onkeydown = search.onkeydown = event => {
    if (event.isComposing || !state.shown.length) return;
    const at = state.shown.findIndex(row => row.key === state.current?.key);
    if (event.key === 'Enter' && at >= 0) { event.preventDefault(); primary(state.shown[at]); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(state.shown.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
    if (next === at) return;
    virtual.reveal(withDays(state.shown).indexOf(state.shown[next]));
    show(state.shown[next]);
  };
  const tab = { name: '기록', icon: 'history', host, records: true, focusEditor: () => search.focus(),
    onShow: () => { virtual.draw(); reader.onShow(); },
    onClose: () => { clearTimeout(typing); virtual.dispose(); reader.dispose(); view = null; } };
  detail.append(hint());
  reader.main.hidden = true;
  attachWorkAreaTab(tab, area, true);
  return { tab, state, load, apply, show, search, reader };
}

function open({ kind, query, folder, provider, taskId = null, area = workAreaFor() } = {}) {
  view ??= createView(area);
  const { state } = view;
  Object.assign(state, { kind: kind ? normalizeRecordKind(kind) : state.kind, taskId, folder: folder ?? (taskId ? null : state.folder), agent: provider ?? state.agent });
  if (query != null) { state.query = query; view.search.value = query; }
  activateWorkAreaTab(view.tab);
  view.load();
  return view;
}
window.hermitRecords = { open, get view() { return view && panelTree.contains(view.tab.host) ? view : null; } };

// 옛 입구를 새 화면에서만 알맞은 거르기로 돌린다(이전 화면은 지금대로).
const route = (holder, name, options) => {
  const before = holder?.[name];
  if (!before) return;
  holder[name] = (...args) => (window.hermitUi?.isNext() ? open(options(...args)) : before.apply(holder, args));
};
window.addEventListener('load', () => {
  route(window, 'showRecentNotices', () => ({ kind: 'notice' }));
  route(window, 'showRequestHistory', target => ({ kind: 'change', taskId: target?.id ?? null }));
  route(window.hermitTranscripts, 'open', ({ folder, provider } = {}) => ({ kind: 'talk', folder, provider }));
  route(window.hermitAgentChat, 'showRecentDialog', () => ({ kind: 'talk' }));
  route(window.hermitAgentTurns, 'showTurnHistory', target => ({ kind: 'change', taskId: (target ?? window.actionTask?.())?.id ?? null }));
});
document.addEventListener('hermit-ui-change', () => { if (view && !window.hermitUi.isNext()) { const { tab } = view; tab.onClose(); window.removeWorkAreaTab(tab); } });
