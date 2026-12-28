// Electron의 창 좌표와 작업 영역은 모두 DIP다. 다른 모니터의 배율을 다시 곱하지 않는다.
function recoverBounds(bounds, displays, fallback) {
  const { x, y, width, height } = bounds;
  const reachable = displays.some(({ workArea: area }) => {
    const across = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const top = Math.min(y + 32, area.y + area.height) - Math.max(y, area.y);
    return across >= 96 && top >= 16;
  });
  if (reachable || !displays.length) return null;
  const area = fallback.workArea;
  const w = Math.min(width, area.width), h = Math.min(height, area.height);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - h)),
    width: w, height: h
  };
}

function watchWindowPosition(win, screen) {
  const recover = () => {
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
    const displays = screen.getAllDisplays();
    if (!displays.length) return;
    const current = win.getBounds();
    const next = recoverBounds(current, displays, screen.getPrimaryDisplay());
    if (!next) return;
    // 다른 배율에서 외곽선을 다시 계산하면 크기가 달라질 수 있어 위치만 잃은 창은 이동만 한다.
    if (next.width === current.width && next.height === current.height) win.setPosition(next.x, next.y);
    else win.setBounds(next);
  };
  const changes = ['display-removed', 'display-metrics-changed'];
  const returns = ['show', 'restore', 'unmaximize', 'leave-full-screen'];
  for (const name of changes) screen.on(name, recover);
  for (const name of returns) win.on(name, recover);
  win.once('closed', () => {
    for (const name of changes) screen.off(name, recover);
    for (const name of returns) win.off(name, recover);
  });
}

module.exports = { recoverBounds, watchWindowPosition };
