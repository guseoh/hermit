// 채팅(요청마다 한 번 실행하는 CLI)의 권한 선택지에 실제로 붙는 인자. 실행(chat-runner.cjs)과 화면 미리보기(core/composer-rules.mjs)가 함께 쓴다.
// 못 붙이면 빈 배열이고 CLI 기본 권한으로 돈다. bypassPermissions·danger-full-access로 가는 길은 없다.
const CLAUDE = { plan: 'plan', auto: 'acceptEdits', acceptEdits: 'acceptEdits', 'claude-auto': 'auto' };
const AGY = { acceptEdits: 'accept-edits', auto: 'auto' };
const has = (map, key) => Object.prototype.hasOwnProperty.call(map, key);

// caps: main/agent-diagnose.cjs의 결과. 아직 모르면(null) 허용 목록만 보고 붙인다.
function chatPermissionArgs(provider, permission, caps = null) {
  const modes = caps?.permissionModes;
  const takes = value => !caps || (modes?.supported === true && (!modes.values?.length || modes.values.includes(value)));
  if (provider === 'agy') return ['--mode', has(AGY, permission) ? AGY[permission] : 'plan'];
  if (provider === 'claude') return has(CLAUDE, permission) && takes(CLAUDE[permission]) ? ['--permission-mode', CLAUDE[permission]] : [];
  if (provider !== 'codex') return [];
  if (permission === 'plan' || permission === 'read-only') return takes('read-only') ? ['--sandbox', 'read-only'] : [];
  if (permission === 'auto' || permission === 'full-auto') {
    if (!caps || modes?.fullAuto === true) return ['--full-auto'];
    if (modes?.approveForMe === true) return ['--approve-for-me'];
  }
  if (['acceptEdits', 'auto', 'full-auto'].includes(permission) && takes('workspace-write')) return ['--sandbox', 'workspace-write'];
  return [];
}

module.exports = { chatPermissionArgs };
