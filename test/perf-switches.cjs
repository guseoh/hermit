// 성능 측정용 Electron 스위치. 창이 다른 창에 가려지거나 백그라운드가 되면 Chromium이 렌더러 타이머·그리기를 늦춰
// 측정이 멈추거나 값이 틀어진다(ui-smoke.cjs와 같은 스위치).
const keepRendering = [
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion'
];

module.exports = { keepRendering };
