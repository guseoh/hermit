// 패널 간 연동: diff 줄·파일 줄·리뷰 노트·명령 결과·PR 피드백 같은 글을 "활성 터미널"에 붙여 넣는다.
// xterm의 paste()를 써서 터미널 앱이 bracketed paste를 켰으면 \x1b[200~…\x1b[201~로 감싸 보낸다.
// 그래서 에이전트 TUI(Claude Code·Codex·agy)는 여러 줄을 한 번에 입력창으로 받고, Enter는 보내지 않는다.
// 붙여 넣을 터미널이 없으면 클립보드에 복사하고 알린다.

// 붙여 넣을 대상: 포커스된 패널의 터미널 탭 > 마지막으로 쓴 터미널 > 열린 터미널 중 하나. 끝난 터미널은 건너뛴다.
export function pickTarget({ focused, recent, all }) {
  const usable = pane => pane && pane.running && !pane.exited;
  if (usable(focused)) return focused;
  if (usable(recent)) return recent;
  return [...(all ?? [])].reverse().find(usable) ?? null;
}

// 붙여 넣는 글 끝의 줄바꿈은 없앤다(줄바꿈이 Enter로 바뀌어 바로 보내지는 것을 막는다).
export function pasteText(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let recent = null;
  document.addEventListener('focusin', event => {
    const id = event.target?.closest?.('.terminal-pane')?.dataset.paneId;
    const pane = id && typeof panes !== 'undefined' ? panes.get(id) : null;
    if (pane) recent = pane;
  });

  function activePane() {
    const focused = typeof focusedPanel !== 'undefined' ? focusedPanel?.terminalTab?.activePane : null;
    return pickTarget({ focused, recent: recent && panes.has(recent.id) ? recent : null, all: panes.values() });
  }

  // options.label: 알림에 쓸 이름("diff 줄" 등). options.submit: 붙여 넣은 뒤 Enter까지 보낼지(기본 아니오).
  async function pasteToActiveTerminal(text, { label = '내용', focus = true, submit = false, pane } = {}) {
    const value = pasteText(text);
    if (!value) return false;
    const target = pane ?? activePane();
    if (!target) {
      await api.copy(value);
      toast('열린 터미널이 없어 클립보드에 복사했습니다 · ' + label, { kind: 'warn' });
      return false;
    }
    target.terminal.paste(value);
    if (submit) setTimeout(() => api.input(target.id, '\r').catch(() => {}), 120);
    if (focus) {
      if (target.tab?.workArea) activateWorkAreaTab(target.tab);
      else selectTab(target.tab, false);
      target.terminal.focus();
    }
    toast(target.tab.name + ' 터미널에 붙여 넣었습니다 · ' + label + (submit ? '' : ' (Enter로 보내기)'), { kind: 'info', timeout: 2500 });
    return true;
  }

  window.ptyBridge = { activePane, pasteToActiveTerminal };
}
