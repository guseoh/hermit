// 다음 시작의 모델·추론·권한: 이 CLI가 받는 값만 남긴다. 인자로 바꾸는 일은 main/terminal-launch.cjs가 한다.
// 못 넘긴 값은 조용히 버리지 않고 dropped에 까닭과 함께 돌려준다: invalid(형식), unsupported(이 CLI가 안 받음), unknown(확인 못 함).
const { isEffort } = require('../renderer/core/efforts.cjs');
const { isModelId } = require('../renderer/core/model-id.cjs');
const { permissionArg } = require('./launch-permission.cjs');

const text = value => (typeof value === 'string' ? value.trim() : '');

// readCapabilities: main/agent-diagnose.cjs capabilities()를 이 에이전트로 부르는 함수. 필요할 때만 부른다.
async function launchValues(launcher, options, readCapabilities) {
  const launch = { permission: null, model: null, effort: null }, dropped = [];
  if (!options || typeof options !== 'object') return launch;
  const drop = (field, value, reason) => dropped.push({ field, value: value.slice(0, 64), reason });
  let reading = null;
  const capabilities = () => (reading ??= Promise.resolve().then(readCapabilities).catch(() => null));
  const model = text(options.model), effort = text(options.effort), permission = text(options.permission);

  // Antigravity는 도움말에서 확인한 것만 넘긴다. 확인하지 못했으면 '안 받음'이라고 하지 않는다.
  const caps = launcher === 'agy' && (model || effort) ? await capabilities() : null;
  const refused = known => (known === undefined || known === 'unknown' ? 'unknown' : 'unsupported');
  if (model) {
    if (!isModelId(launcher, model)) drop('model', model, 'invalid');
    else if (launcher === 'agy' && caps?.model?.supported !== true) drop('model', model, refused(caps?.model?.supported));
    else launch.model = model;
  }
  if (effort) {
    if (!isEffort(launcher, effort)) drop('effort', effort, 'unsupported');
    else if (launcher === 'agy' && !caps?.effort?.values?.includes(effort)) drop('effort', effort, refused(caps?.effort?.supported));
    else launch.effort = effort;
  }
  // U6-B: 시작 권한(정책). 허용 목록·CLI 지원을 확인한다.
  if (['claude', 'codex'].includes(launcher) && permission && permission !== 'default') {
    launch.permission = permissionArg(launcher, permission, await capabilities());
    if (!launch.permission) drop('permission', permission, 'unsupported');
  }
  return dropped.length ? { ...launch, dropped } : launch;
}

module.exports = { launchValues };
