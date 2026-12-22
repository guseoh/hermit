// G1 잔디(활동 히트맵, 고도화 §6 G1). 출처 두 가지(T-D13).
//  로컬: 저장소(최대 30개)마다 git log --all --since=<1년 전> --author=<신원>. 같은 커밋은 SHA로 한 번만 센다.
//        저장소마다 결과를 HEAD(와 신원 목록) 기준으로 캐시하고, HEAD가 바뀐 저장소만 다시 읽는다. 네트워크를 쓰지 않는다.
//  GitHub: gh api graphql의 contributionCalendar. gh에 로그인돼 있을 때만, 1시간 캐시.
// 데이터는 로컬 화면에만 쓴다. 이메일은 오류·로그 문구에서 가린다(git-identity의 redact).
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { redact } = require('./git-identity.cjs');

const MAX_REPOS = 30;
const YEAR_DAYS = 366;
const GITHUB_CACHE_MS = 60 * 60 * 1000;
const SUBJECT_MAX = 120;
const CACHE_VERSION = 2;

function run(file, args, options = {}) {
  return new Promise(resolve => {
    execFile(file, args, { windowsHide: true, timeout: options.timeout ?? 20000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } },
    (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
      missing: error?.code === 'ENOENT', stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  });
}

const normalizeEmails = list => [...new Set((Array.isArray(list) ? list : []).filter(item => typeof item === 'string')
  .map(item => item.trim().toLowerCase()).filter(item => /^[^\s@]{1,100}@[^\s@]{1,150}$/.test(item)))].sort().slice(0, 20);

// `git log --format=%H%x09%ct%x09%ae%x09%s` 출력 → [{ sha, time(ms), email, subject }]
function parseLog(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line) continue;
    const [sha, seconds, email, ...subject] = line.split('\t');
    if (!/^[0-9a-f]{40,64}$/.test(sha) || !/^\d+$/.test(seconds)) continue;
    out.push({ sha, time: Number(seconds) * 1000, email: (email ?? '').toLowerCase(), subject: subject.join('\t').replace(/\r$/, '').slice(0, SUBJECT_MAX) });
  }
  return out;
}

// 저장소별 커밋 목록을 합친다. 같은 SHA(같은 저장소의 다른 worktree, 복제본)는 처음 본 저장소 하나로만 센다.
function mergeCommits(perRepo) {
  const seen = new Map();
  for (const { repo, commits } of perRepo) {
    for (const commit of commits ?? []) if (!seen.has(commit.sha)) seen.set(commit.sha, { ...commit, repo });
  }
  return [...seen.values()].sort((first, second) => second.time - first.time);
}

// contributionCalendar 응답 → { days: { 'YYYY-MM-DD': count }, total }
function parseContributionCalendar(json) {
  const calendar = json?.data?.viewer?.contributionsCollection?.contributionCalendar;
  if (!calendar || !Array.isArray(calendar.weeks)) throw new Error('GitHub 기여 기록 형식을 읽지 못했습니다.');
  const days = {};
  for (const week of calendar.weeks) {
    for (const day of week?.contributionDays ?? []) {
      if (typeof day?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day.date) && Number.isSafeInteger(day.contributionCount) && day.contributionCount > 0) {
        days[day.date] = day.contributionCount;
      }
    }
  }
  return { days, total: Number.isSafeInteger(calendar.totalContributions) ? calendar.totalContributions : Object.values(days).reduce((sum, count) => sum + count, 0) };
}

const GITHUB_QUERY = 'query { viewer { login contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }';

