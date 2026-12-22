// 기본 Hermit 터미널(Windows PowerShell 5.1 + prompt.ps1)의 실행 인수와 환경. main(창)과 실행 서비스(CLI가 연 터미널, T24)가
// 같은 모양으로 띄우도록 한 곳에 둔다. 모델·추론·권한·재개 같은 추가 인수는 부른 쪽이 덧붙인다.
const path = require('node:path');

const BASIC_LAUNCHERS = Object.freeze(['shell', 'claude', 'codex', 'agy']);
const defaultShell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// launcher: shell | claude | codex | agy | claude-login. executable은 에이전트 CLI 경로(찾은 경우).
function promptArgs({ launcher = 'shell', promptScript, hookSettingsFile = null, executable = null, noProfile = false }) {
  const login = launcher === 'claude-login';
  // 실행 정책이 Restricted/AllSigned여도 앱 스크립트(prompt.ps1)가 막히지 않게 이 프로세스에만 Bypass를 준다.
  const args = ['-NoLogo', '-ExecutionPolicy', 'Bypass'];
  if (noProfile) args.push('-NoProfile');
  if (!login) args.push('-NoExit');
  args.push('-File', promptScript);
  if (launcher !== 'shell') args.push('-WorkbenchStartup', login ? 'claude' : launcher);
  if (launcher !== 'shell' && !login && executable) args.push('-WorkbenchExecutable', executable);
  // 셸 터미널도 훅 정보를 받는다: prompt.ps1이 직접 친 claude·codex에 상태 알림을 붙인다.
  if (!login && hookSettingsFile) args.push('-WorkbenchHookSettings', hookSettingsFile);
  return args;
}

// HERMIT_ENV=1 / HERMIT_PANE_ID / HERMIT_SPACE: 관리 터미널 표식과 자기 자신 식별(세션 오조작 방지).
// HERMIT_THEME / HERMIT_SCHEME / HERMIT_ACCENT: CLI 내부 테마 브리지(Ricing v2).
// HERMIT_AGENT_WHEEL: hermit이면 prompt.ps1이 Claude·Codex 휠 속도를 맞춘다. cli면 각 CLI 설정을 그대로 둔다.
// HERMIT_STATUS_FILE: 터미널 안의 hermit 명령이 이 앱(개발 실행이면 그 데이터 폴더)의 상태 파이프를 찾게 한다.
// HERMIT_PROMPT_ACCENT: '소라' 프롬프트의 강조색 두 단('r;g;b|r;g;b', window-chrome.cjs promptAccentValue). 없으면 ANSI 색으로 그린다.
function terminalEnv({ id, cwd, promptTheme = 'sora', promptAccent = '', appTheme = 'dark', scheme = 'auto', agentWheel = 'hermit', statusFile = null, base = process.env, extra = {} }) {
  const spaceName = cwd ? path.basename(String(cwd).replace(/[\\/]+$/, '')) : '';
  const safeTheme = appTheme === 'light' ? 'light' : 'dark';
  const safeScheme = typeof scheme === 'string' && /^[a-z0-9_-]{1,40}$/i.test(scheme) ? scheme : 'auto';
  return {
    ...base,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    HERMIT_ENV: '1',
    HERMIT_PANE_ID: id,
    HERMIT_THEME: safeTheme,
    HERMIT_SCHEME: safeScheme,
    ...(promptAccent ? { HERMIT_ACCENT: promptAccent } : {}),
    ...(spaceName ? { HERMIT_SPACE: spaceName } : {}),
    HERMIT_PROMPT_THEME: promptTheme,
    HERMIT_AGENT_WHEEL: agentWheel === 'cli' ? 'cli' : 'hermit',
    ...(promptAccent ? { HERMIT_PROMPT_ACCENT: promptAccent } : {}),
    ...(statusFile ? { HERMIT_STATUS_FILE: statusFile } : {}),
    ...extra
  };
}

module.exports = { promptArgs, terminalEnv, defaultShell, BASIC_LAUNCHERS };
