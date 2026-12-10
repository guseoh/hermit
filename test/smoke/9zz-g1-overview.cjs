// Git 개요 탭 + G1 잔디(고도화 #33): 상태바 Git 메뉴로 열기, 섹션 순서(계정과 신원 → 잔디), 저장소 3개(worktree 1개 포함)에서
// 같은 커밋을 한 번만 세는지, 첫 계산 5초·다시 열기 0.5초(캐시), 칸을 누르면 그날 커밋 목록, 커밋을 누르면 커밋 상세.
// GitHub 출처는 네트워크를 쓰므로 누르지 않고, gh 로그인 여부와 전환 단추의 비활성만 맞춰 본다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const make = (name, email) => {
    const dir = path.join(profile, name);
    fs.mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { windowsHide: true, stdio: 'pipe' }).toString();
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', email);
    git('config', 'user.name', 'Smoke');
    return { dir, git };
  };
  const commit = ({ dir, git }, file, message, email) => {
    fs.writeFileSync(path.join(dir, file), message);
    git('add', file);
    execFileSync('git', ['-C', dir, ...(email ? ['-c', 'user.email=' + email] : []), 'commit', '-q', '-m', message], { windowsHide: true, stdio: 'pipe' });
  };
  const a = make('g1-a', 'me@example.com');
  commit(a, 'one.txt', 'g1 first');
  commit(a, 'two.txt', 'g1 second');
  commit(a, 'three.txt', 'g1 by someone', 'stranger@example.com');
  const wt = path.join(profile, 'g1-a-wt');
  a.git('worktree', 'add', '-q', '-b', 'side', wt);
  const b = make('g1-b', 'other@example.com');
  commit(b, 'x.txt', 'g1 noreply', '9+me@users.noreply.github.com');
  commit(b, 'y.txt', 'g1 not mine', 'stranger@example.com');

  await evaluate(`(() => { const p = window.hermitGitIdentityPrefs; const prefs = p.load(); prefs.emails = ['9+me@users.noreply.github.com']; p.save(prefs); return 0; })()`);
  const ids = [];
  for (const dir of [a.dir, wt, b.dir]) {
    const id = await evaluate(`newShellTab(${JSON.stringify(dir)}).then(pane => pane.id)`);
    ids.push(id);
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), 'shell prompt ' + dir, 30000);
  }
  // 상태바 Git 메뉴의 'Git 개요'
  await evaluate(`activateWorkAreaTab(panes.get(${JSON.stringify(ids[0])}).tab); window.hermitGitStatusbar.refresh(true)`);
  await waitFor(() => evaluate('!byId("git-status-chip").hidden && window.hermitGitStatusbar.current?.root'), 'git chip');
  await evaluate('window.hermitGitStatusbar.openBranchMenu(); 0');
  await waitFor(() => evaluate('!!document.querySelector("#git-branch-popover .git-pop-overview")'), 'overview menu item');
  await evaluate('document.querySelector("#git-branch-popover .git-pop-overview").click(); 0');
  await waitFor(() => evaluate('window.hermitGitOverview.isOpen()'), 'overview tab');
  assert.equal(await evaluate('[...document.querySelectorAll(".git-overview .gov-section")].map(s => s.dataset.section).slice(0, 2).join(",")'), 'identity,activity', '섹션 순서');
  await waitFor(() => evaluate('window.hermitGitOverview.state.identity?.repository === true && !!document.querySelector(".git-overview .gov-identity")'), 'identity rows');
  assert.ok(await evaluate(`window.hermitGitOverview.state.root.toLowerCase() === ${JSON.stringify(a.dir.toLowerCase())}`), '현재 패인의 저장소가 기본');
  await waitFor(() => evaluate('(window.hermitGitOverview.state.activity?.repos?.length ?? 0) >= 3 && !!document.querySelector(".git-overview .heatmap-grid")'), 'heatmap', 20000);
  const state = await evaluate('(() => { const s = window.hermitGitOverview.state.activity; return { subjects: s.commits.filter(c => c.subject.startsWith("g1 ")).map(c => c.subject).sort(), shas: s.commits.length, unique: new Set(s.commits.map(c => c.sha)).size, elapsed: s.elapsedMs, repos: s.repos.length }; })()');
  assert.deepEqual(state.subjects, ['g1 first', 'g1 noreply', 'g1 second'], '내 커밋만, worktree 중복 없이');
  assert.equal(state.shas, state.unique);
  assert.ok(state.elapsed < 5000, '첫 계산 ' + state.elapsed + 'ms');
  // 다시 열기: 캐시로 0.5초 안에
  const folders = await evaluate('JSON.stringify(window.hermitGitOverview.state.activity.repos)');
  const again = await evaluate(`api.gitActivity({ source: 'local', folders: ${folders}, emails: ['9+me@users.noreply.github.com'] }).then(r => ({ cached: r.cachedRepos, repos: r.repos.length, elapsed: r.elapsedMs }))`);
  assert.equal(again.cached, again.repos, '모두 캐시');
  // 캐시여도 저장소마다 git rev-parse를 한 번 띄운다. GitHub의 Windows 실행기는 그 비용만 수백 ms라(543ms로 실패한 적 있음)
  // CI에서는 1.5초까지 둔다. 캐시가 깨지면 위의 '모두 캐시'에서 잡힌다.
  const reopenLimit = process.env.CI ? 1500 : 500;
  assert.ok(again.elapsed < reopenLimit, '다시 열기 ' + again.elapsed + 'ms (한도 ' + reopenLimit + 'ms)');
  // 4단계 단색: 오늘 칸은 1 이상, 초록색 아님
  const today = await evaluate('(() => { const d = new Date(); const p = n => String(n).padStart(2, "0"); const key = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); const cell = document.querySelector(`.git-overview .heatmap-cell[data-day="${key}"]`); return { level: Number(cell.dataset.level), title: cell.title, color: getComputedStyle(cell).backgroundColor }; })()');
  assert.ok(today.level >= 1);
  assert.match(today.title, /g1-a 2[\s\S]*g1-b 1|g1-b 1[\s\S]*g1-a 2/, '저장소별 개수');
  const [r, g, bl] = (today.color.match(/[\d.]+/g) ?? []).map(Number);
  assert.ok(!(g > r + 30 && g > bl + 30), '초록색이 아님: ' + today.color);
  // GitHub 전환: gh에 로그인하지 않았으면 비활성과 이유
  const gh = await evaluate('(() => { const b = document.querySelector(".git-overview .gov-source [data-value=github]"); return { disabled: b.disabled, title: b.title, loggedIn: window.hermitGitOverview.state.identity.gh?.loggedIn === true, reason: document.querySelector(".git-overview .gov-github-reason")?.textContent ?? null }; })()');
  assert.equal(gh.disabled, !gh.loggedIn);
  if (!gh.loggedIn) { assert.ok(gh.title); assert.ok(gh.reason); }
  await shot('9zz-g1-overview');
  // 칸 → 그날 커밋 목록 → 커밋 상세
  await evaluate('document.querySelector(".git-overview .heatmap-cell[aria-pressed], .git-overview .heatmap-cell[tabindex=\\"0\\"]").click(); 0');
  await waitFor(() => evaluate('[...document.querySelectorAll(".git-overview .heatmap-commit")].some(row => row.textContent.includes("g1 noreply"))'), 'day commit list');
  await shot('9zz-g1-day');
  await evaluate('[...document.querySelectorAll(".git-overview .heatmap-commit")].find(row => row.textContent.includes("g1 noreply")).click(); 0');
  await waitFor(() => evaluate('[...document.querySelectorAll("dialog[open] pre")].some(pre => pre.textContent.includes("g1 noreply"))'), 'commit details');
  await evaluate('document.querySelector("dialog[open]").close(); 0');
  // 팔레트와 같은 함수로 다시 열면 새 탭을 만들지 않는다(창마다 하나).
  const count = await evaluate('[...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(p => [...p.workArea.tabs]).filter(t => t.gitOverview).length');
  await evaluate('window.openGitOverview(); 0');
  assert.equal(await evaluate('[...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(p => [...p.workArea.tabs]).filter(t => t.gitOverview).length'), count);
  assert.equal(count, 1);
  await evaluate('removeWorkAreaTab([...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(p => [...p.workArea.tabs]).find(t => t.gitOverview)); 0');
  for (const id of ids) await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, { confirm: false }).then(() => 0)`);
};
