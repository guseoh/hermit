// Phase 5 CLI 진단 고도화(재분석 V2 '설정·온보딩: 실행 파일·감지 버전·인증 확인 방법·Hook·재개 지원 진단'):
// 에이전트마다 실행 파일을 어디서 찾았는지, 버전, 로그인 확인 방법과 결과, 상태 알림(Hook) 연결 방식, 대화 재개 방식을 모으고
// '설치 안 됨 / 경로 오류 / 훅 미연결 / 훅 미수신 / 정상'을 가린다. 프로필에 적은 실행 파일은 따로 확인한다.
// 확인은 읽기만 한다(설정 파일을 고치지 않는다). 일반 셸은 에이전트 없이 실행되므로 여기서 다루지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const agents = require('../agents.js');

// 로그인 확인 방법과 대화 재개 방식(Hermit이 실제로 쓰는 방법).
const methods = {
  claude: { auth: 'claude auth status --json', hook: '실행할 때 --settings로 hooks(UserPromptSubmit·Notification·Stop)를 붙임', resume: '작업마다 정한 세션 ID로 --resume' },
  codex: { auth: '~/.codex/auth.json 또는 OPENAI_API_KEY', hook: '실행할 때 -c notify=[…]로 턴 끝 알림을 붙임', resume: '첫 턴이 끝날 때 받은 thread ID로 codex resume' },
  agy: { auth: 'agy를 실행하면 로그인 안내가 나옴(따로 묻는 명령 없음)', hook: '~/.gemini/config/hooks.json의 hermit-status 묶음(설정에서 설치)', resume: '지원 안 함(새 대화로 시작)' }
};

function pathEntries(env = process.env) {
  return String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean).map(entry => path.resolve(entry).toLowerCase());
}

// 실행 파일을 어디서 찾았는지: PATH / 알려진 설치 위치 / 프로필 지정.
function sourceOf(file, { env = process.env, custom = false } = {}) {
  if (!file) return null;
  if (custom) return '프로필 지정';
  return pathEntries(env).includes(path.dirname(path.resolve(file)).toLowerCase()) ? 'PATH' : '알려진 설치 위치(PATH 밖)';
}

function codexAuth({ home = os.homedir(), env = process.env, exists = fs.existsSync } = {}) {
  const codexHome = env.CODEX_HOME || path.join(home, '.codex');
  if (exists(path.join(codexHome, 'auth.json'))) return { ok: true, detail: '로그인 파일 있음' };
  if (env.OPENAI_API_KEY) return { ok: true, detail: 'API 키 환경 변수' };
  return { ok: false, detail: '로그인 기록 없음 (codex login)' };
}

// 판정. row: { installed, profileErrors[], hook: { connected, received, runs } }.
// 훅 미수신은 이 실행 동안 그 에이전트를 2번 이상 돌렸는데 상태 알림을 한 번도 못 받은 경우만(한 번은 아직 끝나지 않았을 수 있다).
function verdict(row) {
  if (row.profileErrors?.length) return { state: 'path', label: '경로 오류', detail: row.profileErrors.join(' · ') };
  if (!row.installed) return { state: 'missing', label: '설치 안 됨', detail: 'PATH와 알려진 설치 위치에서 찾지 못함' };
  if (row.hook && row.hook.connected === false) return { state: 'hook', label: '훅 미연결', detail: row.hook.detail ?? '상태 알림이 연결되지 않음' };
  if (row.hook && row.hook.runs >= 2 && !row.hook.received) return { state: 'silent', label: '훅 미수신', detail: `이번 실행에서 ${row.hook.runs}번 돌렸지만 상태 알림을 받지 못함` };
  if (row.auth && row.auth.ok === false) return { state: 'auth', label: '로그인 필요', detail: row.auth.detail };
  return { state: 'ok', label: '정상', detail: '' };
}

const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// profiles: [{ name, launcher, executable }] (에이전트 프로필 중 실행 파일을 적은 것), activity: { claude: { runs, hooks, lastHookAt } }.
async function diagnose({ probe, shellExe, home = os.homedir(), env = process.env, profiles = [], activity = {}, hookServer = true,
  claudeAuthStatus, agyHooksStatus, refresh = false } = {}) {
  const rows = [];
  for (const id of agents.ids) {
    const found = await probe(shellExe, id, home, undefined, { refresh }).catch(() => null);
    const row = {
      id, name: agents.name(id), installed: !!found, file: found?.file ?? '', version: found?.version ?? '',
      source: sourceOf(found?.file, { env }), methods: methods[id], profiles: [], profileErrors: []
    };
    for (const profile of profiles.filter(item => item?.launcher === id && typeof item.executable === 'string' && item.executable.trim()).slice(0, 8)) {
      const file = profile.executable.trim();
      const name = String(profile.name ?? '').slice(0, 60) || file;
      if (!path.isAbsolute(file) && !/^[\w.-]+$/.test(file)) { row.profileErrors.push(`${name}: 실행 파일 이름을 읽을 수 없음`); continue; }
      if (path.isAbsolute(file) && !isFile(file)) { row.profileErrors.push(`${name}: ${file} 없음`); row.profiles.push({ name, file, ok: false }); continue; }
      const checked = await probe(shellExe, id, home, file, { refresh }).catch(() => null);
      if (!checked) row.profileErrors.push(`${name}: 실행했지만 버전을 읽지 못함`);
      row.profiles.push({ name, file: checked?.file ?? file, version: checked?.version ?? '', ok: !!checked });
    }
    if (found) {
      if (id === 'claude') {
        const loggedIn = claudeAuthStatus ? await claudeAuthStatus(found.file, home).catch(() => null) : null;
        row.auth = loggedIn === null ? { ok: null, detail: '확인하지 못함' } : { ok: loggedIn, detail: loggedIn ? '로그인됨' : '로그인 필요 (claude 실행 후 /login)' };
      } else if (id === 'codex') row.auth = codexAuth({ home, env });
      else row.auth = { ok: null, detail: '따로 확인할 수 없음' };
    }
    const seen = activity[id] ?? {};
    const hook = { runs: Number(seen.runs) || 0, received: Number(seen.hooks) || 0, lastAt: Number(seen.lastHookAt) || 0 };
    if (!hookServer) Object.assign(hook, { connected: false, detail: 'Hermit의 상태 알림 파이프를 열지 못함(앱을 다시 시작)' });
    else if (id === 'agy') {
      const status = agyHooksStatus ? agyHooksStatus() : { installed: false };
      Object.assign(hook, status.installed ? { connected: true } : { connected: false, detail: 'hooks.json에 hermit-status가 없음(설정 › 에이전트에서 설치)' });
    } else hook.connected = true;
    row.hook = hook;
    row.verdict = verdict(row);
    rows.push(row);
  }
  return { at: Date.now(), rows };
}

module.exports = { diagnose, verdict, sourceOf, codexAuth, methods };
