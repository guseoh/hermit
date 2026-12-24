// 여러 단계로 시키기(설계 H-15, 새 화면): 어디서 열어도 같은 창 하나.
// 무엇을 할지 먼저 적고, 방식 셋 가운데 고르고, 시작한다. 단계는 카드로 보이고 눌러야 편집기가 열린다.
// 초안·프리셋·단계 편집·검사·시작은 이전 화면과 같은 코드(orchestration.mjs의 composePart)를 쓴다.
/* global projectKey, showContextMenu, terminalItems */
import { el, icon } from '../ui/morph.mjs';
import { providerRemainingPercent } from '../agents/quota-watch.mjs';
import { sameFolderWorking } from '../core/control-model.mjs';
import { composePart } from './orchestration.mjs';

const { draft } = composePart;
const MODES = [
  { id: 'review', title: '구현하고 검토' },
  { id: 'compete', title: '둘이 경쟁', preset: 'parallel-compare-verify' },
  { id: 'lead', title: '리드가 나누기' }
];
let onStart = null;
let root = null, card = null, selected = null, details = false, lead = false, area = null, back = null;

const orchestrator = () => window.hermitOrchestrator;
const presets = () => orchestrator().presetsFor(projectKey(draft.cwd || ''));
const modeOf = () => (lead ? 'lead' : draft.steps.some(step => step.kind === 'parallel') ? 'compete' : 'review');
// 검증 명령이 있는 폴더면 검증까지, 없으면 검토까지 한다.
const reviewPreset = () => (composePart.profilesFor(draft.cwd).length ? 'implement-review-verify' : 'implement-review');

function setMode(id) {
  lead = id === 'lead';
  selected = null;
  if (!lead) composePart.loadPreset(MODES.find(mode => mode.id === id).preset ?? reviewPreset());
  render();
}
function limitText() {
  const usage = window.hermitAgentUsage?.state ?? {};
  const providers = [...new Set(draft.steps.flatMap(step => (step.kind === 'agent' ? [step.provider] : step.kind === 'parallel' ? step.providers ?? [] : [])))];
  const known = providers.map(id => [id, providerRemainingPercent(id, usage.data, usage.agyExhausted)]).filter(([, left]) => left !== null && left !== undefined);
  return known.length ? known.map(([id, left]) => `${composePart.agentLabel(id)} ${Math.round(left)}%`).join(', ') + ' 남음' : '';
}
function notes() {
  const items = [];
  const limit = limitText();
  if (limit) items.push(el('span', {}, icon('gauge'), limit));
  const busy = sameFolderWorking(terminalItems(), draft.cwd).length;
  const warnings = composePart.warnings();
  // 같은 폴더의 파이프라인은 시작을 막는 까닭이므로 그 말이 먼저다.
  if (busy && !warnings.some(text => text.startsWith('같은 폴더에서'))) warnings.unshift(`같은 폴더에서 다른 작업 ${busy}개가 돌고 있음`);
  for (const text of warnings) items.push(el('span', { data: { tone: 'warn' } }, icon('alert'), text));
  return el('div', { class: 'cp-notes', role: 'status' }, items);
}

