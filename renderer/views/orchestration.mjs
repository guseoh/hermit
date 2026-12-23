import { attemptTotals, workflowCost, workflowCostLabel } from '../core/workflow-cost.mjs';
// 오케스트레이션 탭(설계 §7.2 '하나의 화면', 고도화 §8 O): 파이프라인과 리드 계획 실행 목록·새 실행 구성·프리셋 편집.
// 이어받기·대기열·교차 검토·턴 기록은 터미널 메뉴와 팔레트에 있고(O6), 여기에는 진행 중인 흐름의 상태만 보인다. 실행 상태와 동작은 renderer/agents/orchestrator.mjs(hermitOrchestrator)가 맡는다.
/* global projectKey, loadToolSettings, terminalFolderKey, workAreaFor, attachWorkAreaTab, activateWorkAreaTab, panelTree,
   button, toast, report, actionTask, reviewCwd, showContextMenu, tasks, terminalItems */
import { loadPolicy } from '../core/agent-policy.mjs';
import { createModelPopoverController } from './composer-bar.mjs';
import { providerRemainingPercent } from '../agents/quota-watch.mjs';
import { verifyResult, matchesCheckFilter, CHECK_FILTERS } from '../agents/verify-result.mjs';
import { durationText } from '../core/time-format.mjs';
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

const tabOpen = () => (tab?.embedded?.overlay ? tab.host.isConnected : !!(tab?.embedded ?? tab)?.workArea && panelTree.contains(tab.host));
const profilesFor = cwd => {
  try { return (loadToolSettings('workbench-run-profiles-v1')[terminalFolderKey(cwd)] ?? []).filter(p => p?.command); }
  catch { return []; }
};

// ── 구성(새 파이프라인, O5) ─────────────────────────────────
// 2단(폭 ≥ 760px): 왼쪽은 단계 편집, 오른쪽은 흐름 미리보기·즉시 검사·시작 전 요약. 좁으면 미리보기가 아래로 간다.
const draft = { cwd: '', cwdCustom: false, goal: '', presetId: '', steps: [], autoAdvance: false, allowFallback: true, maxRetries: 1, open: false };
const expandedSteps = new WeakSet();
let modelPop = null;
// 새 화면에서는 구성을 창(compose.mjs)이 그린다. 단계 편집기를 찾을 자리만 바꿔 준다.
let composeRoot = null;
const composeHost = () => composeRoot ?? tab?.host;

function loadPreset(id) {
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const preset = presets.find(p => p.id === id) ?? presets[0];
  draft.presetId = preset.id;
  draft.steps = preset.steps.map(step => structuredClone(step));
}

const kindIcons = { agent: 'agents', verify: 'list-checks', parallel: 'branch' };
const gateOn = (step, index) => index > 0 && (step.gate ?? !draft.autoAdvance);
const modelName = step => {
  if (step.kind !== 'agent') return '';
  const raw = (step.modelFor ?? step.provider) === step.provider ? step.model : '';
  return raw ? (window.hermitAgents?.displayModel?.(step.provider, raw) || raw) : 'CLI 기본값';
};
const effortName = step => (step.kind === 'agent' && step.effort && (step.modelFor ?? step.provider) === step.provider ? step.effort : '');

function moveStep(from, to, rerender, focusSelector) {
  if (to < 0 || to >= draft.steps.length || from === to) return;
  const [item] = draft.steps.splice(from, 1);
  draft.steps.splice(to, 0, item);
  rerender();
  if (focusSelector) requestAnimationFrame(() => composeHost()?.querySelector(`.orch-step[data-index="${to}"] ${focusSelector}`)?.focus());
}

// 에이전트 마크 + 모델 칩: 누르면 에이전트 고르기와 모델·추론(E1과 같은 팝오버).
function agentChip(step, index, rerender, lane = null) {
  const provider = lane === null ? step.provider : step.providers?.[lane];
  const chip = el('button', 'orch-step-agent');
  chip.type = 'button';
  const tile = window.hermitGlyphs?.agentTile?.(provider, { size: 14, tile: false });
  if (tile) chip.append(tile);
  chip.append(el('span', 'orch-step-agent-name', lane === null ? modelName(step) : agentLabel(provider)));
  const effort = lane === null ? effortName(step) : '';
  if (effort) chip.append(el('span', 'orch-step-effort', effort));
  chip.append(el('span', 'orch-step-caret', '▾'));
  chip.setAttribute('aria-label', `${index + 1}단계 ${lane === null ? '' : (lane + 1) + '번 '}에이전트 ${agentLabel(provider)}${lane === null ? ' · 모델 ' + modelName(step) : ''}`);
  chip.setAttribute('aria-haspopup', 'menu');
  chip.onclick = event => {
    event.stopPropagation();
    const rect = chip.getBoundingClientRect();
    const pick = id => () => {
      if (lane === null) {
        step.provider = id;
        if (step.modelFor && step.modelFor !== id) { delete step.model; delete step.effort; delete step.modelFor; }
      } else step.providers[lane] = id;
      rerender();
    };
    const entries = agentIds().map(id => [(id === provider ? '✓ ' : '') + (window.hermitAgents?.name?.(id) || agentLabel(id)), pick(id)]);
    if (lane === null) entries.push(null, ['모델·추론…', () => openModelPopover(step, index, rerender)]);
    showContextMenu(entries, rect.left, rect.bottom + 4, `${index + 1}단계 에이전트`);
  };
  return chip;
}

