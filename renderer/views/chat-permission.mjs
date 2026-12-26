// 채팅 권한의 첫 값과 안내 줄. 고른 권한은 에이전트마다 기억한다.
// 채팅은 요청마다 CLI를 한 번 실행하므로 중간에 물어보지 못한다. 파일을 고치지 못하는 권한이면 말없이 넓히지 않고 알린다.
import { el } from '../ui/morph.mjs';
import { chatEditAccess, normalizeChatPermissions, permissionOptionsFor } from '../core/composer-rules.mjs';
import { ensureCapabilities, ensureCliConfig } from './composer-helpers.mjs';
import { talkEnabled } from './talk-link.mjs';

const KEY = 'hermit-chat-permission-v1', CHANGED = 'hermit-chat-permission-change';
const saved = () => { try { return normalizeChatPermissions(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return {}; } };

export const firstPermission = provider => saved()[provider] ?? (provider === 'agy' ? 'plan' : 'default');
export function rememberPermission(provider, value) {
  localStorage.setItem(KEY, JSON.stringify(normalizeChatPermissions({ ...saved(), [provider]: value })));
  document.dispatchEvent(new CustomEvent(CHANGED));
}

/** 입력칸 위의 한 줄. 사용자가 이 에이전트의 권한을 한 번이라도 고르면 다시 보이지 않는다. */
export function permissionNote({ provider, get, onPick }) {
  const text = el('span');
  const node = el('div', { class: 'chat-permission-note', role: 'note', hidden: true }, text,
    el('span', { class: 'chat-permission-acts' },
      el('button', { class: 'chat-permission-edit', onclick: () => { onPick('acceptEdits'); rememberPermission(provider, 'acceptEdits'); } }, '편집 허용으로 바꾸기'),
      el('button', { class: 'chat-permission-keep', onclick: () => rememberPermission(provider, get()) }, '이대로 두기')));
  let closed = false;
  function sync() {
    if (closed) return;
    const caps = ensureCapabilities(provider, sync), config = ensureCliConfig(provider, sync);
    const access = chatEditAccess(provider, get(), caps, config);
    const offer = permissionOptionsFor(provider, caps, 'chat').some(option => option.value === 'acceptEdits');
    // CLI가 무엇을 받는지 알기 전에는 띄우지 않는다.
    node.hidden = Boolean(saved()[provider]) || access === 'yes' || !offer || (!caps && provider !== 'agy');
    text.textContent = access === 'no' ? '읽기만 하는 권한이라 파일을 고치지 못합니다.' : 'CLI 기본 권한으로는 파일을 고치지 못할 수 있습니다.';
  }
  document.addEventListener(CHANGED, sync);
  return { el: node, sync, stop() { closed = true; document.removeEventListener(CHANGED, sync); } };
}
/** 새 채팅이 읽기만 하는 권한으로 시작하는가. 대화 연결은 '물어보고 고치기'를 할 줄 안다. */
const startsReadOnly = provider => talkEnabled(provider) ? firstPermission(provider) === 'plan' : chatEditAccess(provider, firstPermission(provider), null) === 'no';
window.hermitChatPermission = { first: firstPermission, startsReadOnly };
