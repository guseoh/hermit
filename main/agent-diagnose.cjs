// Phase 5 CLI 진단 고도화(재분석 V2 '설정·온보딩: 실행 파일·감지 버전·인증 확인 방법·Hook·재개 지원 진단'):
// 에이전트마다 실행 파일을 어디서 찾았는지, 버전, 로그인 확인 방법과 결과, 상태 알림(Hook) 연결 방식, 대화 재개 방식을 모으고
// '설치 안 됨 / 경로 오류 / 훅 미연결 / 훅 미수신 / 정상'을 가린다. 프로필에 적은 실행 파일은 따로 확인한다.
// 확인은 읽기만 한다(설정 파일을 고치지 않는다). 일반 셸은 에이전트 없이 실행되므로 여기서 다루지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const agents = require('../agents.js');
const { effortLevels } = require('../renderer/core/efforts.cjs');
const { cmdShellSpawn } = require('./cmd-shell.cjs');

// 로그인 확인 방법과 대화 재개 방식(Hermit이 실제로 쓰는 방법).
const methods = {
  claude: { auth: 'claude auth status --json', hook: '실행할 때 --settings로 hooks(UserPromptSubmit·Notification·Stop)를 붙임', resume: '작업마다 정한 세션 ID로 --resume' },
  codex: { auth: '~/.codex/auth.json 또는 OPENAI_API_KEY', hook: '실행할 때 -c notify=[…]로 턴 끝 알림을 붙임', resume: '첫 턴이 끝날 때 받은 thread ID로 codex resume' },
  agy: { auth: 'agy를 실행하면 로그인 안내가 나옴(따로 묻는 명령 없음)', hook: '~/.gemini/config/hooks.json의 hermit-status 묶음(설정에서 설치)', resume: '훅이 알려 준 대화 ID로 --conversation(ID를 모르면 새 대화)' }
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

// E2: CLI 버전 변경·미확인 항목을 진단 결과에 표시한다.
function actionTableStatus(provider, detectedVersion = '') {
  const actions = typeof agents.actions === 'function' ? agents.actions(provider) : null;
  if (!actions || typeof actions !== 'object') {
    return { needsVerify: false, unverified: [], versionMismatch: false, note: '' };
  }
  const major = /^v?(\d+)/.exec(String(detectedVersion ?? '').trim())?.[1] ?? '';
  const unverified = [];
  let versionMismatch = false;
  for (const [id, spec] of Object.entries(actions)) {
    if (!spec || spec.method === 'none' || spec.method === 'ui') continue;
    const verified = Boolean(spec.verified && typeof spec.verified.date === 'string' && spec.verified.date.trim().length >= 8);
    if (!verified) unverified.push(id);
    else if (major && spec.verified.cliVersion && String(spec.verified.cliVersion) !== major) versionMismatch = true;
  }
  const needsVerify = versionMismatch || unverified.length > 0;
  const note = versionMismatch
    ? '동작 표 확인 필요 (CLI 버전 변경)'
    : unverified.length > 0
      ? `동작 표 확인 필요 (미확인: ${unverified.join(', ')})`
      : '확인됨';
  return { needsVerify, unverified, versionMismatch, note };
}

// 판정. row: { installed, profileErrors[], hook: { connected, received, runs } }.
// 훅 미수신은 이 실행 동안 그 에이전트를 2번 이상 돌렸는데 상태 알림을 한 번도 못 받은 경우만(한 번은 아직 끝나지 않았을 수 있다).
function verdict(row) {
  if (row.profileErrors?.length) return { state: 'path', label: '경로 오류', detail: row.profileErrors.join(' · ') };
  if (!row.installed) return { state: 'missing', label: '설치 안 됨', detail: 'PATH와 알려진 설치 위치에서 찾지 못함' };
  if (row.hook && row.hook.connected === false) return { state: 'hook', label: '훅 미연결', detail: row.hook.detail ?? '상태 알림이 연결되지 않음' };
  if (row.hook && row.hook.runs >= 2 && !row.hook.received) return { state: 'silent', label: '훅 미수신', detail: `이번 실행에서 ${row.hook.runs}번 돌렸지만 상태 알림을 받지 못함` };
  if (row.hook?.troubled?.length) return { state: 'hook', label: '일부 터미널 알림 끊김', detail: row.hook.troubled.map(item => `${item.name}: ${item.why}`).join(' · ') };
  if (row.auth && row.auth.ok === false) return { state: 'auth', label: '로그인 필요', detail: row.auth.detail };
  return { state: 'ok', label: '정상', detail: '' };
}

const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// profiles: [{ name, launcher, executable }] (에이전트 프로필 중 실행 파일을 적은 것), activity: { claude: { runs, hooks, lastHookAt } }.
async function diagnose({ probe = undefined, shellExe = undefined, home = os.homedir(), env = process.env, profiles = [], activity = {}, hookServer = true,
  claudeAuthStatus = undefined, agyHooksStatus = undefined, refresh = false } = {}) {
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
    const hook = { runs: Number(seen.runs) || 0, received: Number(seen.hooks) || 0, lastAt: Number(seen.lastHookAt) || 0,
      troubled: (Array.isArray(seen.troubled) ? seen.troubled : []).slice(0, 8).map(item => ({ name: String(item?.name ?? '').slice(0, 60) || '터미널', why: String(item?.why ?? '').slice(0, 200) })) };
    if (!hookServer) Object.assign(hook, { connected: false, detail: 'Hermit의 상태 알림 파이프를 열지 못함(앱을 다시 시작)' });
    else if (id === 'agy') {
      const status = agyHooksStatus ? agyHooksStatus() : { installed: false };
      Object.assign(hook, status.installed ? { connected: true } : { connected: false, detail: 'hooks.json에 hermit-status가 없음(설정 › 에이전트에서 설치)' });
    } else hook.connected = true;
    row.hook = hook;
    row.actionTable = actionTableStatus(id, row.version);
    row.verdict = verdict(row);
    rows.push(row);
  }
  return { at: Date.now(), rows };
}

