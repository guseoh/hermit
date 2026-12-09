// 오케스트레이션 탭(설계 §7.2 '하나의 화면'): 작업 영역의 탭 하나에 파이프라인 실행 목록·새 파이프라인 구성·프리셋 편집과
// 이어받기·대기열·교차 검토·턴 기록 진입점을 모은다. 실행 상태와 동작은 renderer/agents/orchestrator.mjs(hermitOrchestrator)가 맡는다.
/* global projectKey, loadToolSettings, terminalFolderKey, workAreaFor, attachWorkAreaTab, activateWorkAreaTab, panelTree,
   button, toast, report, openHandoff, actionTask, reviewCwd, showContextMenu */
import { loadPolicy } from '../core/agent-policy.mjs';
const kindLabels = { agent: '에이전트', verify: '검증(실행 프로필)', parallel: '병렬(두 worktree)' };
let tab = null;
let renderFrame = 0;

const orchestrator = () => window.hermitOrchestrator;
const agentIds = () => window.hermitAgents?.ids ?? ['claude', 'codex', 'agy'];
const agentLabel = id => window.hermitAgents?.short(id) || id;

function el(tag, className, textValue) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textValue !== undefined) node.textContent = textValue;
  return node;
}
function field(labelText, control, hint) {
  const wrap = el('label', 'orch-field');
  wrap.append(el('span', 'orch-field-label', labelText), control);
  if (hint) wrap.append(el('small', 'orch-hint', hint));
  return wrap;
}
function select(options, value) {
  const node = document.createElement('select');
  for (const [id, text] of options) node.append(new Option(text, id));
  if (value !== undefined) node.value = value;
  return node;
}

const tabOpen = () => !!tab?.workArea && panelTree.contains(tab.host);
const profilesFor = cwd => {
  try { return (loadToolSettings('workbench-run-profiles-v1')[terminalFolderKey(cwd)] ?? []).filter(p => p?.command); }
  catch { return []; }
};

// ── 구성(새 파이프라인) ─────────────────────────────────────
const draft = { cwd: '', goal: '', presetId: '', steps: [], autoAdvance: false, allowFallback: true, maxRetries: 1, open: false };

function loadPreset(id) {
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const preset = presets.find(p => p.id === id) ?? presets[0];
  draft.presetId = preset.id;
  draft.steps = preset.steps.map(step => structuredClone(step));
}

function stepEditor(step, index, rerender) {
  const row = el('li', 'orch-step');
  row.dataset.kind = step.kind;
  const head = el('div', 'orch-step-head');
  head.append(el('span', 'orch-step-index', String(index + 1)));
  const title = document.createElement('input');
  title.value = step.title;
  title.setAttribute('aria-label', (index + 1) + '단계 이름');
  title.oninput = () => { step.title = title.value; };
  const kind = select(Object.entries(kindLabels), step.kind);
  kind.setAttribute('aria-label', (index + 1) + '단계 종류');
  kind.onchange = () => {
    step.kind = kind.value;
    if (step.kind === 'parallel' && !Array.isArray(step.providers)) step.providers = ['claude', 'codex'];
    rerender();
  };
  head.append(title, kind);

  const who = el('div', 'orch-step-who');
  if (step.kind === 'agent') {
    const provider = select(agentIds().map(id => [id, agentLabel(id)]), step.provider);
    provider.setAttribute('aria-label', (index + 1) + '단계 에이전트');
    provider.onchange = () => { step.provider = provider.value; };
    who.append(provider);
  } else if (step.kind === 'parallel') {
    for (const lane of [0, 1]) {
      const provider = select(agentIds().map(id => [id, agentLabel(id)]), step.providers?.[lane]);
      provider.setAttribute('aria-label', (index + 1) + '단계 ' + (lane + 1) + '번 에이전트');
      provider.onchange = () => { step.providers[lane] = provider.value; };
      who.append(provider);
    }
  } else {
    const profiles = profilesFor(draft.cwd);
    if (!profiles.length) who.append(el('span', 'orch-warn', '이 폴더에 실행 프로필이 없습니다(실행 프로필에 테스트 명령을 추가하세요).'));
    else {
      const picked = profiles.find(p => p.name === step.profileName) ?? profiles[0];
      step.profileName = picked.name;
      const profile = select(profiles.map(p => [p.name, p.name + ' · ' + p.command]), picked.name);
      profile.setAttribute('aria-label', (index + 1) + '단계 실행 프로필');
      profile.onchange = () => { step.profileName = profile.value; };
      who.append(profile);
    }
  }
  const gate = document.createElement('input');
  gate.type = 'checkbox';
  gate.checked = step.gate ?? !draft.autoAdvance;
  gate.onchange = () => { step.gate = gate.checked; };
  const gateLabel = el('label', 'orch-check');
  gateLabel.append(gate, document.createTextNode(index ? '시작 전 승인' : '시작 전 승인(첫 단계는 바로)'));
  if (!index) gate.disabled = true;
  who.append(gateLabel);

  const tools = el('div', 'orch-step-tools');
  const move = (delta, textValue, disabled) => {
    const node = button(textValue, () => { const [item] = draft.steps.splice(index, 1); draft.steps.splice(index + delta, 0, item); rerender(); });
    node.className = 'ghost';
    node.disabled = disabled;
    return node;
  };
  const remove = button('빼기', () => { draft.steps.splice(index, 1); rerender(); });
  remove.className = 'ghost';
  remove.disabled = draft.steps.length <= 1;
  const saveRole = button('역할로 저장', () => {
    orchestrator().upsertRole({ ...step, id: undefined });
    toast(`'${step.title}' 역할을 저장했습니다. 단계 추가에서 고를 수 있습니다.`);
    rerender();
  });
  saveRole.className = 'ghost';
  tools.append(move(-1, '위로', index === 0), move(1, '아래로', index === draft.steps.length - 1), remove, saveRole);

  const instruction = document.createElement('textarea');
  instruction.rows = 2;
  instruction.value = step.instruction ?? '';
  instruction.placeholder = step.kind === 'verify' ? '(검증 단계는 실행 프로필의 명령을 돌립니다)' : '이 단계 지시';
  instruction.disabled = step.kind === 'verify';
  instruction.setAttribute('aria-label', (index + 1) + '단계 지시');
  instruction.oninput = () => { step.instruction = instruction.value; };
  row.append(head, who, instruction, tools);
  return row;
}

