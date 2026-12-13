// T26 원격 실행 IPC. 등록·설치·시작은 창 화면만 부른다. 사건은 'remote-event'로 창에 보낸다.
// 시험 전송(ssh 대신 로컬 node): 개발 실행에서만 HERMIT_REMOTE_TRANSPORT=local:<원격 홈 폴더>. 설치본은 무시하고 늘 ssh.
const { createRemoteExec, sshTransport, localTransport } = require('../remote-exec.cjs');
const { createControlStore } = require('../control-store.cjs');
const { providerHostFor } = require('../provider-host.cjs');

module.exports = ({ handle, app, send }) => {
  if (!app?.getPath) return;
  const root = app.getPath('userData');
  const spec = app.isPackaged ? null : process.env.HERMIT_REMOTE_TRANSPORT;
  const localHome = typeof spec === 'string' && spec.startsWith('local:') ? spec.slice(6) : null;
  const transport = localHome ? localTransport({ home: localHome, fakeAgent: process.env.HERMIT_REMOTE_FAKE_AGENT || null }) : sshTransport();
  const control = createControlStore(root);
  const remote = createRemoteExec({ root, transport, control, ledger: providerHostFor(app).ledger, allowLocalPaths: !!localHome,
    onEvent: event => send?.('remote-event', event) });
  const str = value => String(value ?? '');
  handle('remote-state', () => ({ hosts: remote.hosts(), aliases: remote.sshAliases(), runs: remote.runs(), following: remote.following(),
    transport: transport.kind, allowed: control.allowed('remote'), now: Date.now() }));
  handle('remote-host-save', input => remote.saveHost(input && typeof input === 'object' ? input : {}));
  handle('remote-host-remove', alias => remote.removeHost(str(alias)));
  handle('remote-host-renew', (alias, days) => remote.renewHost(str(alias), Number(days) || 30));
  handle('remote-check', alias => remote.check(str(alias)));
  handle('remote-install', alias => remote.install(str(alias)));
  handle('remote-prepare', input => remote.prepare(input && typeof input === 'object' ? input : {}));
  handle('remote-start', scope => remote.start(scope));
  handle('remote-inspect', (alias, id) => remote.inspect(str(alias), str(id)));
  handle('remote-cancel', (alias, id) => remote.cancel(str(alias), str(id)));
  handle('remote-follow', (alias, id) => remote.follow(str(alias), str(id)));
  handle('remote-unfollow', id => remote.unfollow(str(id)));
  handle('remote-diff', (alias, id) => remote.diff(str(alias), str(id)));
  handle('remote-apply', (cwd, patch, check) => remote.apply(str(cwd), patch, { check: check === true }));
  handle('remote-cleanup', (alias, id) => remote.cleanup(str(alias), str(id)));
  // 시험 전송에서만: 사건 흐름을 강제로 끊어 재연결을 본다(스모크 tg10).
  if (localHome) handle('remote-test-drop', () => transport.dropStreams());
  app.on?.('before-quit', () => { for (const f of remote.following()) remote.unfollow(f.id); });
};
