// 오케스트레이션 탭(설계 §7.2 '하나의 화면'): 작업 영역의 탭 하나에 파이프라인 실행 목록·새 파이프라인 구성·프리셋 편집과
// 이어받기·대기열·교차 검토·턴 기록 진입점을 모은다. 실행 상태와 동작은 renderer/agents/orchestrator.mjs(hermitOrchestrator)가 맡는다.
/* global projectKey, loadToolSettings, terminalFolderKey, workAreaFor, attachWorkAreaTab, activateWorkAreaTab, panelTree,
   button, toast, report, openHandoff, actionTask, reviewCwd */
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

function render() {
  renderFrame = 0;
  if (!tabOpen() || !orchestrator()) return;
  const host = tab.host;
  const scroll = host.scrollTop;
  const top = el('header', 'orch-top');
  const newRun = button('새 파이프라인', () => { draft.open = true; draft.cwd ||= reviewCwd?.() || actionTask?.()?.cwd || ''; render(); });
  newRun.className = 'primary';
  const shortcut = (textValue, action) => { const node = button(textValue, action); node.className = 'ghost'; return node; };
  const flows = el('nav', 'orch-flows');
  flows.setAttribute('aria-label', '다른 흐름');
  flows.append(
    shortcut('다른 에이전트로 이어받기…', () => openHandoff()),
    shortcut('끝나면 보내기(대기열)…', () => window.hermitAgentTurns?.showQueueDialog()),
    shortcut('다른 에이전트에게 검토…', () => window.hermitAgentTurns?.showCrossReviewDialog()),
    shortcut('턴 기록·되돌리기…', () => window.hermitAgentTurns?.showTurnHistory())
  );
  top.append(el('h2', '', '오케스트레이션'), newRun, flows);
  const runs = orchestrator().getRuns();
  const live = runs.filter(run => !['completed', 'aborted'].includes(run.status));
  const past = runs.filter(run => !live.includes(run));
  const sections = [top];
  if (draft.open) sections.push(composer());
  const list = (title, items, empty) => {
    const section = el('section', 'orch-runs');
    section.append(el('h3', '', title + ' ' + items.length));
    if (!items.length) section.append(el('p', 'orch-empty', empty));
    for (const run of items) section.append(runCard(run));
    return section;
  };
  // U5-F: DAG 실행(리드 계획)은 단계형 목록과 따로 그린다(renderer/views/dag-view.mjs).
  const dagSection = window.hermitDagView?.section?.();
  if (dagSection) sections.push(dagSection);
  sections.push(list('진행 중·멈춤', live, '진행 중인 파이프라인이 없습니다.'), list('지난 실행', past.slice(0, 20), '아직 없습니다.'));
  const inner = el('div', 'orch-inner');
  inner.append(...sections);
  host.replaceChildren(inner);
  host.scrollTop = scroll;
}

function schedule() {
  if (renderFrame || !tabOpen()) return;
  // 구성 중에는 입력이 지워지지 않게 실행 목록만 새로 그린다.
  if (draft.open && tab.host.querySelector('.orch-compose')) {
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      const container = tab.host.querySelector(':scope > .orch-inner') ?? tab.host;
      const oldDag = container.querySelector(':scope > .dag-runs');
      const nextDag = window.hermitDagView?.section?.();
      if (oldDag && nextDag) oldDag.replaceWith(nextDag);
      else if (oldDag) oldDag.remove();
      else if (nextDag) container.querySelector(':scope > .orch-runs')?.before(nextDag);
      const sections = container.querySelectorAll(':scope > .orch-runs:not(.dag-runs)');
      const runs = orchestrator().getRuns();
      const live = runs.filter(run => !['completed', 'aborted'].includes(run.status));
      const past = runs.filter(run => !live.includes(run));
      const fill = (section, items, title) => {
        if (!section) return;
        section.replaceChildren(el('h3', '', title + ' ' + items.length), ...items.map(runCard));
      };
      fill(sections[0], live, '진행 중·멈춤');
      fill(sections[1], past.slice(0, 20), '지난 실행');
    });
    return;
  }
  renderFrame = requestAnimationFrame(render);
}

function openOrchestration({ compose = false, cwd, area = workAreaFor(), saved } = {}) {
  if (compose) {
    draft.open = true;
    // U6: 대체 기본값은 역할 정책을 따른다(이 실행에서만 끌 수 있다).
    draft.allowFallback = loadPolicy(localStorage).fallback.enabled;
    if (cwd) draft.cwd = cwd;
    draft.cwd ||= reviewCwd?.() || actionTask?.()?.cwd || '';
    draft.steps = [];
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
Object.assign(window, { openOrchestration });