function composer() {
  const box = el('section', 'orch-compose');
  box.setAttribute('aria-label', '새 파이프라인');
  const rerender = () => { box.replaceWith(composer()); };
  if (!draft.steps.length) loadPreset(draft.presetId);
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const preset = presets.find(p => p.id === draft.presetId);

  const top = el('div', 'orch-compose-top');
  const presetSelect = select(presets.map(p => [p.id, p.name + (p.builtin ? '' : p.scope === 'global' ? ' (내 프리셋)' : ' (이 프로젝트)')]), draft.presetId);
  presetSelect.onchange = () => { loadPreset(presetSelect.value); rerender(); };
  const cwd = document.createElement('input');
  cwd.value = draft.cwd;
  cwd.placeholder = 'C:\\…\\project';
  cwd.onchange = () => { draft.cwd = cwd.value.trim(); rerender(); };
  top.append(field('프리셋', presetSelect, preset?.description), field('작업 폴더', cwd));

  const goal = document.createElement('textarea');
  goal.rows = 3;
  goal.value = draft.goal;
  goal.placeholder = '예: 로그인 API 리팩터링 및 단위 테스트 보강';
  goal.oninput = () => { draft.goal = goal.value; };
  goal.className = 'orch-goal';

  const list = el('ol', 'orch-steps');
  draft.steps.forEach((step, index) => list.append(stepEditor(step, index, rerender)));
  const addRole = select([['', '단계 추가…'], ...orchestrator().rolesFor().map(r => [r.id, r.title + ' · ' + (kindLabels[r.kind] ?? r.kind) + (r.builtin ? '' : ' (내 역할)')])], '');
  addRole.setAttribute('aria-label', '단계 추가');
  addRole.onchange = () => {
    const picked = orchestrator().rolesFor().find(r => r.id === addRole.value);
    if (picked) { const { builtin, ...rest } = picked; draft.steps.push(structuredClone(rest)); rerender(); }
  };

  const options = el('div', 'orch-options');
  const check = (textValue, key) => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = draft[key];
    input.onchange = () => { draft[key] = input.checked; if (key === 'autoAdvance') rerender(); };
    const wrap = el('label', 'orch-check');
    wrap.append(input, document.createTextNode(textValue));
    return wrap;
  };
  const retries = select([[0, '재시도 안 함'], [1, '검증 실패 시 1회 되돌림'], [2, '2회'], [3, '3회']].map(([v, t]) => [String(v), t]), String(draft.maxRetries));
  retries.setAttribute('aria-label', '검증 실패 재시도');
  retries.onchange = () => { draft.maxRetries = Number(retries.value); };
  options.append(check('승인 없는 단계는 5초 뒤 자동 시작', 'autoAdvance'), check('한도 소진·실패 시 다른 에이전트로 대체', 'allowFallback'), retries);

  const warnings = el('ul', 'orch-warnings');
  if (draft.steps.some(step => step.kind === 'parallel') && draft.cwd) {
    for (const warning of orchestrator().environmentWarnings(draft.cwd)) warnings.append(el('li', '', warning));
  }
  const feedback = el('p', 'orch-feedback');
  feedback.setAttribute('role', 'status');

  const actions = el('div', 'orch-actions');
  const start = button('파이프라인 시작', async () => {
    const steps = draft.steps.map(step => ({ ...step }));
    const profiles = profilesFor(draft.cwd);
    for (const step of steps.filter(item => item.kind === 'verify')) {
      const profile = profiles.find(p => p.name === step.profileName) ?? profiles[0];
      if (!profile) { feedback.textContent = '검증 단계에 쓸 실행 프로필이 없습니다. 실행 프로필을 추가하거나 검증 단계를 빼세요.'; return; }
      Object.assign(step, { command: profile.command, profileName: profile.name });
    }
    if (!draft.goal.trim() || !draft.cwd) { feedback.textContent = '작업 폴더와 전체 목표를 적으세요.'; return; }
    start.disabled = true;
    const run = await orchestrator().startRun({
      presetId: draft.presetId, presetName: presets.find(p => p.id === draft.presetId)?.name, goal: draft.goal, cwd: draft.cwd, steps,
      autoAdvance: draft.autoAdvance, allowFallback: draft.allowFallback, maxRetries: draft.maxRetries
    }).catch(error => { report(error); return null; });
    start.disabled = false;
    if (run) { draft.goal = ''; draft.open = false; render(); }
  });
  start.className = 'primary';
  // 프리셋으로 저장: 이름과 범위(모든 프로젝트·이 프로젝트). 같은 이름의 내 프리셋이면 덮어쓴다.
  const presetName = document.createElement('input');
  presetName.placeholder = '프리셋 이름';
  presetName.value = preset && !preset.builtin ? preset.name : '';
  presetName.setAttribute('aria-label', '저장할 프리셋 이름');
  const scope = select([['global', '모든 프로젝트'], ['project', '이 프로젝트만']], preset && !preset.builtin && preset.scope !== 'global' ? 'project' : 'global');
  scope.setAttribute('aria-label', '프리셋 범위');
  scope.disabled = !draft.cwd;
  const saveAs = button('프리셋으로 저장', () => {
    const name = presetName.value.trim();
    if (!name) { feedback.textContent = '프리셋 이름을 적으세요.'; presetName.focus(); return; }
    const scopeKey = scope.value === 'project' && draft.cwd ? projectKey(draft.cwd) : 'global';
    const same = orchestrator().presetsFor(projectKey(draft.cwd || '')).find(p => !p.builtin && p.name === name);
    orchestrator().upsertPreset({ id: same?.id, name, description: '', scope: scopeKey, steps: draft.steps });
    const saved = orchestrator().presetsFor(projectKey(draft.cwd || '')).find(p => p.name === name && !p.builtin);
    if (saved) draft.presetId = saved.id;
    toast(`'${name}' 프리셋을 저장했습니다.`);
    rerender();
  });
  saveAs.className = 'ghost';
  const saveRow = el('div', 'orch-save');
  saveRow.append(presetName, scope, saveAs);
  actions.append(start, saveRow);
  if (preset && !preset.builtin) {
    const removePreset = button('이 프리셋 지우기', () => { orchestrator().removePreset(preset.id); loadPreset(''); rerender(); });
    removePreset.className = 'ghost';
    actions.append(removePreset);
  }
  const cancel = button('닫기', () => { draft.open = false; render(); });
  cancel.className = 'ghost';
  actions.append(cancel);

  box.append(el('h3', '', '새 파이프라인'), top, field('전체 목표', goal), list, addRole, options, warnings, feedback, actions);
  return box;
}