// U3-B: CLI --help 출력에서 모델·effort·권한 모드 지원 여부를 보수적으로 판정한다(못 읽으면 unknown).
function unknownCapabilities() {
  return {
    model: { supported: 'unknown', flag: null },
    effort: { supported: 'unknown', flag: null, key: null, values: [] },
    permissionModes: { supported: 'unknown', flag: null, values: [], fullAuto: 'unknown' }
  };
}

function parseCapabilitiesFromHelp(provider, helpText, extraHelpText = '') {
  const combined = [helpText, extraHelpText].filter(t => typeof t === 'string' && t.trim()).join('\n');
  if (!combined) return unknownCapabilities();
  const looksLikeHelp = /(?:Usage:|Options:|Commands:|--help)/i.test(combined);
  if (!looksLikeHelp) return unknownCapabilities();

  if (provider === 'claude') {
    const modelSupported = /(?:^|\s)--model(?:\s|<|=|,|$)/m.test(combined);
    const effortBlock = /--effort\s+<[^>]+>([\s\S]{0,200})/.exec(combined);
    let effort = { supported: false, flag: null, key: null, values: [] };
    if (effortBlock) {
      const paren = /\(([^)]+)\)/.exec(effortBlock[1]);
      const values = paren
        ? paren[1].split(',').map(v => v.replace(/["'`]/g, '').trim()).filter(v => /^[a-z0-9_-]+$/i.test(v))
        : [];
      effort = { supported: true, flag: '--effort', key: null, values };
    }
    const permBlock = /--permission-mode\s+<[^>]+>([\s\S]{0,260})/.exec(combined);
    let permissionModes = { supported: false, flag: null, values: [], fullAuto: false };
    if (permBlock) {
      const choicesMatch = /choices:\s*([^)]+)/i.exec(permBlock[1]);
      const values = choicesMatch
        ? [...choicesMatch[1].matchAll(/"([^"]+)"/g)].map(m => m[1])
        : [];
      permissionModes = {
        supported: values.length > 0 ? true : 'unknown',
        flag: '--permission-mode',
        values,
        fullAuto: values.includes('auto')
      };
    }
    return {
      model: { supported: modelSupported, flag: modelSupported ? '--model' : null },
      effort,
      permissionModes,
      promptSuggestions: { supported: /^\s*--prompt-suggestions(?:\s|=|$)/m.test(combined) }
    };
  }

  if (provider === 'codex') {
    const modelSupported = /(?:^|\s)(?:-m,\s*)?--model(?:\s|<|=|,|$)/m.test(combined);
    const hasConfigFlag = /(?:^|\s)(?:-c,\s*)?--config(?:\s|<|=|,|$)/m.test(combined);
    // 추론 수준: 채팅(exec)은 전용 --effort가 있으면 그것을, 없으면 -c를 쓴다. 터미널은 -c만 받는다(0.180.0에서 /status로 확인).
    // 도움말에 model_reasoning_effort라는 이름이 없어도 -c는 그 값을 받는다. 다른 옵션의 설명에 나온 --effort는 세지 않는다.
    const config = { flag: '-c', key: 'model_reasoning_effort' };
    const ownFlag = /^\s*--effort(?:\s|<|=)/m.test(extraHelpText);
    const effort = ownFlag || hasConfigFlag
      ? { supported: true, ...(ownFlag ? { flag: '--effort', key: null } : config), values: [...effortLevels('codex')], ...(hasConfigFlag ? { terminal: config } : {}) }
      : { supported: false, flag: null, key: null, values: [] };
    const sandboxBlock = /--sandbox\s+<[^>]+>([\s\S]{0,280})/.exec(combined);
    let sandboxValues = [];
    if (sandboxBlock) {
      const pv = /\[possible values:\s*([^\]]+)\]/i.exec(sandboxBlock[1]);
      if (pv) sandboxValues = pv[1].split(',').map(v => v.trim()).filter(Boolean);
    }
    const fullAuto = /(?:^|\s)--full-auto(?:\s|$)/m.test(combined);
    const approveForMe = /(?:^|\s)--approve-for-me(?:\s|$)/m.test(combined);
    return {
      model: { supported: modelSupported, flag: modelSupported ? '-m' : null },
      effort,
      permissionModes: {
        supported: sandboxBlock ? (sandboxValues.length > 0 ? true : 'unknown') : false,
        flag: sandboxBlock ? '--sandbox' : null,
        values: sandboxValues,
        fullAuto,
        approveForMe
      }
    };
  }

  // agy 및 기타 CLI: --help에서 실제로 확인된 플래그만 true
  const modelSupported = /(?:^|\s)(?:-m,\s*)?--model(?:\s|<|=|,|$)/m.test(combined);
  const effortSupported = /(?:^|\s)--effort(?:\s|<|=|,|$)/m.test(combined);
  return {
    model: { supported: modelSupported, flag: modelSupported ? '--model' : null },
    effort: { supported: effortSupported, flag: effortSupported ? '--effort' : null, key: null, values: effortSupported
      ? (combined.match(/--effort[^\r\n]*/)?.[0].match(new RegExp('\\b(?:' + effortLevels('agy').join('|') + ')\\b', 'g')) ?? [])
      : [] },
    permissionModes: { supported: false, flag: null, values: [], fullAuto: false }
  };
}

