// 새 작업·새 탭 창(재설계 6.9)이 무엇을 보이고 무엇을 할지 정한다. DOM 없이 시험한다.
//  - surface 'task': 새 작업(직접 실행·워크플로). 'tab': 이 칸의 새 탭(에이전트·셸·도구).
const FRESH_MS = 15 * 60 * 1000;
export const AGENTS = Object.freeze([{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }, { id: 'agy', name: 'Antigravity' }]);
export const FLOWS = Object.freeze([
  { id: 'flow:review', name: '구현 후 독립 리뷰', presets: ['implement-review-verify', 'implement-review'], search: '구현 후 다른 에이전트 검토 review 리뷰 검증' },
  { id: 'flow:compete', name: '둘이 만들고 고르기', presets: ['parallel-compare-verify'], search: '경쟁 비교 병렬 parallel compare' },
  { id: 'flow:plan', name: '리드와 계획 세우기', presets: [], detail: '리드가 나눈 계획을 승인하면 시작합니다', search: '계획 plan lead 리드' },
  { id: 'flow:test', name: '실패한 테스트 분석', presets: ['implement-review-verify', 'implement-review'], goal: '최근 실패한 테스트의 원인을 찾아 최소한으로 고쳐 줘.', search: '테스트 test 실패 분석' }
]);

// 더 적게 남은 기간을 이름과 함께 적는다. 0%와 모름은 다르다.
export function remainingInfo(entry, exhausted = null, now = Date.now()) {
  if (exhausted?.at && now - exhausted.at < 30 * 60 * 1000) return { text: '한도를 다 씀', left: 0, stale: false };
  const windows = [['5시간', entry?.session], ['주간', entry?.weekly]].filter(([, value]) => Number.isFinite(value?.usedPercent)).map(([name, value]) => ({ name, left: Math.max(0, Math.round(100 - value.usedPercent)) }));
  if (!windows.length) return { text: '한도 확인 불가', left: null, stale: false };
  const tight = windows.reduce((a, b) => (b.left < a.left ? b : a));
  const stale = !(entry.updatedAt > 0 && now - entry.updatedAt <= FRESH_MS);
  return { text: `${tight.name} ${tight.left}% 남음`, left: tight.left, stale, detail: windows.map(value => `${value.name} ${value.left}% 남음`).join(', ') };
}

const kindNames = { agent: '에이전트', implement: '구현', review: '리뷰', verify: '검사', parallel: '동시 구현' };
export function flowSummary(preset, { agentName = id => id, gate = step => Boolean(step.gate), checks: hasCommand = true } = {}) {
  const steps = preset?.steps ?? [];
  if (!steps.length) return '';
  const who = [...new Set(steps.flatMap(step => (step.kind === 'parallel' ? step.providers ?? [] : step.provider ? [step.provider] : [])))].map(agentName);
  const checks = steps.filter(step => step.kind === 'verify').length, gates = steps.filter(gate).length;
  return [`${steps.length}단계`, who.join('·'), checks ? (hasCommand ? `검사 ${checks}번` : '검사 명령 없음') : '검사 없음', gates ? `승인 ${gates}번` : ''].filter(Boolean).join(' · ');
}
export const stepKindName = kind => kindNames[kind] ?? kind;

