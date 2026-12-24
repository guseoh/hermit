// 셸 없이 띄운 에이전트가 끝난 칸(설계 v3 §7.2-4): 기록은 그대로 두고 아래에 다시 시작·셸 열기를 남긴다.
// PowerShell을 거친 실행은 끝나도 셸이 남으므로 여기 오지 않는다.
import { el } from '../ui/morph.mjs';

function sessionIdOf(pane) {
  return window.hermitSessions?.get?.(pane.id)?.sessionId ?? pane.lastSessionId ?? pane.session?.id ?? null;
}

function show(pane) {
  if (!pane?.section?.isConnected || pane.section.querySelector('.pane-ended')) return;
  const name = window.hermitAgents.name(pane.launcher) || '에이전트';
  const failed = Boolean(pane.exitCode);
  const task = pane.tab?.task;
  const sessionId = sessionIdOf(pane);
  // 대화 ID를 모르면 이어지는 것처럼 말하지 않는다.
  const resumes = Boolean(task ? task.provider === 'claude' || task.threadId : sessionId && window.hermitAgents.canResume(pane.launcher));
  const once = (button, run) => { button.disabled = true; Promise.resolve(run()).catch(window.report).finally(() => { button.disabled = false; }); };
  const restart = el('button', { class: 'nx-btn', title: resumes ? '같은 대화를 이어서 다시 시작합니다' : '대화 ID를 몰라 새 대화로 시작합니다' }, resumes ? '다시 시작' : '새로 시작');
  restart.onclick = () => once(restart, () => window.hermitRestartResumePane(pane, { provider: pane.launcher, sessionId }));
  const shell = el('button', { class: 'nx-btn', title: '이 폴더에서 셸을 새 탭으로 엽니다' }, '셸 열기');
  shell.onclick = () => once(shell, () => openWorkspace(pane.promptDirectory || pane.cwd, 'shell', undefined, undefined, pane.tab?.workArea));
  pane.section.append(el('div', { class: 'pane-ended', role: 'status', data: { tone: failed ? 'error' : 'plain' } },
    el('span', { class: 'pane-ended-text' }, name + (failed ? ' · 종료 코드 ' + pane.exitCode : ' · 끝남')), restart, shell));
  fitPane?.(pane);
}

window.hermitPaneEnded = { show };
