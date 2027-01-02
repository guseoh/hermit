// 갈라서 견주기(명세 7절 F-3): 지금까지의 대화를 복사해 따로 만든 worktree에서 이어 가고, 두 쪽의 변경을 결과 비교 화면(compare.mjs)에서 나란히 본다.
// 대화를 복사할 줄 아는 에이전트인지는 연결이 알려 준다(capabilities.fork). 모르거나 못 하면 단추가 없다.
import { chatBlock } from '../core/move-rules.mjs';
import { workStateText } from '../core/work-state.mjs';

const opening = new Set();
const controllers = () => [...window.hermitAgentChat.activeChats.values()];
/** 지금 열려 있는, 같은 데서 갈라진 채팅들. */
const members = chat => (chat.compare ? controllers().map(one => one.branch).filter(one => one.compare?.group === chat.compare.group) : []);
export const canBranch = chat => !chat.leadState && chat.talk?.canFork() === true && Boolean(chat.currentSessionId);

function blockOf(chat) {
  if (!chat.isOpen()) return '채팅이 닫혔습니다';
  return chatBlock({ waiting: Boolean(chat.talk.waiting()), streaming: chat.streaming, background: Boolean(chat.talk.background()), queued: chat.queue.list(chat.chatId).length });
}
const refuse = why => { toast('대화를 나누지 않았습니다 · ' + why, { kind: 'info', timeout: 4000, eventKey: 'chat-branch' }); return null; };

/** 이 답까지만 복사할 수 있는가. 마지막 답이면 전부 복사하는 것과 같아 따로 내놓지 않는다. */
export const canBranchAt = (chat, turn) => canBranch(chat) && chat.talk.canForkAt() === true && Boolean(turn.answerId) && turn !== chat.turns.at(-1);

/** turn: 이 답까지만 복사한다. 없으면 대화 전부. */
export async function branchChat(chat, turn = null) {
  if (!canBranch(chat) || opening.has(chat.chatId) || (turn && !canBranchAt(chat, turn))) return null;
  const session = chat.currentSessionId, cwd = chat.workCwd;
  if (blockOf(chat)) return refuse(blockOf(chat));
  opening.add(chat.chatId);
  try {
    if (await window.confirmAction({
      title: turn ? '이 답에서 대화를 나눌까요?' : '대화를 나눠서 견줄까요?', target: chat.providerLabel + ' · ' + cwd + (turn?.userText ? '\n' + turn.userText.trim().split('\n', 1)[0].slice(0, 80) : ''),
      result: (turn ? '고른 답까지의 대화만 복사한 새 채팅을 엽니다. 대화만 그때로 돌아가고 파일은 지금 상태입니다. ' : '지금까지의 대화를 복사한 새 채팅을 엽니다. ') + '새 채팅은 지금 파일을 그대로 옮긴 새 worktree에서 일하고, 이 채팅은 하던 폴더에 남습니다.',
      note: '두 채팅에 다른 방법을 시켜 보고, 채팅 메뉴의 \'결과 비교…\'에서 바뀐 파일을 나란히 봅니다. Git이 무시하는 파일은 옮기지 않습니다. 요청은 보내지 않습니다.',
      confirmLabel: '나눠서 열기'
    }) !== true) return null;
    // 묻는 사이에 바뀌었으면 처음 답을 쓰지 않는다.
    if (blockOf(chat) || chat.currentSessionId !== session || chat.workCwd !== cwd) return refuse(blockOf(chat) || '묻는 사이에 대화가 바뀌었습니다');
    const name = chat.conversationTitle().slice(0, 60) + ' 갈래', made = await api.branchWorktree(cwd, name, crypto.randomUUID(), chat.chatId);
    const setup = await window.worktreeSetup?.prepare(made);
    // 이미 견주는 묶음이면 거기 더하고 기준도 같은 것을 쓴다. 기준이 다르면 견줄 수 없다.
    const { group, base } = members(chat).length > 1 ? chat.compare : { group: crypto.randomUUID(), base: made.head };
    chat.setCompare({ group, base, path: made.source, root: made.root });
    const opened = window.openAgentChatTab({ provider: chat.provider, cwd: made.folder, area: chat.tab.workArea ?? workAreaFor(), forkOf: session, forkAt: turn?.answerId ?? null, name, tui: chat.hermitTui, model: chat.selectedModel, effort: chat.selectedEffort,
      permission: chat.permissionMode, worktreeRoot: chat.worktreeRoot ?? cwd, compare: { group, base, path: made.path, root: made.root, branch: made.branch } });
    if (setup) window.worktreeSetup.afterCreate([{ id: opened.chatId, name, worktree: made, setup }]).catch(report);
    return opened;
  } catch (error) { report(error); return null; }
  finally { opening.delete(chat.chatId); }
}

// 결과 비교 화면이 읽는 모양. 작업(tasks)과 같은 칸을 쓴다.
const candidate = chat => ({
  id: chat.chatId, label: chat.conversationTitle(), cwd: chat.compare.path, compareGroup: chat.compare.group,
  worktree: { root: chat.compare.root, head: chat.compare.base, branch: chat.compare.branch ?? '' },
  get state() { return workStateText(chat.link.chatStatus()); },
  get verification() { return chat.verification; }, set verification(record) { chat.verification = record; chat.link.scheduleConversationSave(); },
  open: () => activateWorkAreaTab(chat.tab)
});
export const compareChats = chat => window.openCompare({ ...candidate(chat), note: '같은 대화에서 갈라진 뒤에 바뀐 것입니다.', members: () => members(chat).map(candidate) });

/** 탭 메뉴와 칸 메뉴에 넣을 줄. */
export const branchEntries = chat => [
  ...(canBranch(chat) ? [['나눠서 견주기…', () => branchChat(chat)]] : []),
  ...(members(chat).length > 1 ? [['결과 비교…', () => compareChats(chat).catch(report)]] : [])
];
