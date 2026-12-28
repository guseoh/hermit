// G2 워크트리 관리(고도화 #34): Git 개요의 워크트리 표(기준·앞/뒤·변경·병합·정션), 기준 브랜치 가져오기(ff만),
// "병합된 worktree 정리"에서 변경이 있는 worktree는 자동으로 체크되지 않고, 정션이 있는 worktree를 지워도 원본 node_modules가 남는다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const root = path.join(profile, 'g2-repo');
  fs.mkdirSync(root, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { windowsHide: true, stdio: 'pipe' }).toString();
  const commit = (cwd, file) => { fs.writeFileSync(path.join(cwd, file), file); git(cwd, 'add', file); git(cwd, 'commit', '-q', '-m', file); };
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'g2@example.com');
  git(root, 'config', 'user.name', 'G2');
  commit(root, 'base.txt');
  const wt = name => path.join(profile, 'g2-repo.worktrees', name);
  for (const name of ['merged', 'behind', 'ahead']) git(root, 'worktree', 'add', '-q', '-b', 'g2-' + name, wt(name));
  commit(wt('merged'), 'merged.txt');
  git(root, 'merge', '-q', '--ff-only', 'g2-merged');
  commit(wt('ahead'), 'ahead.txt');
  commit(root, 'later.txt');
  // 지금 main에서 갈라 둔 worktree는 병합된 것으로 본다(브랜치 끝이 main의 조상).
  for (const name of ['dirty', 'junction']) git(root, 'worktree', 'add', '-q', '-b', 'g2-' + name, wt(name));
  fs.writeFileSync(path.join(wt('dirty'), 'wip.txt'), 'wip');
  const shared = path.join(profile, 'g2-shared-node_modules');
  fs.mkdirSync(shared);
  fs.writeFileSync(path.join(shared, 'keep.js'), 'keep');
  fs.symlinkSync(shared, path.join(wt('junction'), 'node_modules'), 'junction');

  await evaluate(`window.openGitOverview({ cwd: ${JSON.stringify(root)}, section: 'worktrees' }); 0`);
  await waitFor(() => evaluate('document.querySelectorAll(".git-overview [data-section=worktrees] .wt-table tbody tr").length === 6'), 'worktree rows');
  const order = await evaluate('[...document.querySelectorAll(".git-overview .gov-section")].map(s => s.dataset.section).join(",")');
  assert.match(order, /^identity,activity,worktrees/, '섹션 순서');
  const rows = await evaluate(`Object.fromEntries(window.hermitWorktreeTable.state.data.rows.map(r => [r.branch, { base: r.base, ahead: r.ahead, behind: r.behind, changes: r.changes, merged: r.merged, links: r.links, main: r.main }]))`);
  assert.equal(rows.main.main, true);
  assert.equal(rows['g2-merged'].merged, true, '병합 판정');
  assert.equal(rows['g2-ahead'].merged, false);
  assert.deepEqual([rows['g2-ahead'].ahead, rows['g2-ahead'].behind], [1, 2]);
  assert.equal(rows['g2-dirty'].changes, 1);
  assert.equal(rows['g2-junction'].changes, 0, '정션은 변경으로 세지 않음');
  assert.deepEqual(rows['g2-junction'].links, ['node_modules']);
  assert.equal(rows['g2-behind'].base, 'main');
  assert.ok(await evaluate(`[...document.querySelectorAll('.wt-actions button')].some(b => b.title && b.title === b.getAttribute('aria-label') && b.querySelector('svg') && b.offsetHeight >= 24 && b.offsetWidth >= 24)`));
  assert.ok(await evaluate(`(() => {
    const box = document.querySelector('.wt-scroll').getBoundingClientRect();
    return [...document.querySelectorAll('.wt-actions button')].every(b => {
      const r = b.getBoundingClientRect();
      return r.left >= box.left && r.right <= box.right;
    });
  })()`), '가로 스크롤 없이 워크트리 메뉴가 보인다');
  await shot('9zz-g2-table');

  // 기준 브랜치 가져오기: ff만
  const ff = await evaluate(`api.gitWorktreeFf(${JSON.stringify(root)}, ${JSON.stringify(wt('behind'))}, 'main')`);
  assert.equal(ff.ok, true);
  const refused = await evaluate(`api.gitWorktreeFf(${JSON.stringify(root)}, ${JSON.stringify(wt('ahead'))}, 'main')`);
  assert.equal(refused.reason, 'diverged', '갈라졌으면 실행하지 않음');
  await evaluate('window.hermitWorktreeTable.load(undefined, true)');
  await waitFor(() => evaluate('window.hermitWorktreeTable.state.data?.rows.find(r => r.branch === "g2-behind")?.behind === 0'), 'ff applied');

  // 병합된 worktree 정리: 변경이 있으면 체크되지 않는다.
  assert.equal(rows['g2-dirty'].merged, true);
  await evaluate('window.hermitWorktreeTable.openCleanup({ mergedOnly: true }); 0');
  await waitFor(() => evaluate('!!document.querySelector(".wt-cleanup .wt-cleanup-row")'), 'cleanup dialog');
  const checks = await evaluate(`Object.fromEntries([...document.querySelectorAll('.wt-cleanup .wt-cleanup-row')].map(row => [row.querySelector('strong').textContent, { remove: row.querySelector('.wt-check-remove').checked, branch: row.querySelector('.wt-check-branch').checked }]))`);
  assert.equal(checks['g2-dirty'].remove, false, '변경이 있는 worktree는 자동으로 체크되지 않는다');
  assert.equal(checks['g2-merged'].remove, true);
  assert.equal(checks['g2-junction'].remove, true);
  assert.equal(checks['g2-behind'].remove, true, 'ff로 main을 따라잡아 병합된 것으로 본다');
  assert.equal(checks['g2-merged'].branch, true, '병합된 브랜치 삭제는 기본 체크');
  assert.equal(checks['g2-ahead'], undefined, '병합 안 된 것은 목록에 없음');
  await shot('9zz-g2-cleanup');
  await evaluate('byId("wt-cleanup-run").click(); 0');
  await waitFor(() => evaluate('byId("confirm-dialog").open'), 'confirm');
  await evaluate('byId("confirm-accept").click(); 0');
  await waitFor(() => evaluate('!byId("workbench-tools-dialog").open || !document.querySelector(".wt-cleanup")'), 'cleanup done', 30000);
  try { await waitFor(() => evaluate('window.hermitWorktreeTable.state.data?.rows.length === 3'), 'three removed', 30000); }
  catch (error) {
    const status = await evaluate('JSON.stringify({ status: document.querySelector(".wt-cleanup p[role=status]")?.textContent ?? null, rows: window.hermitWorktreeTable.state.data?.rows.map(r => r.branch), toasts: [...document.querySelectorAll(".toast")].map(t => t.textContent) })');
    throw new Error(error.message + '\n' + status);
  }
  assert.ok(fs.existsSync(path.join(shared, 'keep.js')), '정션 원본 node_modules가 남는다');
  assert.ok(!fs.existsSync(wt('junction')) && !fs.existsSync(wt('merged')));
  assert.ok(fs.existsSync(path.join(wt('dirty'), 'wip.txt')), '변경이 있는 worktree는 그대로');
  const branches = git(root, 'branch', '--format=%(refname:short)').split(/\r?\n/).filter(Boolean).sort();
  assert.deepEqual(branches, ['g2-ahead', 'g2-dirty', 'main']);
  await shot('9zz-g2-after');
  await evaluate('removeWorkAreaTab([...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(p => [...p.workArea.tabs]).find(t => t.gitOverview)); 0');
};