function openModelPopover(step, index, rerender) {
  modelPop?.destroy?.();
  modelPop = null;
  const row = composeHost()?.querySelector(`.orch-step[data-index="${index}"]`);
  const trigger = row?.querySelector('.orch-step-agent');
  if (!row || !trigger) return;
  row.querySelector('.orch-model-popover')?.remove();
  const popover = el('div', 'composer-model-popover orch-model-popover');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', `${index + 1}단계 모델 및 추론 수준`);
  popover.hidden = true;
  row.append(popover);
  modelPop = createModelPopoverController({
    popoverEl: popover,
    triggerEl: trigger,
    mode: 'composer',
    getContext: () => ({ provider: step.provider, model: (step.modelFor ?? step.provider) === step.provider ? step.model ?? null : null, effort: effortName(step) || null, permission: 'default', session: null, pane: null }),
    onConfigChange: patch => {
      if ('model' in patch) { if (patch.model) step.model = patch.model; else delete step.model; }
      if ('effort' in patch) { if (patch.effort) step.effort = patch.effort; else delete step.effort; }
      step.modelFor = step.provider;
      modelPop?.close();
      rerender();
    }
  });
  modelPop.open();
}

function stepEditor(step, index, rerender) {
  const row = el('li', 'orch-step');
  row.dataset.kind = step.kind;
  row.dataset.index = String(index);
  const expanded = expandedSteps.has(step);
  const head = el('div', 'orch-step-head');

  const handle = el('span', 'orch-step-handle', '≡');
  handle.title = '끌어서 순서 바꾸기 (Alt+↑/↓)';
  handle.setAttribute('aria-hidden', 'true');
  row.draggable = true;
  row.ondragstart = event => { event.dataTransfer.setData('text/x-hermit-step', String(index)); event.dataTransfer.effectAllowed = 'move'; row.dataset.dragging = 'true'; };
  row.ondragend = () => { delete row.dataset.dragging; };
  row.ondragover = event => { if (event.dataTransfer.types.includes('text/x-hermit-step')) { event.preventDefault(); row.dataset.dropTarget = 'true'; } };
  row.ondragleave = () => { delete row.dataset.dropTarget; };
  row.ondrop = event => {
    event.preventDefault();
    delete row.dataset.dropTarget;
    const from = Number(event.dataTransfer.getData('text/x-hermit-step'));
    if (Number.isInteger(from)) moveStep(from, index, rerender);
  };
  // 키보드: 단계 안 어디서든 Alt+↑/↓로 순서를 바꾼다(포커스는 같은 칸을 따라간다).
  row.addEventListener('keydown', event => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const cls = [...(event.target.classList ?? [])].map(name => '.' + name).join('') || event.target.tagName.toLowerCase();
    moveStep(index, index + (event.key === 'ArrowUp' ? -1 : 1), rerender, cls);
  });

  const disclose = el('button', 'orch-step-disclose', expanded ? '▾' : '▸');
  disclose.type = 'button';
  disclose.setAttribute('aria-expanded', String(expanded));
  disclose.setAttribute('aria-label', `${index + 1}단계 지시 ${expanded ? '접기' : '펼치기'}`);
  disclose.onclick = () => { if (expanded) expandedSteps.delete(step); else expandedSteps.add(step); rerender(); };

  const title = document.createElement('input');
  title.className = 'orch-step-title';
  title.value = step.title;
  title.setAttribute('aria-label', (index + 1) + '단계 이름');
  title.oninput = () => { step.title = title.value; schedulePreview(); };

  const kind = select(Object.entries(kindLabels), step.kind);
  kind.className = 'orch-step-kind';
  kind.title = kindLabels[step.kind];
  kind.setAttribute('aria-label', (index + 1) + '단계 종류');
  kind.onchange = () => {
    step.kind = kind.value;
    if (step.kind === 'parallel' && !Array.isArray(step.providers)) step.providers = ['claude', 'codex'];
    rerender();
  };
  const kindIcon = el('span', 'orch-step-kind-icon');
  window.setPanelIcon?.(kindIcon, kindIcons[step.kind] ?? 'agents');

  const who = el('div', 'orch-step-who');
  if (step.kind === 'agent') who.append(agentChip(step, index, rerender));
  else if (step.kind === 'parallel') who.append(agentChip(step, index, rerender, 0), agentChip(step, index, rerender, 1));
  else {
    const profiles = profilesFor(draft.cwd);
    if (!profiles.length) who.append(el('span', 'orch-warn', '실행 프로필 없음'));
    else {
      const picked = profiles.find(p => p.name === step.profileName) ?? profiles[0];
      step.profileName = picked.name;
      const profile = select(profiles.map(p => [p.name, p.name + ' · ' + p.command]), picked.name);
      profile.setAttribute('aria-label', (index + 1) + '단계 실행 프로필');
      profile.onchange = () => { step.profileName = profile.value; schedulePreview(); };
      who.append(profile);
    }
  }

  const gate = document.createElement('input');
  gate.type = 'checkbox';
  gate.checked = gateOn(step, index);
  gate.disabled = !index;
  gate.onchange = () => { step.gate = gate.checked; schedulePreview(); };
  const gateLabel = el('label', 'orch-check orch-step-gate');
  gateLabel.title = index ? '이 단계를 시작하기 전에 승인을 받습니다' : '첫 단계는 바로 시작합니다';
  gateLabel.append(gate, document.createTextNode('승인'));

  const more = el('button', 'ghost orch-step-more', '⋯');
  more.type = 'button';
  more.setAttribute('aria-label', `${index + 1}단계 다른 동작`);
  more.setAttribute('aria-haspopup', 'menu');
  more.onclick = event => {
    event.stopPropagation();
    const rect = more.getBoundingClientRect();
    showContextMenu([
      [expanded ? '지시 접기' : '지시 편집', () => disclose.click()],
      ['위로 (Alt+↑)', () => moveStep(index, index - 1, rerender), index === 0],
      ['아래로 (Alt+↓)', () => moveStep(index, index + 1, rerender), index === draft.steps.length - 1],
      null,
      ['역할로 저장', () => {
        orchestrator().upsertRole({ ...step, id: undefined });
        toast(`'${step.title}' 역할을 저장했습니다. 단계 추가에서 고를 수 있습니다.`);
        rerender();
      }],
      ['빼기', () => { draft.steps.splice(index, 1); rerender(); }, draft.steps.length <= 1]
    ], rect.left, rect.bottom + 4, `${index + 1}단계`);
  };

  // 두 줄 고정: 위는 순서·이름·⋯, 아래는 종류·에이전트(모델)·승인. 좁은 열에서도 칸이 제멋대로 접히지 않는다.
  const line1 = el('div', 'orch-step-line');
  line1.append(handle, el('span', 'orch-step-index', String(index + 1)), disclose, title, more);
  const line2 = el('div', 'orch-step-line orch-step-line-sub');
  line2.append(kindIcon, kind, who, gateLabel);
  head.append(line1, line2);
  row.append(head);
  if (expanded) {
    const instruction = document.createElement('textarea');
    instruction.rows = 3;
    instruction.value = step.instruction ?? '';
    instruction.placeholder = step.kind === 'verify' ? '(검증 단계는 실행 프로필의 명령을 돌립니다)' : '이 단계 지시';
    instruction.disabled = step.kind === 'verify';
    instruction.setAttribute('aria-label', (index + 1) + '단계 지시');
    instruction.oninput = () => { step.instruction = instruction.value; };
    row.append(instruction);
  } else if (step.instruction) {
    const preview = el('p', 'orch-step-instruction', step.instruction.split(/\r?\n/, 1)[0].slice(0, 140));
    preview.onclick = () => disclose.click();
    row.append(preview);
  }
  return row;
}

