// T26 원격 실행 화면(설계 6단계 §5.2~§5.4, H6).
//  - 설정 › 작업공간 › 원격 실행기: 전체 스위치(control.remote), 등록(SSH 별칭·원격 작업 폴더·허용 동작·만료), 연결 확인, 실행기 설치, 갱신, 최근 원격 실행
//  - 새 탭 메뉴 '원격 실행…' → 시작 대화상자(위치: 원격 별칭) → 범위 확인 → 원격 실행 탭(출력·끊김·재연결·취소·결과 패치 회수·로컬 적용)
// 원격 경로는 '별칭:/경로'로만 보이고, 원격 출력 속 경로는 로컬에서 열지 않는다(글자로만 보임·복사만).
const api = window.workbench;
const OPS = { start: '시작', cancel: '취소', events: '출력 구독' };
const AGENTS = { shell: '셸 명령(프롬프트가 곧 원격 명령)', claude: 'Claude Code(원격 CLI, 유료일 수 있음)', codex: 'Codex(원격 CLI, 유료일 수 있음)' };

function node(tag, className = '', text = '') {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text) n.textContent = text;
  return n;
}
function button(text, className = 'ghost') { const b = node('button', className, text); b.type = 'button'; return b; }
const day = ms => new Date(ms).toISOString().slice(0, 10);
const label = (alias, p) => `${alias}:${p}`;

function injectStyles() {
  if (document.getElementById('hermit-remote-ui-style')) return;
  const style = document.createElement('style');
  style.id = 'hermit-remote-ui-style';
  style.textContent = `
.remote-row { display: grid; gap: 2px; padding: 6px 0; border-bottom: 1px solid var(--border); font-size: var(--text-xs); }
.remote-row-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.remote-row-head strong { flex: 1; min-width: 8em; }
.remote-chip { font-size: var(--text-2xs); color: var(--muted-foreground); }
.remote-problem { font-size: var(--text-2xs); color: var(--destructive); }
.remote-form { display: grid; gap: 6px; margin-top: 8px; font-size: var(--text-xs); }
.remote-form > label { display: grid; grid-template-columns: 9em 1fr; gap: 8px; align-items: center; }
.remote-form > label > input[type=checkbox] { justify-self: start; }
.remote-form input[type=text], .remote-form input[type=number], .remote-form select, .remote-form textarea { width: 100%; box-sizing: border-box; }
.remote-ops { display: flex; gap: 10px; flex-wrap: wrap; }
.remote-ops label { display: inline-flex; gap: 4px; align-items: center; }
.remote-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.remote-dialog { width: min(640px, 92vw); border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--card); color: var(--foreground); padding: 14px 16px; }
.remote-dialog::backdrop { background: rgb(0 0 0 / .4); }
.remote-dialog pre, .remote-run pre.remote-scope { font-family: var(--mono); font-size: var(--text-2xs); white-space: pre-wrap; word-break: break-all; background: var(--muted); padding: 8px; border-radius: var(--radius-sm); max-height: 220px; overflow: auto; }
.remote-run { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.remote-run-head { display: flex; gap: 8px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--border); font-size: var(--text-xs); flex-wrap: wrap; }
.remote-run-head strong { margin-right: auto; }
.remote-run-state { font-size: var(--text-2xs); padding: 1px 6px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); }
.remote-run-state[data-state=disconnected], .remote-run-state[data-state=failed], .remote-run-state[data-state=lost] { color: var(--destructive); }
.remote-output { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 10px 12px; font-family: var(--mono); font-size: var(--text-xs); white-space: pre-wrap; word-break: break-all; user-select: text; }
.remote-output .remote-gap { color: var(--muted-foreground); }
.remote-result { border-top: 1px solid var(--border); padding: 8px 12px; font-size: var(--text-xs); max-height: 40%; overflow: auto; }
`;
  document.head.append(style);
}

