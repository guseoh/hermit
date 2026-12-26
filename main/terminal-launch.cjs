// 기본 Hermit 터미널(Windows PowerShell 5.1 + prompt.ps1)의 실행 인수와 환경. main(창)과 실행 서비스(CLI가 연 터미널, T24)가
// 같은 모양으로 띄우도록 한 곳에 둔다. 에이전트 CLI에 붙는 인자(훅·상태줄·휠·모델·추론·권한·재개)도 agentArgs 한 곳에서 만들어,
// PowerShell을 거치는 실행(prompt.ps1 -WorkbenchAgentArgs)과 직접 실행이 똑같은 인자를 쓴다.
// prompt.ps1의 WorkbenchHookArgs는 사용자가 셸에서 직접 친 CLI에만 쓴다(같은 규칙인지 test/direct-launch.test.cjs가 비교한다).
const fs = require('node:fs');
const path = require('node:path');
const agents = require('../agents.js');
const { PERMISSIONS, cliValue } = require('./launch-permission.cjs');
const { isEffort } = require('../renderer/core/efforts.cjs');
const { MODEL_RE } = require('./launch-values.cjs');

const BASIC_LAUNCHERS = Object.freeze(['shell', 'claude', 'codex', 'agy']);
const defaultShell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// 상태 알림(훅)·Status Studio·휠 인자. 훅 파이프가 있는 터미널에서만 붙인다. 작업 폴더·사용자 설정 파일은 건드리지 않는다.
// 큰따옴표는 PowerShell 5.1이 외부 명령에 넘길 때 깨지므로 TOML 작은따옴표를 쓴다.
function hookArgs(agent, { hookPipe = false, hookSettingsFile = null, statusDir = null, wheel = 'hermit', scriptDir = path.join(__dirname, '..') } = {}) {
  if (!hookPipe) return [];
  let studio = false;
  if (statusDir) { try { studio = JSON.parse(fs.readFileSync(path.join(statusDir, agent + '.json'), 'utf8')).enabled === true; } catch {} }
  if (agent === 'agy') return studio ? ['--settings', path.join(statusDir, 'agy-settings.json')] : [];
  if (agent === 'claude') {
    if (!hookSettingsFile) return [];
    let settings = hookSettingsFile;
    // 상태줄을 쓰면 HTTP 훅이 든 짝 파일(agent-hooks.cjs statusSettingsFile)을, 없으면 상태줄 폴더의 명령 훅 파일을 쓴다.
    if (studio) { const http = settings.replace(/\.json$/, '-status.json'); settings = fs.existsSync(http) ? http : path.join(statusDir, 'claude-settings.json'); }
    // 휠을 맞추는 터미널: 휠 가속을 끈 짝 파일(agent-hooks.cjs wheelSettingsFile)이 있으면 그것을 쓴다.
    const paired = settings.replace(/\.json$/, '-wheel.json');
    if (wheel === 'hermit' && fs.existsSync(paired)) settings = paired;
    return ['--settings', settings];
  }
  if (agent !== 'codex') return [];
  // Codex 휠은 기본이 칸마다 1줄이라 3줄로 맞춘다.
  const args = wheel === 'hermit' ? ['-c', 'tui.mouse_scroll_speed=3'] : [];
  if (studio) args.push('-c', "tui.status_line=['model-with-reasoning','context-used','total-input-tokens','total-output-tokens','git-branch','five-hour-limit','weekly-limit']");
  const hook = path.join(scriptDir, 'agent-hook.ps1').replace(/\\/g, '/');
  // TOML 작은따옴표 문자열은 작은따옴표를 담을 수 없다. 경로에 있으면 상태 알림 없이 실행한다.
  if (!hook.includes("'")) args.push('-c', `notify=['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${hook}','codex-turn']`);
  return args;
}

// 다음 시작의 모델·추론·권한. 허용한 값만 붙이고 나머지는 버린다(명령 주입 차단).
function launchArgs(agent, { model = null, effort = null, permission = null } = {}) {
  const args = [];
  const id = typeof model === 'string' && MODEL_RE.test(model) ? model : null;
  const level = isEffort(agent, effort) ? effort : null;
  const mode = PERMISSIONS.includes(permission) ? permission : null;
  if (agent === 'codex') {
    if (id) args.push('-m', id);
    // Codex 0.180.0 터미널에는 --effort가 없다(exec에만 있다).
    if (level) args.push('-c', 'model_reasoning_effort=' + level);
    if (mode) args.push('--sandbox', cliValue(agent, mode));
  } else if (agent === 'claude' || agent === 'agy') {
    if (id) args.push('--model', id);
    if (level) args.push('--effort', level);
    if (mode && agent === 'claude') args.push('--permission-mode', mode);
  }
  return args;
}

