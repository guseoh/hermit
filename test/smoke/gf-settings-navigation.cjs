// 모든 분류를 같은 설정 창에서 이동하며 검색 해제 뒤 선택을 되돌린다.
module.exports = async ({ evaluate, command, waitFor, assert, shot }) => {
  await evaluate('openAppSettings();0');
  await waitFor(() => evaluate('byId("app-settings").open'), '설정 창');
  const pages = await evaluate('hermitSettingsHub.pages');
  assert.equal(pages.length, 18);
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 640, height: 540, deviceScaleFactor: 1, mobile: false });
    await waitFor(() => evaluate("!!document.querySelector('.cli-status-body .settings-hub-advanced')"), 'CLI 고급 설정');
    assert.deepEqual(await evaluate(`(() => {
      const search = byId('settings-hub-search');
      const fold = document.querySelector('.cli-status-body .settings-hub-advanced');
      const opened = [fold.open];
      for (const query of ['게이지 길이', '']) {
        search.value = query;
        search.dispatchEvent(new Event('input'));
        opened.push(fold.open);
      }
      return opened;
    })()`), [false,true,false]);
    for (const page of pages) {
      const result = await evaluate(`(() => {
        const picker = document.querySelector('.settings-page-picker');
        picker.value = ${JSON.stringify(page)};
        picker.dispatchEvent(new Event('change'));
        const search = byId('settings-hub-search');
        search.value = '모델';
        search.dispatchEvent(new Event('input'));
        const found = !!document.querySelector('[data-result-path]:not([hidden])');
        search.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true,cancelable:true}));
        return [hermitSettingsHub.currentPage(), found, search.value, byId('app-settings').open];
      })()`);
      assert.deepEqual(result, [page, true, '', true]);
    }
    await evaluate('byId("settings-hub-search").value="모델"; byId("settings-hub-search").dispatchEvent(new Event("input"));0');
    await shot('gf-settings-search');
  } finally {
    await evaluate('byId("app-settings").close();0');
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