// ── 설정 카드 ───────────────────────────────────────────────
export function buildRemoteCard(card) {
  injectStyles();
  const status = node('p', 'settings-hub-muted', '확인 중…');
  const allow = node('input');
  allow.type = 'checkbox';
  allow.setAttribute('aria-label', '원격 실행 허용');
  allow.onchange = async () => { await window.hermitStatusControl?.setItem?.('remote', allow.checked); await refresh(); };
  const allowRow = node('label', 'remote-actions');
  allowRow.append(allow, document.createTextNode(' 원격 실행 허용 (기본 꺼짐 · HERMIT_REMOTE=0이면 늘 꺼짐)'));
  const list = node('div');
  const runsBox = node('div');
  const form = buildHostForm(() => refresh());
  const body = node('div');
  body.append(status, allowRow, list, form, node('strong', 'remote-chip', '최근 원격 실행'), runsBox);
  const box = card('원격 실행기 (SSH)', body);
  box.id = 'settings-remote';
  box.dataset.searchKeywords = '원격 실행 ssh remote 실행기 wsl 서버 별칭';
  async function refresh() {
    let state;
    try { state = await api.remoteState(); } catch (error) { status.textContent = '조회 실패: ' + error.message; return; }
    window.hermitRemoteState = state;
    allow.checked = state.allowed;
    status.textContent = state.transport === 'local'
      ? '시험용 로컬 전송(ssh 대신 이 PC의 node로 실행기를 띄움)입니다.'
      : 'ssh(BatchMode·호스트 키 확인·ServerAlive)로 원격 실행기를 부릅니다. 원격에 Node 18+가 필요합니다. 별칭 후보는 ~/.ssh/config의 Host 이름만 읽습니다.';
    form.setAliases(state.aliases);
    list.replaceChildren(...(state.hosts.length ? state.hosts.map(h => hostRow(h, state, refresh)) : [node('p', 'settings-hub-empty', '등록한 원격 실행기가 없습니다.')]));
    const runs = Object.entries(state.runs).sort((a, b) => (b[1].startedAt ?? 0) - (a[1].startedAt ?? 0)).slice(0, 10);
    runsBox.replaceChildren(...(runs.length ? runs.map(([id, r]) => {
      const row = node('div', 'remote-row');
      const head = node('div', 'remote-row-head');
      const open = button('열기');
      open.onclick = () => openRemoteRunTab({ alias: r.alias, id, workspace: r.workspace, prompt: r.prompt });
      head.append(node('strong', '', `${id} · ${r.alias}`), node('span', 'remote-chip', `${r.state ?? '?'} · ${r.startedAt ? new Date(r.startedAt).toLocaleString() : ''}`), open);
      row.append(head, node('span', 'remote-chip', `${label(r.alias, r.workspace)} · ${r.agent} · ${r.prompt ?? ''}`));
      return row;
    }) : [node('p', 'settings-hub-empty', '기록 없음')]));
    document.dispatchEvent(new CustomEvent('hermit-remote-changed'));
  }
  refresh();
  box.refresh = refresh;
  return box;
}

