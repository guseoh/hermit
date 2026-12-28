// 같은 작업 폴더·모델 화면을 창 너비와 관계없이 유지한다.
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const folder = JSON.stringify(fixtures[0].cwd);
  await evaluate('(() => { const folder = ' + folder + '; const key = projectKey(folder), old = removedProjects.has(key); removedProjects.add(key); try { hermitStart.open({folder}) } finally { if (!old) removedProjects.delete(key); } })()');
  assert.equal(await evaluate('document.querySelector(".sd-folder").value'), fixtures[0].cwd);
  assert.ok(await evaluate('document.querySelector(".sd-folder").selectedOptions[0].text.includes("이번만")'));
  await evaluate('byId("start-dialog").close(); openReview("github"); refreshGitHub(); 0');
  await waitFor(() => evaluate('!!document.querySelector("#github-pulls .github-choose")'), '저장소 선택 경로');
  assert.ok(await evaluate('byId("github-pr-filters").hidden && byId("refresh-github").hidden'));
  await shot('gd-missing');
  await evaluate('document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent("keydown",{code:"Comma", ctrlKey:true})); 0');
  await waitFor(() => evaluate('byId("app-settings").open'), '설정');
  await evaluate('hermitSettingsHub.selectPage("models"); 0');
  try {
    for (const [width, height] of [[640,540],[362,431],[1536,816]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(350);
      await shot('gd-settings-' + width);
      const metrics = await evaluate(`(() => {
        const body = document.querySelector('.settings-hub-body'), picker = document.querySelector('.settings-page-picker');
        const submit = byId('app-settings').querySelector('form > .actions .primary').getBoundingClientRect();
        return [picker.value, !!picker.offsetWidth, body.clientWidth, body.scrollWidth, submit.bottom, ...[...body.querySelectorAll('[role=switch]')].filter(n => n.offsetWidth).map(n => n.offsetWidth)];
      })()`);
      const [page, compact, client, scroll, bottom, ...switches] = metrics;
      assert.ok(page === 'models' && compact === (width < 700) && client >= 260 && client >= scroll - 1 && bottom <= height && switches.every(w => w >= 32), JSON.stringify(metrics));
    }
  } finally {
    await evaluate('byId("app-settings").close();0');
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
