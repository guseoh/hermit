// 왼쪽 목록의 줄 메뉴·실행 칩·다음 확인할 터미널. 항목은 session-items.js가 읽는다. (3/11)
let dormantProjectsOpen = localStorage.getItem('hermit-dormant-projects-open') === '1';

// 줄 메뉴: 이동·이름·이어받기·경로·닫기. 작업이 붙은 터미널은 작업 메뉴(고정·태그·채팅·PR 등)를 함께 보인다.
function showTerminalMenu(item, x, y, labelElement) {
  showContextMenu(window.hermitMenus.rowEntries(item, labelElement), x, y, item.name || '터미널');
}

// Phase C: 활성 프로젝트에 저장된 실행 프로필이 있으면 Spaces 아래 1클릭 실행 칩(▶ test 등) 표시.
function renderSpaceRunBar() {
  const bar = byId('space-run-bar');
  if (!bar || typeof loadToolSettings !== 'function' || typeof runProfilesKey === 'undefined') return;
  const activeCwd = currentPane()?.promptDirectory || currentPane()?.cwd || '';
  const key = activeCwd && typeof terminalFolderKey === 'function' ? terminalFolderKey(activeCwd) : '';
  const profiles = (key ? loadToolSettings(runProfilesKey)[key] : null) ?? [];
  if (!profiles.length) {
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }
  bar.hidden = false;
  bar.replaceChildren(...profiles.slice(0, 6).map(prof => {
    const chip = button(prof.name, async () => {
      const target = currentPane();
      if (target?.running && !window.hermitTerminalConfig?.isAgentTerminal?.(target)) {
        await api.input(target.id, prof.command + '\r').catch(report);
        target.terminal?.focus?.();
      } else {
        const pane = await newShellTab(activeCwd, workAreaFor());
        if (pane?.running) setTimeout(() => api.input(pane.id, prof.command + '\r').catch(() => {}), 500);
      }
    });
    chip.className = 'space-run-chip';
    window.setPanelIconSvg(chip, 'terminal');
    chip.append(prof.name);
    chip.setAttribute('aria-label', prof.name + ' 실행');
    chip.title = prof.command + '\n클릭해 즉시 실행';
    return chip;
  }));
}

// 다음 실패·입력 대기 터미널로(분할·탭 어디에 있든). 상태 거르기와 검색은 보지 않는다(가려진 터미널도 찾는다).
const viewedItemId = () => { const tab = workAreaFor()?.current; return tab?.isAgentChat ? 'chat:' + tab.chatId : currentPane()?.id ?? null; };
let attentionWalk = null;
function focusNextAttention(direction = 1) {
  const side = window.hermitSidePanel, rules = window.hermitRunAttention;
  if (!side || !rules) return null;
  const items = terminalItems(), needs = side.needEntries(items); // 왼쪽 '기다리는 일'과 같은 순서. 관제에서 미룬 일은 빠져 있다
  const at = viewedItemId();
  const next = rules.stepAttention(rules.attentionOrder(needs, items, side.putOff()), at, attentionWalk, direction);
  if (!next) { attentionWalk = null; toast('답을 기다리거나 실패한 일이 없습니다.', { kind: 'info', timeout: 2500 }); return null; }
  attentionWalk = next.walk;
  side.openNeed(next.entry);
  return next.entry.item?.id ?? next.entry.key;
}
window.focusNextAttention = focusNextAttention;

// 읽음 동기화: 터미널을 실제로 보면(패널 선택·탭 전환·창 포커스) 목록·탭 기호·현황판·상태바가 같은 순간에 '봄'으로 바뀐다.
// 예전에는 목록에서 고를 때만 작업·실행 기록의 '확인하지 않은 완료'를 지웠다.
window.hermitSeePane = pane => {
  if (!pane || document.hidden) return;
  if (pane.tab?.task) markTaskSeen(pane.tab.task);
  if (pane.runId && liveRuns.get(pane.runId)?.unseen) seeRun(pane.runId);
};