function stepCard(step, index) {
  const profile = composePart.profilesFor(draft.cwd).find(item => item.name === step.profileName) ?? composePart.profilesFor(draft.cwd)[0];
  const sub = step.kind === 'verify' ? profile?.command ?? '실행 프로필이 없어 건너뜀'
    : step.kind === 'parallel' ? (step.providers ?? []).map(composePart.agentLabel).join('와 ') + ', 각자 worktree'
      : [composePart.agentLabel(step.provider), composePart.modelName(step)].filter((text, at, all) => text && all.indexOf(text) === at).join(', ');
  const marks = step.kind === 'verify' ? [icon('list-checks')] : (step.kind === 'parallel' ? step.providers ?? [] : [step.provider]).map(id => window.hermitSidePanel.mark(id, { size: 16 }));
  return el('button', { class: 'cp-step', 'aria-expanded': String(selected === step), 'aria-label': `${index + 1}단계 ${step.title}, ${sub}. 눌러서 고치기`, onclick: () => { selected = selected === step ? null : step; render('.cp-step[aria-expanded=true]'); } },
    el('span', { class: 'cp-step-head' }, marks, el('strong', {}, step.title || '이름 없음'), icon('chevron-down')), el('span', { class: 'cp-step-sub' }, sub));
}
function stepsRow() {
  const nodes = [];
  draft.steps.forEach((step, index) => {
    if (index) nodes.push(el('span', { class: 'cp-link' }, composePart.gateOn(step, index) ? '승인' : ''));
    nodes.push(stepCard(step, index));
  });
  nodes.push(el('button', { class: 'nx-icon cp-add', title: '단계 더하기', 'aria-label': '단계 더하기', 'aria-haspopup': 'menu', onclick: event => {
    const rect = event.currentTarget.getBoundingClientRect();
    showContextMenu(orchestrator().rolesFor().map(role => [role.title + (role.builtin ? '' : ' (내 역할)'), () => { const { builtin, ...rest } = role; draft.steps.push(structuredClone(rest)); render('.cp-add'); }]), rect.right - 180, rect.bottom + 4, '단계 더하기');
  } }, icon('plus')));
  return el('div', { class: 'cp-steps' }, nodes);
}
function editor() {
  const index = draft.steps.indexOf(selected);
  if (index < 0) return null;
  composePart.expandedSteps.add(selected);
  return el('ol', { class: 'cp-editor' }, composePart.stepEditor(selected, index, () => render()));
}
function choice(name, options, value, onchange) {
  const node = el('select', { 'aria-label': name });
  for (const [id, text] of options) node.append(new Option(text, id));
  node.value = value;
  node.onchange = () => onchange(node.value);
  return el('label', { class: 'cp-field' }, el('span', {}, name), node);
}
function check(name, key) {
  const input = el('input', { type: 'checkbox' });
  input.checked = draft[key];
  input.onchange = () => { draft[key] = input.checked; render(); };
  return el('label', { class: 'cp-check' }, input, name);
}
function detailBox() {
  return el('div', { class: 'cp-details' },
    choice('저장된 순서', presets().map(preset => [preset.id, preset.name + (preset.builtin ? '' : ' (내 프리셋)')]), draft.presetId, id => { composePart.loadPreset(id); selected = null; render(); }),
    choice('검증이 실패하면', [['0', '멈춤'], ['1', '1번 되돌려 다시'], ['2', '2번까지'], ['3', '3번까지']], String(draft.maxRetries), value => { draft.maxRetries = Number(value); }),
    check('승인 없는 단계는 5초 뒤 저절로 시작', 'autoAdvance'), check('한도가 떨어지거나 실패하면 다른 에이전트로', 'allowFallback'),
    el('div', { class: 'cp-share' }, el('button', { class: 'nx-btn', onclick: () => window.hermitPresetShare?.importBundle().then(() => render()).catch(report) }, '순서 가져오기…'),
      el('button', { class: 'nx-btn', onclick: () => window.hermitPresetShare?.exportBundle().catch(report) }, '순서 내보내기…')));
}
function folderPicker() {
  const options = composePart.folderOptions();
  if (!draft.cwd && options.length) draft.cwd = options[0][0];
  const own = draft.cwdCustom || !options.length;
  const node = el('select', { class: 'cp-folder', 'aria-label': '작업 폴더', title: draft.cwd });
  for (const [value, text] of [...options, ['__custom__', '직접 입력…']]) node.append(new Option(text, value));
  node.value = own ? '__custom__' : draft.cwd;
  node.onchange = () => { draft.cwdCustom = node.value === '__custom__'; if (!draft.cwdCustom) draft.cwd = node.value; render(draft.cwdCustom ? '.cp-path' : '.cp-folder'); };
  if (!own) return [node];
  const input = el('input', { class: 'cp-path', placeholder: 'C:\\…\\project', 'aria-label': '작업 폴더 경로' });
  input.value = draft.cwd;
  input.onchange = () => { draft.cwd = input.value.trim(); render(); };
  return [node, input];
}

