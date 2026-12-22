// G3 Git 계정과 신원 상태(고도화 §6 G3). gh 로그인, 자격 증명 도우미, origin 원격, 커밋 신원, SSH 확인.
// 자격 증명은 읽지도, 저장하지도, 입력하지도 않는다. gh·git·ssh는 인자 배열로만 실행한다(shell 없음).
// gh auth status 출력에는 가려진 토큰 줄이 있지만 계정·프로토콜·범위만 뽑고 원문은 남기지 않는다.
const { execFile } = require('node:child_process');
const path = require('node:path');

const CACHE_MS = 5 * 60 * 1000;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// 로그·오류 문구에 들어갈 이메일을 가린다: guseoh@example.com → gu…@example.com
function maskEmail(email) {
  const text = String(email ?? '');
  const at = text.indexOf('@');
  if (at < 1) return text ? '…' : '';
  return text.slice(0, Math.min(2, at)) + '…' + text.slice(at);
}
function redact(text) { return String(text ?? '').replace(EMAIL, maskEmail); }

// 실행기: 결과는 { code, stdout, stderr, missing }. 실패해도 던지지 않는다(호출 쪽이 판정한다).
function run(file, args, options = {}) {
  return new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout: options.timeout ?? 15000, maxBuffer: 256 * 1024, cwd: options.cwd,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', ...(options.env ?? {}) } },
    (error, stdout, stderr) => resolve({
      code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
      missing: error?.code === 'ENOENT',
      timedOut: !!error?.killed,
      stdout: String(stdout ?? ''), stderr: String(stderr ?? '')
    }));
  });
}

// `gh auth status --hostname github.com` 출력 → { loggedIn, account, protocol, scopes, active }
function parseGhAuthStatus(text, code = 0) {
  const source = String(text ?? '');
  const account = /Logged in to \S+ (?:account|as) ([\w-]+)/i.exec(source)?.[1] ?? null;
  const protocol = /Git operations protocol:\s*(https|ssh)/i.exec(source)?.[1]?.toLowerCase() ?? null;
  const scopeLine = /Token scopes:\s*(.*)/i.exec(source)?.[1] ?? '';
  const scopes = [...scopeLine.matchAll(/'([^']+)'|"([^"]+)"|([\w:-]+)/g)].map(match => match[1] ?? match[2] ?? match[3])
    .filter(scope => scope && !/^none$/i.test(scope));
  const loggedIn = !!account && code === 0 && !/not logged in|failed to log in|token in .* is invalid/i.test(source);
  return { loggedIn, account, protocol, scopes: scopeLine ? scopes : null };
}

