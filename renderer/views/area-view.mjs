// 한 칸을 터미널과 채팅으로 바꿔 보는 동작. 새 화면의 패널 머리와 이전 화면의 도구 줄이 함께 쓴다.
// 터미널에서 연 채팅은 새 대화다. 되돌아가는 길은 두 탭이 모두 열려 있고 폴더가 같을 때만 있다.
const pairs = new WeakMap();

function paired(tab) {
  const link = pairs.get(tab);
  if (!link?.workArea || tabEffectiveLauncher(link) !== tabEffectiveLauncher(tab)) return null;
  const cwd = t => terminalFolderKey(t.activePane?.promptDirectory || t.activePane?.cwd || t.cwd);
  return cwd(tab) === cwd(link) ? link : null;
}

function resumableSessionId(tab, provider, cwd) {
  if (!tab || !['codex', 'claude'].includes(provider) || !cwd) return null;
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pane = tab.activePane;
  const session = pane ? window.hermitSessions?.get?.(pane.id) : null;
  const id = session?.sessionId || pane?.session?.id || tab.task?.sessionId || null;
  if (!id || !uuidRe.test(String(id))) return null;
  const sessionCwd = session?.cwd || tab.task?.cwd || pane?.cwd || '';
  if (sessionCwd && terminalFolderKey(sessionCwd) !== terminalFolderKey(cwd)) return null;
  return String(id);
}

export function chatChoice(tab) {
  if (paired(tab)) return { title: '연결된 채팅 보기', mode: 'paired' };
  const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd || tab.cwd || '';
  return resumableSessionId(tab, tabEffectiveLauncher(tab), cwd) ? { title: '이 대화 이어 열기', mode: 'resume' } : { title: '이 폴더에서 새 채팅', mode: 'new' };
}

export function openTerminalView(area) {
  const tab = area.current;
  const linked = paired(tab);
  if (linked) activateWorkAreaTab(linked);
  else if (tab.isAgentChat) tab.openTerminal?.();
  else tab.activePane?.terminal.focus();
}

export async function openChatView(area) {
  const tab = area.current;
  if (tab.isAgentChat) return tab.focusEditor();
  const linked = paired(tab);
  if (linked) return activateWorkAreaTab(linked);
  const provider = tabEffectiveLauncher(tab);
  const cwd = tab.activePane?.promptDirectory || tab.activePane?.cwd;
  if (!['codex','claude'].includes(provider) || !cwd) return;
  const resumeId = resumableSessionId(tab, provider, cwd);
  const ok = await confirmAction({
    title: resumeId ? '이 대화를 채팅으로 이어 열까요?' : '이 폴더에서 새 채팅을 열까요?',
    target: launcherName(provider,true) + ' · ' + cwd,
    result: resumeId
      ? `확인된 세션 ID(${resumeId.slice(0, 8)}…)로 이어 엽니다. 기존 터미널은 유지합니다.`
      : '현재 터미널의 재개 세션 ID를 확인할 수 없어 새 대화가 시작됩니다. 기존 터미널과 초안은 그대로 유지합니다.',
    confirmLabel: resumeId ? '이 대화 이어 열기' : '새 채팅 열기'
  });
  if (!ok || area.current !== tab || !tab.workArea || tab.activePane?.exited || tabEffectiveLauncher(tab) !== provider ||
      (tab.activePane?.promptDirectory || tab.activePane?.cwd) !== cwd ||
      resumableSessionId(tab, provider, cwd) !== resumeId) return;
  try {
    const controller = window.openAgentChatTab({ provider, cwd, area, ...(resumeId ? { resumeSessionId: resumeId } : {}) });
    if (controller?.tab) {
      pairs.set(tab, controller.tab);
      pairs.set(controller.tab, tab);
      document.dispatchEvent(new CustomEvent('hermit-area-view', { detail: { area } }));
    }
  } catch (error) {
    report(error);
  }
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
  if (tab.isAgentChat) return { icon: 'square-terminal', title: '터미널로 보기' };
  return tab.activePane ? { icon: 'message-square', title: chatChoice(tab).title } : null;
}
export function switchView(area) {
  if (area?.current) (area.current.isAgentChat ? openTerminalView : openChatView)(area);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') window.hermitAreaView = { switchTarget, switchView, openDraftMenu, toggleChatHeader };
