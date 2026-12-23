// 셸·에이전트 프로필(hermit-profiles-v1). 새 터미널(+, Ctrl+T), 분할, 새 탭 메뉴, 레이아웃 복원이 이 목록을 쓴다.
//  - 내장: Windows PowerShell 5.1, 그리고 설치돼 있을 때 PowerShell 7·WSL 배포판·Git Bash·명령 프롬프트,
//    에이전트 CLI(Claude Code·Codex·Antigravity).
//  - 사용자 정의: 내장 도구를 바탕으로 이름·시작 폴더·탭 색·컬러 스킴을 바꾸거나, 실행 파일·인자·환경 변수를 직접 적는다.
//  - 기본 프로필: + 단추와 Ctrl+T가 여는 셸. 없으면 Windows PowerShell 5.1.
import { schemes } from './terminal-schemes.mjs';

export const storageKey = 'hermit-profiles-v1';
export const agentLaunchers = ['claude', 'codex', 'agy'];
export const shellLaunchers = ['shell', 'pwsh', 'wsl', 'gitbash', 'cmd', 'custom'];
const colorPattern = /^#[0-9a-f]{6}$/i;

// main/shells.cjs가 찾은 셸(profileEntries)로 내장 프로필 목록을 만든다.
export function builtInProfiles(detected = []) {
  /** @type {Array<Record<string, any>>} */
  const list = [{ id: 'powershell', name: 'Windows PowerShell 5.1', shortName: 'PowerShell', launcher: 'shell', builtIn: true, icon: 'terminal' }];
  for (const entry of detected) {
    if (entry.launcher === 'pwsh') list.push({ id: 'pwsh', name: 'PowerShell 7', shortName: 'PowerShell 7', detail: entry.detail, launcher: 'pwsh', builtIn: true, icon: 'terminal' });
    if (entry.launcher === 'wsl') list.push({ id: 'wsl:' + entry.option, name: entry.name, shortName: entry.option || 'WSL', detail: entry.detail, launcher: 'wsl', option: entry.option, builtIn: true, icon: 'terminal' });
    if (entry.launcher === 'gitbash') list.push({ id: 'gitbash', name: 'Git Bash', shortName: 'Git Bash', detail: entry.detail, launcher: 'gitbash', builtIn: true, icon: 'terminal' });
    if (entry.launcher === 'cmd') list.push({ id: 'cmd', name: '명령 프롬프트', shortName: 'cmd', detail: entry.detail, launcher: 'cmd', builtIn: true, icon: 'terminal' });
  }
  list.push(
    { id: 'claude', name: 'Claude Code', shortName: 'Claude', launcher: 'claude', builtIn: true, agent: true },
    { id: 'codex', name: 'Codex', shortName: 'Codex', launcher: 'codex', builtIn: true, agent: true },
    { id: 'agy', name: 'Antigravity', shortName: 'Antigravity', launcher: 'agy', builtIn: true, agent: true }
  );
  return list;
}

const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

// 사용자 정의 프로필 하나를 확인한다. 잘못된 것은 null(목록에서 뺀다).
export function normalizeProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id, 60);
  const name = text(raw.name, 60);
  if (!/^custom-[\w-]{1,48}$/.test(id) || !name) return null;
  const launcher = [...shellLaunchers, ...agentLaunchers].includes(raw.launcher) ? raw.launcher : 'shell';
  const profile = { id, name, launcher };
  if (launcher === 'wsl' && text(raw.option, 64)) profile.option = text(raw.option, 64);
  if (launcher === 'custom' || agentLaunchers.includes(launcher)) {
    const executable = text(raw.executable, 400);
    if (executable) profile.executable = executable;
  }
  if (launcher === 'custom') {
    if (!profile.executable) return null;
    profile.args = Array.isArray(raw.args) ? raw.args.filter(arg => typeof arg === 'string' && arg.length <= 500 && !/[\0\r\n]/.test(arg)).slice(0, 32) : [];
    const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env) ? raw.env : {};
    profile.env = Object.fromEntries(Object.entries(env).filter(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key) && typeof value === 'string' && value.length <= 2000).slice(0, 50));
    // 에이전트 CLI처럼 실행 기록(사이드바 실행 표시)에 올린다. 상태 신호는 없고 실행·종료만 보인다.
    if (raw.track === true) profile.track = true;
  }
  // 작업 템플릿(N-2): 에이전트 프로필에 첫 요청·새 worktree·여러 단계 순서를 담는다. {할 일} 자리는 시작할 때 채운다.
  if (agentLaunchers.includes(launcher)) {
    const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim().slice(0, 4000) : '';
    if (prompt) profile.prompt = prompt;
    if (raw.worktree === true) profile.worktree = true;
    if (typeof raw.presetId === 'string' && /^[\w-]{1,60}$/.test(raw.presetId)) profile.presetId = raw.presetId;
  }
  const cwd = text(raw.cwd, 400);
  if (cwd && /^[A-Za-z]:[\\/]/.test(cwd)) profile.cwd = cwd;
  if (typeof raw.accent === 'string' && colorPattern.test(raw.accent)) profile.accent = raw.accent.toLowerCase();
  if (typeof raw.scheme === 'string' && Object.hasOwn(schemes, raw.scheme)) profile.scheme = raw.scheme;
  return profile;
}

