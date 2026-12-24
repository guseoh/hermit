// 쉬는 세션 재우기(v3 7단계, 기본 꺼짐)의 규칙. 재워도 잃는 것이 없다고 확인된 때만 허락하고, 모르면 재우지 않는다.
export const SLEEP_IDLE_MS = 30 * 60 * 1000;

/** 재우면 안 되는 까닭 한 줄. 재워도 되면 null. facts는 화면이 모은 사실이고, 빠진 값은 안 되는 쪽으로 읽는다. */
// 지금 닫으면 끊기거나 사라질 것이 있는가. 재우기와 '채팅으로 이어 열기'가 함께 쓴다.
export function closeBlock(facts) {
  if (!['idle', 'done'].includes(facts.state)) return '아직 일하거나 기다리는 중입니다';
  if (facts.draft !== false) return '보내지 않은 글이 있습니다';
  if (facts.openTool !== false || facts.checking !== false) return '실행 중인 도구나 검사가 있습니다';
  if (facts.background !== 0) return '백그라운드 작업이 있습니다';
  if (facts.queued !== 0 || facts.managed !== false) return '맡긴 일이 남아 있습니다';
  return null;
}

export function sleepBlock(facts) {
  if (!facts.launched) return '앱이 띄운 에이전트가 아닙니다';
  if (!facts.canResume || !facts.conversationId) return '이어 열 대화 번호를 확인하지 못했습니다';
  if (facts.visible !== false) return '화면에 보이는 중입니다';
  const block = closeBlock(facts);
  if (block) return block;
  return facts.unseen !== false ? '결과를 아직 확인하지 않았습니다' : null;
}

/** 저절로 재울 때가 되었는지. 마지막 활동과 가려진 시각 가운데 늦은 쪽부터 센다. */
export const sleepDue = ({ lastActivityAt, hiddenSince }, now = Date.now(), idleMs = SLEEP_IDLE_MS) =>
  Number.isFinite(hiddenSince) && now - Math.max(lastActivityAt ?? 0, hiddenSince) >= idleMs;
