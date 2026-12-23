// One toolbar per visible pane. A chat opened from a PTY is a new conversation,
// and the reverse link is valid only while both original tabs still exist.
const pairs = new WeakMap();
const controls = new WeakMap();

// Stage 1 크롬 다이어트: 한 줄 패널 머리(collapsed)의 오른쪽 도구는 최대 3개 아이콘
// (상황별 1차 버튼 [채팅/터미널 또는 최근 화면] + [분할] + 패널 [⋯] 메뉴)로 제한한다.
export function visibleCollapsedToolIds({ isAgentChat = false, provider = '' } = {}) {
  const canSwitchChat = isAgentChat || ['codex', 'claude'].includes(provider);
  const primary = isAgentChat ? 'terminal' : (canSwitchChat ? 'chat' : 'preview');
  return [primary, 'split'];
}

function paired(tab) {
  const link = pairs.get(tab);
  if (!link?.workArea || tabEffectiveLauncher(link) !== tabEffectiveLauncher(tab)) return null;
  const cwd = t => terminalFolderKey(t.activePane?.promptDirectory || t.activePane?.cwd || t.cwd);
  return cwd(tab) === cwd(link) ? link : null;
}

function resumableSessionId(tab, provider, cwd) {
  if (!tab || !['codex', 'claude'].includes(provider) || !cwd) return null;
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pane = tab.activePane;
  const session = pane ? window.hermitSessions?.get?.(pane.id) : null;
  const id = session?.sessionId || pane?.session?.id || tab.task?.sessionId || null;
  if (!id || !uuidRe.test(String(id))) return null;
  const sessionCwd = session?.cwd || tab.task?.cwd || pane?.cwd || '';
  if (sessionCwd && terminalFolderKey(sessionCwd) !== terminalFolderKey(cwd)) return null;
  return String(id);
}

function caption(parent, name, text) {
  const icon = document.createElement('span');
  window.setPanelIconSvg(icon, name);
  const label = document.createElement('span');
  label.textContent = text;
  parent.append(icon, label);
  return label;
}

function openDraftMenu(anchor) {
  const rect = anchor?.getBoundingClientRect?.() ?? { left: innerWidth - 260, bottom: 40 };
  const choices = [
    ['코드 리뷰', '현재 변경 사항을 검토하고 파일과 줄 번호를 근거로 문제를 알려줘.'],
    ['실패 분석', '최근 실패의 원인과 재현 방법을 분석해 줘.'],
    ['프로젝트 구조 파악', '프로젝트의 진입점과 주요 모듈의 관계를 설명해 줘.']
  ];
  showContextMenu(choices.map(([label, text]) => [label + ' 초안 복사', async () => {
    try { await copyTerminalDraft(text); }
    catch (error) { report(error); }
  }]), rect.left, rect.bottom, '클립보드에만 복사');
}

function toggleChatHeader(tab) {
  if (!tab?.isAgentChat) return false;
  const header = tab.host?.querySelector('.chat-tab-header');
  if (!header) return false;
  header.hidden = !header.hidden;
  return !header.hidden;
}

// 새 화면의 패널 머리에 두는 채팅/터미널 전환 하나(views/pane-head.mjs). 예전 도구 줄과 같은 동작을 부른다.
function switchTarget(area) {
  const tab = area?.current;
  if (!tab || !controls.has(area)) return null;
  const provider = tabEffectiveLauncher(tab);
  if (tab.isAgentChat) return ['codex', 'claude'].includes(provider) ? { icon: 'square-terminal', title: '터미널로 보기' } : null;
  if (!tab.activePane || !['codex', 'claude'].includes(provider)) return null;
  return { icon: 'message-square', title: controls.get(area).chat.title };
}
function switchView(area) {
  const v = controls.get(area);
  if (v) (area.current?.isAgentChat ? v.terminal : v.chat).onclick();
}

