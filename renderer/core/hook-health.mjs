// 터미널마다 상태 알림(훅)이 오고 있는가. 정상이면 null이다. 추정으로 답할 단추를 열지는 않는다(approval-rules.mjs).
//  - refused: 알림이 왔지만 토큰이 달라 받지 않았다(거절한 때가 마지막으로 받은 때보다 뒤다).
//  - silent: 일하는 것은 보이는데, 요청을 받을 때 알리기로 한 CLI의 알림이 이 실행에서 한 번도 오지 않았다.
const TELLS_START = new Set(['claude']); // agy는 설치한 훅에 따라, codex는 턴이 끝날 때만 알린다. 기다리지 않는다.
export const SILENT_MS = 15000;

export function hookHealth({ agent = '', refusedAt = 0, refusedCount = 0, hookAt = 0, startedAt = 0, workSeenAt = 0 } = {}, now = Date.now()) {
  const from = startedAt || 0;
  if (refusedAt && refusedAt > hookAt && refusedAt >= from) {
    return { reason: 'refused', text: '상태 알림을 받지 못함', why: `이 터미널이 보낸 알림의 열쇠가 지금 앱과 달라 받지 않았습니다(${refusedCount || 1}번). 새 터미널에서 에이전트를 다시 시작하세요.` };
  }
  if (TELLS_START.has(agent) && workSeenAt && hookAt < from && now - workSeenAt >= SILENT_MS) {
    return { reason: 'silent', text: '상태 알림을 받지 못함', why: '화면에서는 일하고 있지만 이번 실행의 알림이 한 번도 오지 않았습니다. Claude Code가 오래됐거나 Hermit 밖의 설정으로 시작했을 수 있습니다.' };
  }
  return null;
}
if (typeof window !== 'undefined') window.hermitHookHealth = { hookHealth };
