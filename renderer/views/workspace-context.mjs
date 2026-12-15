// One toolbar per visible pane. A chat opened from a PTY is a new conversation,
// and the reverse link is valid only while both original tabs still exist.
const pairs = new WeakMap();
const controls = new WeakMap();

function caption(parent, name, text) {
  const icon = document.createElement('span');
  window.setPanelIconSvg(icon, name);
  const label = document.createElement('span');
  label.textContent = text;
  parent.append(icon, label);
  return label;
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
  const control = (icon, text, title, click) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = b.ariaLabel = title;
    caption(b, icon, text);
    b.onclick = click;
    tools.append(b);
    return b;
  };

  function paired(tab) {
    const link = pairs.get(tab);
    if (!link?.workArea || tabEffectiveLauncher(link) !== tabEffectiveLauncher(tab)) return null;
    const cwd = t => terminalFolderKey(t.activePane?.promptDirectory || t.activePane?.cwd || t.cwd);
    return cwd(tab) === cwd(link) ? link : null;
  }

  const terminal = control('square-terminal','터미널','터미널로', () => {
    const tab = area.current;
    const linked = paired(tab);
    if (linked) activateWorkAreaTab(linked);
    else if (tab.isAgentChat) tab.openTerminal?.();
    else tab.activePane?.terminal.focus();
  });
  const chat = control('message-square','채팅','채팅으로',async () => {
    const tab = area.current;
    if (tab.isAgentChat) return tab.focusEditor();
    const linked = paired(tab);
    if (linked) return activateWorkAreaTab(linked);
    const provider = tabEffectiveLauncher(tab);
    const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd;
    if (!['codex','claude'].includes(provider) || !cwd) return;
    const ok = await confirmAction({
      title:'새 채팅을 열까요?', target:launcherName(provider,true) + ' · ' + cwd,
      result:'기존 터미널을 유지합니다. 터미널 대화와 입력은 복사하지 않습니다.',
      confirmLabel:'새 채팅 열기'
    });
    if (!ok || area.current !== tab || tabEffectiveLauncher(tab) !== provider ||
        (tab.activePane?.promptDirectory || tab.activePane?.cwd) !== cwd) return;
    const controller = window.openAgentChatTab({ provider, cwd, area });
    if (controller?.tab) {
      pairs.set(tab, controller.tab);
      pairs.set(controller.tab, tab);
      sync(area);
    }
  });
  const split = control('split','분할','현재 작업 폴더에서 분할', () => {
    const rect = split.getBoundingClientRect();
    const choices = [['오른쪽으로 분할', () => splitArea(area,'right')], ['아래로 분할', () => splitArea(area,'down')]];
    if (area.panel.clientWidth < 960) choices.reverse();
    showContextMenu(choices,rect.left,rect.bottom,'새 셸로 분할');
  });
  const zoom = control('expand','','집중 모드 전환', () => toggleMaximizedPanel(area.panel));
  control('search','','작업 폴더 검색', () => openReview('search'));
  row.append(location,branch,tools);
  area.strip.closest('.pane-tabbar').after(row);
  const view = { row, location, folder, branch, ref, terminal, chat, zoom };
  controls.set(area, view);
  return view;
}

function sync(area) {
  if (!area?.strip?.isConnected || !area.strip.closest('.pane-tabbar')) return;
  const v = controls.get(area) ?? mount(area);
  const tab = area.current;
  v.row.hidden = !tab?.activePane && !tab?.isAgentChat;
  if (v.row.hidden) return;
  const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd || tab.cwd || '';
  const provider = tabEffectiveLauncher(tab);
  const branch = tab.task?.worktree?.branch || gitHeadFor(cwd)?.branch;
  const name = cwd.split(/[\\/]/).filter(Boolean).at(-1) || '작업 폴더 미지정';
  if (v.folder.textContent !== name) v.folder.textContent = name;
  v.location.title = cwd;
  v.branch.hidden = !branch;
  if (v.ref.textContent !== (branch || '')) v.ref.textContent = branch || '';
  v.branch.title = branch || '';
  v.chat.hidden = !tab.isAgentChat && !['codex','claude'].includes(provider);
  v.terminal.hidden = tab.isAgentChat && !['codex','claude'].includes(provider);
  v.chat.setAttribute('aria-pressed', String(Boolean(tab.isAgentChat)));
  v.terminal.setAttribute('aria-pressed', String(!tab.isAgentChat));
  v.zoom.hidden = leaves().length < 2;
}
window.hermitWorkspaceContext = { sync };
for (const panel of leaves()) sync(panel.workArea);