function resolveHelpExecutable(file) {
  if (!file || typeof file !== 'string') return '';
  if (/\.ps1$/i.test(file)) {
    const stem = file.slice(0, -4);
    for (const ext of ['.exe', '.cmd', '.bat']) {
      if (fs.existsSync(stem + ext)) return stem + ext;
    }
  }
  return file;
}

function defaultExecHelp(file, args, cwd, shellExe, failure = ()=>{}) {
  return new Promise(resolve => {
    const resolved = resolveHelpExecutable(file);
    if (!resolved) return resolve('');
    try {
      if (/\.ps1$/i.test(resolved)) {
        const ps = shellExe || 'powershell.exe';
        execFile(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolved, ...args],
          { cwd, windowsHide: true, timeout: 10000, maxBuffer: 2 * 1024 * 1024 },
          (err, stdout, stderr) => {
            if (err) { failure(err.killed ? 'unknown' : 'failed'); return resolve(''); }
            resolve(String(stdout || stderr || ''));
          });
        return;
      }
      // .cmd·.bat은 shell로 띄우되 경로를 따옴표로 감싼다(cmd-shell). args는 고정 도움말 플래그다.
      const launch = cmdShellSpawn(resolved);
      execFile(launch.command, args, { cwd, windowsHide: true, timeout: 10000, shell: launch.shell, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) { failure(err.killed ? 'unknown' : 'failed'); return resolve(''); }
        resolve(String(stdout || stderr || ''));
      });
    } catch {
      failure('failed');
      resolve('');
    }
  });
}