export function normalizeStore(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  const customProfiles = (Array.isArray(value.customProfiles) ? value.customProfiles : []).map(normalizeProfile)
    .filter(profile => profile && !seen.has(profile.id) && seen.add(profile.id)).slice(0, 40);
  const defaultProfileId = typeof value.defaultProfileId === 'string' ? value.defaultProfileId.slice(0, 80) : 'powershell';
  return { defaultProfileId, customProfiles };
}

// 실제로 쓸 수 있는 프로필 목록(내장 + 사용자 정의). WSL·Git Bash처럼 없는 셸을 바탕으로 한 사용자 프로필도 남기되 available을 끈다.
export function profileList(store, detected = []) {
  const builtIns = builtInProfiles(detected);
  const launchers = new Set(builtIns.map(profile => profile.launcher));
  return [...builtIns, ...store.customProfiles.map(profile => ({ ...profile, available: profile.launcher === 'custom' || launchers.has(profile.launcher) }))];
}

// id로 프로필을 고른다. 없거나 쓸 수 없으면 기본 프로필, 그것도 없으면 Windows PowerShell 5.1. 에이전트는 기본 셸이 될 수 없다.
export function resolveProfile(list, id, defaultId) {
  const usable = profile => profile && profile.available !== false;
  const found = id ? list.find(profile => profile.id === id) : null;
  if (usable(found)) return found;
  const fallback = list.find(profile => profile.id === defaultId);
  if (usable(fallback) && !agentLaunchers.includes(fallback.launcher)) return fallback;
  return list.find(profile => profile.id === 'powershell');
}

// spawn에 넘길 실행 정보: 셸 프로필은 WSL 배포판 이름, 사용자 정의는 { file, args, env }, 에이전트는 실행 파일 경로.
export function launchExecutable(profile) {
  if (!profile) return undefined;
  if (profile.launcher === 'wsl') return profile.option;
  if (profile.launcher === 'custom') {
    const spec = { file: profile.executable, args: profile.args ?? [], env: profile.env ?? {} };
    if (profile.track) Object.assign(spec, { track: true, label: profile.name });
    return spec;
  }
  return profile.executable || undefined;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  let store;
  try { store = normalizeStore(JSON.parse(localStorage.getItem(storageKey) ?? 'null')); }
  catch { store = normalizeStore(null); }
  let detected = [];
  const listeners = new Set();
  const save = () => {
    localStorage.setItem(storageKey, JSON.stringify(store));
    for (const listener of listeners) listener();
    document.dispatchEvent(new CustomEvent('hermit-profiles-change'));
  };
  const list = () => profileList(store, detected);
  async function refresh(force = false) {
    detected = await window.workbench.shellProfiles(force).catch(() => []);
    for (const listener of listeners) listener();
    document.dispatchEvent(new CustomEvent('hermit-profiles-change'));
    return list();
  }
  window.hermitProfiles = {
    list,
    resolve: id => {
      const profile = resolveProfile(list(), id, store.defaultProfileId);
      // 에이전트 내장 프로필은 저장해 둔 CLI 경로(터미널 열기에서 고른 실행 파일)를 쓴다.
      if (profile?.builtIn && profile.agent) return { ...profile, executable: localStorage.getItem('agent-exe-' + profile.launcher) || undefined };
      return profile;
    },
    get defaultId() { return resolveProfile(list(), store.defaultProfileId, store.defaultProfileId)?.id ?? 'powershell'; },
    setDefault: id => { store.defaultProfileId = id; save(); },
    save: profile => {
      const value = normalizeProfile({ ...profile, id: profile.id || 'custom-' + crypto.randomUUID().slice(0, 8) });
      if (!value) throw new Error('이름과 실행 방법을 확인하세요. 사용자 정의 실행 파일은 절대 경로여야 합니다.');
      const index = store.customProfiles.findIndex(entry => entry.id === value.id);
      if (index >= 0) store.customProfiles[index] = value;
      else store.customProfiles.push(value);
      save();
      return value;
    },
    remove: id => {
      store.customProfiles = store.customProfiles.filter(profile => profile.id !== id);
      if (store.defaultProfileId === id) store.defaultProfileId = 'powershell';
      save();
    },
    refresh,
    launchExecutable,
    onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); }
  };
  refresh();
}
