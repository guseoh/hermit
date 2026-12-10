const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const activity = require('../main/git-activity.cjs');

const heatmap = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'activity-heatmap.mjs')).href);

function makeRepo(dir, email) {
  fs.mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { windowsHide: true, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', email);
  git('config', 'user.name', 'Tester');
  return git;
}
function commit(git, dir, name, message, email) {
  fs.writeFileSync(path.join(dir, name), message);
  git('add', name);
  const env = email ? ['-c', 'user.email=' + email] : [];
  execFileSync('git', ['-C', dir, ...env, 'commit', '-q', '-m', message], { windowsHide: true, stdio: 'pipe' });
}

test('parseLog·mergeCommits: 같은 SHA는 처음 본 저장소 하나로만 센다', () => {
  const sha = 'a'.repeat(40);
  const parsed = activity.parseLog(sha + '\t1700000000\tMe@X.io\tfix\ttab\n' + 'bad\tline\n');
  assert.deepEqual(parsed, [{ sha, time: 1700000000000, email: 'me@x.io', subject: 'fix\ttab' }]);
  const merged = activity.mergeCommits([{ repo: 'A', commits: parsed }, { repo: 'B', commits: parsed }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].repo, 'A');
});

test('contributionCalendar 응답을 날짜별 개수로 읽는다', () => {
  const json = { data: { viewer: { contributionsCollection: { contributionCalendar: { totalContributions: 3, weeks: [
    { contributionDays: [{ date: '2026-01-01', contributionCount: 2 }, { date: '2026-01-02', contributionCount: 0 }] },
    { contributionDays: [{ date: '2026-01-08', contributionCount: 1 }] }] } } } } };
  assert.deepEqual(activity.parseContributionCalendar(json), { days: { '2026-01-01': 2, '2026-01-08': 1 }, total: 3 });
  assert.throws(() => activity.parseContributionCalendar({}));
});

test('이메일 정규화', () => {
  assert.deepEqual(activity.normalizeEmails([' A@x.io', 'a@x.io', 'nope', 3]), ['a@x.io']);
});

test('로컬: 저장소 3개(worktree 1개 포함)에서 중복 없이 세고, 두 번째는 캐시로 빨리 끝난다', async () => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-activity-')));
  const one = path.join(base, 'one');
  const git1 = makeRepo(one, 'me@example.com');
  commit(git1, one, 'a.txt', 'mine 1');
  commit(git1, one, 'b.txt', 'mine 2');
  commit(git1, one, 'c.txt', 'someone else', 'other@example.com');
  const wt = path.join(base, 'one-wt');
  git1('worktree', 'add', '-q', '-b', 'side', wt);
  const two = path.join(base, 'two');
  const git2 = makeRepo(two, 'other@example.com');
  commit(git2, two, 'x.txt', 'noreply commit', '1+me@users.noreply.github.com');
  commit(git2, two, 'y.txt', 'not mine', 'stranger@example.com');
  const cacheFile = path.join(base, 'cache', 'git-activity.json');
  const service = activity.createActivityService({ cacheFile });
  const first = await service.local([one, wt, two, path.join(base, 'not-a-repo')], ['1+me@users.noreply.github.com']);
  assert.equal(first.repos.length, 3);
  assert.deepEqual(first.errors, []);
  const subjects = first.commits.map(item => item.subject).sort();
  assert.deepEqual(subjects, ['mine 1', 'mine 2', 'noreply commit']);
  assert.equal(new Set(first.commits.map(item => item.sha)).size, first.commits.length, '중복 없음');
  assert.ok(fs.existsSync(cacheFile));
  // 새 서비스(앱 다시 시작)도 파일 캐시를 쓴다.
  const again = activity.createActivityService({ cacheFile });
  const started = Date.now();
  const second = await again.local([one, wt, two], ['1+me@users.noreply.github.com']);
  assert.equal(second.cachedRepos, 3);
  assert.equal(second.commits.length, 3);
  assert.ok(Date.now() - started < 3000, 'cached reread ' + (Date.now() - started) + 'ms');
  // HEAD가 바뀐 저장소만 다시 읽는다.
  commit(git2, two, 'z.txt', 'new noreply', '1+me@users.noreply.github.com');
  const third = await again.local([one, wt, two], ['1+me@users.noreply.github.com']);
  assert.equal(third.cachedRepos, 2);
  assert.equal(third.commits.length, 4);
  fs.rmSync(base, { recursive: true, force: true });
});

test('GitHub: gh 로그인 전이면 쓰지 않고 이유를 돌려준다, 로그인 뒤에는 1시간 캐시', async () => {
  let calls = 0;
  let loggedIn = false;
  const runner = async () => { calls++; return { code: 0, stdout: JSON.stringify({ data: { viewer: { contributionsCollection: { contributionCalendar: { totalContributions: 1, weeks: [{ contributionDays: [{ date: '2026-02-02', contributionCount: 1 }] }] } } } } }), stderr: '' }; };
  let clock = 0;
  const service = activity.createActivityService({ runner, now: () => clock, ghStatus: async () => ({ installed: true, loggedIn }) });
  const off = await service.githubCalendar();
  assert.equal(off.available, false);
  assert.match(off.reason, /로그인/);
  assert.equal(calls, 0);
  loggedIn = true;
  assert.equal((await service.githubCalendar()).total, 1);
  await service.githubCalendar();
  assert.equal(calls, 1);
  clock += 60 * 60 * 1000 + 1;
  await service.githubCalendar();
  assert.equal(calls, 2);
});

test('히트맵: 53주 격자, 4단계, 연속 기록', async () => {
  const { buildWeeks, levelFor, streaks, countsFromCommits, dayKey } = await heatmap();
  const today = new Date(2026, 11, 10); // 목요일
  const weeks = buildWeeks(today);
  assert.equal(weeks.length, 53);
  assert.ok(weeks.every(column => column.length === 7));
  assert.equal(weeks.at(-1)[4].key, '2026-12-10');
  assert.equal(weeks.at(-1)[5].future, true);
  assert.equal(weeks[0][0].dow, 0);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(count => levelFor(count, 4)), [0, 1, 2, 3, 4, 4]);
  const counts = { '2026-12-10': 1, '2026-12-09': 2, '2026-12-08': 1, '2026-12-01': 5, '2026-11-30': 1 };
  assert.deepEqual(streaks(counts, today), { total: 10, longest: 3, current: 3 });
  assert.equal(streaks({ '2026-12-09': 1 }, today).current, 1, '오늘이 0이면 어제까지');
  const local = countsFromCommits([{ time: new Date(2026, 11, 10, 9).getTime(), repo: 'C:/a' }, { time: new Date(2026, 11, 10, 23).getTime(), repo: 'C:/b' }]);
  assert.equal(local.counts[dayKey(today)], 2);
  assert.deepEqual(local.byRepo['2026-12-10'], { 'C:/a': 1, 'C:/b': 1 });
});