function render(focus = null) {
  if (!root) return;
  const goal = el('textarea', { class: 'cp-goal', rows: '3', placeholder: '무엇을 할까요? 예: 환불 규칙을 주문 서비스에서 분리하고 테스트도 고쳐 줘.', 'aria-label': '무엇을 할지' });
  goal.value = draft.goal;
  goal.oninput = () => { draft.goal = goal.value; };
  const mode = modeOf();
  const feedback = el('p', { class: 'cp-feedback', role: 'alert' });
  const start = el('button', { class: 'nx-btn primary cp-start' }, lead ? '리드 열기' : '시작');
  start.onclick = async () => {
    if (!draft.goal.trim()) { feedback.textContent = '무엇을 할지 적으세요.'; goal.focus(); return; }
    if (!draft.cwd) { feedback.textContent = '작업 폴더를 고르세요.'; return; }
    start.disabled = true;
    try {
      if (lead) window.hermitAgentChat.openLead({ cwd: draft.cwd, area, initialPrompt: draft.goal });
      else if (!await composePart.start(area)) return;
      draft.goal = '';
      onStart?.();
      close(false);
    } finally { start.disabled = false; }
  };
  const next = el('section', { class: 'cp-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': '여러 단계로 시키기' },
    el('header', { class: 'cp-title' }, el('h2', {}, '여러 단계로 시키기'), el('button', { class: 'nx-icon', title: '닫기 (Esc)', 'aria-label': '닫기', onclick: () => close() }, icon('close'))),
    goal,
    el('div', { class: 'cp-bar' }, folderPicker(), el('div', { class: 'ct-seg', role: 'group', 'aria-label': '방식' }, MODES.map(item => el('button', { 'aria-pressed': String(item.id === mode), data: { mode: item.id }, onclick: () => { setMode(item.id); card.querySelector(`[data-mode="${item.id}"]`)?.focus(); } }, item.title)))),
    lead ? el('p', { class: 'cp-lead' }, '리드와 대화로 일을 나누고, 나눈 계획을 보고 승인하면 동시에 진행합니다. 적은 내용은 입력 칸에 채워 두기만 하고 보내지 않습니다.') : [stepsRow(), editor()],
    lead ? null : el('p', { class: 'cp-about' }, presets().find(preset => preset.id === draft.presetId)?.description ?? ''),
    lead ? null : notes(),
    !lead && details ? detailBox() : null,
    feedback,
    el('footer', { class: 'cp-foot' },
      lead ? null : el('button', { class: 'cp-more', 'aria-expanded': String(details), onclick: () => { details = !details; render('.cp-more'); } }, icon('chevron'), '세부 설정'),
      el('span', { class: 'ct-gap' }), lead ? null : el('button', { class: 'nx-btn cp-save', onclick: () => composePart.savePreset(() => render()) }, '순서 저장'), start));
  const caret = document.activeElement?.classList?.contains('cp-goal') ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  card?.replaceWith(next);
  if (!card) root.append(next);
  card = next;
  if (caret) { goal.focus(); goal.setSelectionRange(...caret); } else if (focus) card.querySelector(focus)?.focus();
}

function onKey(event) {
  if (event.key === 'Escape' && !event.defaultPrevented && !event.target.closest('.composer-model-popover')) { event.preventDefault(); event.stopPropagation(); close(); }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); card.querySelector('.cp-start').click(); }
  if (event.key !== 'Tab') return;
  const items = [...card.querySelectorAll('button, input, select, textarea')].filter(node => !node.disabled && node.offsetParent);
  const edge = event.shiftKey ? items[0] : items.at(-1);
  if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? items.at(-1) : items[0]).focus(); }
}
function open({ cwd, presetId, area: target = null, goal = null, onStart: started = null } = {}) {
  const first = !root;
  if (first) {
    back = document.activeElement;
    root = el('div', { id: 'compose-window', popover: 'manual' });
    root.addEventListener('keydown', onKey);
    root.addEventListener('pointerdown', event => { if (event.target === root) close(); });
    document.body.append(root);
    root.showPopover();
    composePart.setRoot(root);
  }
  area = target;
  onStart = started;
  if (goal) draft.goal = goal;
  lead = false;
  selected = null;
  details = Boolean(presetId) && !MODES.some(mode => mode.preset === presetId);
  composePart.prepare({ cwd, presetId });
  draft.open = false;
  draft.cwd ||= composePart.folderOptions()[0]?.[0] ?? '';
  if (!presetId) composePart.loadPreset(reviewPreset());
  render('.cp-goal');
  return root;
}
function close(restore = true) {
  if (!root) return;
  composePart.setRoot(null);
  root.remove();
  root = card = null;
  const place = back;
  back = area = onStart = null; // 닫은 창이 닫힌 터미널이나 작업 영역을 붙잡지 않게 한다.
  if (restore && place?.isConnected) place.focus();
}
document.addEventListener('hermit-ui-change', () => close(false));
window.hermitCompose = { open, close, isOpen: () => Boolean(root), hasChecks: folder => Boolean(folder) && composePart.profilesFor(folder).length > 0 };
