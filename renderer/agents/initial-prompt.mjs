// T04 첫 요청(인계 본문) 전달의 차단 판정. renderer/workspace deliverInitialPrompt가 매 확인·붙여넣기 직전에 부른다.
// 대상 터미널·작업·에이전트·실행이 처음 기대와 다르면 사유를 돌려주고, 호출한 쪽은 타이머·배너를 정리한 뒤 실패로 기록한다.
//   expected: { launcher, agent(에이전트 실행 여부), runId(처음 본 실행 ID, 없으면 null) }
export function initialPromptBlock(pane, expected, { live = true, task = null } = {}) {
  if (!pane || !live || pane.exited) return 'pane-closed';
  if (task && pane.tab?.task !== task) return 'task-changed';
  if (pane.launcher !== expected.launcher) return 'target-changed';
  if (expected.agent) {
    if (pane.agentState === 'missing') return 'cli-missing';
    if (pane.agentState === 'returned') return 'cli-exited';
    // 같은 터미널에서 다른 에이전트가 떴다(사용자가 셸에서 직접 실행 등): 원래 대상에게 쓴 글을 보내지 않는다.
    if (pane.agentName && pane.agentName !== expected.launcher) return 'target-changed';
  }
  if (expected.runId && pane.runId !== expected.runId) return 'run-changed';
  return null;
}

// 처음 실행 ID가 없던 경우(터미널을 막 연 경우), 에이전트가 시작되면 그 실행에 묶는다. 이후 실행이 바뀌면 run-changed.
export function bindRun(expected, pane) {
  if (!expected.runId && pane?.runId && (!expected.agent || pane.agentState === 'started')) expected.runId = pane.runId;
  return expected;
}

// 첫 요청을 보내도 되는가. '시작됨' 표지는 셸이 CLI를 부를 때 붙으므로, 느린 PC에서는 표지 뒤 출력이 잠깐 멈춘 동안
// CLI가 아직 뜨지 않았을 수 있다. 그때 보내면 글이 사라진다. Claude·Codex는 입력을 받기 시작할 때 bracketed paste 모드를 켜므로
// 한 줄이든 여러 줄이든 그 뒤에 보낸다. agy는 이 신호를 확인하지 못해 시간과 멈춘 출력만 본다.
// 신호가 끝내 오지 않으면 부르는 쪽이 띠('지금 보내기')를 띄워 사용자가 정한다.
const signalsReady = ['claude', 'codex'];
export function promptReady(pane, { agent = true, startedAt = 0, now = Date.now() } = {}) {
  if (!agent) return true;
  if (pane.agentState !== 'started' || now - startedAt <= 2500) return false;
  if (!pane.lastOutputAt || now - pane.lastOutputAt <= 1200) return false;
  return !signalsReady.includes(pane.launcher) || Boolean(pane.terminal?.modes?.bracketedPasteMode);
}

export const blockLabels = {
  'pane-closed': '대상 터미널이 닫힘', 'task-changed': '대상 작업이 바뀜', 'target-changed': '대상 에이전트가 바뀜',
  'cli-missing': 'CLI를 찾지 못함', 'cli-exited': 'CLI가 종료됨', 'run-changed': '대상 실행이 바뀜',
  'paste-failed': '붙여 넣지 못함', cancelled: '사용자가 취소', 'open-failed': '인계 탭을 열지 못함'
};

if (typeof window !== 'undefined') window.hermitInitialPromptGuard = { block: initialPromptBlock, bindRun, ready: promptReady, blockLabels };