// 작업 폴더: 열린 공간과 worktree를 고르는 상자가 기본. 경로 직접 입력은 '직접 입력…'으로만 연다.
function folderOptions() {
  const seen = new Map();
  const items = typeof terminalItems === 'function' ? terminalItems() : [];
  const draftKey = draft.cwd ? folderKey(draft.cwd) : '';
  for (const item of items) {
    if (!item.cwd) continue;
    const key = folderKey(item.cwd);
    if (seen.has(key)) continue;
    // 지금 고른 폴더와 같은 곳이면 값은 고른 글자 그대로 둔다(select 값이 맞도록).
    seen.set(key, [key === draftKey ? draft.cwd : item.cwd, [item.project || window.hermitRunCard?.spaceOf?.(item.cwd) || item.cwd, item.branch].filter(Boolean).join(' / ')]);
  }
  if (draftKey && !seen.has(draftKey)) seen.set(draftKey, [draft.cwd, draft.cwd]);
  return [...seen.values()];
}

function folderField(rerender) {
  const wrap = el('div', 'orch-folder');
  const options = folderOptions();
  const custom = draft.cwdCustom || !options.length;
  // 상자에 보이는 폴더와 실제 값이 어긋나지 않게: 아직 비었으면 첫 공간을 고른다.
  if (!custom && !draft.cwd) draft.cwd = options[0][0];
  const picker = select([...options, ['__custom__', '직접 입력…']], custom ? '__custom__' : draft.cwd);
  picker.setAttribute('aria-label', '작업 폴더');
  picker.title = draft.cwd;
  picker.onchange = () => {
    if (picker.value === '__custom__') { draft.cwdCustom = true; rerender(); requestAnimationFrame(() => tab?.host.querySelector('.orch-folder input')?.focus()); return; }
    draft.cwdCustom = false;
    draft.cwd = picker.value;
    rerender();
  };
  wrap.append(picker);
  if (custom) {
    const cwd = document.createElement('input');
    cwd.value = draft.cwd;
    cwd.placeholder = 'C:\\…\\project';
    cwd.setAttribute('aria-label', '작업 폴더 경로');
    cwd.onchange = () => { draft.cwd = cwd.value.trim(); rerender(); };
    wrap.append(cwd);
  }
  return field('작업 폴더', wrap);
}

