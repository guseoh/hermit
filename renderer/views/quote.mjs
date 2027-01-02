// 답·계획·Markdown 문서에서 글을 고르면 '인용' 단추를 띄운다. 누르면 인용과 출처를 초안에 넣는다.
import { quoteText } from '../core/draft-text.mjs';
import { addToDraft, sendToDraft } from '../ui/draft-insert.mjs';
import { el, icon } from '../ui/morph.mjs';

const HOSTS = '.agent-chat-tab .chat-md-host, .source-preview-body';
let held = null, pressing = false, timer = 0;

const elementOf = node => (node?.nodeType === 1 ? node : node?.parentElement);

/** 지금 고른 글과 그 출처. 인용할 수 없는 자리면 null. */
function picked() {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  const range = selection.getRangeAt(0), from = elementOf(range.startContainer), host = from?.closest(HOSTS);
  const root = host?.closest('.agent-chat-tab, .source-preview-body');
  // 끝이 다음 답이나 화면 밖이면 어디서 온 글인지 말할 수 없다.
  if (!host || !root.contains(elementOf(range.endContainer))) return null;
  const box = [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect();
  if (host.classList.contains('source-preview-body')) {
    const tab = workAreaFor()?.current, line = from.closest('[data-source-line]')?.dataset.sourceLine;
    if (!tab?.host?.contains(host)) return null;
    return { text, box, cwd: tab.cwd, source: [tab.sourceFile?.path ?? tab.name, line].filter(Boolean).join(':') };
  }
  const chat = [...window.hermitAgentChat?.activeChats?.values() ?? []].find(item => item.tab.host.contains(host));
  if (!chat) return null;
  if (host.closest('.talk-plan')) return { text, box, chat, source: '계획' };
  const turn = host.closest('.chat-turn'), at = chat.turns.findIndex(item => item.el === turn);
  return { text, box, chat, source: at < 0 ? '답' : '답 ' + (at + 1) };
}

const button = el('button', { class: 'quote-button', type: 'button', popover: 'manual', title: '고른 글을 인용해 초안에 넣기', onmousedown: event => event.preventDefault(), onclick: quote }, icon('quote'), '인용');
document.body.append(button);

function hide() {
  held = null;
  if (button.matches(':popover-open')) button.hidePopover();
}
function show() {
  if (pressing) return;
  const next = picked();
  if (!next) return hide();
  held = next; // 답이 흘러오며 다시 그려져도 고른 글은 그대로다
  if (!button.matches(':popover-open')) button.showPopover();
  const { width, height } = button.getBoundingClientRect(), below = next.box.bottom + 6;
  button.style.left = Math.max(8, Math.min(innerWidth - width - 8, next.box.right - width / 2)) + 'px';
  button.style.top = (below + height > innerHeight - 8 ? Math.max(8, next.box.top - height - 6) : below) + 'px';
}
function quote() {
  const from = held;
  if (!from) return;
  const text = quoteText(from.text, from.source);
  getSelection()?.removeAllRanges();
  hide();
  Promise.resolve(from.chat ? addToDraft(from.chat, text, { once: true }) : sendToDraft(text, { cwd: from.cwd, label: '인용' })).catch(window.report);
}

document.addEventListener('pointerdown', event => { if (!button.contains(event.target)) { pressing = true; hide(); } }, true);
addEventListener('pointerup', () => { pressing = false; clearTimeout(timer); timer = setTimeout(show, 30); }, true);
document.addEventListener('selectionchange', () => { clearTimeout(timer); timer = setTimeout(show, 160); });
document.addEventListener('scroll', event => { if (held && event.target.contains?.(elementOf(getSelection()?.anchorNode))) hide(); }, true);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && held) hide(); }, true);
