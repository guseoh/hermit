// 대화 연결 IPC(명세 6절 B-4). 화면의 부탁을 main/links/route.cjs에 넘긴다. 바뀐 것은 'talk-event'로 간다(main.cjs).
// 오류의 이름(code)은 IPC를 건너면 사라지므로 { value } 또는 { error: { code, message } }로 돌려준다.
// CLI마다 이름이 다르다(renderer/core/talk-model.mjs의 mode). 묻지 않고 아무 데나 쓰는 모드(agent-full-access)는 앱에서 받지 않는다. 그 CLI에 없는 모드면 연결이 보내지 않는다.
const MODES = ['read-only', 'workspace-write', 'agent', /* agy */ 'plan', 'default', 'accept-edits', 'auto'];
// null은 'CLI의 기본값'이라는 뜻이라 그대로 넘긴다.
const text = (value, max) => value === null ? null : typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

// 대화 번호. 잘라 쓰면 다른 대화가 되므로 너무 길면 받지 않는다.
const session = value => typeof value === 'string' && value.trim() && value.length <= 200 ? value.trim() : null;

function optionsOf(raw) {
  const { mode, model, reasoning_effort: effort } = raw && typeof raw === 'object' ? raw : {};
  if (mode !== undefined && !MODES.includes(mode)) throw Object.assign(Error('고를 수 없는 권한입니다: ' + mode), { code: 'OPTION' });
  // 잘라 쓰면 다른 모델이 된다. 넘길 수 없으면 보내지 않는다.
  if (typeof model === 'string' && model.trim() && !isModelId(null, model)) throw Object.assign(Error('넘길 수 없는 모델 이름입니다: ' + model.slice(0, 80)), { code: 'OPTION' });
  return Object.fromEntries(Object.entries({ mode, model: text(model, 100), reasoning_effort: text(effort, 32) }).filter(([, value]) => value !== undefined));
}

const { isModelId } = require('../../renderer/core/model-id.cjs');
const BUILTIN = ['codex', 'agy'];
const coded = (message, code, extra = {}) => Object.assign(Error(message), { code, ...extra });

/** agents: 등록한 ACP 에이전트를 아는 것(main/provider-host.cjs). 화면은 이름만 말하고, 무엇을 띄울지는 등록이 정한다. */
module.exports = ({ handle, app, talk, agents = null }) => {
  const told = run => async (...args) => {
    try { return { value: await run(...args) }; }
    catch (error) { return { error: { code: String(error.code ?? 'failed'), message: String(error.message).slice(0, 300), ...(error.ask ? { ask: error.ask } : {}) } }; }
  };
  const names = new Map(); // 대화 → 등록한 에이전트의 이름
  /** 지금도 등록되어 있고 켜져 있는가. first: 처음 띄우는 것이면 사용자의 확인도 받았는가. */
  function check(name, { first = false } = {}) {
    if (!agents?.agent(name)) throw coded('등록되지 않은 에이전트입니다: ' + name.slice(0, 48), 'AGENT');
    const ask = first ? agents.needsConfirm(name) : null;
    if (ask) throw coded('처음 보내기 전에 확인이 필요합니다.', 'CONFIRM', { ask });
  }
  handle('talk-open', told(async spec => {
    const id = String(spec.id), provider = String(spec.provider), own = !BUILTIN.includes(provider);
    if (own) check(provider);
    const opened = await talk.open({ id, provider, cwd: text(spec.cwd, 500) ?? app.getPath('home'), session: session(spec.session), fork: session(spec.fork), forkAt: text(spec.forkAt, 200), known: spec.known === true,
      ...(own ? { local: true } : { executable: text(spec.executable, 500), options: optionsOf(spec.options) }) });
    if (own) names.set(id, provider);
    return opened;
  }));
  handle('talk-load', told(id => { if (names.has(id)) check(names.get(id), { first: true }); return talk.load(id); }));
  // 권한을 말하지 않은 요청은 보내지 않는다. CLI의 기본 모드가 사용자가 고른 것보다 넓을 수 있다.
  handle('talk-send', told(async (id, message, options) => {
    const agent = names.get(id);
    if (agent) {
      check(agent, { first: true });
      const sent = await talk.send(id, String(message), {});
      agents.sent(agent, { id, bytes: Buffer.byteLength(String(message)) });
      return sent;
    }
    const chosen = optionsOf(options);
    if (!chosen.mode) throw Object.assign(Error('권한을 정하지 않았습니다.'), { code: 'OPTION' });
    return talk.send(id, String(message), chosen);
  }));
  handle('talk-steer', told((id, message) => talk.steer(id, String(message))));
  handle('talk-answer', told((id, askId, choice) => talk.answer(id, askId, choice)));
  handle('talk-cancel', told(id => talk.cancel(id)));
  handle('talk-close', told(async id => { const closed = await talk.close(id); names.delete(id); return closed; }));
  handle('talk-snapshot', told(id => talk.snapshot(id)));
};
