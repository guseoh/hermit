// 빈 패널의 시작 화면, 절전 설정, 첫 그리기와 배치 복원. (10/10)
// ── 빈 패널의 시작 화면: 터미널 퍼스트 빠른 실행 + 최근 작업 + (첫 실행이거나 문제가 있으면) 환경 점검 ──────────
function quickAction(icon, label, hint, action, primary = false) {
  const item = button('', action);
  item.className = 'welcome-action' + (primary ? ' primary' : '');
  const mark = typeof icon === 'string' ? document.createElement('span') : icon;
  if (typeof icon === 'string') setPanelIcon(mark, icon);
  const text = document.createElement('span');
  const strong = document.createElement('strong');
  strong.textContent = label;
  text.append(strong);
  if (hint) {
    const small = document.createElement('small');
    small.textContent = hint;
    text.append(small);
  }
  item.append(mark, text);
  return item;
}

function renderWelcome(area, { refresh = false, checklist = false } = {}) {
  if (!area?.empty || area.tabs.size) return;
  if (window.hermitWelcomeTui && !checklist) {
    window.hermitWelcomeTui.render(area, { refresh });
    return;
  }
  const card = document.createElement('section');
  card.className = 'welcome';
  const title = document.createElement('h2');
  title.textContent = tasks.length ? '이어서 작업하기' : 'Hermit 시작하기';
  const lead = document.createElement('p');
  lead.className = 'welcome-lead';
  lead.textContent = '작업마다 브랜치와 worktree를 만들고, 그 폴더의 터미널에서 Claude Code·Codex·Antigravity를 실행합니다. 변경은 오른쪽 검토 패널에서 확인합니다.';
  const actions = document.createElement('div');
  actions.className = 'welcome-actions';
  actions.append(
    quickAction('terminal', '터미널 열기', '도구·위치·worktree 선택', () => openLaunchDialog(area), true),
    quickAction('terminal', '셸 바로 열기', 'Ctrl+T · 기본 셸', () => newShellTab(undefined, area)),
    quickAction('folder-plus', '프로젝트 폴더 추가', '사이드바에 고정', () => addProjectFolder())
  );
  for (const provider of hermitAgents.ids) {
    const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(provider, { size: 18 }) : agentMark(provider);
    actions.append(quickAction(tile, agentName({ provider }), '이 패널에서 CLI 바로 열기', async () => {
      const cwd = workFolder() ?? await api.home();
      return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
    }));
  }
  const layouts = Object.values(loadToolSettings(layoutKey));
  if (layouts.length) actions.append(quickAction('project', '저장된 배치 열기', layouts.length + '개', () => showWorkspaceLayouts()));
  card.append(title, lead, actions);
  const recent = [...tasks].filter(task => !sessionTabs.has(task.id))
    .sort((a, b) => (b.activeAt ?? b.createdAt ?? 0) - (a.activeAt ?? a.createdAt ?? 0)).slice(0, 6);
  if (recent.length) {
    const heading = document.createElement('h3');
    heading.textContent = '최근 작업';
    const list = document.createElement('ul');
    list.className = 'home-recent';
    for (const task of recent) {
      const item = document.createElement('li');
      const open = button('', () => openTaskSession(task, { area }));
      const name = document.createElement('span');
      name.className = 'home-recent-name';
      name.textContent = task.name;
      const where = document.createElement('span');
      where.className = 'home-recent-where';
      where.textContent = (task.worktree?.branch ?? '기본 체크아웃') + ' · ' + (task.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? task.cwd);
      const age = document.createElement('span');
      age.className = 'home-recent-age';
      age.textContent = timeAgo(task.activeAt ?? task.createdAt);
      const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(task.provider, { size: 18 }) : agentMark(task.provider);
      open.append(tile, name, where, age);
      item.append(open);
      list.append(item);
    }
    card.append(heading, list);
  }
  const checks = document.createElement('details');
  checks.className = 'welcome-checks';
  const summary = document.createElement('summary');
  summary.textContent = '환경 점검';
  const list = document.createElement('ul');
  list.className = 'onboarding-checks';
  const row = (label, state, detail) => {
    const item = document.createElement('li');
    item.dataset.state = state;
    const mark = document.createElement('span');
    mark.className = 'onboarding-mark';
    setPanelIcon(mark, { ok: 'check', todo: 'alert', wait: 'loader', off: 'minus' }[state]);
    const text = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = label;
    const small = document.createElement('small');
    small.textContent = detail;
    text.append(strong, small);
    item.append(mark, text);
    return item;
  };
  list.append(row('에이전트 CLI', 'wait', '확인하는 중…'));
  const recheck = button('다시 확인', () => renderWelcome(area, { refresh: true, checklist: true }));
  recheck.className = 'ghost';
  checks.append(summary, list, recheck);
  checks.open = checklist || !tasks.length;
  card.append(checks);
  area.empty.replaceChildren(card);
  const epoch = renderWelcome.epoch = (renderWelcome.epoch ?? 0) + 1;
  api.onboardingStatus(refresh).then(status => {
    if (epoch !== renderWelcome.epoch || !card.isConnected) return;
    list.replaceChildren(
      row('Claude Code', !status.claude.installed ? 'todo' : status.claude.loggedIn === false ? 'todo' : 'ok',
        !status.claude.installed ? '설치하면 Claude Code로 작업할 수 있습니다: npm install -g @anthropic-ai/claude-code'
          : status.claude.loggedIn === false ? '로그인이 필요합니다. 터미널에서 claude를 실행해 로그인하세요.' : status.claude.version),
      row('Codex CLI', status.codex.installed ? 'ok' : 'todo', status.codex.installed ? status.codex.version : '설치하면 Codex로 작업할 수 있습니다: npm install -g @openai/codex'),
      row('GitHub CLI', !status.github.installed ? 'off' : status.github.loggedIn ? 'ok' : 'todo',
        !status.github.installed ? '선택: 설치하면 PR 만들기와 PR 피드백을 쓸 수 있습니다' : status.github.loggedIn ? (status.github.user ? status.github.user + ' 로그인됨' : '로그인됨') : '터미널에서 gh auth login으로 로그인하세요')
    );
    // 쓸 수 있는 에이전트 CLI가 하나도 없으면 점검 목록을 펼쳐 둔다.
    if (!status.codex.installed && !status.claude.installed) checks.open = true;
  }, () => { if (epoch === renderWelcome.epoch) list.replaceChildren(row('에이전트 CLI', 'todo', '상태를 확인하지 못했습니다')); });
}
window.renderWelcome = renderWelcome;

