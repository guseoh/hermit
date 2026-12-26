// 대화 연결 IPC(명세 6절 B-4). 화면의 부탁을 main/links/route.cjs에 넘긴다. 바뀐 것은 'talk-event'로 간다(main.cjs).
// 오류의 이름(code)은 IPC를 건너면 사라지므로 { value } 또는 { error: { code, message } }로 돌려준다.
// CLI마다 이름이 다르다(renderer/core/talk-model.mjs의 mode). 묻지 않고 아무 데나 쓰는 모드(agent-full-access)는 앱에서 받지 않는다. 그 CLI에 없는 모드면 연결이 보내지 않는다.
const MODES = ['read-only', 'workspace-write', 'agent', /* agy */ 'plan', 'default', 'accept-edits', 'auto'];
// null은 'CLI의 기본값'이라는 뜻이라 그대로 넘긴다.
const text = (value, max) => value === null ? null : typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

function optionsOf(raw) {
  const { mode, model, reasoning_effort: effort } = raw && typeof raw === 'object' ? raw : {};
  if (mode !== undefined && !MODES.includes(mode)) throw Object.assign(Error('고를 수 없는 권한입니다: ' + mode), { code: 'OPTION' });
  return Object.fromEntries(Object.entries({ mode, model: text(model, 64), reasoning_effort: text(effort, 32) }).filter(([, value]) => value !== undefined));
}

module.exports = ({ handle, app, talk }) => {
  const told = run => async (...args) => {
    try { return { value: await run(...args) }; }
    catch (error) { return { error: { code: String(error.code ?? 'failed'), message: String(error.message).slice(0, 300) } }; }
  };
  handle('talk-open', told(spec => talk.open({ id: String(spec.id), provider: String(spec.provider), cwd: text(spec.cwd, 500) ?? app.getPath('home'),
    session: text(spec.session, 80) ?? null, fork: text(spec.fork, 80) ?? null, known: spec.known === true, executable: text(spec.executable, 500), options: optionsOf(spec.options) })));
  handle('talk-load', told(id => talk.load(id)));
  // 권한을 말하지 않은 요청은 보내지 않는다. CLI의 기본 모드가 사용자가 고른 것보다 넓을 수 있다.
  handle('talk-send', told((id, message, options) => {
    const chosen = optionsOf(options);
    if (!chosen.mode) throw Object.assign(Error('권한을 정하지 않았습니다.'), { code: 'OPTION' });
    return talk.send(id, String(message), chosen);
  }));
  handle('talk-steer', told((id, message) => talk.steer(id, String(message))));
  handle('talk-answer', told((id, askId, choice) => talk.answer(id, askId, choice)));
  handle('talk-cancel', told(id => talk.cancel(id)));
  handle('talk-close', told(id => talk.close(id)));
  handle('talk-snapshot', told(id => talk.snapshot(id)));
};