// ── 실행 목록 ───────────────────────────────────────────────
// 실행 타임라인(Phase 4): 단계 시작·완료·실패·승인 대기·고르기·끊김·중단을 시각·시작부터 지난 시간·걸린 시간과 함께.
const openTimelines = new Set();
function clock(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? seconds + '초' : seconds < 3600 ? Math.floor(seconds / 60) + '분 ' + (seconds % 60) + '초' : Math.floor(seconds / 3600) + '시간 ' + Math.floor((seconds % 3600) / 60) + '분';
}
function timeline(run) {
  const rows = orchestrator().timeline?.(run) ?? [];
  if (!rows.length) return null;
  const details = el('details', 'orch-timeline');
  details.open = openTimelines.has(run.id);
  details.ontoggle = () => { if (details.open) openTimelines.add(run.id); else openTimelines.delete(run.id); };
  details.append(el('summary', '', '타임라인 ' + rows.length));
  const list = el('ol', 'orch-timeline-list');
  for (const row of rows) {
    const item = el('li', 'orch-timeline-row');
    item.dataset.kind = row.kind;
    const time = new Date(row.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    item.append(el('time', '', time), el('span', 'orch-timeline-offset', '+' + clock(row.offset)), el('span', 'orch-timeline-text', row.text + (row.duration !== null ? ' · ' + clock(row.duration) : '')));
    list.append(item);
  }
  details.append(list);
  return [details];
}
// O4: ⋯ > 사용량. 단계 터미널이 열려 있으면 그 세션의 턴·토큰(E4 데이터), 아니면 '기록 없음'.
const shortTokens = value => { const n = Number(value) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n); };
function showUsage(title, rows) {
  const content = window.toolDialog?.(`${title} · 사용량`);
  if (!content) return;
  const table = el('table', 'run-usage');
  const head = el('tr');
  for (const text of ['단계', '에이전트', '턴', '입력 / 출력']) head.append(el('th', '', text));
  table.append(head);
  for (const row of rows) {
    const tr = el('tr');
    const info = row.taskId ? window.taskSessionInfo?.(row.taskId) : null;
    const session = info?.pane?.id ? window.hermitSessions?.get?.(info.pane.id) : null;
    const known = session && Number.isFinite(session.turns);
    tr.append(el('td', '', row.title), el('td', '', row.who), el('td', '', known ? String(session.turns) : '기록 없음'),
      el('td', '', known ? `${shortTokens(session.input)} / ${shortTokens(session.output)}` : '—'));
    table.append(tr);
  }
  content.append(table, el('p', 'orch-hint', '어림값입니다. 단계 터미널이 열려 있을 때만 세션 기록을 읽습니다.'));
}

