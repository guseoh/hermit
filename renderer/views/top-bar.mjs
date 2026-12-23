// 하단 상태줄 최근 명령 결과 칩(#status-cmd-chip)과 리더 키 배지(#status-mode-badge)를 관리한다.
// 타이틀바 중복 탭은 제거하여 창 드래그 영역을 확보하고, 탭 조작은 각 패인 단일 탭바로 통합했다.
import { showsCommandChip } from '../core/result-model.mjs';
import { durationText } from '../core/time-format.mjs';
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const cmdChip = document.getElementById('status-cmd-chip');
  const modeBadge = document.getElementById('status-mode-badge');

  function refreshCmdChip() {
    if (!cmdChip || typeof currentPane !== 'function') return;
    const pane = currentPane();
    const last = pane?.records?.at(-1);
    if (!showsCommandChip(last, { next: window.hermitUi?.isNext() })) {
      cmdChip.hidden = true;
      return;
    }
    cmdChip.hidden = false;
    cmdChip.dataset.ok = String(last.ok !== false);
    const mark = last.ok === false ? '✗' : '✓';
    const dur = Number.isFinite(last.duration) ? durationText(last.duration, { precise: true }) : '';
    cmdChip.textContent = [mark, last.label.slice(0, 26), dur].filter(Boolean).join(' ');
    cmdChip.title = '클릭: 명령 결과 패널 열기 · 우클릭: 마지막 출력 바로 복사\n' + (last.command || last.label);
  }

  if (cmdChip) {
    cmdChip.onclick = () => {
      window.showShellRecords?.(); // 셸 명령에서 왔으니 접힌 셸 기록을 펼쳐 둔다
      if (typeof openReview === 'function') openReview('results');
    };
    cmdChip.oncontextmenu = async event => {
      event.preventDefault();
      const last = typeof currentPane === 'function' ? currentPane()?.records?.at(-1) : null;
      if (!last || typeof resultCopyText !== 'function') return;
      const text = resultCopyText(last, String(last.output ?? '').trim() ? 'output' : 'command');
      try {
        await api.copy(text);
        toast('마지막 명령 출력을 복사했습니다.', { kind: 'info', timeout: 2000 });
      } catch (error) { report(error); }
    };
  }
  if (modeBadge) {
    modeBadge.onclick = () => {
      window.hermitPrefix?.toggleHelp?.();
    };
  }

  let scheduled = 0;
  function scheduleTopBar() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      refreshCmdChip();
      window.hermitDockRail?.sync?.();
    });
  }

  window.hermitTopBar = { refresh: scheduleTopBar, refreshCmdChip, schedule: scheduleTopBar };
  document.addEventListener('DOMContentLoaded', () => setTimeout(scheduleTopBar, 120));
}
