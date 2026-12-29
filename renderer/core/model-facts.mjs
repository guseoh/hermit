// 모델에 관한 사실을 나눈다. 마지막 답에서 본 것, CLI가 바꿨다고 말한 것, 다음 요청에 고른 것은 서로 다르다.
// 모델과 추론은 같은 때 본 것끼리만 묶는다.

/** 마지막 답(또는 화면 글)에서 본 모델. 없으면 null. */
export function seenModel(session) {
  if (!session?.model) return null;
  return { model: session.model, effort: session.effort || null, screen: session.modelSource === 'screen' };
}

/** 마지막 답 뒤에 CLI가 바꿨다고 말한 모델. 그 뒤에 답이 왔으면 그 답이 사실이므로 null. */
export function saidModel(session) {
  const said = session?.lastModelSwitch;
  return said?.model && said.at > (session.modelAt ?? 0) ? said.model : null;
}

/** 새로 읽은 기록에 CLI의 전환 말을 이어 붙인다. 기록에는 그 말이 없어 덮으면 사라진다. */
export function keepSaid(before, next) {
  return next && before && saidModel({ ...next, lastModelSwitch: before.lastModelSwitch }) ? { ...next, lastModelSwitch: before.lastModelSwitch } : next;
}

/** 다음 요청의 모델이 마지막 답과 다를 때만 하는 말. 견줄 수 없으면(null) 다르다고 하지 않는다. */
export function nextModelNote({ next = null, seen = null, tui = false } = {}, same, nameOf = value => value) {
  if (!next || !seen?.model || same(next, seen.model) !== false) return null;
  const from = nameOf(seen.model);
  return { text: tui ? `이전 ${from} → 다음 ${nameOf(next)}` : `다음 요청부터 모델이 바뀝니다 · 마지막 응답 ${from}`, kind: 'info' };
}