function lastStepTask(run) {
  for (const step of [...run.steps].reverse()) {
    const id = step.taskId ?? step.lanes?.find(lane => lane.taskId)?.taskId;
    if (id) return id;
  }
  return null;
}
async function openTask(taskId) {
  const info = window.taskSessionInfo?.(taskId);
  if (info?.tab) activateWorkAreaTab(info.tab);
  else await window.resumeTaskSession?.(taskId);
}

function runCard(run) {
  const cards = window.hermitRunCard;
  const specs = orchestrator().runActionSpecs?.(run.id) ?? [];
  const countdown = specs.find(item => item.countdown)?.countdown ?? '';
  const model = cards.pipelineCardModel(run, { countdown });
  const buttons = specs.filter(item => !item.countdown);
  let primary = buttons.find(item => item.primary) ?? null;
  const finished = ['completed', 'failed', 'aborted'].includes(run.status);
  const resultTask = run.status === 'completed' ? lastStepTask(run) : null;
  if (!primary && resultTask) primary = { label: '결과 보기', action: 'open-result', run: () => openTask(resultTask) };
  const menu = buttons.filter(item => item !== primary).map(item => [item.label, item.run]);
  const rows = orchestrator().timeline?.(run) ?? [];
  if (rows.length) {
    menu.push(null, [openTimelines.has(run.id) ? '타임라인 닫기' : `타임라인 (${rows.length})`, () => {
      if (openTimelines.has(run.id)) openTimelines.delete(run.id); else openTimelines.add(run.id);
      schedule();
    }]);
  }
  menu.push([`사용량`, () => showUsage(model.title, run.steps.map((step, index) => ({
    title: `${index + 1}. ${step.title}`,
    who: step.kind === 'verify' ? (step.profileName || '테스트') : step.kind === 'parallel' ? step.providers.map(agentLabel).join('·') : agentLabel(step.provider),
    taskId: step.taskId ?? step.lanes?.find(lane => lane.taskId)?.taskId ?? null
  })))]);
  if (finished) menu.push(null, ['목록에서 지우기', () => orchestrator().removeRun(run.id)]);
  if (run.retries) model.progress += ` · 재시도 ${run.retries}/${run.maxRetries}`;
  const current = run.steps[run.currentIndex];
  const output = current?.output && ['failed', 'interrupted'].includes(run.status) ? el('pre', 'orch-run-output', current.output.slice(-1500)) : null;
  const timelineNodes = openTimelines.has(run.id) ? timeline(run) ?? [] : [];
  timelineNodes.forEach(node => { node.open = true; });
  return cards.renderRunCard(model, { primary, menu, extra: [output, ...timelineNodes] });
}

// ── 화면 구조(O2) · 빈 상태(O3) · 지난 실행 목록(O7) ─────────────────────
// 필터·검색·펼친 행·고른 행은 탭 상태다(탭을 닫았다 열어도 앱이 켜져 있는 동안 유지).
const view = { filter: 'all', space: '', query: '', pastLimit: 50, expanded: new Set(), selected: new Set() };
const FILTERS = [['all', '전체'], ['attention', '응답 필요'], ['live', '진행 중'], ['failed', '실패'], ['done', '끝남']];

