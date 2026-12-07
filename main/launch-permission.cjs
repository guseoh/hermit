// U6-B: 터미널 에이전트 시작 권한(docs/design/u5-u7-design.md §6.2).
// 정책·계획에서 오는 값은 default|plan|acceptEdits|auto뿐이다. bypassPermissions·danger-full-access로 가는 길은 없다.
// main(여기)과 prompt.ps1(WorkbenchLaunchArgs) 두 곳에서 같은 허용 목록으로 검증한다.
const PERMISSIONS = ['plan', 'acceptEdits', 'auto']; // default는 CLI 기본이라 인수를 붙이지 않는다.

// CLI별 실제 인수 값: Claude --permission-mode <값>, Codex --sandbox <값>.
function cliValue(launcher, permission) {
  if (launcher === 'claude') return permission;
  if (launcher === 'codex') return permission === 'plan' ? 'read-only' : 'workspace-write';
  return null;
}

// 붙일 권한(일반 값)을 돌려준다. 붙이지 않으면 null(배너에 'CLI 기본 권한').
// caps: main/agent-diagnose.cjs capabilities() 결과. 모르면(null) prompt.ps1 검증만 믿고 붙인다(chat-runner와 같은 규칙).
function permissionArg(launcher, permission, caps = null) {
  if (!['claude', 'codex'].includes(launcher)) return null;
  const value = typeof permission === 'string' ? permission.trim() : '';
  if (!PERMISSIONS.includes(value)) return null;
  if (!caps) return value;
  const modes = caps.permissionModes;
  if (!modes || modes.supported === false) return null;
  const values = Array.isArray(modes.values) ? modes.values : [];
  if (values.length && !values.includes(cliValue(launcher, value))) return null;
  return value;
}

module.exports = { PERMISSIONS, cliValue, permissionArg };
