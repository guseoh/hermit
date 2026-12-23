// 에이전트가 완료를 알리지 않고 사라졌을 때(hermit-agent-gone) 단계·노드에 적을 이유(F-19).
// reason: closed(터미널 닫기) · missing(프로세스 강제 종료) · service-lost · shell-exited · exited(CLI 종료)
export function agentGoneMessage({ reason = '', exitCode = null } = {}) {
  if (reason === 'closed') return '단계 터미널이 닫혔습니다.';
  if (reason === 'missing') return '에이전트 프로세스가 강제로 끝났습니다.';
  if (reason === 'service-lost') return '실행 서비스가 비정상 종료되어 단계 터미널이 끝났습니다.';
  if (reason === 'shell-exited') return `단계 터미널의 셸이 끝났습니다(종료 코드 ${exitCode ?? '알 수 없음'}).`;
  if (exitCode === 0) return '에이전트가 완료를 알리지 않고 끝났습니다(종료 코드 0).';
  return Number.isInteger(exitCode) ? `에이전트가 오류로 끝났습니다(종료 코드 ${exitCode}).` : '에이전트가 완료를 알리지 않고 끝났습니다.';
}
