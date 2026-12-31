// 채팅 한 턴의 답 글자를 모은다.
// Claude는 조각(delta)을 흘린 뒤 같은 내용의 완성 메시지(message-text)를 다시 보내므로, 조각을 받은 턴은 완성 메시지를 버린다.
// Codex는 조각 없이 메시지를 여러 개 보낸다(예고 문장 → 최종 답). 첫 메시지만 남기면 최종 답이 사라지므로(B9) 빈 줄로 이어 붙인다.
export function mergeMessageText(current, text, sawDelta) {
  const next = String(text ?? '');
  const base = String(current ?? '');
  if (sawDelta || !next.trim()) return base;
  if (!base.trim()) return next;
  if (base.trimEnd().endsWith(next.trim())) return base;
  return `${base.trimEnd()}\n\n${next}`;
}

// 흘러오는 조각을 잇는다. 도구를 쓰고 나서 온 글은 다른 메시지다(fresh). 그냥 붙이면 "확인하겠습니다.## 원인"처럼 한 줄이 되어
// 뒤 글의 제목·목록·표가 깨지므로 빈 줄로 나눈다. 돌려주는 fresh: 글자가 아직 안 와서 다음 조각에서 나눠야 하는지.
export function appendDelta(current, delta, fresh) {
  const base = String(current ?? ''), next = String(delta ?? '');
  if (!fresh || !base.trim()) return { text: base + next, fresh: false };
  if (!next.trim()) return { text: base, fresh: true };
  return { text: base.trimEnd() + '\n\n' + next.replace(/^(?:[ \t]*\r?\n)+/, ''), fresh: false };
}