const folderKey = cwd => String(cwd ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

// 파이프라인과 리드 계획 실행을 한 목록으로: { kind, run, state, bucket, space, spaceKey, title, goal }
function entries() {
  const cards = window.hermitRunCard;
  if (!cards) return [];
  const list = [];
  for (const run of orchestrator().getRuns()) {
    const state = cards.pipelineRunState(run);
    list.push({ kind: 'pipeline', run, state, bucket: cards.runBucket({ state }) });
  }
  for (const run of window.hermitDag?.getRuns?.() ?? []) {
    const state = cards.dagRunState(run);
    list.push({ kind: 'dag', run, state, bucket: cards.runBucket({ state }) });
  }
  for (const entry of list) {
    entry.space = cards.spaceOf(entry.run.cwd);
    entry.spaceKey = folderKey(entry.run.cwd);
    entry.title = String(entry.run.goal ?? '').split(/\r?\n/, 1)[0] || entry.run.presetName || '';
  }
  return list.sort((a, b) => (b.run.updatedAt ?? 0) - (a.run.updatedAt ?? 0));
}

function matches(entry) {
  if (view.space && entry.spaceKey !== view.space) return false;
  const query = view.query.trim().toLowerCase();
  if (!query) return true;
  return (String(entry.run.goal ?? '') + ' ' + (entry.run.presetName ?? '')).toLowerCase().includes(query);
}

function cardFor(entry) {
  return entry.kind === 'pipeline' ? runCard(entry.run) : window.hermitDagView?.runCard?.(entry.run) ?? el('p', 'orch-empty', entry.title);
}

function removeEntry(entry) {
  if (entry.kind === 'pipeline') orchestrator().removeRun(entry.run.id);
  else window.hermitDag?.removeRun?.(entry.run.id);
  view.selected.delete(entry.run.id);
  view.expanded.delete(entry.run.id);
}

function startCompose(presetId) {
  openOrchestration({ compose: true, presetId });
}

function newRunMenu(anchor) {
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || reviewCwd?.() || actionTask?.()?.cwd || ''));
  const rect = anchor.getBoundingClientRect();
  showContextMenu([
    ['파이프라인…', () => startCompose()],
    ['리드 계획 (리드가 작업 그래프를 짭니다)…', () => window.hermitAgentChat?.openLead?.()],
    null,
    ...presets.map(preset => [`프리셋: ${preset.name}`, () => startCompose(preset.id)])
  ], rect.left, rect.bottom + 4, '새 실행');
}

function filterBar(list) {
  const visible = list.filter(matches);
  const counts = {
    all: visible.length,
    attention: visible.filter(entry => entry.bucket === 'attention').length,
    live: visible.filter(entry => entry.bucket === 'live').length,
    failed: visible.filter(entry => entry.state === 'failed').length,
    done: visible.filter(entry => entry.bucket === 'past').length
  };
  const bar = el('nav', 'orch-filters');
  bar.setAttribute('aria-label', '실행 거르기');
  const chips = el('div', 'orch-filter-chips');
  chips.setAttribute('role', 'radiogroup');
  for (const [id, labelText] of FILTERS) {
    // B5와 같이 0인 칩은 숨긴다(지금 고른 칩과 '전체'는 남긴다).
    if (id !== 'all' && !counts[id] && view.filter !== id) continue;
    const chip = button(id === 'all' ? labelText : `${labelText} ${counts[id]}`, () => { view.filter = id; render(); });
    chip.className = 'orch-filter-chip';
    chip.dataset.filter = id;
    chip.setAttribute('role', 'radio');
    chip.setAttribute('aria-checked', String(view.filter === id));
    chips.append(chip);
  }
  const spaces = new Map();
  for (const entry of list) if (entry.spaceKey && !spaces.has(entry.spaceKey)) spaces.set(entry.spaceKey, entry.space || entry.run.cwd);
  const space = select([['', '모든 공간'], ...spaces], view.space);
  space.className = 'orch-space';
  space.setAttribute('aria-label', '공간');
  space.onchange = () => { view.space = space.value; render(); };
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'orch-search';
  search.placeholder = '검색…';
  search.value = view.query;
  search.setAttribute('aria-label', '이름·목표 검색');
  search.oninput = () => { view.query = search.value; renderLists(); };
  bar.append(chips, space, search);
  return bar;
}

const clockText = at => {
  const date = new Date(at);
  const today = new Date();
  const time = date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === today.toDateString() ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
};

