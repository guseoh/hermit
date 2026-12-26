// G-3: 창이 숨은 동안에는 파일이 바뀌어도 Git을 띄우지 않고, 다시 보이면 한 번에 따라잡는다. 엿보기 카드도 쉰다.
// 검토 패널을 접어도 폴더 감시는 이어져, 하단 Git 표시가 짧은 주기로 묻지 않는다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, sleep, assert, fs, path, profile }) => {
  const cwd = path.join(profile, 'hidden-idle');
  fs.mkdirSync(cwd, { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', ...args], { cwd, stdio: 'ignore' });
  git('init', '-b', 'main'); fs.writeFileSync(path.join(cwd, 'a.txt'), '1\n'); git('add', '.'); git('commit', '-m', 'x');
  const put = name => fs.writeFileSync(path.join(cwd, name), name);
  const hide = on => evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange')); 0`);
  const dirty = () => evaluate('hermitGitStatusbar.current?.dirtyCount');
  const id = await evaluate(`newShellTab(${JSON.stringify(cwd)}, workAreaFor()).then(pane => pane.id)`);
  const pane = `panes.get(${JSON.stringify(id)})`;
  try {
    await waitFor(() => evaluate(`${pane}.atPrompt === true`), 'shell', 60000);
    await evaluate(`openReview('changes'); activateWorkAreaTab(${pane}.tab, true); window.__gitSeen = 0;
      document.addEventListener('hermit-git-status', window.__onGit = () => { __gitSeen++; }); 0`);
    await waitFor(() => evaluate(`gitWatching && gitWatchedCwd === ${JSON.stringify(cwd)} && hermitGitStatusbar.current?.dirtyCount === 0`), 'watching', 20000);
    put('seen.txt');
    await waitFor(async () => await dirty() === 1, '보이는 동안에는 바로 따라간다', 10000);
    await sleep(1500);

    // 1) 숨은 동안: 파일이 여러 번 바뀌어도 읽지 않는다.
    await hide(true);
    const before = await evaluate('__gitSeen');
    for (const name of ['h1.txt', 'h2.txt', 'h3.txt']) { put(name); await sleep(700); }
    await sleep(1000);
    assert.deepEqual([await evaluate('__gitSeen'), await dirty()], [before, 1], '숨은 동안 Git을 읽지 않는다');
    await hide(false);
    await waitFor(async () => await dirty() === 4 && await evaluate('__gitSeen') > before, '보이면 따라잡는다', 10000);

    // 2) 엿보기 카드
    await evaluate(`hermitPeek.open(terminalItems().find(item => item.id === ${JSON.stringify(id)})); 0`);
    const peek = () => evaluate(`document.querySelector('.peek-screen').textContent.includes('PEEK-MARK')`);
    await hide(true);
    await evaluate(`new Promise(resolve => ${pane}.terminal.write('PEEK-MARK', resolve)).then(() => 0)`);
    await sleep(600);
    assert.equal(await peek(), false, '숨은 동안 카드를 그리지 않는다');
    await hide(false);
    await waitFor(peek, '보이면 카드를 다시 그린다', 5000);
    await evaluate('hermitPeek.close(); 0');

    // 3) 접힌 패널: 폴더를 옮겨도 감시가 따라가고, 바뀐 브랜치를 하단이 알아챈다.
    await evaluate(`toggleSidebar('results-panel', true); ensureGitWatch(null); hermitGitStatusbar.refresh(true); 0`);
    await waitFor(() => evaluate(`gitWatching && gitWatchedCwd === ${JSON.stringify(cwd)}`), '접혀 있어도 감시한다', 10000);
    git('switch', '-c', 'moved');
    await waitFor(() => evaluate(`hermitGitStatusbar.current?.current === 'moved'`), '브랜치를 따라간다', 12000);
  } finally {
    await evaluate(`(async () => { delete document.hidden; document.removeEventListener('hermit-git-status', window.__onGit); hermitPeek.close();
      ensureGitWatch(null); const pane = ${pane}; if (pane) await closeTab(pane.tab, { confirm: false }); return true; })()`).catch(() => {});
  }
};
