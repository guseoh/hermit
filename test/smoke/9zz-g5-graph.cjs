// G5 커밋 그래프 + G6 커밋 상자 보강(고도화 #40).
// G5: Git 개요의 '커밋 기록' 섹션 — 레인 그래프·ref 배지·필터(작성자·경로·브랜치)·찾기, 메뉴(비교·브랜치 만들기·cherry-pick 확인 대화상자).
// G6: 스테이지가 있으면 검사 줄에 비밀 값·신원·스테이지 수가 나란히, 푸시 전 줄(원격·브랜치·ahead). 모두 경고만 한다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'g5-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { windowsHide: true, stdio: 'pipe' }).toString().trim();
  const commit = (file, text, message, author) => {
    fs.writeFileSync(path.join(repo, file), text);
    git('add', file);
    git('commit', '-q', '-m', message, ...(author ? ['--author', author] : []));
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'g5@example.com');
  git('config', 'user.name', 'G5');
  git('config', 'core.autocrlf', 'false');
  const first = commit('a.txt', 'one\n', 'first');
  git('switch', '-q', '-c', 'feature/g5');
  commit('f.txt', 'f\n', 'feature work', 'Bob <bob@example.com>');
  git('switch', '-q', 'main');
  commit('a.txt', 'two\n', 'main second');
  git('tag', 'v1');
  git('merge', '-q', '--no-ff', '-m', 'merge feature', 'feature/g5');
  git('switch', '-q', '-c', 'side');
  const pick = commit('p.txt', 'pick\n', 'pickable change');
  git('switch', '-q', 'main');

  await evaluate(`window.openGitOverview({ cwd: ${JSON.stringify(repo)}, section: 'graph' }); 0`);
  const rows = '.git-overview [data-section=graph] .cg-row';
  await waitFor(() => evaluate(`document.querySelectorAll(${JSON.stringify(rows)}).length === 5`), 'graph rows', 20000);
  const order = await evaluate('[...document.querySelectorAll(".git-overview .gov-section")].map(s => s.dataset.section).join(",")');
  assert.match(order, /worktrees,graph$/, '섹션 순서');
  const view = await evaluate(`(() => {
    const list = [...document.querySelectorAll(${JSON.stringify(rows)})];
    const state = window.hermitCommitGraph.state;
    return {
      width: state.lanes.width,
      subjects: list.map(row => row.querySelector('.cg-subject').textContent),
      head: list.findIndex(row => row.dataset.head === 'true'),
      current: [...document.querySelectorAll('.cg-ref[data-current]')].map(node => node.textContent),
      tags: [...document.querySelectorAll('.cg-ref[data-kind=tag]')].map(node => node.textContent),
      merges: list.filter(row => row.querySelector('.cg-tag-merge')).length,
      dots: list.every(row => row.querySelector('svg.cg-lanes circle.cg-dot')),
      emails: JSON.stringify(state.data).includes('example.com')
    };
  })()`);
  assert.equal(view.width >= 2, true, '갈라진 레인');
  assert.equal(view.subjects[0], 'pickable change');
  assert.equal(view.subjects[view.head], 'merge feature', 'HEAD 표시');
  assert.deepEqual(view.current, ['main']);
  assert.deepEqual(view.tags, ['v1']);
  assert.equal(view.merges, 1);
  assert.equal(view.dots, true);
  assert.equal(view.emails, false, '작성자 이메일은 보내지 않는다');

  // 찾기(불러온 목록 안에서): 맞지 않는 행은 흐리게
  await evaluate('window.hermitCommitGraph.setSearch("pickable"); 0');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll(${JSON.stringify(rows)})].map(row => row.dataset.match)`), ['true', 'false', 'false', 'false', 'false']);
  assert.match(await evaluate('document.querySelector(".cg-status").textContent'), /찾기 1개/);
  await evaluate('window.hermitCommitGraph.setSearch(""); 0');

  // 필터: 작성자·경로·브랜치는 다시 읽는다
  await evaluate('window.hermitCommitGraph.setFilters({ author: "bob" })');
  assert.deepEqual(await evaluate('window.hermitCommitGraph.state.data.commits.map(c => c.subject)'), ['feature work']);
  await evaluate('window.hermitCommitGraph.setFilters({ author: "", path: "a.txt" })');
  assert.deepEqual(await evaluate('window.hermitCommitGraph.state.data.commits.map(c => c.subject)'), ['main second', 'first']);
  await evaluate('window.hermitCommitGraph.setFilters({ path: "", branch: "feature/g5" })');
  assert.deepEqual(await evaluate('window.hermitCommitGraph.state.data.commits.map(c => c.subject)'), ['feature work', 'first']);
  assert.equal(await evaluate('document.querySelector(".cg-branch").value'), 'feature/g5');
  await evaluate('window.hermitCommitGraph.setFilters({ branch: "" })');
  await waitFor(() => evaluate(`document.querySelectorAll(${JSON.stringify(rows)}).length === 5`), 'filters cleared');
  await evaluate('document.querySelector(".git-overview [data-section=graph]").scrollIntoView(); 0');
  await shot('9zz-g5-graph');

  // 메뉴
  await evaluate(`window.hermitCommitGraph.menu(${JSON.stringify(pick.slice(0, 8))}, 300, 300); 0`);
  const menu = await evaluate('[...document.querySelectorAll(".context-menu:popover-open button, [popover]:popover-open [role=menuitem]")].map(b => b.textContent)');
  for (const label of ['커밋 상세', '이 커밋과 비교', '이 커밋부터 브랜치 만들기…', 'cherry-pick…', 'revert…']) assert.ok(menu.includes(label), '메뉴 ' + label + ': ' + menu.join('|'));
  await shot('9zz-g5-menu');
  await evaluate('document.querySelectorAll("[popover]:popover-open").forEach(node => node.hidePopover()); 0');

  // 이 커밋과 비교(G4-8이 없으면 diff 대화상자)
  await evaluate(`window.hermitCommitGraph.compareWith(${JSON.stringify(first.slice(0, 8))}); 0`);
  await waitFor(() => evaluate('/a\\.txt/.test(document.querySelector("#workbench-tools-dialog .cg-compare-stat")?.textContent ?? "")'), 'compare dialog');
  assert.match(await evaluate('document.querySelector("#workbench-tools-dialog .cg-compare-patch").textContent'), /\+two/);
  await evaluate('byId("workbench-tools-dialog").close(); 0');

  // 이 커밋부터 브랜치 만들기(체크아웃하지 않음)
  await evaluate(`window.hermitCommitGraph.createBranch(${JSON.stringify(first.slice(0, 8))}); 0`);
  await waitFor(() => evaluate('!!byId("cg-branch-name")'), 'branch dialog');
  await evaluate('byId("cg-branch-name").value = "from-first"; byId("cg-branch-create").click(); 0');
  await waitFor(() => evaluate('!byId("workbench-tools-dialog").open'), 'branch created');
  assert.equal(git('rev-parse', 'from-first'), first);
  assert.equal(git('branch', '--show-current'), 'main');

  // cherry-pick: 확인 대화상자를 거친다(취소하면 아무것도 안 함)
  const before = git('rev-parse', 'HEAD');
  await evaluate(`window.hermitCommitGraph.apply(${JSON.stringify(pick.slice(0, 8))}, 'cherry-pick'); 0`);
  await waitFor(() => evaluate('byId("confirm-dialog").open'), 'cherry-pick confirm');
  assert.match(await evaluate('byId("confirm-dialog").textContent'), /git cherry-pick/);
  await shot('9zz-g5-cherry-pick-confirm');
  await evaluate('byId("confirm-dialog").close("cancel"); 0');
  await waitFor(() => evaluate('!byId("confirm-dialog").open'), 'confirm closed');
  assert.equal(git('rev-parse', 'HEAD'), before, '취소하면 실행하지 않는다');
  await evaluate(`window.hermitCommitGraph.apply(${JSON.stringify(pick.slice(0, 8))}, 'cherry-pick'); 0`);
  await waitFor(() => evaluate('byId("confirm-dialog").open'), 'cherry-pick confirm again');
  await evaluate('byId("confirm-accept").click(); 0');
  await waitFor(() => { try { return git('log', '-1', '--format=%s') === 'pickable change' && git('rev-parse', 'HEAD') !== pick; } catch { return false; } }, 'cherry-picked', 20000);
  await waitFor(() => evaluate(`document.querySelectorAll(${JSON.stringify(rows)}).length === 6`), 'graph reloaded');

  // G6: 셸을 열어 변경 패널이 이 저장소를 보게 하고, 가짜 토큰을 스테이지한다.
  const id = await evaluate(`newShellTab(${JSON.stringify(repo)}).then(pane => pane.id)`);
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);
  fs.writeFileSync(path.join(repo, 'config.txt'), 'token = ghp_' + 'x'.repeat(36) + '\n');
  git('add', 'config.txt');
  await evaluate('openReview("changes"); refreshGit(true); 0');
  await waitFor(() => evaluate('!byId("commit-box").hidden && !!byId("commit-checks").querySelector("[data-check=secrets][data-warn]")'), 'secret warning', 20000);
  await waitFor(() => evaluate('!!byId("commit-checks").querySelector("[data-check=identity]") && !!byId("commit-checks").querySelector("[data-check=staged]")'), 'three checks', 20000);
  const checks = await evaluate(`(() => Object.fromEntries([...byId("commit-checks").querySelectorAll("[data-check]")].map(node => [node.dataset.check, { text: node.textContent, warn: node.dataset.warn === 'true', title: node.title }])))()`);
  assert.match(checks.secrets.text, /비밀 값 의심 1건/);
  assert.equal(checks.secrets.title.includes('xxxxxxxx'), false, '비밀 값 내용은 옮기지 않는다');
  assert.match(checks.identity.text, /신원 g5@example\.com/);
  assert.equal(checks.identity.warn, false);
  assert.match(checks.staged.text, /^스테이지 1개/);
  assert.match(checks.push.text, /^게시: main → origin\/main/, '원격 없는 브랜치는 게시 줄');
  assert.equal(await evaluate('byId("commit-primary").disabled'), false, '경고만 하고 막지 않는다');
  const order6 = await evaluate('[...byId("commit-checks").querySelectorAll("[data-check]")].map(node => node.dataset.check).join(",")');
  assert.equal(order6, 'secrets,identity,staged,push');
  await evaluate('document.querySelectorAll(".toast").forEach(node => node.remove()); byId("commit-checks").scrollIntoView({ block: "nearest" }); 0');
  await shot('9zz-g5-commit-checks');

  git('reset', '-q', 'config.txt');
  fs.rmSync(path.join(repo, 'config.txt'));
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
  await evaluate('removeWorkAreaTab([...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(p => [...p.workArea.tabs]).find(t => t.gitOverview)); 0');
};