function mount(area) {
  const row = document.createElement('div');
  row.className = 'workspace-context';
  row.setAttribute('role','group');
  row.ariaLabel = '작업 폴더 및 보기';
  const location = document.createElement('div');
  location.className = 'context-location';
  const folder = caption(location, 'folder', '');
  const branch = document.createElement('div');
  branch.className = 'context-branch';
  const ref = caption(branch, 'branch', '');
  const tools = document.createElement('div');
  tools.className = 'context-tools';
  const control = (icon, text, title, click, id = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = b.ariaLabel = title;
    if (id) b.dataset.toolId = id;
    caption(b, icon, text);
    b.onclick = click;
    tools.append(b);
    return b;
  };

  const terminal = control('square-terminal','터미널','터미널로', () => {
    const tab = area.current;
    const linked = paired(tab);
    if (linked) activateWorkAreaTab(linked);
    else if (tab.isAgentChat) tab.openTerminal?.();
    else tab.activePane?.terminal.focus();
  }, 'terminal');

  const chat = control('message-square','채팅','채팅으로',async () => {
    const tab = area.current;
    if (tab.isAgentChat) return tab.focusEditor();
    const linked = paired(tab);
    if (linked) return activateWorkAreaTab(linked);
    const provider = tabEffectiveLauncher(tab);
    const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd;
    if (!['codex','claude'].includes(provider) || !cwd) return;
    const resumeId = resumableSessionId(tab, provider, cwd);
    const ok = await confirmAction({
      title: resumeId ? '이 대화를 채팅으로 이어 열까요?' : '이 폴더에서 새 채팅을 열까요?',
      target: launcherName(provider,true) + ' · ' + cwd,
      result: resumeId
        ? `확인된 세션 ID(${resumeId.slice(0, 8)}…)로 이어 엽니다. 기존 터미널은 유지합니다.`
        : '현재 터미널의 재개 세션 ID를 확인할 수 없어 새 대화가 시작됩니다. 기존 터미널과 초안은 그대로 유지합니다.',
      confirmLabel: resumeId ? '이 대화 이어 열기' : '새 채팅 열기'
    });
    if (!ok || area.current !== tab || !tab.workArea || tab.activePane?.exited || tabEffectiveLauncher(tab) !== provider ||
        (tab.activePane?.promptDirectory || tab.activePane?.cwd) !== cwd ||
        resumableSessionId(tab, provider, cwd) !== resumeId) return;
    try {
      const controller = window.openAgentChatTab({ provider, cwd, area, ...(resumeId ? { resumeSessionId: resumeId } : {}) });
      if (controller?.tab) {
        pairs.set(tab, controller.tab);
        pairs.set(controller.tab, tab);
        sync(area);
      }
    } catch (error) {
      report(error);
    }
  }, 'chat');

  const preview = control('eye','최근 화면','최근 화면 미리보기', () => {
    const pane = area.current?.activePane;
    if (pane && typeof showRecentContext === 'function') showRecentContext(pane);
  }, 'preview');

  const split = control('split','분할','현재 작업 폴더에서 분할', () => {
    const rect = split.getBoundingClientRect();
    const choices = [['오른쪽으로 분할', () => splitArea(area,'right')], ['아래로 분할', () => splitArea(area,'down')]];
    if (area.panel.clientWidth < 960) choices.reverse();
    showContextMenu(choices,rect.left,rect.bottom,'새 셸로 분할');
  }, 'split');

  const zoom = control('expand','','집중 모드 전환', () => toggleMaximizedPanel(area.panel), 'zoom');
  const search = control('search','','작업 폴더 검색', () => openReview('search'), 'search');
  const more = control('sparkles','','세션 도구', () => {
    const tab = area.current;
    if (tab.isAgentChat) {
      const expanded = toggleChatHeader(tab);
      more.setAttribute('aria-expanded', String(expanded));
      return;
    }
    openDraftMenu(more);
  }, 'more');
  row.append(location,branch,tools);
  area.strip.closest('.pane-tabbar').after(row);
  const view = { row, location, folder, branch, ref, tools, terminal, chat, preview, split, zoom, search, more };
  controls.set(area, view);
  return view;
}

// 패널 머리 한 줄(꾸미기 contextBar=collapsed, C3부터 기본): 경로 줄을 숨기고 브랜치 칩과 도구 묶음을 탭 줄의 오른쪽(⋯ 앞)으로 옮긴다.
// 폴더는 탭 제목에 있다. 두 줄(full)이면 둘 다 경로 줄로 돌려놓는다.
const collapsed = () => window.hermitRicing?.get?.().contextBar === 'collapsed';

function placeTools(area, v, show) {
  const bar = area.strip.closest('.pane-tabbar');
  // 새 화면은 이 도구들을 패널 머리(pane-head.mjs)에 둔다. 탭 줄에는 옮기지 않는다.
  if (area.actions.parentElement !== bar) { v.row.hidden = true; return; }
  if (collapsed()) {
    v.row.hidden = true;
    if (v.branch.parentElement !== bar) bar.insertBefore(v.branch, area.actions);
    if (v.tools.parentElement !== bar) bar.insertBefore(v.tools, area.actions);
    v.tools.hidden = !show;
    if (!show) v.branch.hidden = true;
  } else {
    v.tools.hidden = false;
    if (v.branch.parentElement !== v.row) v.row.insertBefore(v.branch, v.location.nextSibling);
    if (v.tools.parentElement !== v.row) v.row.append(v.tools);
    v.row.hidden = !show;
  }
}