// 즉시 검사(경고만): 같은 폴더 병렬 실행, 프로필 없는 검증, 한도가 소진된 에이전트.
function composeWarnings() {
  const out = [];
  const key = folderKey(draft.cwd);
  if (draft.cwd) {
    const clash = orchestrator().getRuns().find(run => !['completed', 'failed', 'aborted'].includes(run.status) && folderKey(run.cwd) === key);
    if (clash) out.push(`같은 폴더에서 '${String(clash.goal).split(/\r?\n/, 1)[0].slice(0, 40)}' 실행이 진행 중입니다. 끝나기 전에는 시작할 수 없습니다.`);
    if (draft.steps.some(step => step.kind === 'parallel')) out.push(...orchestrator().environmentWarnings(draft.cwd));
  }
  if (draft.steps.some(step => step.kind === 'verify') && !profilesFor(draft.cwd).length) {
    out.push("검증 단계에 쓸 실행 프로필이 이 폴더에 없습니다. 그대로 시작하면 그 단계는 '검사 건너뜀(프로필 없음)'으로 기록됩니다.");
  }
  const usage = window.hermitAgentUsage?.state ?? {};
  const providers = new Set(draft.steps.flatMap(step => step.kind === 'agent' ? [step.provider] : step.kind === 'parallel' ? step.providers ?? [] : []));
  for (const provider of providers) {
    const left = providerRemainingPercent(provider, usage.data, usage.agyExhausted);
    const pinned = draft.steps.some(step=>step.provider===provider && step.model);
    if (left !== null && left <= 0) out.push(`${agentLabel(provider)} 한도가 소진됐습니다${pinned ? '(고정 모델은 자동 대체하지 않습니다)' : draft.allowFallback ? '(자동 대체 가능)' : ''}.`);
  }
  return out;
}

// 시작 전 요약: "3단계 · Claude(Opus 5.5) → Codex(GPT-5.4) → 검증 · 승인 2회 · 작업 폴더 feat/login"
function composeSummary() {
  const parts = draft.steps.map(step => step.kind === 'verify' ? '검증'
    : step.kind === 'parallel' ? (step.providers ?? []).map(agentLabel).join('·') + ' 병렬'
      : `${agentLabel(step.provider)}${step.model && (step.modelFor ?? step.provider) === step.provider ? '(' + modelName(step) + ')' : ''}`);
  const gates = draft.steps.filter((step, index) => gateOn(step, index)).length;
  const folder = folderOptions().find(([cwd]) => folderKey(cwd) === folderKey(draft.cwd))?.[1] ?? window.hermitRunCard?.spaceOf?.(draft.cwd) ?? '';
  const sessions = [...panes.values()].map(pane=>window.hermitSessions?.get?.(pane.id)).filter(Boolean);
  const estimate = workflowCost(draft.steps, sessions);
  return [`${draft.steps.length}단계`, parts.join(' → '), gates ? `승인 ${gates}회` : '승인 없음', folder ? `작업 폴더 ${folder}` : '작업 폴더 없음', draft.allowFallback ? (draft.steps.some(s=>s.model) ? '고정 모델 제외 자동 대체' : '자동 대체 허용') : '자동 대체 끔', workflowCostLabel(estimate)].join(' · ');
}

