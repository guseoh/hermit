// 재분석 V2 Phase 3(Git·Worktree·리뷰): 검토 범위(미커밋·기준 대비), 파일별 검토 표시와 다시 검토, 남은 것만,
// 기준 대비 diff 탭, 두 worktree에서 검토 표시가 섞이지 않는지, worktree 준비 상태, 후보 비교의 기준 커밋 표시.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'scope-repo');
  const worktree = path.join(profile, 'scope-wt');
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { stdio: 'pipe' }).toString().trim();
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'bee\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const mainHead = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'switch', '-q', '-c', 'feature');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'feature commit\n');
  git(repo, 'commit', '-qam', 'feature');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'bee changed\n');
  fs.writeFileSync(path.join(repo, 'c.txt'), 'new file\n');
  fs.writeFileSync(path.join(repo, '.env'), 'KEY=1\n');

  // 지문 조회(git add -A)가 파일을 읽는 순간과 겹치면 Windows에서 쓰기가 잠깐 실패할 수 있어 몇 번 다시 쓴다.
  const rewrite = async (file, text) => {
    for (let attempt = 0; ; attempt++) {
      try { fs.writeFileSync(file, text); return; }
      catch (error) { if (attempt >= 20) throw error; await sleep(100); }
    }
  };
  const opened = [];
  const open = async cwd => {
    const id = await evaluate(`openWorkspace(${JSON.stringify(cwd)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
    opened.push(id);
    await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), 'shell ready ' + cwd, 30000);
    await evaluate(`(() => { const p = panes.get(${JSON.stringify(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); openReview('changes'); return true; })()`);
    await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(cwd)}`), 'review cwd ' + cwd);
  };
  const row = name => `byId('changes-list').querySelector('.change-file[data-file="${name}"]')?.closest('.change-row')`;
  const reviewOf = name => evaluate(`${row(name)}?.dataset.review ?? null`);
  const settle = async (check, label) => {
    try { await waitFor(async () => { await evaluate('refreshGit(); 0'); return check(); }, label, 15000); }
    catch (error) {
      const state = await evaluate(`JSON.stringify({ cwd: reviewCwd(), review: byId('results-panel').dataset.review, collapsed: byId('results-panel').dataset.collapsed,
        scope: window.hermitReviewScope?.scope(), progress: byId('review-progress')?.textContent, info: byId('review-scope-info')?.textContent,
        rows: [...byId('changes-list').querySelectorAll('.change-row')].map(line => [line.querySelector('.change-file')?.dataset.file, line.dataset.review]),
        list: byId('changes-list').textContent.slice(0, 200) })`).catch(() => '');
      throw new Error(error.message + ' ' + state);
    }
  };

  try {
    await evaluate("window.hermitReviewScope.setScope('uncommitted'); 0");
    await open(repo);

    // 1) 미커밋 범위: 수정(b)·새 파일(c)에 검토 표시 버튼이 붙고, 진행은 0/2.
    await settle(async () => (await reviewOf('b.txt')) === 'todo' && (await reviewOf('c.txt')) === 'todo', 'uncommitted rows decorated');
    assert.equal(await evaluate("byId('review-progress').textContent"), '검토 0/2');
    assert.match(await evaluate("byId('review-scope-info').textContent"), /HEAD [0-9a-f]{8} 기준/);

    // 2) b.txt를 검토함으로 표시 → 1/2. 다시 고치면 '다시 검토'로 바뀐다.
    await evaluate(`${row('b.txt')}.querySelector('.review-mark').click(); 0`);
    assert.equal(await reviewOf('b.txt'), 'reviewed');
    assert.equal(await evaluate("byId('review-progress').textContent"), '검토 1/2');
    await rewrite(path.join(repo, 'b.txt'), 'bee changed again\n');
    await settle(async () => (await reviewOf('b.txt')) === 'stale', 'reviewed file became stale after edit');
    assert.equal(await evaluate("byId('review-progress').textContent"), '검토 0/2 · 다시 검토 1');
    await shot('9u-review-stale');

    // 3) 다시 표시하고 '남은 것만'을 켜면 검토한 b.txt만 숨는다.
    await evaluate(`${row('b.txt')}.querySelector('.review-mark').click(); byId('review-pending-only').click(); 0`);
    assert.deepEqual(await evaluate(`[${row('b.txt')}.offsetParent === null, ${row('c.txt')}.offsetParent !== null]`), [true, true]);
    await evaluate("byId('review-pending-only').click(); 0");

    // 4) 기준 대비: main과의 공통 조상부터 — 커밋한 a.txt까지 보이고, 표시는 범위마다 따로다.
    await evaluate("window.hermitReviewScope.setScope('branch'); 0");
    await settle(async () => (await reviewOf('a.txt')) === 'todo' && (await reviewOf('b.txt')) === 'todo', 'branch scope list');
    assert.deepEqual(await evaluate("[...byId('changes-list').querySelectorAll('.change-file')].map(node => node.dataset.file)"), ['a.txt', 'b.txt', 'c.txt']);
    const info = await evaluate("byId('review-scope-info').textContent");
    assert.ok(info.includes('main 기준') && info.includes('공통 조상 ' + mainHead.slice(0, 8)), info);
    await evaluate(`${row('a.txt')}.querySelector('.change-file').click(); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('.diff-tab .diff-line.add')`), 'base diff tab');
    assert.deepEqual(await evaluate(`(() => { const tab = [...document.querySelectorAll('.diff-tab')].at(-1); return [tab.querySelector('.source-header small').textContent, tab.querySelector('.diff-line.add .diff-code').textContent]; })()`),
      ['기준 대비 ' + mainHead.slice(0, 8), 'feature commit']);
    // diff 탭을 연 뒤에도(검토 폴더가 그대로면) 목록이 남아 있다.
    await waitFor(async () => (await reviewOf('a.txt')) === 'todo', 'branch list kept after opening diff', 5000);
    await shot('9u-branch-scope');
    await evaluate(`(() => { for (const panel of document.querySelectorAll('#panel-tree .workspace-panel')) for (const tab of [...(panel.workArea?.tabs ?? [])]) if (tab.diffEntry?.kind === 'base') closeDocumentTab(tab); return true; })()`);

    // 5) 두 번째 worktree: 같은 파일 이름이어도 검토 표시가 섞이지 않는다. 준비 상태는 .env 없음을 경고한다.
    git(repo, 'worktree', 'add', '-q', '-b', 'cand', worktree, 'main');
    await rewrite(path.join(worktree, 'b.txt'), 'candidate\n');
    await evaluate("window.hermitReviewScope.setScope('uncommitted'); 0");
    await open(worktree);
    await settle(async () => (await reviewOf('b.txt')) === 'todo', 'other worktree has its own marks');
    assert.equal(await evaluate("byId('review-progress').textContent"), '검토 0/1');
    const ready = await evaluate(`api.worktreeReadiness(${JSON.stringify(worktree)})`);
    const stage = id => ready.stages.find(item => item.id === id);
    assert.equal(ready.isWorktree, true);
    assert.equal(stage('branch').state, 'ok');
    assert.match(stage('branch').detail, /^cand · 기준 /);
    assert.equal(stage('env').state, 'warn');

    // 6) 후보 비교: 기준 커밋이 다르면 경고한다(같은 조건의 비교가 아님).
    const compared = await evaluate(`(async () => {
      const group = 'smoke-compare-' + Date.now();
      const make = (name, cwd, head) => ({ id: crypto.randomUUID(), name, provider: 'claude', cwd, compareGroup: group,
        worktree: { root: ${JSON.stringify(repo)}, path: cwd, head, branch: name } });
      const first = make('cand-a', ${JSON.stringify(repo)}, ${JSON.stringify(mainHead)});
      const second = make('cand-b', ${JSON.stringify(worktree)}, '0000000000000000000000000000000000000001');
      tasks.push(first, second);
      try {
        await openCompare(first);
        const labels = [...document.querySelectorAll('#compare-columns .compare-base')].map(node => [node.textContent, node.dataset.warn]);
        const note = byId('compare-base-note');
        return { labels, warn: note.dataset.warn, text: note.textContent };
      } finally {
        byId('compare-dialog').close();
        for (const item of [first, second]) tasks.splice(tasks.indexOf(item), 1);
      }
    })()`);
    assert.deepEqual(compared.labels, [['기준 ' + mainHead.slice(0, 8), 'true'], ['기준 00000000', 'true']]);
    assert.equal(compared.warn, 'true');
    assert.match(compared.text, /기준 커밋이 서로 다릅니다/);
  } finally {
    await evaluate(`(async () => {
      window.hermitReviewScope.setScope('uncommitted');
      localStorage.removeItem('hermit-review-marks-v1'); localStorage.removeItem('hermit-review-pending-only-v1');
      for (const id of ${JSON.stringify(opened)}) { const p = panes.get(id); if (p) await closePane(p, { confirm: false }).catch(() => {}); }
      return true; })()`).catch(() => {});
    await sleep(300);
  }
};