function sync(area) {
  if (!area?.strip?.isConnected || !area.strip.closest('.pane-tabbar')) return;
  const v = controls.get(area) ?? mount(area);
  const tab = area.current;
  const show = Boolean(tab?.activePane || tab?.isAgentChat);
  placeTools(area, v, show);
  if (!show) return;
  const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd || tab.cwd || '';
  const provider = tabEffectiveLauncher(tab);
  const branch = tab.task?.worktree?.branch || gitHeadFor(cwd)?.branch;
  const name = cwd.split(/[\\/]/).filter(Boolean).at(-1) || '작업 폴더 미지정';
  if (v.folder.textContent !== name) v.folder.textContent = name;
  v.location.title = cwd;
  // 탭 제목에 이미 같은 폴더 이름이 보이면 경로 줄에서는 빼고 브랜치·도구만 남긴다(같은 이름이 화면에 겹겹이 나오던 것).
  const tabTitle = area.strip.querySelector('.work-tab[data-active=true] .work-tab-label')?.textContent?.trim().toLowerCase() ?? '';
  v.location.hidden = Boolean(cwd) && tabTitle !== '' && tabTitle.includes(name.toLowerCase());
  // 단일 패인 한 줄 머리에서는 하단 상태바 Git 칩과 중복되므로 브랜치 알약을 숨기고, 분할(2개 이상)일 때만 패인별 브랜치를 구분 표시한다.
  v.branch.hidden = !branch || (collapsed() && leaves().length <= 1);
  if (v.ref.textContent !== (branch || '')) v.ref.textContent = branch || '';
  v.branch.title = branch || '';

  const isCollapsed = collapsed();
  if (isCollapsed) {
    // 한 줄 패인 머리: 상황별 1차 버튼(채팅/터미널 전환 또는 최근 화면) + 분할 + (⋯) = 최대 3개 아이콘.
    const visible = new Set(visibleCollapsedToolIds({ isAgentChat: Boolean(tab.isAgentChat), provider }));
    v.terminal.hidden = !visible.has('terminal');
    v.chat.hidden = !visible.has('chat');
    v.preview.hidden = !visible.has('preview') || !tab.activePane;
    v.split.hidden = false;
    v.zoom.hidden = true;
    v.search.hidden = true;
    v.more.hidden = true;
  } else {
    v.preview.hidden = true;
    v.chat.hidden = !tab.isAgentChat && !['codex','claude'].includes(provider);
    v.terminal.hidden = tab.isAgentChat ? !['codex','claude'].includes(provider) : v.chat.hidden;
    v.split.hidden = false;
    v.zoom.hidden = leaves().length < 2;
    v.search.hidden = false;
    v.more.hidden = !tab.isAgentChat && !hermitAgents.isAgent(provider);
  }

  v.chat.setAttribute('aria-pressed', String(Boolean(tab.isAgentChat)));
  v.terminal.setAttribute('aria-pressed', String(!tab.isAgentChat));
  if (!tab.isAgentChat && !v.chat.hidden) {
    const linked = paired(tab);
    const hasResume = !linked && Boolean(resumableSessionId(tab, provider, cwd));
    const chatTitle = linked ? '연결된 채팅 보기' : (hasResume ? '이 대화 이어 열기' : '이 폴더에서 새 채팅');
    v.chat.title = v.chat.ariaLabel = chatTitle;
    v.chat.dataset.switchMode = linked ? 'paired' : (hasResume ? 'resume' : 'new');
  } else {
    v.chat.title = v.chat.ariaLabel = '채팅';
    v.chat.dataset.switchMode = 'current';
  }
  v.more.title = v.more.ariaLabel = tab.isAgentChat ? '대화 정보 및 도구' : '요청 초안 복사';
  if (tab.isAgentChat) v.more.setAttribute('aria-expanded',String(!tab.host.querySelector('.chat-tab-header')?.hidden));
  else v.more.removeAttribute('aria-expanded');
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.hermitWorkspaceContext = { sync, switchTarget, switchView, openDraftMenu, toggleChatHeader };
  document.addEventListener('hermit-ricing-change', () => { for (const panel of leaves()) sync(panel.workArea); });
  for (const panel of leaves()) sync(panel.workArea);
  window.hermitPaneHead?.schedule();
}
