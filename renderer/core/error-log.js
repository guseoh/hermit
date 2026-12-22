// 화면에서 잡히지 않은 오류를 앱 로그(main/app-log.cjs)에 남긴다. 다른 스크립트의 시작 오류도 잡도록 맨 먼저 읽는다.
(() => {
  let count = 0, since = 0;
  const send = (kind, error, where = '') => {
    const now = Date.now();
    if (now - since > 60000) { since = now; count = 0; }
    if (++count > 30) return; // 1분에 30건까지
    try {
      window.workbench?.logError?.({ kind, message: String(error?.message ?? error ?? '').slice(0, 1000), stack: String(error?.stack ?? where).slice(0, 3000) });
    } catch { /* 로그 때문에 화면이 멈추면 안 된다 */ }
  };
  addEventListener('error', event => {
    if (event.message) send('error', event.error ?? event.message, event.filename + ':' + event.lineno + ':' + event.colno);
    else if (event.target?.src || event.target?.href) send('resource', '불러오지 못함: ' + (event.target.src || event.target.href));
  }, true);
  addEventListener('unhandledrejection', event => send('unhandledrejection', event.reason));
  window.hermitErrorLog = { report: error => send('report', error) };
})();
