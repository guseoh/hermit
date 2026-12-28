// G3 Git 계정과 신원(고도화 #32): git-identity IPC, 상태바 Git 메뉴 맨 위 계정 줄, 커밋 상자의 기대 이메일 경고(막지 않음),
// 설정 > 작업공간의 'Git 계정과 신원' 카드. SSH 확인은 버튼을 눌렀을 때만 돌므로 여기서는 부르지 않는다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'g3-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { windowsHide: true, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'smoke@example.com');
  git('config', 'user.name', 'Smoke');
  git('remote', 'add', 'origin', 'https://github.com/example/hermit-smoke.git');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  git('add', 'a.txt');

  const identity = await evaluate(`api.gitIdentity(${JSON.stringify(repo)}, { refresh: true })`);
  assert.equal(identity.repository, true);
  assert.equal(identity.commit.email, 'smoke@example.com');
  assert.equal(identity.commit.emailScope, 'local');
  assert.equal(identity.remote.host, 'github.com');
  assert.equal(identity.remote.protocol, 'https');
  assert.ok(!identity.warnings.some(item => item.id === 'email-rule'), '기대 이메일이 비어 있으면 검사하지 않는다');
  assert.match(identity.summary, /^github\.com · .+ · https · 커밋 smoke…$/);
  assert.equal(await evaluate(`api.gitIdentity(${JSON.stringify(repo)}, { expected: 'a b' }).then(() => 'ok', error => 'rejected')`), 'rejected', '기대 이메일 형식 검사');

  const id = await evaluate(`newShellTab(${JSON.stringify(repo)}).then(pane => pane.id)`);
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);

  // 커밋 상자: 기대 이메일과 다르면 경고만(커밋 단추는 그대로).
  await evaluate(`window.hermitGitIdentityPrefs.setExpected(${JSON.stringify(identity.root)}, 'someone@users.noreply.github.com'); openReview('changes'); 0`);
  await waitFor(() => evaluate('!byId("commit-box").hidden && !byId("commit-checks").hidden'), 'commit identity warning', 20000);
  const warn = await evaluate('byId("commit-checks").textContent');
  assert.match(warn, /smoke@example\.com ≠ 기대 someone@users\.noreply\.github\.com/);
  assert.equal(await evaluate('byId("commit-primary").disabled'), false, '경고만 하고 막지 않는다');
  await shot('9zz-g3-commit-warning');

  // 상태바 Git 메뉴 맨 위 계정 줄
  await evaluate('window.hermitGitStatusbar.refresh(true)');
  await waitFor(() => evaluate('!byId("git-status-chip").hidden'), 'git chip');
  await evaluate('window.hermitGitStatusbar.openBranchMenu(); 0');
  await waitFor(() => evaluate('(document.querySelector("#git-branch-popover .git-pop-account")?.textContent ?? "").includes("github.com")'), 'account line');
  const account = await evaluate('(() => { const row = document.querySelector("#git-branch-popover .git-pop-account"); return { first: row === document.querySelector("#git-branch-popover").firstElementChild, text: row.textContent, severity: row.dataset.severity ?? null }; })()');
  assert.ok(account.first, '메뉴 맨 위');
  assert.match(account.text, /커밋 smoke…/);
  assert.equal(account.severity, 'warn', '기대 이메일 위반을 표시한다');
  await shot('9zz-g3-account-line');
  await evaluate('byId("git-branch-popover").hidePopover(); 0');

  // 설정 카드: 지금 저장소의 기대 이메일이 보인다.
  await evaluate('openAppSettings(); window.hermitSettingsHub.selectPage("connect"); 0');
  await waitFor(() => evaluate('document.querySelector("[data-settings-card=\\"git-identity\\"] input[type=email][aria-label=\\"이 저장소의 기대 이메일\\"]")?.value === "someone@users.noreply.github.com"'), 'settings expected email');
  await evaluate('document.querySelector("[data-settings-card=\\"git-identity\\"]").scrollIntoView(); 0');
  await shot('9zz-g3-settings');
  await evaluate('byId("app-settings").close(); 0');

  // 기대 이메일을 지우면 경고가 사라진다.
  await evaluate(`window.hermitGitIdentityPrefs.setExpected(${JSON.stringify(identity.root)}, ''); 0`);
  // G6부터 스테이지가 있으면 검사 줄은 늘 보인다: 신원 경고만 사라지면 된다.
  await waitFor(() => evaluate('!byId("commit-checks").querySelector("[data-check=identity][data-warn]")'), 'warning cleared', 20000);
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
};
