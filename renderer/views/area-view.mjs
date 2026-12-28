// 한 칸을 터미널과 채팅으로 바꿔 보는 동작. 패널 머리와 메뉴가 함께 쓴다.
// 되돌아가는 길은 터미널을 남기고 새 채팅을 연 때, 두 탭이 모두 열려 있고 폴더가 같을 때만 있다.
import { conversationOf, factsOf } from '../agents/session-sleep.mjs';
import { closeBlock } from '../core/session-sleep.mjs';
import { copyQuestion, moveWay } from '../core/move-rules.mjs';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pairs = new WeakMap();

function paired(tab) {
  const link = pairs.get(tab);
  if (!link?.workArea || tabEffectiveLauncher(link) !== tabEffectiveLauncher(tab)) return null;
  const cwd = t => terminalFolderKey(t.activePane?.promptDirectory || t.activePane?.cwd || t.cwd);
  return cwd(tab) === cwd(link) ? link : null;
}

const folderOf = (tab, pane = tab.activePane) => pane?.promptDirectory || pane?.cwd || tab.cwd || '';

// 이 터미널이 지금 쓰는 대화 번호. 기록이나 훅으로 확인한 것만 돌려주고, 폴더가 다르면 이어 열 수 없다.
function resumableSessionId(tab, provider, cwd, pane = tab?.activePane) {
  if (!pane || !['codex', 'claude'].includes(provider) || !cwd) return null;
  const session = window.hermitSessions?.get?.(pane.id);
  // Codex를 대화 번호로 띄웠으면 그 대화는 이미 있던 것이다. Claude는 앱이 번호를 먼저 정하므로 기록을 봐야 안다.
  const id = conversationOf(pane) || (provider === 'codex' && pane.launcher === 'codex' ? pane.session?.id : null);
  if (!UUID.test(id ?? '')) return null;
  const recorded = session?.cwd || tab.task?.cwd || pane.cwd || '';
  return recorded && terminalFolderKey(recorded) !== terminalFolderKey(cwd) ? null : id;
}

const running = (pane, provider) => Boolean(pane.running && !pane.exited && window.hermitTerminalConfig?.runningAgent?.(pane) === provider);
/** 이 대화를 지금 쓰고 있는 터미널. 에이전트가 끝나 셸만 남은 터미널은 주인이 아니다. */
export function terminalOf(provider, id) {
  return id ? [...panes.values()].find(pane => pane.tab && (running(pane, provider) || (!pane.exited && pane.shellStartPending && pane.launcher === provider)) && (conversationOf(pane) ?? pane.session?.id) === id) ?? null : null;
}

// 지금 끝내면 끊기거나 사라질 것. 상태를 모르는 것은 막지 않고 물음에 적는다.
function paneBlock(pane) {
  const facts = factsOf(pane);
  return facts ? closeBlock({ ...facts, state: ['unconfirmed', 'failed'].includes(facts.state) ? 'idle' : facts.state }) : '터미널을 찾지 못했습니다';
}
// 터미널의 대화를 채팅으로 여는 길. 번호를 모르면 새 채팅이라 터미널이 무엇을 하든 상관없다.
const wayToChat = (pane, provider, id) => moveWay({ id, block: id && running(pane, provider) ? paneBlock(pane) : null, canCopy: window.hermitAgentChat?.canCopy(provider) === true });

export function chatChoice(tab) {
  if (paired(tab)) return { title: '연결된 채팅 보기', mode: 'paired' };
  const provider = tabEffectiveLauncher(tab), id = resumableSessionId(tab, provider, folderOf(tab));
  if (!id) return { title: '이 폴더에서 새 채팅', mode: 'new' };
  return wayToChat(tab.activePane, provider, id).how === 'copy' ? { title: '이 대화 복사해서 열기', mode: 'copy' } : { title: '이 대화 이어 열기', mode: 'resume' };
}

