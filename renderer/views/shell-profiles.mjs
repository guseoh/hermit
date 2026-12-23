// 새 탭 메뉴(탭바의 ▾)의 셸 목록: 쓸 수 있는 셸 프로필(내장 + 사용자 정의)을 모두 보이고, 기본 프로필에 Ctrl+T를 붙인다.
// 목록은 renderer/core/profiles.mjs(window.hermitProfiles)가 정하고, 여기서는 메뉴 항목을 만들고 그 탭 영역에서 연다.
import { isTemplate } from '../core/todo-model.mjs';
function profileFolder(area) {
  return area.current?.activePane?.cwd ?? area.current?.cwd ?? area.current?.task?.cwd ?? workFolder() ?? api.home();
}

async function openProfile(profile, area) {
  const target = area && panelTree.contains(area.panel) ? area : menuArea();
  return openProfileTerminal(await profileFolder(target), profile.id, target);
}

function profileItem(profile, defaultId) {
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
}

// C7: WSL 배포판이 둘 이상이면 하위 메뉴로 묶고, 목록 끝에 [다시 찾기]를 둔다(새로 설치한 셸·배포판을 다시 읽는다).
let wslOpen = false;
function renderEntries() {
  const group = byId('shell-launch-menu');
  if (!group || !window.hermitProfiles) return;
  const defaultId = window.hermitProfiles.defaultId;
  // 작업 템플릿(N-2)은 셸이 아니라 '템플릿과 할 일' 묶음에 나온다(renderer/workspace/menus.js).
  const template = profile => window.hermitUi?.isNext() && isTemplate(profile);
  const entries = window.hermitProfiles.list().filter(profile => !profile.agent && profile.available !== false && !template(profile));
  const wsl = entries.filter(profile => profile.launcher === 'wsl' && profile.builtIn);
  const nodes = entries.filter(profile => !wsl.includes(profile)).map(profile => profileItem(profile, defaultId));
  if (wsl.length === 1) nodes.push(profileItem(wsl[0], defaultId));
  else if (wsl.length > 1) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'tab-menu-sub-toggle';
    toggle.dataset.search = ['wsl linux', ...wsl.map(profile => profile.name)].join(' ').toLowerCase();
    toggle.setAttribute('aria-expanded', String(wslOpen));
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    setPanelIcon(icon, 'terminal');
    const label = document.createElement('span');
    label.textContent = `WSL 배포판 (${wsl.length})`;
    const caret = document.createElement('span');
    caret.className = 'tab-menu-sub-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▸';
    toggle.append(icon, label, caret);
    const sub = document.createElement('div');
    sub.className = 'tab-menu-sub';
    sub.setAttribute('role', 'group');
    sub.setAttribute('aria-label', 'WSL 배포판');
    sub.hidden = !wslOpen;
    sub.append(...wsl.map(profile => profileItem(profile, defaultId)));
    toggle.onclick = event => {
      event.stopPropagation();
      wslOpen = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(wslOpen));
      sub.hidden = !wslOpen;
      if (wslOpen) sub.querySelector('button')?.focus();
    };
    nodes.push(toggle, sub);
  }
  const rescan = document.createElement('button');
  rescan.type = 'button';
  rescan.className = 'tab-menu-rescan';
  rescan.dataset.search = 'refresh rescan detect 다시 찾기 셸 wsl pwsh git bash';
  const rescanIcon = document.createElement('span');
  rescanIcon.setAttribute('aria-hidden', 'true');
  setPanelIcon(rescanIcon, 'refresh');
  const rescanLabel = document.createElement('span');
  rescanLabel.textContent = '셸 다시 찾기';
  rescan.append(rescanIcon, rescanLabel);
  rescan.title = 'PowerShell 7·WSL 배포판·Git Bash·명령 프롬프트를 다시 찾습니다';
  rescan.onclick = async event => {
    event.stopPropagation();
    rescan.disabled = true;
    rescanLabel.textContent = '찾는 중…';
    try {
      const before = new Set(entries.map(profile => profile.id));
      const found = (await window.hermitProfiles.refresh(true)).filter(profile => !profile.agent && profile.available !== false);
      const added = found.filter(profile => !before.has(profile.id));
      toast(added.length ? `셸 ${added.length}개를 새로 찾았습니다 · ${added.map(profile => profile.name).join(', ')}` : `셸 ${found.length}개 · 새로 찾은 셸은 없습니다`, { kind: 'info', timeout: 3500 });
      byId('shell-launch-menu')?.querySelector('.tab-menu-rescan')?.focus();
    } catch (error) { report(error); rescan.disabled = false; rescanLabel.textContent = '셸 다시 찾기'; }
  };
  nodes.push(rescan);
  group.replaceChildren(...nodes);
}

window.hermitProfiles?.onChange(renderEntries);
renderEntries();

window.hermitShellProfiles = {
  refresh: force => window.hermitProfiles?.refresh(force),
  render: renderEntries,
  open: openProfile,
  get entries() { return window.hermitProfiles?.list() ?? []; }
};
