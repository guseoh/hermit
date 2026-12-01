// 새 탭 메뉴(탭바의 ▾)의 셸 목록: 쓸 수 있는 셸 프로필(내장 + 사용자 정의)을 모두 보이고, 기본 프로필에 Ctrl+T를 붙인다.
// 목록은 renderer/core/profiles.mjs(window.hermitProfiles)가 정하고, 여기서는 메뉴 항목을 만들고 그 탭 영역에서 연다.
function profileFolder(area) {
  return area.current?.activePane?.cwd ?? area.current?.cwd ?? area.current?.task?.cwd ?? actionTask()?.cwd ?? currentPane()?.cwd ?? api.home();
}

async function openProfile(profile, area) {
  const target = area && panelTree.contains(area.panel) ? area : menuArea();
  return openProfileTerminal(await profileFolder(target), profile.id, target);
}

function renderEntries() {
  const group = byId('shell-launch-menu');
  if (!group || !window.hermitProfiles) return;
  const defaultId = window.hermitProfiles.defaultId;
  const entries = window.hermitProfiles.list().filter(profile => !profile.agent && profile.available !== false);
  group.replaceChildren(...entries.map(profile => {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.shellProfile = profile.id;
    item.dataset.search = [profile.name, profile.launcher, profile.detail, 'terminal shell 터미널 셸'].filter(Boolean).join(' ').toLowerCase();
    item.title = profile.name + (profile.detail ? ' · ' + profile.detail : '') + (profile.id === defaultId ? ' · 기본 셸' : '');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    setPanelIcon(icon, 'terminal');
    if (profile.accent) { icon.classList.add('has-accent'); icon.style.setProperty('--tab-accent', profile.accent); }
    const label = document.createElement('span');
    label.textContent = profile.name;
    item.append(icon, label);
    if (profile.id === defaultId) {
      const key = document.createElement('kbd');
      key.textContent = 'Ctrl+T';
      item.append(key);
    }
    item.onclick = () => { tabMenu.hidePopover(); Promise.resolve().then(() => openProfile(profile)).catch(report); };
    return item;
  }));
}

window.hermitProfiles?.onChange(renderEntries);
renderEntries();

window.hermitShellProfiles = {
  refresh: force => window.hermitProfiles?.refresh(force),
  open: openProfile,
  get entries() { return window.hermitProfiles?.list() ?? []; }
};