function flowPreview() {
  const box = el('aside', 'orch-compose-side');
  box.setAttribute('aria-label', '흐름 미리보기');
  box.append(el('h4', '', '흐름 미리보기'));
  const list = el('ol', 'orch-flow-preview');
  draft.steps.forEach((step, index) => {
    if (gateOn(step, index)) list.append(el('li', 'orch-flow-gate', '승인'));
    const item = el('li', 'orch-flow-step');
    item.dataset.kind = step.kind;
    const chip = el('span', 'run-chip');
    chip.append(el('span', 'run-chip-title', `${index + 1}. ${step.title || '(이름 없음)'}`));
    const providers = step.kind === 'agent' ? [step.provider] : step.kind === 'parallel' ? step.providers ?? [] : [];
    for (const provider of providers) {
      const tile = window.hermitGlyphs?.agentTile?.(provider, { size: 12, tile: false });
      if (tile) chip.append(tile);
    }
    if (step.kind === 'agent') chip.append(el('span', 'run-chip-model', modelName(step)));
    if (step.kind === 'verify') chip.append(el('span', 'run-chip-detail', '검사 · ' + (step.profileName || '실행 프로필')));
    item.append(chip);
    list.append(item);
  });
  const warnings = el('ul', 'orch-warnings');
  for (const warning of composeWarnings()) warnings.append(el('li', '', warning));
  box.append(list, warnings, el('p', 'orch-summary', composeSummary()));
  return box;
}

let previewFrame = 0;
function schedulePreview() {
  if (previewFrame) return;
  previewFrame = requestAnimationFrame(() => {
    previewFrame = 0;
    const side = tab?.host.querySelector('.orch-compose-side');
    if (side) side.replaceWith(flowPreview());
  });
}

function savePresetDialog(rerender) {
  const content = window.toolDialog?.('프리셋으로 저장');
  if (!content) return;
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const preset = presets.find(p => p.id === draft.presetId);
  const form = el('form', 'tool-form');
  const name = document.createElement('input');
  name.placeholder = '프리셋 이름';
  name.value = preset && !preset.builtin ? preset.name : '';
  name.setAttribute('aria-label', '저장할 프리셋 이름');
  const scope = select([['global', '모든 프로젝트'], ['project', '이 프로젝트만']], preset && !preset.builtin && preset.scope !== 'global' ? 'project' : 'global');
  scope.setAttribute('aria-label', '프리셋 범위');
  scope.disabled = !draft.cwd;
  const error = el('p', 'orch-feedback');
  const save = el('button', 'primary', '저장');
  save.type = 'submit';
  form.append(name, scope, error, save);
  form.onsubmit = event => {
    event.preventDefault();
    const value = name.value.trim();
    if (!value) { error.textContent = '프리셋 이름을 적으세요.'; name.focus(); return; }
    const scopeKey = scope.value === 'project' && draft.cwd ? projectKey(draft.cwd) : 'global';
    const same = orchestrator().presetsFor(projectKey(draft.cwd || '')).find(p => !p.builtin && p.name === value);
    orchestrator().upsertPreset({ id: same?.id, name: value, description: '', scope: scopeKey, steps: draft.steps });
    const saved = orchestrator().presetsFor(projectKey(draft.cwd || '')).find(p => p.name === value && !p.builtin);
    if (saved) draft.presetId = saved.id;
    toast(`'${value}' 프리셋을 저장했습니다.`);
    window.toolsDialog?.close?.();
    document.getElementById('workbench-tools-dialog')?.close?.();
    rerender();
  };
  content.append(form);
  name.focus();
}