function hostRow(h, state, refresh) {
  const row = node('div', 'remote-row');
  row.dataset.alias = h.alias;
  const head = node('div', 'remote-row-head');
  const left = Math.ceil((h.expiresAt - state.now) / 86400000);
  const check = button('연결 확인'), install = button('실행기 설치'), renew = button('갱신(30일)'), remove = button('삭제');
  head.append(node('strong', '', h.alias), check, install, renew, remove);
  const result = node('div');
  row.append(head,
    node('span', 'remote-chip', `작업 폴더 ${label(h.alias, h.workspace)} · 허용 ${h.operations.map(o => OPS[o]).join('·') || '없음'}`),
    node('span', left > 0 ? 'remote-chip' : 'remote-problem', left > 0 ? `만료 ${day(h.expiresAt)} (${left}일 남음)` : `만료됨(${day(h.expiresAt)}) · 조회·구독만 됩니다`),
    result);
  check.onclick = async () => {
    check.disabled = true; result.replaceChildren(node('div', 'remote-chip', '확인 중…'));
    try {
      const r = await api.remoteCheck(h.alias);
      window.hermitRemoteCheckLast = r;
      const lines = [];
      if (r.node) lines.push(node('div', 'remote-chip', `Node ${r.node} · 실행기 ${r.runner?.version ?? '-'} ${r.runner?.match ? '(해시 일치)' : ''}`));
      if (r.workspaceInfo?.git) lines.push(node('div', 'remote-chip', `HEAD ${String(r.workspaceInfo.head).slice(0, 10)} · ${r.workspaceInfo.branch} · ${r.workspaceInfo.dirty ? '커밋 안 한 변경 있음' : '깨끗함'}`));
      for (const p of r.problems) lines.push(node('div', 'remote-problem', p));
      if (!r.problems.length) lines.push(node('div', 'remote-chip', '문제 없음'));
      result.replaceChildren(...lines);
    } catch (error) { result.replaceChildren(node('div', 'remote-problem', error.message)); }
    finally { check.disabled = false; }
  };
  install.onclick = async () => {
    if (install.dataset.armed !== '1') { install.dataset.armed = '1'; install.textContent = `원격에 실행기 파일 1개 올리기(~/.hermit-remote)`; setTimeout(() => { install.dataset.armed = ''; install.textContent = '실행기 설치'; }, 5000); return; }
    install.dataset.armed = ''; install.disabled = true; install.textContent = '올리는 중…';
    try { const r = await api.remoteInstall(h.alias); result.replaceChildren(node('span', 'remote-chip', `설치함: 실행기 ${r.version} · sha256 ${r.sha256.slice(0, 12)}… 확인 · Node ${r.node}`)); }
    catch (error) { result.replaceChildren(node('span', 'remote-problem', error.message)); }
    finally { install.disabled = false; install.textContent = '실행기 설치'; }
  };
  renew.onclick = async () => { await api.remoteHostRenew(h.alias, 30); await refresh(); };
  remove.onclick = async () => {
    if (remove.dataset.armed !== '1') { remove.dataset.armed = '1'; remove.textContent = '삭제 확인'; setTimeout(() => { remove.dataset.armed = ''; remove.textContent = '삭제'; }, 4000); return; }
    await api.remoteHostRemove(h.alias); await refresh();
  };
  return row;
}

function buildHostForm(onSaved) {
  const details = node('details');
  details.append(node('summary', '', '원격 실행기 추가·바꾸기(같은 별칭이면 바꿈)'));
  const form = node('div', 'remote-form');
  const field = (text, input) => { const l = node('label'); l.append(node('span', '', text), input); form.append(l); return input; };
  const alias = node('input'); alias.type = 'text'; alias.name = 'remote-alias'; alias.placeholder = '~/.ssh/config의 Host 이름'; alias.setAttribute('list', 'remote-alias-list');
  const datalist = node('datalist'); datalist.id = 'remote-alias-list';
  field('SSH 별칭', alias); form.append(datalist);
  const workspace = node('input'); workspace.type = 'text'; workspace.name = 'remote-workspace'; workspace.placeholder = '/home/me/project 또는 ~/project';
  field('원격 작업 폴더', workspace);
  const ops = node('div', 'remote-ops');
  const opBoxes = {};
  for (const [k, v] of Object.entries(OPS)) { const l = node('label'); const c = node('input'); c.type = 'checkbox'; c.checked = true; c.name = 'remote-op-' + k; opBoxes[k] = c; l.append(c, document.createTextNode(' ' + v)); ops.append(l); }
  field('허용 동작', ops);
  const days = node('input'); days.type = 'number'; days.name = 'remote-days'; days.min = '1'; days.max = '365'; days.value = '30';
  field('만료(일)', days);
  const save = button('저장', 'primary');
  const message = node('span', 'remote-chip', '');
  const actions = node('div', 'remote-actions'); actions.append(save, message); form.append(actions);
  save.onclick = async () => {
    const res = await api.remoteHostSave({ alias: alias.value.trim(), workspace: workspace.value.trim(), operations: Object.keys(opBoxes).filter(k => opBoxes[k].checked), days: Number(days.value) });
    window.hermitRemoteSaveLast = res;
    if (res?.error) { message.textContent = res.error; return; }
    message.textContent = `저장함: ${res.host.alias} · 만료 ${day(res.host.expiresAt)}`;
    await onSaved();
  };
  details.append(form);
  details.setAliases = names => { datalist.replaceChildren(...names.map(n => { const o = node('option'); o.value = n; return o; })); };
  return details;
}

