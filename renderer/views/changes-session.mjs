// U4-D: 오른쪽 변경 탭 상단(+n −n · 파일 N + 4px 비율 막대) 및 "이 세션이 바꾼 파일" 묶음 판별.
// 기준 체크포인트: 작업 세션(turns-queue 첫 턴), 채팅 탭(첫 턴 체크포인트), 직접 실행한 에이전트(OSC 777 started 기준점).
import { splitChangesBySession, summarizeDiffTotals } from '../core/review-rules.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const previewCache = new Map(); // `${taskId}|${ref}|${snapshotKey}` -> Set<string>

  function findBaselineCheckpoint() {
    const pinned = window.hermitReviewPin?.getPane?.() ?? null;
    const activeTab = typeof window.workAreaFor === 'function' ? window.workAreaFor()?.current : null;
    if (!pinned && activeTab?.isAgentChat && activeTab.chatId) {
      const chatCtl = window.hermitAgentChat?.activeChats?.get?.(activeTab.chatId);
      const firstRef = chatCtl?.turns?.[0]?.checkpoint?.ref ?? null;
      if (firstRef) return { taskId: activeTab.chatId, ref: firstRef };
    }
    const pane = pinned ?? (typeof window.currentPane === 'function' ? window.currentPane() : null);
    const task = pane?.tab?.task ?? (typeof window.actionTask === 'function' ? window.actionTask() : null);
    if (task?.id) {
      const turns = window.hermitAgentTurns?.getTurns?.(task.id) ?? [];
      if (turns[0]?.ref) return { taskId: task.id, ref: turns[0].ref };
    }
    if (pane?.baselineCheckpoint?.ref && pane.baselineCheckpoint.taskId) {
      return pane.baselineCheckpoint;
    }
    return null;
  }

  function renderSummary(snapshot) {
    const bar = document.getElementById('changes-ratio-bar');
    if (!bar) return;
    if (!snapshot?.root || !Array.isArray(snapshot.files) || !snapshot.files.length) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    const totals = summarizeDiffTotals(snapshot.files);
    const nums = document.createElement('div');
    nums.className = 'changes-ratio-nums';
    const addSpan = document.createElement('span');
    addSpan.className = 'diff-add';
    addSpan.textContent = '+' + totals.added;
    const delSpan = document.createElement('span');
    delSpan.className = 'diff-del';
    delSpan.textContent = '−' + totals.removed;
    const sep = document.createElement('span');
    sep.textContent = '·';
    const filesSpan = document.createElement('span');
    filesSpan.textContent = '파일 ' + totals.fileCount;
    nums.append(addSpan, delSpan, sep, filesSpan);

    const track = document.createElement('div');
    track.className = 'changes-ratio-track';
    const totalLines = totals.added + totals.removed;
    if (totalLines > 0) {
      const addFill = document.createElement('div');
      addFill.className = 'changes-ratio-add';
      addFill.style.width = totals.addRatio + '%';
      const delFill = document.createElement('div');
      delFill.className = 'changes-ratio-del';
      delFill.style.width = (100 - totals.addRatio) + '%';
      track.append(addFill, delFill);
    }
    bar.replaceChildren(nums, track);
    bar.hidden = false;
  }

  async function partitionFiles(cwd, snapshot, snapshotKey) {
    const files = Array.isArray(snapshot?.files) ? snapshot.files : [];
    const baseline = findBaselineCheckpoint();
    if (!baseline || !cwd || !window.api?.checkpointPreview) {
      return { hasSessionGroup: false, sessionFiles: [], otherFiles: files };
    }
    const cacheKey = `${baseline.taskId}|${baseline.ref}|${snapshotKey || ''}`;
    let changedSet = previewCache.get(cacheKey);
    if (!changedSet) {
      try {
        const preview = await window.api.checkpointPreview(cwd, baseline.taskId, baseline.ref);
        changedSet = new Set([...(preview?.added ?? []), ...(preview?.restore ?? [])]);
        previewCache.set(cacheKey, changedSet);
        if (previewCache.size > 30) previewCache.delete(previewCache.keys().next().value);
      } catch {
        return { hasSessionGroup: false, sessionFiles: [], otherFiles: files };
      }
    }
    return splitChangesBySession(files, changedSet);
  }

  window.hermitChangesSession = { renderSummary, partitionFiles, findBaselineCheckpoint };
}
