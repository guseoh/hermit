// 리소스 메뉴: 앱과 터미널별 메모리. 터미널 줄을 누르면(또는 Enter) 그 터미널로 간다.
function focusResourcePane(pane) {
  if (!panes.has(pane.id)) return;
  byId('resource-menu').hidePopover();
  if (!pane.tab.workArea) setDrawer(true);
  selectTab(pane.tab, false);
  selectPane(pane, true);
}

let measuredAt = '';
async function refreshResources() {
  const summary = byId('resource-summary');
  const refresh = byId('refresh-resources');
  if (refresh.disabled) return;
  refresh.disabled = true;
  summary.textContent = measuredAt ? measuredAt + ' 기준 · 갱신 중…' : '메모리 확인 중…';
  try {
    const snapshot = await api.resources();
    if (snapshot.unavailable) throw Error('resource snapshot unavailable');
    const rows = byId('resource-rows');
    rows.replaceChildren();
    const memory = bytes => Number.isFinite(bytes) ? (bytes / 1048576).toFixed(1) + ' MiB' : '—';
    const add = (name, bytes, pane) => {
      const row = rows.insertRow();
      row.insertCell().textContent = name;
      row.insertCell().textContent = memory(bytes);
      if (!pane) return;
      row.className = 'resource-pane';
      row.tabIndex = 0;
      const m=pane.resourceObservation;
      row.title = ['이 터미널로 이동',m?.attemptId && '시도 '+m.attemptId,
        m?.cpuMs!=null && '누적 CPU '+m.cpuMs+'ms',
        m?.promptMs!=null && '첫 프롬프트 '+m.promptMs+'ms',
        m?.outputBytes!=null && '출력 대기 '+m.outputBytes+' B',
        m?.handoffChars!=null && '인계 '+m.handoffChars+'자'].filter(Boolean).join(' · ');
      row.onclick = () => focusResourcePane(pane);
      row.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); focusResourcePane(pane); } };
    };
    add('Hermit · 프로세스 ' + snapshot.appProcesses + '개', snapshot.appBytes);
    let total = snapshot.appBytes ?? 0;
    let partial = snapshot.appBytes === null;
    for (const terminal of snapshot.terminals) {
      const pane = panes.get(terminal.id);
      if (!pane) continue;
      if (terminal.bytes === null) partial = true;
      pane.resourceObservation={...terminal,at:Date.now(),attemptId:pane.workflowAttemptId,
        promptMs:pane.promptLatencyMs,handoffChars:pane.tab.task?.handoffContext?.characters};
      add(pane.tab.name + (pane.tab.panes.length > 1 ? ' · 패널 ' + (pane.tab.panes.indexOf(pane) + 1) : '')
        + (terminal.cpuMs!=null ? ' · CPU '+terminal.cpuMs+'ms' : '')
        + (terminal.count ? ' · 프로세스 ' + terminal.count + '개' : ''), terminal.bytes, pane);
      total += terminal.bytes ?? 0;
    }
    add(partial ? '확인된 합계' : '합계', total);
    rows.lastElementChild.className = 'resource-total';
    for (const job of snapshot.background ?? []) {
      const row = rows.insertRow();
      row.insertCell().textContent = '백그라운드 · ' + (job.program ?? job.id.slice(0,8));
      row.insertCell().textContent = ({awaiting_approval:'승인 대기',starting:'시작 중',cancelling:'중단 중',running:'실행 중',done:'완료',failed:'실패',uncertain:'결과 미확인',cancelled:'취소됨'})[job.state] ?? job.state;
      row.title = job.reason ?? job.id;
      if (job.state === 'awaiting_approval' || job.state === 'uncertain') {
        const copy = document.createElement('button');
        copy.type='button';
        copy.textContent='작업 ID 복사';
        copy.onclick=()=>api.copy(job.id).catch(report);
        row.cells[0].append(' ',copy);
      }
      if (job.state === 'awaiting_approval') row.cells[1].append(' · 순번 '+job.seq);
      if (job.outputError) row.cells[1].append(' · 출력 저장 오류');
    }
    measuredAt = new Date().toLocaleTimeString();
    summary.textContent = measuredAt + ' · 터미널 ' + snapshot.terminals.length + '개 · 전용 커밋 메모리 기준' + (snapshot.backgroundUnavailable ? ' · 독립 작업 조회 실패' : '');
  } catch {
    summary.textContent = (measuredAt ? measuredAt + ' 기준 · ' : '') + '메모리 조회 실패 · 다시 시도하세요.';
  } finally { refresh.disabled = false; }
}
byId('refresh-resources').onclick = refreshResources;
byId('resource-menu').addEventListener('toggle', event => {
  if (event.newState === 'open') refreshResources();
});