// ── 시작 대화상자: 위치(원격 별칭) → 범위 확인 → 시작 ─────────────
export async function openRemoteStartDialog({ cwd } = {}) {
  injectStyles();
  const state = await api.remoteState();
  const usable = state.hosts.filter(h => h.expiresAt > state.now && h.operations.includes('start'));
  const localCwd = cwd || (typeof currentPane === 'function' ? currentPane()?.promptDirectory || currentPane()?.cwd : '') || '';
  const dialog = node('dialog', 'remote-dialog');
  dialog.append(node('strong', '', '원격 실행'));
  if (!state.allowed) dialog.append(node('p', 'remote-problem', '원격 실행이 꺼져 있습니다. 설정 › 작업공간 › 원격 실행기에서 켜세요.'));
  if (!usable.length) dialog.append(node('p', 'remote-problem', '시작할 수 있는(등록됐고 만료되지 않고 시작이 허용된) 원격 실행기가 없습니다.'));
  const form = node('div', 'remote-form');
  const field = (text, input) => { const l = node('label'); l.append(node('span', '', text), input); form.append(l); return input; };
  const where = node('select'); where.name = 'remote-where';
  for (const h of usable) { const o = node('option', '', `원격 · ${label(h.alias, h.workspace)}`); o.value = h.alias; where.append(o); }
  field('위치', where);
  field('기준(로컬 폴더)', node('span', 'remote-chip', localCwd || '현재 터미널 폴더 없음'));
  const agent = node('select'); agent.name = 'remote-agent';
  for (const [k, v] of Object.entries(AGENTS)) { const o = node('option', '', v); o.value = k; agent.append(o); }
  if (state.transport === 'local') { const o = node('option', '', '시험용 가짜 에이전트'); o.value = 'fake'; agent.append(o); }
  field('실행', agent);
  const prompt = node('textarea'); prompt.name = 'remote-prompt'; prompt.rows = 3; prompt.placeholder = '셸이면 원격에서 실행할 명령, 에이전트면 프롬프트';
  field('프롬프트', prompt);
  const files = node('textarea'); files.name = 'remote-files'; files.rows = 2; files.placeholder = '참고 파일(원격 체크아웃 기준 상대 경로, 한 줄에 하나) — 파일 내용은 보내지 않음';
  field('참고 파일', files);
  const isolate = node('input'); isolate.type = 'checkbox'; isolate.checked = true; isolate.name = 'remote-isolate';
  field('작업트리 격리', isolate);
  const local = node('input'); local.type = 'checkbox'; local.name = 'remote-local-changes';
  field('로컬 변경 보내기', local);
  const review = node('div');
  const actions = node('div', 'remote-actions');
  const cancel = button('닫기'), next = button('범위 확인', 'primary'), go = button('원격에서 시작', 'primary');
  go.hidden = true;
  actions.append(cancel, next, go);
  dialog.append(form, review, actions);
  document.body.append(dialog);
  dialog.showModal();
  let prepared = null;
  const close = () => { dialog.close(); dialog.remove(); };
  cancel.onclick = close;
  dialog.addEventListener('cancel', close);
  for (const input of [where, agent, prompt, files, isolate, local]) input.addEventListener('input', () => { prepared = null; go.hidden = true; next.hidden = false; });
  next.onclick = async () => {
    next.disabled = true; review.replaceChildren(node('span', 'remote-chip', '로컬 HEAD와 원격 체크아웃을 맞춰 보는 중…'));
    try {
      const res = await api.remotePrepare({ alias: where.value, cwd: localCwd, agent: agent.value, prompt: prompt.value,
        files: files.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean), isolate: isolate.checked, includeLocalChanges: local.checked });
      window.hermitRemotePrepareLast = res;
      if (res.problems.length) { review.replaceChildren(...res.problems.map(p => node('p', 'remote-problem', p)), node('p', 'remote-chip', '문제를 고친 뒤 다시 확인하세요. Hermit은 자동으로 push·checkout하지 않습니다.')); return; }
      prepared = res.scope;
      const shown = { ...res.scope };
      review.replaceChildren(node('p', 'remote-chip', '아래 범위 그대로 원격에 보냅니다(바꾸면 다시 확인). 보낸 요청은 바깥 전송 기록(내용 없이)과 issued.jsonl에 남습니다.'),
        node('pre', '', JSON.stringify(shown, null, 1)),
        ...(res.scope.localChanges.length ? [node('p', 'remote-problem', `로컬 변경 ${res.scope.localChanges.length}개 파일(${res.display.patchBytes}바이트)의 내용을 보냅니다: ${res.scope.localChanges.join(', ')}`)] : []));
      next.hidden = true; go.hidden = false; go.focus();
    } catch (error) { review.replaceChildren(node('p', 'remote-problem', error.message)); }
    finally { next.disabled = false; }
  };
  go.onclick = async () => {
    if (!prepared) return;
    go.disabled = true;
    try {
      const result = await api.remoteStart(prepared);
      window.hermitRemoteStartLast = result;
      close();
      openRemoteRunTab({ alias: prepared.alias, id: prepared.id, workspace: prepared.workspace, prompt: prepared.prompt, localCwd });
    } catch (error) { review.append(node('p', 'remote-problem', error.message)); go.disabled = false; }
  };
  return dialog;
}