// O7: 지난 실행 한 줄. 누르면 O4 카드로 펼친다. 체크 상자로 여러 개를 골라 한 번에 지운다.
function pastRow(entry) {
  const cards = window.hermitRunCard;
  const model = entry.kind === 'pipeline' ? cards.pipelineCardModel(entry.run) : cards.dagCardModel(entry.run, { summaryLine: node => window.hermitDag?.summaryLine?.(node) ?? '' });
  const item = el('li', 'orch-past-item');
  item.dataset.runId = entry.run.id;
  const row = el('div', 'orch-past-row');
  const pick = document.createElement('input');
  pick.type = 'checkbox';
  pick.checked = view.selected.has(entry.run.id);
  pick.setAttribute('aria-label', `${model.title} 고르기`);
  pick.onchange = () => { if (pick.checked) view.selected.add(entry.run.id); else view.selected.delete(entry.run.id); renderLists(); };
  const open = el('button', 'orch-past-open');
  open.type = 'button';
  const expanded = view.expanded.has(entry.run.id);
  open.setAttribute('aria-expanded', String(expanded));
  const glyph = el('span', 'state-glyph run-card-glyph');
  glyph.dataset.state = model.state;
  const svg = window.hermitGlyphs?.stateIconSvg?.(model.state, { size: 12 });
  if (svg) glyph.append(svg);
  open.append(glyph, el('span', 'orch-past-title', model.title), el('span', 'orch-past-meta', model.kindLabel),
    el('span', 'orch-past-meta', model.space), el('span', 'orch-past-meta', clockText(entry.run.updatedAt ?? Date.now())),
    el('span', 'orch-past-meta', model.elapsed), el('span', 'orch-past-result', model.reason?.text ?? model.stateLabel));
  open.title = entry.run.cwd ?? '';
  open.setAttribute('aria-label', [model.stateLabel, model.title, model.kindLabel, model.space, model.reason?.text].filter(Boolean).join(', '));
  open.onclick = () => { if (expanded) view.expanded.delete(entry.run.id); else view.expanded.add(entry.run.id); renderLists(); };
  row.append(pick, open);
  item.append(row);
  if (expanded) item.append(cardFor(entry));
  return item;
}

function section(title, className, items, emptyText) {
  const box = el('section', 'orch-runs ' + className);
  box.append(el('h3', '', `${title} (${items.length})`));
  if (!items.length && emptyText) box.append(el('p', 'orch-empty', emptyText));
  return box;
}

// 실행 칸들(응답 필요 · 진행 중 · 지난 실행). 구성 중에도 입력을 지우지 않고 이 부분만 새로 그린다.
function listSections(list) {
  const visible = list.filter(matches);
  const out = [];
  const show = id => view.filter === 'all' || view.filter === id;
  const attention = visible.filter(entry => entry.bucket === 'attention' && (view.filter !== 'failed' || entry.state === 'failed'));
  if ((show('attention') || view.filter === 'failed') && (attention.length || view.filter !== 'all')) {
    const box = section(view.filter === 'failed' ? '실패' : '응답 필요', 'orch-attention', attention, '조건에 맞는 실행이 없습니다.');
    for (const entry of attention) box.append(cardFor(entry));
    out.push(box);
  }
  if (show('live')) {
    const live = visible.filter(entry => entry.bucket === 'live');
    const box = section('진행 중', 'orch-live', live, view.filter === 'all' ? '진행 중인 실행이 없습니다.' : '조건에 맞는 실행이 없습니다.');
    for (const entry of live) box.append(cardFor(entry));
    // O6 전까지: 진행 중인 흐름(대기열·교차 검토) 상태는 이 칸 아래에 둔다.
    out.push(box);
  }
  if (show('done')) {
    const past = visible.filter(entry => entry.bucket === 'past');
    const box = section('지난 실행', 'orch-past', past, '아직 없습니다.');
    const picked = past.filter(entry => view.selected.has(entry.run.id));
    if (past.length) {
      const tools = el('div', 'orch-past-tools');
      const all = document.createElement('input');
      all.type = 'checkbox';
      all.checked = picked.length > 0 && picked.length === Math.min(past.length, view.pastLimit);
      all.indeterminate = picked.length > 0 && !all.checked;
      all.setAttribute('aria-label', '보이는 지난 실행 모두 고르기');
      all.onchange = () => {
        for (const entry of past.slice(0, view.pastLimit)) if (all.checked) view.selected.add(entry.run.id); else view.selected.delete(entry.run.id);
        renderLists();
      };
      const remove = button(picked.length ? `선택한 ${picked.length}개 목록에서 지우기` : '목록에서 지우기', async () => {
        const ok = await window.confirmAction?.({ title: '지난 실행 지우기', details: [['개수', picked.length + '개']], note: '목록과 저장한 기록에서 지웁니다. 터미널과 브랜치는 그대로 둡니다.', confirmLabel: '지우기' });
        if (ok !== true) return;
        for (const entry of picked) removeEntry(entry);
        render();
      });
      remove.className = 'ghost';
      remove.disabled = !picked.length;
      tools.append(all, remove);
      box.append(tools);
    }
    const listEl = el('ul', 'orch-past-list');
    for (const entry of past.slice(0, view.pastLimit)) listEl.append(pastRow(entry));
    if (past.length) box.append(listEl);
    if (past.length > view.pastLimit) {
      const more = button(`50개 더 보기 (남은 ${past.length - view.pastLimit})`, () => { view.pastLimit += 50; renderLists(); });
      more.className = 'ghost orch-past-more';
      box.append(more);
    }
    out.push(box);
  }
  return out;
}