/** @typedef {{ id: string, kind: string, name: string, detail?: string, search?: string, keys?: string, first?: boolean, provider?: string, profile?: string, launcher?: string, template?: string, presetId?: string|null, goal?: string }} StartItem */
export function startGroups({ surface = 'task', profiles = [], defaultShell = 'powershell', recentShells = [], templates = [], externals = [], remote = false, flows = [], query = '', allShells = false } = {}) {
  const shells = profiles.filter(profile => !profile.agent && profile.available !== false);
  const rank = profile => (profile.id === defaultShell ? -1 : recentShells.includes(profile.id) ? recentShells.indexOf(profile.id) : 100);
  const ordered = shells.map((profile, index) => ({ profile, index })).sort((a, b) => rank(a.profile) - rank(b.profile) || a.index - b.index).map(({ profile }) => ({
    id: 'shell:' + profile.id, kind: 'shell', name: profile.name, profile: profile.id, launcher: profile.launcher, keys: profile.id === defaultShell ? 'Ctrl+T' : '', detail: profile.id === defaultShell ? '기본 셸' : '', first: rank(profile) < 100, search: `${profile.launcher} terminal shell 터미널 셸` }));
  /** @type {{ id: string, name: string, items: StartItem[] }[]} */
  const groups = [
    { id: 'agents', name: '에이전트', items: [
      ...AGENTS.map(agent => ({ id: 'agent:' + agent.id, kind: 'agent', provider: agent.id, name: agent.name, search: `${agent.id} agent cli 채팅 터미널 chat terminal` })),
      ...externals.map(provider => ({ id: 'external:' + provider.name, kind: 'external', provider: provider.name, name: provider.label ?? provider.name, detail: '채팅만 지원', search: 'external 외부 공급자 채팅 chat' }))] },
    { id: 'shells', name: '셸', items: ordered }
  ];
  if (surface === 'task') groups.push({ id: 'flows', name: '워크플로', items: [
    ...flows.map(flow => ({ ...flow, kind: 'flow' })),
    ...templates.map(template => ({ id: 'template:' + template.id, kind: 'template', template: template.id, name: template.name, detail: '내 템플릿', search: 'template 템플릿' })),
    { id: 'todo', kind: 'todo', name: '할 일 적어 두기', detail: '시작하지 않고 목록에 남깁니다', search: 'todo 할 일 메모' }] });
  else groups.push({ id: 'tools', name: '도구', items: [
    { id: 'tool:note', kind: 'tool', name: '노트', search: 'markdown note 새 노트 스크래치 메모 scratch memo' },
    { id: 'tool:open-note', kind: 'tool', name: '노트 파일 열기', search: 'markdown open 열기' }, { id: 'tool:memo', kind: 'tool', name: '작업 메모', detail: '지금 작업에 붙는 노트', search: 'planner memo 플래너' },
    { id: 'tool:scratch-shell', kind: 'tool', name: '스크래치 셸', search: 'scratch shell 홈' }, { id: 'tool:preview', kind: 'tool', name: '웹 미리보기', search: 'web preview browser 브라우저' }] });
  if (remote) groups.push({ id: 'remote', name: '원격', items: [{ id: 'remote', kind: 'remote', name: '원격 실행', detail: 'SSH', search: 'remote ssh 서버 wsl' }] });

  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (item, group) => { const text = [item.name, item.detail, item.search, group.name].join(' ').toLowerCase(); return words.every(word => text.includes(word)); };
  let hidden = 0;
  const shown = groups.map(group => {
    let items = words.length ? group.items.filter(item => hit(item, group)) : group.items;
    if (group.id === 'shells' && !words.length && !allShells) { const first = items.filter(item => item.first); const kept = first.length > 1 ? first : items.slice(0, 2); hidden = items.length - kept.length; items = kept; }
    return { ...group, items };
  }).filter(group => group.items.length);
  return { groups: shown, hiddenShells: hidden };
}

// 마지막 단추는 실제로 일어날 일을 말한다.
export function primaryLabel(item, { view = 'terminal', worktree = false } = {}) {
  if (!item) return '시작';
  if (item.kind === 'agent') return view === 'chat' ? `${item.name} 채팅 열기` : worktree ? `새 worktree에서 ${item.name}로 시작` : `${item.name}로 시작`;
  if (item.kind === 'external') return '채팅 열기';
  if (item.kind === 'shell') return worktree ? '새 worktree에서 셸 열기' : '셸 열기';
  if (item.kind === 'flow') return '계획 검토';
  return { template: '내용 확인', todo: '할 일 적기', remote: '원격 실행 설정' }[item.kind] ?? `${item.name} 열기`;
}

// 방향키 이동: 보이는 항목을 차례로 돈다.
export function moveChoice(groups, current, step) {
  const ids = groups.flatMap(group => group.items.map(item => item.id));
  if (!ids.length) return null;
  const at = ids.indexOf(current);
  if (at < 0) return ids[step > 0 ? 0 : ids.length - 1];
  return ids[(at + step + ids.length) % ids.length];
}

// view: 새 탭, taskView: 새 작업에서 마지막으로 연 방식. 새 작업은 채팅이 기본이다.
export function normalizeStartPrefs(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const agent = AGENTS.some(item => item.id === value.agent) ? value.agent : 'claude';
  return { agent, view: value.view === 'chat' ? 'chat' : 'terminal', taskView: value.taskView === 'terminal' ? 'terminal' : 'chat', shells: (Array.isArray(value.shells) ? value.shells : []).filter(id => typeof id === 'string' && id.length <= 80).slice(0, 3) };
}