// ── 원격 실행 탭 ─────────────────────────────────────────────
const runTabs = new Map();
let listening = false;
function listen() {
  if (listening || !api.onRemoteEvent) return;
  listening = true;
  api.onRemoteEvent(event => runTabs.get(event.id)?.onEvent(event));
}

export function openRemoteRunTab({ alias, id, workspace = '', prompt = '', localCwd = '' }) {
  injectStyles();
  listen();
  if (runTabs.has(id)) { const t = runTabs.get(id); if (t.tab.workArea) activateWorkAreaTab?.(t.tab); return t; }
  const host = node('section', 'work-document remote-run');
  host.dataset.remoteRun = id;
  const head = node('div', 'remote-run-head');
  const stateChip = node('span', 'remote-run-state', '연결 중');
  const cancelBtn = button('취소'), resultBtn = button('결과 가져오기'), reattach = button('다시 붙기');
  head.append(node('strong', '', `원격 · ${label(alias, workspace)}`), node('span', 'remote-chip', id), stateChip, reattach, cancelBtn, resultBtn);
  const output = node('pre', 'remote-output');
  output.setAttribute('aria-label', '원격 출력');
  const note = node('div', 'remote-chip', `프롬프트: ${prompt.slice(0, 200)} · 원격 출력 속 경로는 로컬에서 열지 않습니다(글자로만 보임).`);
  note.style.padding = '4px 12px';
  const result = node('div', 'remote-result');
  result.hidden = true;
  host.append(head, note, output, result);
  let seen = 0, finalState = null;
  const setState = (state, text) => { stateChip.dataset.state = state; stateChip.textContent = text ?? state; };
  const append = (text, cls) => {
    const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 40;
    if (cls) { const s = node('span', cls, text); output.append(s); } else output.append(document.createTextNode(text));
    if (follow) output.scrollTop = output.scrollHeight;
  };
  const controller = {
    id, alias,
    onEvent(event) {
      if (event.type === 'output') { seen = Math.max(seen, event.seq); append(event.data); }
      else if (event.type === 'gap') append(`\n— 순번 ${event.from}~${event.to} 누락(원격 출력 상한 또는 기록 손실) —\n`, 'remote-gap');
      else if (event.type === 'truncated') append(`\n— 원격 출력 상한(${Math.round(event.limit / 1048576)}MB) 넘음, 이후 출력은 원격에도 남지 않음 —\n`, 'remote-gap');
      else if (event.type === 'exit') append(`\n[끝: ${event.state}${event.code != null ? ' · 코드 ' + event.code : ''}]\n`, 'remote-gap');
      else if (event.type === 'end') { finalState = event.state; setState(event.state, { exited: '끝남', failed: '실패', cancelled: '취소됨', lost: '결과 미확인' }[event.state] ?? event.state); cancelBtn.disabled = true; }
      else if (event.type === 'status') {
        if (event.state === 'connected') setState('connected', '실행 중 · 연결됨');
        else if (event.state === 'disconnected') setState('disconnected', `연결 끊김 · 원격 실행은 계속될 수 있음 · ${Math.round(event.retryInMs / 1000)}초 뒤 같은 ID로 다시 붙음`);
        else if (event.state === 'error') setState('failed', '구독 실패: ' + event.message);
      }
      controller.lastSeq = seen;
    },
    lastSeq: 0,
    tab: null
  };
  cancelBtn.onclick = async () => {
    cancelBtn.disabled = true;
    try { const r = await api.remoteCancel(alias, id); setState(r.state, r.state === 'cancelled' ? '취소됨' : r.state); }
    catch (error) { toast?.(error.message, { kind: 'warn' }); cancelBtn.disabled = false; }
  };
  reattach.onclick = async () => { try { await api.remoteUnfollow(id); await api.remoteFollow(alias, id); } catch (error) { toast?.(error.message, { kind: 'warn' }); } };
  resultBtn.onclick = async () => {
    result.hidden = false;
    result.replaceChildren(node('span', 'remote-chip', '원격 작업트리 변경을 가져오는 중…'));
    try {
      const d = await api.remoteDiff(alias, id);
      window.hermitRemoteDiffLast = d;
      const apply = button('로컬에 적용', 'primary');
      const cwd = localCwd || (typeof currentPane === 'function' ? currentPane()?.cwd : '');
      const msg = node('span', 'remote-chip', d.files.length ? `적용할 곳: ${cwd || '(로컬 폴더 없음)'}` : '변경 없음');
      apply.hidden = !d.files.length || !cwd;
      apply.onclick = async () => {
        apply.disabled = true;
        try { await api.remoteApply(cwd, d.patch, true); await api.remoteApply(cwd, d.patch, false); msg.textContent = '로컬에 적용함(git apply). 변경 패널에서 검토하세요.'; window.hermitRemoteApplied = true; }
        catch (error) { msg.textContent = '적용 실패: ' + error.message; apply.disabled = false; }
      };
      const pre = node('pre', 'remote-scope', d.patch.slice(0, 20000) + (d.patch.length > 20000 ? '\n…(일부만 보임)' : ''));
      result.replaceChildren(node('strong', '', `결과 패치 · 기준 ${d.baseSha.slice(0, 10)} · ${d.files.length}개 파일`), node('div', 'remote-chip', d.files.join(' · ')), pre, node('div', 'remote-actions'));
      result.lastChild.append(apply, msg);
    } catch (error) { result.replaceChildren(node('span', 'remote-problem', error.message)); }
  };
  const tab = {
    id: 'remote-' + id, name: `원격 · ${alias}`, icon: 'terminal', host, isRemoteRun: true, remoteId: id,
    onClose: () => { runTabs.delete(id); api.remoteUnfollow(id).catch(() => {}); }
  };
  controller.tab = tab;
  runTabs.set(id, controller);
  attachWorkAreaTab(tab, typeof workAreaFor === 'function' ? workAreaFor() : undefined, true);
  api.remoteFollow(alias, id).catch(error => setState('failed', error.message));
  window.hermitRemoteRuns = runTabs;
  return controller;
}