// sessionId: 이어 열 대화. newSession이면 Claude가 그 ID로 새 대화를 연다(--session-id). fork면 이어 열지 않고 복사해서 연다.
function agentArgs(agent, { sessionId = null, newSession = false, fork = false, ...options }) {
  const resume = fork ? agents.forkArgs(agent, sessionId) : agents.resumeArgs(agent, sessionId);
  if (fork && !resume.length) throw new Error('이 대화는 터미널로 복사할 수 없습니다.'); // 빈 대화로 시작하지 않는다
  return [...hookArgs(agent, options), ...launchArgs(agent, options), ...(newSession && agent === 'claude' && resume.length ? ['--session-id', sessionId] : resume)];
}

// launcher: shell | claude | codex | agy | claude-login. executable은 에이전트 CLI 경로(찾은 경우).
function promptArgs({ launcher = 'shell', promptScript, hookSettingsFile = null, executable = null, noProfile = false, agentArgs: cliArgs = [] }) {
  const login = launcher === 'claude-login';
  // 실행 정책이 Restricted/AllSigned여도 앱 스크립트(prompt.ps1)가 막히지 않게 이 프로세스에만 Bypass를 준다.
  const args = ['-NoLogo', '-ExecutionPolicy', 'Bypass'];
  if (noProfile) args.push('-NoProfile');
  if (!login) args.push('-NoExit');
  args.push('-File', promptScript);
  if (launcher !== 'shell') args.push('-WorkbenchStartup', login ? 'claude' : launcher);
  if (launcher !== 'shell' && !login && executable) args.push('-WorkbenchExecutable', executable);
  // 배열은 -File 인자로 그대로 넘기지 못한다. JSON을 base64로 싸서 넘긴다(공백·한글·따옴표 보존).
  if (launcher !== 'shell' && !login && cliArgs.length) args.push('-WorkbenchAgentArgs', Buffer.from(JSON.stringify(cliArgs), 'utf8').toString('base64'));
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

// 직접 실행하는 CLI의 콘솔을 UTF-8로 맞춘다. 콘솔은 시스템 코드 페이지(한글 Windows는 949)로 시작하고, PowerShell을 거치면 prompt.ps1이
// 바꿔 준다. 맞추지 않으면 에이전트가 돌린 명령의 한글 출력이 깨진다. 콘솔에 붙은 프로세스만 바꿀 수 있어 cmd 한 줄로 잇는다(약 8MB, PowerShell은 약 70MB).
// chcp는 전체 경로로 부른다. 이름만 쓰면 cmd가 작업 폴더에 있는 같은 이름의 파일을 먼저 찾는다.
// cmd가 다르게 읽을 글자가 있으면 고치려 들지 않고 { reason }을 돌려준다(PowerShell로 연다). 띄어쓰기가 있는 값은 node-pty가 따옴표로 묶는다.
function utf8Console(file, args) {
  const loose = /[&|<>^]/, spaced = value => /[ \t]/.test(value);
  const unsafe = value => /["%\r\n]/.test(value) || (loose.test(value) && !spaced(value));
  if ([file, ...args].some(unsafe) || (!spaced(file) && /[;,=()]/.test(file))) return { reason: '경로나 설정에 PowerShell로만 넘길 수 있는 글자가 있습니다' };
  const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  return { file: path.join(system, 'cmd.exe'), args: ['/d', '/v:off', '/c', path.join(system, 'chcp.com'), '65001>nul', '&', file, ...args] };
}

// 프로세스를 만들지 못한 것이 확실한 오류인가: node-pty가 띄우기 전에 던졌거나(notStarted), 실행 서비스가 PTY 생성 실패(failed)로 답했다.
const notStarted = error => error?.notStarted === true || error?.code === 'failed';

module.exports = { notStarted, promptArgs, agentArgs, utf8Console, terminalEnv, defaultShell, BASIC_LAUNCHERS };