// 판정 규칙이 바뀌면 올린다. 다시 만들 수 있는 캐시라 옛 판은 버린다. 2: Codex 추론 수준(2026-12-25).
const CACHE_VERSION = 2;
function readCapabilitiesCache(cacheFile) {
  if (!cacheFile) return { version: CACHE_VERSION, entries: {} };
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (data?.version === CACHE_VERSION && data.entries && typeof data.entries === 'object') return data;
  } catch {}
  return { version: CACHE_VERSION, entries: {} };
}

function writeCapabilitiesCache(cacheFile, data) {
  if (!cacheFile) return;
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const tmp = cacheFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, cacheFile);
  } catch {}
}

async function capabilities(provider, { probe = undefined, shellExe = undefined, home = os.homedir(), cacheFile = null, execHelp = defaultExecHelp, refresh = false } = {}) {
  if (!agents.isAgent(provider)) {
    return { provider, installed: false, version: '', file: '', ...unknownCapabilities(), checkedAt: Date.now() };
  }
  const found = probe ? await probe(shellExe, provider, home, undefined, { refresh }).catch(() => null) : null;
  if (!found?.file) {
    return { provider, installed: false, version: '', file: '', ...unknownCapabilities(), checkedAt: Date.now() };
  }
  const version = String(found.version || '').trim();
  const cache = readCapabilitiesCache(cacheFile);
  const accountKey = require('./model-catalog.cjs').accountKey(provider,home,found.file);
  const hit = !refresh && cache.entries[provider];
  if (provider === 'agy' && hit?.capabilities?.effort?.supported && !hit.capabilities.effort.values?.length) refresh = true;
  if (provider === 'claude' && hit?.capabilities && !hit.capabilities.promptSuggestions) refresh = true; // 이 항목이 없던 때의 기록
  if (!refresh && hit && hit.accountKey === accountKey && hit.version === version && hit.file === found.file && hit.capabilities) {
    return { provider, installed: true, version, file: found.file, ...hit.capabilities, checkedAt: hit.checkedAt, cached: true };
  }

  let status;
  const read = async args => {
    try { return await execHelp(found.file,args,home,shellExe,value=>{status=value;}); }
    catch (error) { status = error?.killed || error?.code==='ETIMEDOUT' ? 'unknown' : 'failed'; return ''; }
  };
  const mainHelp = await read(['--help']);
  const extraHelp = provider === 'codex' ? await read(['exec','--help']) : '';
  if (status || !mainHelp.trim()) return {provider,installed:true,version,file:found.file,
    ...unknownCapabilities(),status:status || 'unknown',checkedAt:Date.now()};
  const parsed = parseCapabilitiesFromHelp(provider, mainHelp, extraHelp);
  const checkedAt = Date.now();
  cache.entries[provider] = { accountKey, version, file: found.file, capabilities: parsed, checkedAt };
  writeCapabilitiesCache(cacheFile, cache);
  return { provider, installed: true, version, file: found.file, ...parsed, checkedAt, cached: false };
}

async function agyModels(file, home, shellExe) {
  const text = await defaultExecHelp(file, ['models'], home, shellExe);
  return text.split(/\r?\n/).flatMap(line => {
    const [id, label] = line.split('\t');
    return label && /^[a-z0-9._:-]{1,64}$/i.test(id) ? [{id,label:label.trim().slice(0,100)}] : [];
  }).slice(0,100);
}

module.exports = { agyModels, diagnose, verdict, sourceOf, codexAuth, methods, capabilities, parseCapabilitiesFromHelp, unknownCapabilities, actionTableStatus };