// 새 탭 메뉴(에이전트 묶음 뒤): 원격 실행기가 등록돼 있으면 '원격 실행…' 항목.
function mountMenu() {
  const menu = document.getElementById('new-tab-menu');
  const anchor = document.getElementById('provider-chat-menu') ?? document.getElementById('agent-launch-menu');
  if (!menu || !anchor || document.getElementById('remote-run-menu')) return;
  const group = node('div', 'tab-menu-group');
  group.id = 'remote-run-menu';
  group.setAttribute('aria-label', '원격 실행');
  const open = button('', '');
  open.dataset.search = 'remote ssh 원격 실행 서버 wsl';
  const mark = node('span'); mark.dataset.icon = 'terminal'; mark.setAttribute('aria-hidden', 'true');
  open.append(mark, node('span', '', '원격 실행… (SSH)'));
  open.onclick = () => { try { menu.hidePopover(); } catch {} openRemoteStartDialog().catch(error => window.report?.(error)); };
  group.append(open);
  anchor.after(group);
  const sync = () => api.remoteState?.().then(s => { group.hidden = !s.hosts.length; }).catch(() => {});
  document.addEventListener('hermit-remote-changed', sync);
  menu.addEventListener('toggle', event => { if (event.newState === 'open') sync(); });
  sync();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountMenu, { once: true }); else setTimeout(mountMenu, 0);
window.hermitRemoteUi = { openRemoteStartDialog, openRemoteRunTab };
