// v2 D3: 지금 도는 실행(파이프라인·DAG)의 진행 'N/M'을 오른쪽 '실행' 탭 개수 자리에 둔다.
// 탭 줄과 접힌 도크 레일 배지가 같은 #review-execution-count를 읽으므로(dock-rail.mjs) 둘 다 같은 값이 보인다.
// 누르면 기존대로 '실행' 탭이 열린다. 상태줄에는 넣지 않는다(상태줄은 키힌트만 더한다는 결정).
import { graphProgress, liveRun } from '../core/task-graph.mjs';

if (typeof document !== 'undefined') {
  let frame = 0;
  function sync() {
    frame = 0;
    const target = document.getElementById('review-execution-count');
    if (!target) return;
    const runs = [...(window.hermitDag?.getRuns?.() ?? []), ...(window.hermitOrchestrator?.getRuns?.() ?? [])];
    const run = liveRun(runs);
    const progress = run ? graphProgress(run) : null;
    const text = progress?.total ? progress.label : '';
    if (target.textContent !== text) target.textContent = text;
    const title = progress?.total ? `실행 진행 ${progress.label}` + (progress.activeTitle ? ` · 지금 ${progress.activeTitle}` : '') : '';
    if (target.title !== title) target.title = title;
    target.dataset.live = String(Boolean(text));
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
  document.addEventListener('hermit-dag-change', schedule);
  document.addEventListener('hermit-pipeline-change', schedule);
  setTimeout(schedule, 400);
  window.hermitRunProgress = { sync: schedule };
}