// 초안대로 시작한다. 구성 화면이 무엇이든(이전 화면의 카드·새 화면의 창) 여기 하나만 부른다.
async function startDraft(area) {
  const steps = draft.steps.map(step => ({ ...step }));
  const profiles = profilesFor(draft.cwd);
  // D2: 프로필이 없는 검증 단계는 막지 않고 '검사 건너뜀(프로필 없음)'으로 기록한다(작업 완료와 검사 결과를 나눈다).
  const unchecked = [];
  for (const step of steps.filter(item => item.kind === 'verify')) {
    const profile = profiles.find(p => p.name === step.profileName) ?? profiles[0];
    if (!profile) { Object.assign(step, { command: '', profileName: '' }); unchecked.push(step.title); continue; }
    Object.assign(step, { command: profile.command, profileName: profile.name });
  }
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const run = await orchestrator().startRun({
    presetId: draft.presetId, presetName: presets.find(p => p.id === draft.presetId)?.name, goal: draft.goal, cwd: draft.cwd, steps,
    autoAdvance: draft.autoAdvance, allowFallback: draft.allowFallback, maxRetries: draft.maxRetries, ...(area ? { area } : {})
  }).catch(error => { report(error); return null; });
  if (run && unchecked.length) window.toast?.(`실행 프로필이 없어 '${unchecked.join(', ')}' 단계는 검사 건너뜀(프로필 없음)으로 기록됩니다.`, { kind: 'warn', timeout: 7000 });
  return run;
}

function composer() {
  const box = el('section', 'orch-compose');
  box.setAttribute('aria-label', '새 파이프라인');
  const rerender = () => { modelPop?.destroy?.(); modelPop = null; box.replaceWith(composer()); };
  if (!draft.steps.length) loadPreset(draft.presetId);
  const presets = orchestrator().presetsFor(projectKey(draft.cwd || ''));
  const preset = presets.find(p => p.id === draft.presetId);

  const top = el('div', 'orch-compose-top');
  const presetSelect = select(presets.map(p => [p.id, p.name + (p.builtin ? '' : p.scope === 'global' ? ' (내 프리셋)' : ' (이 프로젝트)')]), draft.presetId);
  presetSelect.onchange = () => { loadPreset(presetSelect.value); rerender(); };
  top.append(field('프리셋', presetSelect, preset?.description), folderField(rerender));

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
    input.onchange = () => { draft[key] = input.checked; rerender(); };
    const wrap = el('label', 'orch-check');
    wrap.append(input, document.createTextNode(textValue));
    return wrap;
  };
  const retries = select([[0, '재시도 안 함'], [1, '검증 실패 시 1회 되돌림'], [2, '2회'], [3, '3회']].map(([v, t]) => [String(v), t]), String(draft.maxRetries));
  retries.setAttribute('aria-label', '검증 실패 재시도');
  retries.onchange = () => { draft.maxRetries = Number(retries.value); };
  options.append(check('승인 없는 단계는 5초 뒤 자동 시작', 'autoAdvance'), check('한도 소진·실패 시 다른 에이전트로 대체', 'allowFallback'), retries);

  const feedback = el('p', 'orch-feedback');
  feedback.setAttribute('role', 'status');

  const actions = el('div', 'orch-actions');
  const start = button('파이프라인 시작', async () => {
    if (!draft.goal.trim() || !draft.cwd) { feedback.textContent = '작업 폴더와 전체 목표를 적으세요.'; return; }
    start.disabled = true;
    const run = await startDraft();
    start.disabled = false;
    if (run) { draft.goal = ''; draft.open = false; render(); }
  });
  start.className = 'primary';
  const more = el('button', 'ghost orch-compose-more', '⋯');
  more.type = 'button';
  more.setAttribute('aria-label', '구성 다른 동작');
  more.setAttribute('aria-haspopup', 'menu');
  more.onclick = event => {
    event.stopPropagation();
    const rect = more.getBoundingClientRect();
    showContextMenu([
      ['프리셋으로 저장…', () => savePresetDialog(rerender)],
      preset && !preset.builtin ? ['이 프리셋 지우기', () => { orchestrator().removePreset(preset.id); loadPreset(''); rerender(); }] : null
    ], rect.left, rect.bottom + 4, '구성');
  };
  const cancel = button('닫기', () => { modelPop?.destroy?.(); modelPop = null; draft.open = false; render(); });
  cancel.className = 'ghost';
  actions.append(start, more, cancel);

  const main = el('div', 'orch-compose-main');
  main.append(top, field('전체 목표', goal), list, addRole, options);
  const side = flowPreview();
  const grid = el('div', 'orch-compose-grid');
  grid.append(main, side);
  box.append(el('h3', '', '새 파이프라인'), grid, feedback, actions);
  return box;
}

