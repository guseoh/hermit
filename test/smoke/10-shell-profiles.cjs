// 셸·에이전트 프로필(renderer/core/profiles.mjs, renderer/views/shell-profiles.mjs):
// 설치된 셸이 새 탭 메뉴에 나오고, 기본 프로필을 바꾸면 + 단추(Ctrl+T)가 그 셸을 열며, 사용자 정의 프로필을 만들고 지운다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  assert.equal(await evaluate('typeof window.hermitProfiles?.resolve'), 'function');
  const profiles = await evaluate('hermitProfiles.refresh().then(list => list.map(p => ({ id: p.id, launcher: p.launcher, agent: !!p.agent, name: p.name })))');
  assert.ok(profiles.some(profile => profile.id === 'powershell'), 'Windows PowerShell 5.1은 늘 있다');
  assert.deepEqual(profiles.filter(profile => profile.agent).map(profile => profile.id), ['claude', 'codex', 'agy']);
  const shells = profiles.filter(profile => !profile.agent);
  await waitFor(() => evaluate('document.querySelectorAll("#new-tab-menu [data-shell-profile]").length === ' + shells.length), 'menu lists shell profiles');
  assert.equal(await evaluate('document.querySelector("#new-tab-menu [data-shell-profile=powershell] kbd")?.textContent'), 'Ctrl+T', '기본 프로필에 Ctrl+T');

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
  await waitFor(() => evaluate('!!document.querySelector("#new-tab-menu [data-shell-profile=' + custom + ']")'), 'custom profile in menu');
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
