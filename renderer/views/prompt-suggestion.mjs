// 프롬프트 제안: 답이 끝나면 Claude Code가 예상한 다음 요청을 빈 입력칸에 흐리게 보인다. Tab으로 채우고, 보내는 것은 사용자가 한다.
// 제안은 CLI가 만든다(--prompt-suggestions). 그 기능이 없는 CLI를 흉내 내려고 모델을 따로 부르지 않는다.
const KEY = 'hermit-prompt-suggestions';
export const suggestionsOn = () => localStorage.getItem(KEY) === '1';
export const setSuggestionsOn = on => { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); };

/** 입력칸의 안내 글 자리를 빌린다. 글을 쓰면 가려지고 지우면 다시 보인다. */
export function suggestionBox(textarea) {
  let text = '', shown = '', plain = '';
  // 다른 곳(TUI 표시)이 안내 글을 바꿨으면 보이지 않는 제안이다. 채우지 않는다.
  const visible = () => Boolean(text) && textarea.placeholder === shown;
  function set(next) {
    if (visible()) textarea.placeholder = plain;
    text = next || '';
    if (!text) return;
    plain = textarea.placeholder;
    textarea.placeholder = shown = text + '  · Tab으로 채우기';
  }
  textarea.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) return;
    if (textarea.value || !visible()) return;
    event.preventDefault();
    const value = text;
    set('');
    textarea.value = value;
    textarea.setSelectionRange(value.length, value.length);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { set, get: () => text };
}