// O3: 실행이 하나도 없을 때. 두 줄 설명과 프리셋 카드(누르면 구성 화면이 미리 채워져 열린다).
function presetSteps(preset) {
  const chips = el('div', 'orch-preset-steps');
  preset.steps.forEach((step, index) => {
    if (index) chips.append(el('span', 'run-card-arrow', '→'));
    const chip = el('span', 'run-chip');
    chip.append(el('span', 'run-chip-title', step.title));
    const providers = step.kind === 'parallel' ? step.providers ?? [] : step.kind === 'agent' ? [step.provider] : [];
    for (const provider of providers) {
      const tile = window.hermitGlyphs?.agentTile?.(provider, { size: 12, tile: false });
      if (tile) chip.append(tile);
    }
    if (step.kind === 'verify') chip.append(el('span', 'run-chip-detail', '테스트'));
    chips.append(chip);
  });
  return chips;
}

function presetCard(titleText, description, content, onOpen, id) {
  const card = el('button', 'orch-preset-card');
  card.type = 'button';
  card.dataset.preset = id;
  card.append(el('strong', '', titleText), el('span', 'orch-preset-desc', description), content);
  card.onclick = onOpen;
  return card;
}

function welcome() {
  const box = el('section', 'orch-runs orch-welcome');
  box.append(el('p', 'orch-welcome-text', '여러 에이전트에게 단계를 나눠 맡기고, 단계 사이에서 승인하거나 검사합니다.'),
    el('p', 'orch-welcome-text', '리드 계획은 리드 에이전트가 작업 그래프를 짭니다.'));
  const presets = orchestrator().presetsFor(projectKey(reviewCwd?.() || actionTask?.()?.cwd || ''));
  const byId = id => presets.find(preset => preset.id === id);
  const grid = el('div', 'orch-preset-grid');
  const shown = new Set();
  for (const id of ['implement-review-verify', 'parallel-compare-verify']) {
    const preset = byId(id);
    if (!preset) continue;
    shown.add(id);
    grid.append(presetCard(preset.name, preset.description, presetSteps(preset), () => startCompose(preset.id), preset.id));
  }
  const lead = el('div', 'orch-preset-steps');
  const leadChip = el('span', 'run-chip');
  leadChip.append(el('span', 'run-chip-title', '리드'), el('span', 'run-chip-detail', '계획 → 스레드'));
  lead.append(leadChip);
  grid.append(presetCard('리드 계획', '리드 에이전트와 대화로 목표를 나누면 작업 그래프(DAG)로 실행합니다.', lead, () => window.hermitAgentChat?.openLead?.(), 'lead'));
  // 최근에 쓴 프리셋: 내 프리셋 중 하나, 없으면 설계 → 구현 → 리뷰.
  const recent = presets.find(preset => !preset.builtin && !shown.has(preset.id)) ?? byId('design-implement-review');
  if (recent) grid.append(presetCard(recent.builtin ? recent.name : `최근: ${recent.name}`, recent.description || '내 프리셋', presetSteps(recent), () => startCompose(recent.id), recent.id));
  const share = el('div', 'orch-welcome-links');
  const importLink = button('프리셋 가져오기…', () => window.hermitPresetShare?.importBundle().catch(report));
  const exportLink = button('프리셋 내보내기…', () => window.hermitPresetShare?.exportBundle().catch(report));
  importLink.className = exportLink.className = 'ghost orch-welcome-link';
  share.append(importLink, exportLink);
  box.append(grid, share);
  return box;
}