export function openTerminalView(area) {
  const tab = area.current;
  const linked = paired(tab);
  if (linked) activateWorkAreaTab(linked);
  else if (tab.isAgentChat) tab.openTerminal?.();
  else tab.activePane?.terminal.focus();
}

export function openChatView(area) {
  const tab = area.current;
  return tab.isAgentChat ? tab.focusEditor() : openTerminalAsChat(tab.activePane);
}

const opening = new WeakSet();
/** 터미널의 대화를 채팅으로 연다. 메뉴와 전환 단추가 모두 이 함수를 쓴다.
 * 한 대화를 두 곳에서 쓰지 않게, 번호를 아는 대화는 터미널이 끝난 것을 확인한 뒤에만 연다. 일하는 중이면 끝내지 않고 복사해서 연다.
 * 번호를 모르면 새 채팅이고 터미널은 그대로다. */
export async function openTerminalAsChat(pane, { close = id => api.closeConfirmed(id) } = {}) {
  const tab = pane?.tab, area = tab?.workArea;
  if (!area || opening.has(pane)) return null;
  const linked = paired(tab), provider = tabEffectiveLauncher(tab), cwd = folderOf(tab, pane);
  if (linked) { activateWorkAreaTab(linked); return linked; }
  if (!['codex', 'claude'].includes(provider) || !cwd) return null;
  opening.add(pane);
  try {
    const id = resumableSessionId(tab, provider, cwd, pane);
    const same = id && [...window.hermitAgentChat.activeChats.values()].find(chat => { const state = chat.getState(); return state.provider === provider && state.sessionId === id && chat.tab.workArea; });
    if (same) { activateWorkAreaTab(same.tab); return same.tab; }

    const owner = Boolean(id) && running(pane, provider), way = wayToChat(pane, provider, id), copying = way.how === 'copy';
    const unsure = () => factsOf(pane)?.state === 'unconfirmed';
    const refuse = why => { toast('채팅으로 열지 않았습니다 · ' + why, { kind: 'info', timeout: 4000, eventKey: 'chat-switch' }); return null; };
    const target = launcherName(provider, true) + ' · ' + cwd;
    if (way.how === 'stop') return refuse(way.why);
    if (copying) {
      if (await window.confirmAction({ ...copyQuestion('채팅으로', '터미널은', way.why), target }) !== true) return null;
    } else if (owner) {
      const ok = await window.confirmAction({
        title: '터미널을 닫고 채팅으로 이어 열까요?', target,
        result: `같은 대화(${id.slice(0, 8)}…)를 채팅에서 이어 갑니다. 한 대화를 두 곳에서 쓰지 않도록 터미널을 먼저 끝냅니다.`,
        note: (unsure() ? '아직 일하는 중인지 확인하지 못했습니다. 진행 중인 응답이 있으면 끊깁니다. ' : '') + '이 터미널의 화면 기록은 함께 닫힙니다.',
        confirmLabel: '닫고 이어 열기'
      });
      if (ok !== true) return null;
    } else if (!id) {
      const ok = await window.confirmAction({
        title: '이 폴더에서 새 채팅을 열까요?', target,
        result: '이 터미널의 대화 번호를 확인하지 못해 새 대화로 시작합니다. 터미널은 그대로 둡니다.', confirmLabel: '새 채팅 열기'
      });
      if (ok !== true) return null;
    }
    // 묻는 사이에 바뀌었으면 처음 답을 쓰지 않는다.
    if (!panes.has(pane.id) || tab.workArea !== area || folderOf(tab, pane) !== cwd || resumableSessionId(tab, provider, cwd, pane) !== id) return refuse('묻는 사이에 터미널이 바뀌었습니다');
    const task = tab.task ?? null, order = area.tabOrder.indexOf(tab), setup = task ? { model: task.model ?? null, effort: task.effort ?? null } : {};
    if (copying) { // 터미널은 그대로 둔다. 묻는 사이에 끝났어도 사용자가 고른 것은 복사다
      const name = task?.name || tab.customName;
      return window.openAgentChatTab({ provider, cwd, area, forkOf: id, ...(name ? { name: name + ' 복사본' } : {}), ...setup })?.tab ?? null;
    }
    if (owner) {
      if (running(pane, provider) && paneBlock(pane)) return refuse(paneBlock(pane));
      // 끝내는 동안 오는 종료 코드를 실패로 알리지 않는다. 끝난 것을 확인하지 못하면 되돌린다.
      pane.closingOnPurpose = true;
      if (await close(pane.id).catch(() => false) !== true) { pane.closingOnPurpose = false; return refuse('터미널이 끝난 것을 확인하지 못했습니다. 터미널을 그대로 둡니다'); }
    }
    const chat = window.openAgentChatTab({ provider, cwd, area, sessionId: id, ...(task ? { name: task.name } : {}), ...setup });
    if (!chat?.tab) return null;
    if (owner) {
      if (task) await closeWorkTab(task, { confirm: false });
      else await closeTab(tab, { confirm: false });
      const others = area.tabOrder.filter(item => item !== chat.tab);
      area.tabOrder = [...others.slice(0, order), chat.tab, ...others.slice(order)];
      renderWorkArea(area);
      onWorkspaceLayoutChanged?.();
    } else if (!id) {
      pairs.set(tab, chat.tab);
      pairs.set(chat.tab, tab);
      document.dispatchEvent(new CustomEvent('hermit-area-view', { detail: { area } }));
    }
    return chat.tab;
  } catch (error) { report(error); return null; }
  finally { opening.delete(pane); }
}