// ── 실행 목록 ───────────────────────────────────────────────
// 실행 타임라인(Phase 4): 단계 시작·완료·실패·승인 대기·고르기·끊김·중단을 시각·시작부터 지난 시간·걸린 시간과 함께.
const openTimelines = new Set();
const clock = ms => durationText(ms);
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
  for (const text of ['단계', '에이전트', '턴', '입력 / 출력', '시도 비용']) head.append(el('th', '', text));
  table.append(head);
  for (const row of rows) {
    const tr = el('tr');
    const info = row.taskId ? window.taskSessionInfo?.(row.taskId) : null;
    const session = info?.pane?.id ? window.hermitSessions?.get?.(info.pane.id) : null;
    const known = session && Number.isFinite(session.turns);
    tr.append(el('td', '', row.title), el('td', '', row.who), el('td', '', known ? String(session.turns) : '기록 없음'),
      el('td', '', known ? `${shortTokens(session.input)} / ${shortTokens(session.output)}` : '—'));
    const totals=attemptTotals(row.history);
    const cost=totals.totalUsd===null ? '미확인' : '$'+totals.totalUsd.toFixed(4);
    const cell=el('td','',cost);
    cell.title=row.history.map(h=>[h?.attemptId,h?.promptChars!=null?h.promptChars+'자':'',
      h?.usage?.usd!=null?'$'+h.usage.usd.toFixed(4):'미확인'].filter(Boolean).join(' · ')).join('\n');
    tr.append(cell);
    table.append(tr);
  }
  content.append(table, el('p', 'orch-hint', '턴과 토큰은 열린 세션의 누계입니다. 비용은 기록된 시도의 API 환산 추정치입니다.'));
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
    history:step.kind==='parallel' ? step.lanes.map(l=>l.metrics) : step.history ?? [],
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
// D2: 검사 결과 칩(검사 실패·건너뜀·통과)은 상태 칩과 따로 '작업 완료 · 검사 …' 구분으로 거른다.
const FILTERS = [['all', '전체'], ['attention', '응답 필요'], ['live', '진행 중'], ['failed', '실패'], ['done', '끝남'], ...CHECK_FILTERS.map(([id, label]) => [id, label])];
const isCheckFilter = id => String(id).startsWith('check-');
const passesCheck = entry => !isCheckFilter(view.filter) || matchesCheckFilter(entry.verify, view.filter);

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
    entry.verify = verifyResult(entry.run);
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
    done: visible.filter(entry => entry.bucket === 'past').length,
    ...Object.fromEntries(CHECK_FILTERS.map(([id]) => [id, visible.filter(entry => matchesCheckFilter(entry.verify, id)).length]))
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

// O6: 진행 중인 흐름 상태 한 줄씩(예: 대기열 2건 대기). 누르면 그 작업의 대기열 창을 연다.
function flowStatusRows() {
  const turns = window.hermitAgentTurns;
  if (!turns?.getQueue || typeof tasks === 'undefined' || !Array.isArray(tasks)) return null;
  const rows = [];
  for (const task of tasks) {
    const count = turns.getQueue(task.id).length;
    if (!count) continue;
    const paused = turns.isPaused?.(task.id);
    const row = el('li', 'orch-flow-row');
    row.dataset.taskId = task.id;
    const open = button(`${task.name} · 대기열 ${count}건 ${paused ? '일시 정지' : '대기'}`, () => turns.showQueueDialog(task));
    open.className = 'ghost orch-flow-open';
    row.append(open);
    rows.push(row);
  }
  if (!rows.length) return null;
  const list = el('ul', 'orch-flow-status');
  list.setAttribute('aria-label', '진행 중인 흐름');
  list.append(...rows);
  return list;
}

function section(title, className, items, emptyText) {
  const box = el('section', 'orch-runs ' + className);
  box.append(el('h3', '', `${title} (${items.length})`));
  if (!items.length && emptyText) box.append(el('p', 'orch-empty', emptyText));
  return box;
}

