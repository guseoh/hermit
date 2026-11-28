// Stage C 순차 3단계: 라이트·다크·시스템 테마 전환과 설정 허브 연동 확인.
module.exports = async ({ evaluate, assert, shot }) => {
  assert.equal(await evaluate('typeof window.hermitTheme?.set'), 'function');
  assert.equal(await evaluate('typeof workbench.themeSet'), 'function');
  const initial = await evaluate('hermitTheme.get()');
  assert.equal(initial.resolved, 'dark');

  const light = await evaluate('hermitTheme.set("light")');
  assert.equal(light.resolved, 'light');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light');
  assert.equal(await evaluate('getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim()'), '#ffffff');
  await shot('62-light-theme');

  const back = await evaluate('hermitTheme.set("dark")');
  assert.equal(back.resolved, 'dark');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
  assert.equal(await evaluate('!!document.getElementById("hermit-theme-setting")'), true);
};