export function openDraftMenu(anchor) {
  const rect = anchor?.getBoundingClientRect?.() ?? { left: innerWidth - 260, bottom: 40 };
  const choices = [
    ['코드 리뷰', '현재 변경 사항을 검토하고 파일과 줄 번호를 근거로 문제를 알려줘.'],
    ['실패 분석', '최근 실패의 원인과 재현 방법을 분석해 줘.'],
    ['프로젝트 구조 파악', '프로젝트의 진입점과 주요 모듈의 관계를 설명해 줘.']
  ];
  showContextMenu(choices.map(([label, text]) => [label + ' 초안 복사', async () => {
    try { await copyTerminalDraft(text); }
    catch (error) { report(error); }
  }]), rect.left, rect.bottom, '클립보드에만 복사');
}

export function toggleChatHeader(tab) {
  if (!tab?.isAgentChat) return false;
  const header = tab.host?.querySelector('.chat-tab-header');
  if (!header) return false;
  header.hidden = !header.hidden;
  return !header.hidden;
}

// 지금 칸을 무엇으로 바꿔 볼 수 있는가. 채팅을 지원하지 않는 CLI와 셸은 없다.
export function switchTarget(area) {
  const tab = area?.current;
  if (!tab || !['codex', 'claude'].includes(tabEffectiveLauncher(tab))) return null;
  if (tab.isAgentChat) return { icon: 'square-terminal', title: 'CLI 터미널에서 이어가기…' };
  return tab.activePane ? { icon: 'message-square', title: chatChoice(tab).title } : null;
}
export function switchView(area) {
  if (area?.current) (area.current.isAgentChat ? openTerminalView : openChatView)(area);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // 탭 메뉴의 한 줄. 이름은 실제로 할 일을 적는다(이어 열기인지, 새 채팅인지).
  const chatEntry = item => (item?.activePane && ['claude', 'codex'].includes(tabEffectiveLauncher(item)) ? ['채팅으로 · ' + chatChoice(item).title, () => openTerminalAsChat(item.activePane)] : null);
  window.hermitAreaView = { switchTarget, switchView, openDraftMenu, toggleChatHeader, openTerminalAsChat, chatEntry };
}
