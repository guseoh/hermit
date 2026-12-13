// T25 외부 공급자 설정 IPC. 등록·삭제·키 저장은 창 설정 화면만 부른다(호스트만 등록). CLI·MCP·채팅은 이름으로 고르기만 한다.
const { providerHostFor } = require('../provider-host.cjs');

module.exports = ({ handle, app, dialog, getWindow }) => {
  if (!app?.getPath) return;
  const host = providerHostFor(app);
  handle('provider-catalog', () => host.catalog());
  handle('provider-list', () => ({ allowed: host.allowed(), secure: host.store.secure(), providers: host.list(), usage: host.ledger.summary({ days: 30 }), outbound: host.ledger.readOutbound({ last: 20 }) }));
  handle('provider-save', (input, secret) => {
    const got = host.save(input && typeof input === 'object' ? input : {}, { secret: typeof secret === 'string' ? secret : undefined });
    // 키는 돌려주지 않는다.
    return got.error ? { error: got.error } : { ok: true, name: got.spec.name, hasSecret: got.spec.hasSecret };
  });
  handle('provider-remove', name => host.remove(String(name ?? '')));
  handle('provider-confirm', (name, skip) => host.confirm(String(name ?? ''), { skip: skip === true }));
  handle('provider-check', name => host.check(String(name ?? '')));
  handle('provider-pick-command', async () => {
    const result = await dialog.showOpenDialog(getWindow?.() ?? undefined, { title: '외부 공급자 실행 파일', properties: ['openFile'], filters: [{ name: '실행 파일', extensions: ['exe'] }, { name: '모든 파일', extensions: ['*'] }] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
};