function createActivityService({ runner = run, now = () => Date.now(), cacheFile = null, ghStatus = null } = {}) {
  let cache = null;
  let github = null;

  function loadCache() {
    if (cache) return cache;
    cache = { version: CACHE_VERSION, repos: {} };
    if (!cacheFile) return cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (parsed?.version === CACHE_VERSION && parsed.repos && typeof parsed.repos === 'object') cache = parsed;
    } catch { /* 처음이거나 깨진 캐시: 새로 계산한다 */ }
    return cache;
  }
  function saveCache() {
    if (!cacheFile) return;
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile + '.tmp', JSON.stringify(cache));
      fs.renameSync(cacheFile + '.tmp', cacheFile);
    } catch { /* 캐시는 없어도 된다 */ }
  }

  const git = (cwd, args, timeout) => runner('git', ['--no-optional-locks', '-C', cwd, ...args], { timeout });

  // 폴더 → 저장소 루트·HEAD. 저장소가 아니면 null. (다시 열 때 빠르게: 저장소마다 git 한 번)
  async function inspect(folder) {
    const result = await git(folder, ['rev-parse', '--show-toplevel', 'HEAD'], 8000);
    if (result.code !== 0) return null;
    const [top, head] = result.stdout.split(/\r?\n/).map(line => line.trim());
    if (!top || !/^[0-9a-f]{40,64}$/.test(head ?? '')) return null;
    return { root: path.resolve(top), head };
  }

  // 저장소 하나: HEAD와 설정의 이메일 목록이 같고 하루가 지나지 않았으면 캐시를 쓴다(--all의 다른 브랜치 변화는 하루 안에 반영).
  async function readRepo(info, extraEmails, since) {
    const key = info.root.toLowerCase();
    const store = loadCache();
    const saved = store.repos[key];
    const extra = extraEmails.join(',');
    if (saved && saved.head === info.head && saved.extra === extra && now() - saved.at < 24 * 60 * 60 * 1000) {
      return { repo: info.root, commits: saved.commits, email: saved.email ?? '', cached: true };
    }
    const email = (await git(info.root, ['config', '--get', 'user.email'], 5000)).stdout.trim().toLowerCase();
    const emails = normalizeEmails([...extraEmails, email]);
    let commits = [];
    if (emails.length) {
      const args = ['log', '--all', '--no-merges', '--since=' + new Date(since).toISOString(), '--format=%H%x09%ct%x09%ae%x09%s', '-i', '--fixed-strings'];
      // 이메일은 정규식이 아니라 문자 그대로(+ 같은 noreply 기호 때문에), <...>로 감싸 이메일 칸에만 맞춘다.
      for (const item of emails) args.push('--author=<' + item + '>');
      const result = await git(info.root, args, 20000);
      if (result.code !== 0) throw new Error('git log 실패: ' + redact(result.stderr.trim().split(/\r?\n/).at(-1) ?? ''));
      commits = parseLog(result.stdout).map(({ sha, time, subject }) => ({ sha, time, subject }));
    }
    store.repos[key] = { head: info.head, extra, email, at: now(), commits };
    return { repo: info.root, commits, email, cached: false };
  }

  // folders: 렌더러가 고른 폴더(열린 공간, 최근 저장소). emails: 설정의 '내 이메일 목록'.
  async function local(folders, emails) {
    if (!Array.isArray(folders)) throw new Error('저장소 목록이 올바르지 않습니다.');
    const started = now();
    const since = started - YEAR_DAYS * 24 * 60 * 60 * 1000;
    const unique = [...new Set(folders.filter(item => typeof item === 'string' && path.isAbsolute(item) && item.length < 1000)
      .map(item => path.resolve(item)))].slice(0, MAX_REPOS * 3);
    const infos = (await Promise.all(unique.map(folder => inspect(folder).catch(() => null)))).filter(Boolean);
    const roots = new Map();
    for (const info of infos) if (!roots.has(info.root.toLowerCase())) roots.set(info.root.toLowerCase(), info);
    const chosen = [...roots.values()].slice(0, MAX_REPOS);
    const extra = normalizeEmails(emails);
    const errors = [];
    const perRepo = await Promise.all(chosen.map(info => readRepo(info, extra, since).catch(error => { errors.push({ repo: info.root, message: error.message }); return { repo: info.root, commits: [], email: '', cached: false }; })));
    if (perRepo.some(item => !item.cached)) saveCache();
    const commits = mergeCommits(perRepo).filter(commit => commit.time >= since);
    return {
      source: 'local', commits, repos: chosen.map(info => info.root), errors,
      cachedRepos: perRepo.filter(item => item.cached).length, elapsedMs: now() - started,
      identities: normalizeEmails([...extra, ...perRepo.map(item => item.email ?? '')]).length
    };
  }

  async function githubCalendar(refresh = false) {
    if (!refresh && github && now() - github.at < GITHUB_CACHE_MS) return github.value;
    const status = ghStatus ? await ghStatus(false) : null;
    if (status && !status.loggedIn) return { source: 'github', available: false, reason: status.installed === false ? 'GitHub CLI(gh)가 없습니다.' : 'gh에 로그인하지 않았습니다.' };
    const result = await runner('gh', ['api', 'graphql', '-f', 'query=' + GITHUB_QUERY], { timeout: 20000 });
    if (result.missing) return { source: 'github', available: false, reason: 'GitHub CLI(gh)가 없습니다.' };
    if (result.code !== 0) return { source: 'github', available: false, reason: 'GitHub 기여 기록을 가져오지 못했습니다.' };
    let parsed;
    try { parsed = parseContributionCalendar(JSON.parse(result.stdout)); }
    catch (error) { return { source: 'github', available: false, reason: error.message }; }
    const value = { source: 'github', available: true, ...parsed, fetchedAt: now() };
    github = { at: now(), value };
    return value;
  }

  return { local, githubCalendar };
}

module.exports = { createActivityService, parseLog, mergeCommits, parseContributionCalendar, normalizeEmails, MAX_REPOS };