// 하단 상태바 사용량은 renderer/views/agent-usage.mjs에서 맡는다.
setPanelIcon(byId('sleep-icon'), 'moon');
setPanelIcon(byId('resource-icon'), 'resource');

function showSleepState(state) {
  const label = byId('sleep-label');
  label.textContent = state.mode === 'off' ? '절전 허용'
    : state.active ? '절전 방지 중' : '터미널 대기';
  const btn = byId('sleep-button');
  btn.dataset.active = String(state.active);
  btn.dataset.sleepState = state.mode === 'off' ? 'off' : (state.active ? 'active' : 'standby');
  // 누르면 꺼지는 것이 아니라 고르는 메뉴가 열린다(U10).
  btn.title = '절전 방지 ' + (state.mode === 'off' ? '꺼짐' : state.active ? '켜짐' : '켜짐(터미널을 열면 시작)') + ' · 누르면 조건을 고르거나 끕니다';
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-label', btn.title);
  setPanelIcon(byId('sleep-icon'), state.mode === 'off' ? 'moon' : 'coffee');
  for (const option of byId('sleep-menu').querySelectorAll('[data-sleep]')) {
    option.setAttribute('aria-pressed', String(option.dataset.sleep === state.mode));
  }
}

api.onSleepState(showSleepState);
async function setSleepMode(mode) {
  const state = await api.sleepMode(mode);
  showSleepState(state);
  localStorage.setItem('workbench-sleep-mode', mode);
}
for (const option of byId('sleep-menu').querySelectorAll('[data-sleep]')) {
  option.onclick = () => {
    byId('sleep-menu').hidePopover();
    setSleepMode(option.dataset.sleep).catch(report);
  };
}
const sleepPreference = localStorage.getItem('workbench-sleep-mode');
setSleepMode(['always', 'terminal'].includes(sleepPreference) ? sleepPreference : 'off').catch(report);

tasksSidebar();
document.addEventListener('DOMContentLoaded', () => restoreWorkbenchLayout().catch(report).finally(() => {
  const last = tasks.find(task => task.id === localStorage.getItem('agent-last-task'));
  if (last) selectTaskFocus(last);
  renderPlanner();
  resetGit();
  for (const leaf of panelTree.querySelectorAll('.workspace-panel')) if (!leaf.workArea.tabs.size) renderWelcome(leaf.workArea);
  tasksSidebar();
  // 배치(작업 세션 탭)를 다 연 뒤: 파이프라인 복원은 이 신호를 기다려 단계 터미널이 열렸는지 본다.
  window.hermitLayoutRestored = true;
  document.dispatchEvent(new Event('hermit-layout-restored'));
}), { once: true });
