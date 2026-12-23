// 파이프라인 하나는 탭 하나를 쓴다(설계 F-27, 새 화면). 단계 터미널은 그대로 살아 있고, 탭 줄에는 지금 볼 단계 하나만 보인다.
// 순수 계산이라 DOM 없이 검사한다. 리드 계획(작업 그래프)의 노드는 동시에 돌므로 묶지 않는다.
export function groupRunTabs(tabs, current = null, runIdOf = () => null, activeOf = () => false) {
  const groups = [], byRun = new Map();
  for (const tab of tabs) {
    const runId = runIdOf(tab);
    const found = runId && byRun.get(runId);
    if (found) { found.members.push(tab); continue; }
    const group = { runId: runId || null, members: [tab] };
    groups.push(group);
    if (runId) byRun.set(runId, group);
  }
  for (const group of groups) {
    const { members } = group;
    group.tab = members.includes(current) ? current : members.find(activeOf) ?? members.at(-1);
  }
  return groups;
}

const isPipeline = id => typeof id === 'string' && id.startsWith('pipe-');
if (typeof window !== 'undefined') {
  const runIdOf = tab => (isPipeline(tab.task?.pipelineId) ? tab.task.pipelineId : null);
  const activeOf = tab => {
    const found = window.hermitOrchestrator?.runForTask?.(tab.task?.id);
    return Boolean(found && found.stepIndex === found.run.currentIndex);
  };
  const groups = (ordered, current) => (window.hermitUi?.isNext() ? groupRunTabs(ordered, current, runIdOf, activeOf) : ordered.map(tab => ({ runId: null, tab, members: [tab] })));
  window.hermitRunTabs = {
    groups,
    visible: (ordered, current) => groups(ordered, current).map(group => group.tab),
    members: (ordered, tab) => groups(ordered, tab).find(group => group.members.includes(tab))?.members ?? [tab]
  };
}
