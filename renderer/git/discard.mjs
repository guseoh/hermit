// 파일과 줄 단위 버리기에서 같은 확인 절차와 한 파일 복구를 사용한다.
const pending = new Set();

export async function confirmDiscard({ cwd, file, kind, count, valid, apply, anchor, retry, summary, originalDiff }) {
  const key = JSON.stringify([cwd, file]);
  if (pending.has(key)) return;
  pending.add(key);
  const oldBusy = anchor?.getAttribute('aria-busy');
  const locked = [...(anchor?.querySelectorAll('.stage-toggle:not(:disabled)') ?? [])];
  for (const button of locked) button.disabled = true;
  anchor?.setAttribute('aria-busy', 'true');
  const status = document.createElement('div');
  status.className = 'discard-state';
  status.setAttribute('role', 'status');
  const id = crypto.randomUUID();
  const show = text => {
    if (!valid() || !anchor?.isConnected) return;
    status.textContent = text;
    if (!status.isConnected) {
      if (anchor.nextElementSibling?.classList.contains('discard-state')) anchor.nextElementSibling.remove();
      anchor.after(status);
    }
  };
  let stop;
  const listen = () => window.workbench.onDiscardApplying?.(value => {
    if (value === id) show('적용 중…');
  });
  let failed = false;
  try {
    stop = listen();
    show('대상 확인 중…');
    const expected = await window.workbench.previewDiscard(cwd, file, kind);
    if (count && originalDiff !== await window.workbench.gitDiff(cwd, file, kind)) {
      throw new Error('선택한 줄이 최신 변경과 다릅니다. 변경을 다시 확인하세요.');
    }
    const fresh = kind === 'new';
    const scope = count ? '선택한 변경 ' + count + '줄' : fresh ? '새 파일' : '작업 트리 변경';
    if (!valid()) throw new Error('검토 대상이 바뀌었습니다. 다시 선택하세요.');
    const yes = await window.confirmAction({
      title: fresh ? '새 파일을 삭제할까요?' : '변경을 버릴까요?',
      target: file, detailsFirst: true, details: [['저장소', expected.root], ['범위', scope],
        ['사라질 변경', fresh ? '새 파일의 내용 전체' : summary || (expected.before.oid ? '스테이지에 없는 이 파일의 수정 전체' : '작업 트리의 삭제 상태 (파일 복원)')]],
      result: fresh ? '이 파일을 디스크에서 삭제합니다.' : '스테이지와 다른 파일은 유지합니다.',
      note: '백업을 확인한 뒤에만 진행합니다. 복구는 이 파일만 대상으로 합니다.',
      confirmLabel: fresh ? '파일 삭제' : count ? '선택한 변경 버리기' : '변경 버리기', danger: true
    });
    if (!yes) return;
    if (!valid()) throw new Error('검토 대상이 바뀌었습니다. 다시 선택하세요.');
    show('백업 확인 중…');
    const result = await apply(expected, id);
    if (!count && valid()) {
      window.refreshGit?.(true);
      window.hermitGitStatusbar?.refresh(true);
    }
    window.toast(file + (fresh ? ' 파일을 삭제했습니다' : ' ' + scope + '을 버렸습니다'), {
      timeout: 10000,
      action: {
        label: '이 파일 복구',
        run: async () => {
          try {
            await window.workbench.undoDiscard(result.undoId);
            if (window.reviewCwd?.() === cwd) window.refreshGit?.(true);
            window.hermitGitStatusbar?.refresh(true);
            window.toast(file + ' 변경을 복원했습니다', { kind: 'info', timeout: 2500 });
          } catch (error) { window.report(error); }
        }
      }
    });
    return result;
  } catch (error) {
    failed = true;
    const reason = String(error.message || error);
    show(reason.includes('백업을 확인하지 못해') ? '백업을 확인하지 못해 변경을 유지했습니다.' : '파일 상태 확인 필요 · ' + reason);
    if (status.isConnected && retry) {
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'ghost';
      again.textContent = '다시 확인';
      again.onclick = () => {
        status.remove();
        if (valid()) Promise.resolve().then(retry).catch(window.report);
        else window.toast('검토 대상이 바뀌었습니다. 파일을 다시 선택하세요.');
      };
      status.append(again);
    }
    throw error;
  } finally {
    stop?.();
    for (const button of locked) button.disabled = false;
    if (oldBusy == null) anchor?.removeAttribute('aria-busy');
    else anchor.setAttribute('aria-busy', oldBusy);
    if (!failed) status.remove();
    pending.delete(key);
  }
}
