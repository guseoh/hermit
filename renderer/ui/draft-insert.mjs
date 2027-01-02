// 대화 입력칸의 초안 뒤에 글을 붙인다. 쓰던 글이 있으면 먼저 묻고, 보내지는 않는다.
// 리뷰 의견·인용·미리보기가 함께 쓴다.
const agreed = new WeakSet(); // 이 초안에 붙이는 것을 이미 허락한 입력칸. 비우거나 보내면 풀린다.

export async function addToDraft(chat, text, { ask = null, once = false } = {}) {
  const bar = chat?.composerBar ?? chat?.input?.composerBar;
  if (!bar || !text) return false;
  const now = bar.getValue();
  if (!now.trim()) agreed.delete(bar);
  else if (!(once && agreed.has(bar)) && !await confirmAction({ title: '쓰던 글 뒤에 붙일까요?', target: text.trim().slice(0, 120), result: '쓰던 글은 그대로 두고 다음 줄에 붙입니다. 보내지 않습니다.', confirmLabel: '뒤에 붙이기', ...ask })) return false;
  if (chat.isOpen && !chat.isOpen()) return false;
  if (once) agreed.add(bar);
  bar.setValue([bar.getValue().trimEnd(), text].filter(Boolean).join('\n\n'));
  const input = bar.textarea;
  input?.dispatchEvent(new Event('input', { bubbles: true }));
  bar.focus?.();
  input?.setSelectionRange(input.value.length, input.value.length);
  if (input) input.scrollTop = input.scrollHeight;
  return true;
}

const chatOf = tab => (tab?.isAgentChat ? window.hermitAgentChat?.activeChats?.get(tab.chatId) ?? null : null);
/** 보이는 대화 가운데 받을 곳: 지금 칸 → 같은 폴더 → 보이는 첫 대화. */
export function visibleChat(cwd = '') {
  const shown = [workAreaFor()?.current, ...leaves().map(panel => panel.workArea?.current)].map(chatOf).filter(Boolean);
  return chatOf(workAreaFor()?.current) ?? shown.find(chat => cwd && (chat.tab.cwd === cwd || chat.workCwd === cwd)) ?? shown[0] ?? null;
}
/** 대화가 보이면 초안에, 아니면 터미널에 붙여 넣는다(Enter는 누르지 않는다). */
export async function sendToDraft(text, { cwd = '', label = '붙여 넣기' } = {}) {
  const chat = visibleChat(cwd);
  if (!chat) return window.ptyBridge.pasteToActiveTerminal(text.trimEnd() + '\n', { label, submit: false });
  const added = await addToDraft(chat, text, { once: true });
  if (added) toast(`'${chat.tab.customName ?? chat.tab.name}'의 입력칸에 넣었습니다.`, { kind: 'info', timeout: 2500 });
  return added;
}