// 원격 URL → { host, protocol, owner, repo }. https URL의 사용자 정보(토큰일 수 있음)는 버린다.
function parseRemoteUrl(url) {
  const value = String(url ?? '').trim();
  if (!value) return null;
  let match = /^(?:ssh:\/\/)?([\w.-]+)@([\w.-]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i.exec(value);
  if (match && !/^https?:/i.test(value)) {
    const parts = match[3].replace(/^\/+/, '').split('/');
    return { host: match[2].toLowerCase(), protocol: 'ssh', owner: parts.length > 1 ? parts.at(-2) : null, repo: parts.at(-1) || null };
  }
  try {
    const parsed = new URL(value);
    if (!/^(?:https?|git|ssh):$/.test(parsed.protocol)) return { host: null, protocol: 'file', owner: null, repo: null };
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
    return { host: parsed.hostname.toLowerCase(), protocol: parsed.protocol === 'ssh:' ? 'ssh' : parsed.protocol.replace(':', ''),
      owner: parts.length > 1 ? parts.at(-2) : null, repo: parts.at(-1) || null };
  } catch {
    return { host: null, protocol: 'file', owner: null, repo: null };
  }
}

// `git config --show-origin --show-scope --get <key>` 한 줄 → { value, scope, origin }
function parseConfigOrigin(text) {
  const line = String(text ?? '').split(/\r?\n/).filter(Boolean).at(-1);
  if (!line) return null;
  const [scope, origin, ...rest] = line.split('\t');
  if (!rest.length) return { value: line.trim(), scope: null, origin: null };
  return { value: rest.join('\t').trim(), scope: scope || null, origin: origin?.replace(/^file:/, '') || null };
}

// 이메일 비교: 대소문자와 앞뒤 공백 무시
const sameEmail = (first, second) => String(first ?? '').trim().toLowerCase() === String(second ?? '').trim().toLowerCase();

// 경고 목록(순수 함수). identity: getIdentity 결과, expected: 저장소별 기대 이메일(비어 있으면 검사 안 함).
function identityWarnings(identity, expected) {
  const warnings = [];
  if (!identity) return warnings;
  const gh = identity.gh;
  const github = identity.remote?.host === 'github.com';
  if (gh && !gh.installed) warnings.push({ id: 'gh-missing', text: 'GitHub CLI(gh)가 없어 PR과 Issue 기능을 쓸 수 없습니다.' });
  else if (gh && !gh.loggedIn) warnings.push({ id: 'gh-login', text: 'gh에 로그인하지 않아 PR과 Issue 기능이 꺼져 있습니다.' });
  else if (gh?.loggedIn && Array.isArray(gh.scopes) && github && identity.workflowFiles && !gh.scopes.includes('workflow')) {
    warnings.push({ id: 'gh-scope', text: '토큰에 workflow 범위가 없어 .github/workflows 파일을 푸시할 수 없습니다.' });
  }
  if (identity.remote?.protocol === 'ssh' && identity.ssh && identity.ssh.ok === false) {
    warnings.push({ id: 'ssh', text: '원격이 SSH인데 키 확인에 실패했습니다.' });
  }
  if (!identity.commit?.email) warnings.push({ id: 'no-email', text: '커밋 이메일(user.email)이 설정되지 않았습니다.' });
  const want = String(expected ?? '').trim();
  if (want && identity.commit?.email && !sameEmail(want, identity.commit.email)) {
    warnings.push({ id: 'email-rule', text: '커밋 이메일이 이 저장소의 기대 이메일과 다릅니다.' });
  }
  return warnings;
}

// 상태바 Git 메뉴 맨 위 한 줄: github.com · <계정> · https · 커밋 <이메일 앞부분>…
function summaryLine(identity) {
  if (!identity) return '';
  const host = identity.remote?.host || 'github.com';
  const parts = [host];
  if (identity.gh?.loggedIn && host === 'github.com') parts.push(identity.gh.account);
  else if (host === 'github.com') parts.push(identity.gh?.installed === false ? 'gh 없음' : 'gh 로그인 안 됨');
  if (identity.remote?.protocol) parts.push(identity.remote.protocol);
  const email = identity.commit?.email;
  parts.push(email ? '커밋 ' + email.split('@')[0].slice(0, 12) + '…' : '커밋 이메일 없음');
  return parts.filter(Boolean).join(' · ');
}

function createIdentityService({ runner = run, now = () => Date.now(), env = process.env } = {}) {
  let ghCache = null;
  let ghRunning = null; // 시작할 때 여러 화면이 함께 물어도 gh는 한 번만 띄운다.
  const repoCache = new Map();

  async function ghStatus(refresh = false) {
    if (!refresh && ghCache && now() - ghCache.at < CACHE_MS) return ghCache.value;
    return ghRunning ??= askGh().finally(() => { ghRunning = null; });
  }
  async function askGh() {
    const result = await runner('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 15000 });
    const value = result.missing ? { installed: false, loggedIn: false, account: null, protocol: null, scopes: null }
      : { installed: true, ...parseGhAuthStatus(result.stdout + '\n' + result.stderr, result.code) };
    ghCache = { at: now(), value };
    return value;
  }

  const git = (cwd, args) => runner('git', ['--no-optional-locks', '-C', cwd, ...args], { timeout: 10000 });

  async function credentialStatus(cwd) {
    const helper = (await git(cwd, ['config', '--get-all', 'credential.helper'])).stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    // GCM 설치 여부: 버전만 묻는다(자격 증명 저장소는 건드리지 않는다).
    const gcm = await runner('git', ['credential-manager', '--version'], { timeout: 8000 });
    const version = gcm.code === 0 ? /\d+\.\d+(?:\.\d+)?/.exec(gcm.stdout)?.[0] ?? null : null;
    return { helpers: helper, gcmInstalled: gcm.code === 0, gcmVersion: version };
  }

  async function repoStatus(cwd) {
    const top = await git(cwd, ['rev-parse', '--show-toplevel']);
    if (top.code !== 0) return { repository: false };
    const root = path.resolve(top.stdout.trim());
    const [nameResult, emailResult, originResult, workflows] = await Promise.all([
      git(root, ['config', '--show-origin', '--show-scope', '--get', 'user.name']),
      git(root, ['config', '--show-origin', '--show-scope', '--get', 'user.email']),
      git(root, ['remote', 'get-url', 'origin']),
      git(root, ['ls-files', '--', '.github/workflows'])
    ]);
    const name = parseConfigOrigin(nameResult.stdout);
    const email = parseConfigOrigin(emailResult.stdout);
    const remote = originResult.code === 0 ? parseRemoteUrl(originResult.stdout) : null;
    // GIT_AUTHOR_EMAIL 등 환경 변수가 있으면 config보다 앞선다.
    const envEmail = env.GIT_AUTHOR_EMAIL || env.GIT_COMMITTER_EMAIL || '';
    return {
      repository: true, root,
      commit: {
        name: env.GIT_AUTHOR_NAME || name?.value || null,
        email: envEmail || email?.value || null,
        nameScope: env.GIT_AUTHOR_NAME ? 'env' : name?.scope ?? null,
        emailScope: envEmail ? 'env' : email?.scope ?? null,
        emailOrigin: envEmail ? null : email?.origin ?? null
      },
      remote: remote ? { ...remote, name: 'origin' } : null,
      workflowFiles: workflows.code === 0 && !!workflows.stdout.trim()
    };
  }

  async function identity(cwd, refresh = false) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || cwd.length > 1000) throw new Error('작업 폴더가 올바르지 않습니다.');
    const key = path.resolve(cwd).toLowerCase();
    const cached = repoCache.get(key);
    if (!refresh && cached && now() - cached.at < CACHE_MS) return { ...cached.value, gh: await ghStatus(false) };
    const [gh, repo, credential] = await Promise.all([ghStatus(refresh), repoStatus(cwd), credentialStatus(cwd)]);
    // 원격이 어떤 계정으로 쓰이는지: https+github는 gh(또는 GCM) 계정, ssh는 SSH 키의 계정(확인 버튼).
    let via = null;
    if (repo.remote?.host === 'github.com') {
      via = repo.remote.protocol === 'ssh' ? 'ssh-key'
        : gh.loggedIn && gh.protocol === 'https' ? 'gh' : credential.helpers.some(item => /manager/i.test(item)) ? 'gcm' : 'unknown';
    }
    const value = { ...repo, credential, remoteAccount: via === 'gh' ? gh.account : null, remoteVia: via, checkedAt: now(), ssh: cached?.value.ssh ?? null };
    repoCache.set(key, { at: now(), value });
    if (repoCache.size > 50) repoCache.delete(repoCache.keys().next().value);
    return { ...value, gh };
  }

  // [SSH 확인] 버튼: ssh -T git@<host>. 비밀번호를 묻지 않고(BatchMode), 처음 보는 호스트 키도 받아들이지 않는다.
  async function sshCheck(cwd, host = 'github.com') {
    if (!/^[a-z0-9.-]{1,100}$/i.test(String(host)) || host.startsWith('-')) throw new Error('잘못된 호스트입니다.');
    const result = await runner('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', 'git@' + host], { timeout: 20000 });
    const text = result.stdout + '\n' + result.stderr;
    const account = /Hi ([\w-]+)!/.exec(text)?.[1] ?? null;
    const reason = result.missing ? 'ssh를 찾지 못했습니다.' : result.timedOut ? '시간이 초과되었습니다.'
      : /host key verification failed/i.test(text) ? '호스트 키를 확인하지 못했습니다(known_hosts에 없음).'
        : /permission denied/i.test(text) ? '키 인증이 거절되었습니다.' : account ? null : 'SSH 연결을 확인하지 못했습니다.';
    const value = { ok: !!account, account, host, reason, checkedAt: now() };
    if (typeof cwd === 'string' && path.isAbsolute(cwd)) {
      const entry = repoCache.get(path.resolve(cwd).toLowerCase());
      if (entry) entry.value = { ...entry.value, ssh: value };
    }
    return value;
  }

  return { identity, ghStatus, sshCheck };
}

module.exports = { createIdentityService, parseGhAuthStatus, parseRemoteUrl, parseConfigOrigin, identityWarnings, summaryLine, maskEmail, redact, sameEmail, CACHE_MS };
