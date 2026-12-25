// 셸·에이전트 프로필(renderer/core/profiles.mjs):
// 설치된 셸이 시작 창에 나오고, 기본 프로필을 바꾸면 + 단추(Ctrl+T)가 그 셸을 열며, 사용자 정의 프로필을 만들고 지운다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  assert.equal(await evaluate('typeof window.hermitProfiles?.resolve'), 'function');
  const profiles = await evaluate('hermitProfiles.refresh().then(list => list.map(p => ({ id: p.id, launcher: p.launcher, agent: !!p.agent, name: p.name })))');
  assert.ok(profiles.some(profile => profile.id === 'powershell'), 'Windows PowerShell 5.1은 늘 있다');
  assert.deepEqual(profiles.filter(profile => profile.agent).map(profile => profile.id), ['claude', 'codex', 'agy']);
  const shells = profiles.filter(profile => !profile.agent);
  const choices = async () => {
    await evaluate('hermitStart.open(); 0');
    await waitFor(() => evaluate('byId("start-dialog")?.open && !!document.querySelector("#start-dialog [data-id^=\\"shell:\\"]")'), 'start dialog lists shell profiles');
    await evaluate('document.querySelector("#start-dialog [data-act=all-shells]")?.click(); 0'); // 처음에는 두 개만 보이고 '셸 N개 더'로 편다
    const ids = await evaluate('[...document.querySelectorAll("#start-dialog [data-id^=\\"shell:\\"]")].map(node => node.dataset.id.slice(6))');
    await evaluate('byId("start-dialog").close(); 0');
    return ids;
  };
  const listed = await choices();
  for (const shell of shells) assert.ok(listed.includes(shell.id), shell.id + ' in ' + JSON.stringify(listed));

  // 명령 프롬프트가 있으면 기본 프로필로 바꿔 +가 그 셸을 여는지 본다.
  if (shells.some(profile => profile.id === 'cmd')) {
    await evaluate('hermitProfiles.setDefault("cmd"); 0');
    const id = await evaluate('newShellTab().then(pane => pane.id)');
    await waitFor(() => evaluate('panes.get(' + JSON.stringify(id) + ')?.running === true'), 'cmd pane started');
    assert.deepEqual(await evaluate('[panes.get(' + JSON.stringify(id) + ').launcher, panes.get(' + JSON.stringify(id) + ').tab.profileId]'), ['cmd', 'cmd']);
    await evaluate('closeTab(panes.get(' + JSON.stringify(id) + ').tab, { confirm: false }).then(() => hermitProfiles.setDefault("powershell"))');
  }

  // 사용자 정의 프로필: 5.1을 바탕으로 이름·탭 색·스킴을 바꾼다. 에이전트 프로필은 기본 셸이 될 수 없다.
  const custom = await evaluate('hermitProfiles.save({ name: "작업용 셸", launcher: "shell", accent: "#22AA88", scheme: "dracula" }).id');
  assert.match(custom, /^custom-/);
  assert.ok((await choices()).includes(custom), '새 프로필이 시작 창에 나온다');
  const opened = await evaluate('openProfileTerminal(tasks[0].cwd, ' + JSON.stringify(custom) + ', workAreaFor()).then(pane => pane.id)');
  await waitFor(() => evaluate('panes.get(' + JSON.stringify(opened) + ')?.running === true'), 'custom profile pane');
  assert.deepEqual(await evaluate('(()=>{const pane=panes.get(' + JSON.stringify(opened) + '); return [pane.tab.name, pane.terminal.options.theme.background, !!document.querySelector(".work-tab .has-accent")];})()'),
    ['작업용 셸', '#282a36', true]);
  await evaluate('closeTab(panes.get(' + JSON.stringify(opened) + ').tab, { confirm: false }).then(() => true)');
  await evaluate('hermitProfiles.setDefault("claude"); 0');
  assert.equal(await evaluate('hermitProfiles.resolve().id'), 'powershell', '에이전트는 기본 셸로 쓰지 않는다');
  await evaluate('hermitProfiles.setDefault("powershell"); hermitProfiles.remove(' + JSON.stringify(custom) + '); 0');
  assert.equal(await evaluate('hermitProfiles.list().some(p => p.id === ' + JSON.stringify(custom) + ')'), false);
  assert.equal(JSON.parse(await evaluate('localStorage.getItem("hermit-profiles-v1")')).customProfiles.length, 0, '상태 파일에 저장된다');
};