function renderLists() {
  if (!tabOpen()) return;
  const inner = tab.host.querySelector(':scope > .orch-inner');
  if (!inner) { render(); return; }
  const list = entries();
  const scroll = tab.host.scrollTop;
  const focusId = document.activeElement?.closest?.('.orch-inner') ? document.activeElement : null;
  const focusKey = focusId ? focusId.closest('[data-run-id]')?.dataset.runId + '|' + (focusId.className || focusId.tagName) : '';
  const search = inner.querySelector('.orch-search');
  const searchFocused = document.activeElement === search;
  inner.querySelectorAll(':scope > .orch-runs, :scope > .orch-filters').forEach(node => node.remove());
  if (!list.length && !draft.open) inner.append(welcome());
  else if (list.length) {
    const bar = filterBar(list);
    inner.append(bar, ...listSections(list));
    if (searchFocused) {
      const next = bar.querySelector('.orch-search');
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    }
  }
  if (focusKey && !searchFocused) {
    const [runId, cls] = focusKey.split('|');
    const host = inner.querySelector(`[data-run-id="${CSS.escape(runId)}"]`);
    const target = cls && host ? [...host.querySelectorAll('button, input')].find(node => (node.className || node.tagName) === cls) : null;
    target?.focus({ preventScroll: true });
  }
  tab.host.scrollTop = scroll;
}

function render() {
  renderFrame = 0;
  if (!tabOpen() || !orchestrator()) return;
  const host = tab.host;
  const scroll = host.scrollTop;
  const top = el('header', 'orch-top');
  const newRun = button('새 실행 ▾', event => newRunMenu(event.currentTarget));
  newRun.className = 'primary orch-new';
  newRun.setAttribute('aria-haspopup', 'menu');
  const shortcut = (textValue, action) => { const node = button(textValue, action); node.className = 'ghost'; return node; };
  const flows = el('nav', 'orch-flows');
  flows.setAttribute('aria-label', '다른 흐름');
  flows.append(
    shortcut('다른 에이전트로 이어받기…', () => openHandoff()),
    shortcut('끝나면 보내기(대기열)…', () => window.hermitAgentTurns?.showQueueDialog()),
    shortcut('다른 에이전트에게 검토…', () => window.hermitAgentTurns?.showCrossReviewDialog()),
    shortcut('턴 기록·되돌리기…', () => window.hermitAgentTurns?.showTurnHistory())
  );
  top.append(el('h2', '', '오케스트레이션'), flows, newRun);
  const inner = el('div', 'orch-inner');
  inner.append(top);
  if (draft.open) inner.append(composer());
  host.replaceChildren(inner);
  renderLists();
  host.scrollTop = scroll;
}

function schedule() {
  if (renderFrame || !tabOpen()) return;
  // 구성 중에는 입력이 지워지지 않게 실행 목록만 새로 그린다.
  if (draft.open && tab.host.querySelector('.orch-compose')) {
    renderFrame = requestAnimationFrame(() => { renderFrame = 0; renderLists(); });
    return;
  }
  renderFrame = requestAnimationFrame(render);
}

// 실행 하나를 보이게 한다(지난 실행이면 펼치고, 걸러져 있으면 거르기를 푼다).
function reveal(runId) {
  const entry = entries().find(item => item.run.id === runId);
  if (!entry) return null;
  if (!matches(entry) || (view.filter !== 'all' && !(view.filter === entry.bucket || (view.filter === 'failed' && entry.state === 'failed') || (view.filter === 'done' && entry.bucket === 'past')))) {
    view.filter = 'all';
    view.space = '';
    view.query = '';
  }
  if (entry.bucket === 'past') view.expanded.add(runId);
  render();
  return tab?.host.querySelector(`.orch-run[data-run-id="${CSS.escape(runId)}"]`) ?? null;
}

function openOrchestration({ compose = false, cwd, presetId, area = workAreaFor(), saved } = {}) {
  if (compose) {
    draft.open = true;
    // U6: 대체 기본값은 역할 정책을 따른다(이 실행에서만 끌 수 있다).
    draft.allowFallback = loadPolicy(localStorage).fallback.enabled;
    if (cwd) draft.cwd = cwd;
    draft.cwd ||= reviewCwd?.() || actionTask?.()?.cwd || '';
    draft.steps = [];
    // O3: 프리셋 카드에서 열면 그 프리셋으로 미리 채운다.
    draft.presetId = presetId ?? draft.presetId;
    if (presetId) loadPreset(presetId);
  }
  if (tabOpen()) {
    if (!saved) activateWorkAreaTab(tab);
    render();
    if (compose) tab.host.querySelector('.orch-goal')?.focus();
    return tab;
  }
  const host = el('section', 'work-document orchestration');
  host.setAttribute('aria-label', '오케스트레이션');
  tab = { name: '오케스트레이션', icon: 'list-checks', host, orchestration: true };
  tab.onShow = () => render();
  tab.onClose = () => { tab = null; };
  attachWorkAreaTab(tab, area, !saved);
  render();
  if (!saved) activateWorkAreaTab(tab);
  if (compose) host.querySelector('.orch-goal')?.focus();
  return tab;
}

document.addEventListener('hermit-pipeline-change', schedule);
document.addEventListener('hermit-dag-change', schedule);
window.hermitOrchestrationView = { reveal };
Object.assign(window, { openOrchestration });
