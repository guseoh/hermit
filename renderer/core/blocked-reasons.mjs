// 단계가 막힌 까닭의 이름과 다음 조치(F2). 승인은 까닭이 gate일 때뿐이다. 화면마다 따로 적지 않고 여기서 읽는다.
const count = list => (Array.isArray(list) ? list.length : 0);
const REASONS = {
  gate: () => ['시작 승인 대기', '내용을 보고 시작을 승인하세요.'],
  choice: () => ['결과 고르기 대기', '두 결과를 비교해 하나를 고르세요.'],
  conflict: node => [count(node?.conflictFiles) ? `충돌한 파일 ${count(node.conflictFiles)}개` : '충돌이 있음', 'worktree에서 충돌을 해결하고 커밋한 뒤 이어 가세요.'],
  uncommitted: () => ['커밋하지 않은 변경이 있음', 'Hermit이 커밋하게 하거나 에이전트에게 커밋을 맡기세요.'],
  scope: node => [count(node?.scopeViolations) ? `범위 밖 파일 ${count(node.scopeViolations)}개` : '수정 범위를 벗어남', '바뀐 파일을 확인하고 받아들이거나 다시 실행하세요.'],
  'provider-unavailable': node => [String(node?.error ?? '').split(/\r?\n/, 1)[0].slice(0, 120) || '담당 CLI를 쓸 수 없음', '다른 CLI로 시작하세요.'],
  'adapter-missing': () => ['실행기나 검증기가 연결되지 않음', '빠진 부품을 연결한 뒤 이어 가세요.'],
  'permission-revoked': () => ['실행 권한이 꺼짐', '설정에서 권한을 확인한 뒤 이어 가세요.'],
  'gui-required': () => ['앱 창에서 할 일이 있음', 'Hermit 창에서 이어 가세요.'],
  'quota-stale-or-exceeded': () => ['남은 한도를 확인할 수 없거나 모자람', '사용량을 확인하거나 다른 CLI로 시작하세요.'],
  interrupted: () => ['끊김', '이어서 하거나 이 단계를 다시 실행하세요.'],
  'uncertain-after-restart': () => ['다시 켜기 전의 결과를 모름', '터미널과 변경을 확인한 뒤 다시 실행하세요.']
};

/** node: 막힌 단계(또는 막힌 실행). 모르는 까닭을 승인이나 정상으로 바꾸지 않는다. */
export function blockedInfo(node) {
  const reason = node?.blockedReason || '';
  const [label, next] = Object.hasOwn(REASONS, reason) ? REASONS[reason](node) : ['까닭을 알 수 없음', '단계를 열어 확인하세요.'];
  return { reason, label, next, approval: reason === 'gate', input: reason === 'choice' };
}