// 실행 칸들(응답 필요 · 진행 중 · 지난 실행). 구성 중에도 입력을 지우지 않고 이 부분만 새로 그린다.
function listSections(list) {
  const visible = list.filter(matches).filter(passesCheck);
  const out = [];
  const show = id => view.filter === 'all' || isCheckFilter(view.filter) || view.filter === id;
  const attention = visible.filter(entry => entry.bucket === 'attention' && (view.filter !== 'failed' || entry.state === 'failed'));
  if ((show('attention') || view.filter === 'failed') && (attention.length || (view.filter !== 'all' && !isCheckFilter(view.filter)))) {
    const box = section(view.filter === 'failed' ? '실패' : '응답 필요', 'orch-attention', attention, '조건에 맞는 실행이 없습니다.');
    for (const entry of attention) box.append(cardFor(entry));
    out.push(box);
  }
  if (show('live')) {
    const live = visible.filter(entry => entry.bucket === 'live');
    const box = section('진행 중', 'orch-live', live, view.filter === 'all' ? '진행 중인 실행이 없습니다.' : '조건에 맞는 실행이 없습니다.');
    for (const entry of live) box.append(cardFor(entry));
    const flows = flowStatusRows();
    if (flows) {
      box.querySelector(':scope > .orch-empty')?.remove();
      box.append(flows);
    }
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
  // 새 화면: 여기에는 끝난 실행만 둔다. 순서(프리셋) 고르기와 설명은 여러 단계로 시키는 창에 있다(v3 6.3).
  if (window.hermitUi?.isNext()) {
    const empty = el('section', 'orch-runs orch-welcome');
    const start = button('여러 단계로 시키기…', () => window.hermitCompose.open());
    start.className = 'ghost orch-welcome-link';
    const links = el('div', 'orch-welcome-links');
    links.append(start);
    empty.append(el('p', 'orch-welcome-text', '끝난 실행이 여기에 남습니다.'), links);
    return empty;
  }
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
  if (!list.length && !draft.open) {
    inner.append(welcome());
    const flows = flowStatusRows();
    if (flows) {
      const box = section('진행 중인 흐름', 'orch-live', [], '');
      box.querySelector('h3').textContent = '진행 중인 흐름';
      box.append(flows);
      inner.append(box);
    }
  } else if (list.length) {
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
    // 카드 자체(J/K로 옮겨 온 포커스)도 다시 그린 뒤 같은 카드로 돌려놓는다.
    const target = cls && host ? [host, ...host.querySelectorAll('button, input')].find(node => (node.className || node.tagName) === cls) : null;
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
  // O6: 흐름 4개(이어받기·대기열·교차 검토·턴 기록)는 터미널 메뉴와 팔레트로 옮겼다. 여기에는 진행 중인 흐름의 상태만 둔다.
  top.append(el('h2', '', '오케스트레이션'), newRun);
  const inner = el('div', 'orch-inner');
  inner.dataset.cardNav = '';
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
  if (!matches(entry) || !passesCheck(entry) || (view.filter !== 'all' && !isCheckFilter(view.filter) && !(view.filter === entry.bucket || (view.filter === 'failed' && entry.state === 'failed') || (view.filter === 'done' && entry.bucket === 'past')))) {
    view.filter = 'all';
    view.space = '';
    view.query = '';
  }
  if (entry.bucket === 'past') view.expanded.add(runId);
  render();
  return tab?.host.querySelector(`.orch-run[data-run-id="${CSS.escape(runId)}"]`) ?? null;
}

function openOrchestration({ compose = false, cwd, presetId, area = workAreaFor(), saved } = {}) {
  if (window.hermitUi?.isNext()) {
    // 새 화면: 새로 시키는 일은 어디서 열어도 같은 창이다.
    if (compose) return window.hermitCompose.open({ cwd, presetId, area });
    return window.hermitControl.open({ view: 'runs', saved });
  }
  if (compose) prepareCompose({ cwd, presetId });
  return openTab({ compose, area, saved });
}
function prepareCompose({ cwd, presetId }) {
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
function createTab(embedded = null) {
  const host = el('section', 'work-document orchestration');
  host.setAttribute('aria-label', '오케스트레이션');
  tab = { name: '오케스트레이션', icon: 'list-checks', host, orchestration: true, embedded };
  tab.onShow = () => render();
  tab.onClose = () => { tab = null; };
  return tab;
}
function openTab({ compose, area, saved }) {
  if (tabOpen()) {
    if (!saved) activateWorkAreaTab(tab);
    render();
    if (compose) tab.host.querySelector('.orch-goal')?.focus();
    return tab;
  }
  const { host } = createTab();
  attachWorkAreaTab(tab, area, !saved);
  render();
  if (!saved) activateWorkAreaTab(tab);
  if (compose) host.querySelector('.orch-goal')?.focus();
  return tab;
}

document.addEventListener('hermit-pipeline-change', schedule);
document.addEventListener('hermit-dag-change', schedule);
document.addEventListener('hermit-turns-queue-changed', schedule);
export const orchestrationPart = { create: createTab, render, newRunMenu };
// 새 화면의 구성 창이 쓰는 것: 초안과 단계 편집·검사·시작은 이전 화면과 같은 코드다.
export const composePart = {
  draft, prepare: prepareCompose, loadPreset, stepEditor, expandedSteps, folderOptions, profilesFor, warnings: composeWarnings, start: startDraft, savePreset: savePresetDialog, gateOn, modelName, agentLabel,
  setRoot: root => { composeRoot = root; if (!root) { modelPop?.destroy?.(); modelPop = null; } }
};
window.hermitOrchestrationView = { reveal };
Object.assign(window, { openOrchestration });
