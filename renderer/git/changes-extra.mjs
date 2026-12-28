// 변경 탭 보조 기능(G4): 파일별 변경 버리기(자동 백업 + 되돌리기 토스트)와 잠시 보관(stash) 그룹.
import { confirmDiscard } from './discard.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const changesView = document.getElementById('changes-view');
  const changesList = document.getElementById('changes-list');

  // 1. 잠시 보관(stash) 섹션 생성(#changes-list 바로 아래)
  const stashDetails = document.createElement('details');
  stashDetails.id = 'git-stash-section';
  stashDetails.className = 'git-stash-section';
  stashDetails.hidden = true;
  const stashSummary = document.createElement('summary');
  const stashCount = document.createElement('span');
  stashCount.textContent = '잠시 보관';
  stashSummary.append(stashCount);
  const stashListEl = document.createElement('div');
  stashListEl.className = 'git-stash-list';
  stashDetails.append(stashSummary, stashListEl);
  changesList?.after(stashDetails);

  // 변경 탭 머리줄에 "잠시 보관" 버튼 추가
  const toolbar = changesView?.querySelector('.changes-toolbar');
  const stashBtn = document.createElement('button');
  stashBtn.id = 'git-stash-push';
  stashBtn.type = 'button';
  stashBtn.className = 'icon-button';
  stashBtn.title = stashBtn.ariaLabel = '변경사항 잠시 보관 (stash)';
  if (typeof window.setPanelIcon === 'function') window.setPanelIcon(stashBtn, 'download');
  toolbar?.append(stashBtn);

  // 인라인 잠시 보관 입력 바
  const stashForm = document.createElement('form');
  stashForm.id = 'git-stash-form';
  stashForm.className = 'git-stash-form';
  stashForm.hidden = true;
  const stashInput = document.createElement('input');
  stashInput.type = 'text';
  stashInput.placeholder = '보관 메시지 (선택)';
  stashInput.maxLength = 120;
  const stashUntracked = document.createElement('label');
  stashUntracked.className = 'git-stash-untracked';
  const untrackedBox = document.createElement('input');
  untrackedBox.type = 'checkbox';
  untrackedBox.checked = true;
  stashUntracked.append(untrackedBox, document.createTextNode('새 파일 포함'));
  const stashSubmit = document.createElement('button');
  stashSubmit.type = 'submit';
  stashSubmit.className = 'primary';
  stashSubmit.textContent = '보관';
  const stashCancel = document.createElement('button');
  stashCancel.type = 'button';
  stashCancel.className = 'ghost';
  stashCancel.textContent = '취소';
  stashCancel.onclick = () => { stashForm.hidden = true; };
  stashForm.append(stashInput, stashUntracked, stashSubmit, stashCancel);
  toolbar?.after(stashForm);

  stashBtn.onclick = () => {
    stashForm.hidden = !stashForm.hidden;
    if (!stashForm.hidden) { stashInput.value = ''; stashInput.focus(); }
  };

  stashForm.onsubmit = async event => {
    event.preventDefault();
    const cwd = window.reviewCwd?.();
    if (!cwd) return;
    stashSubmit.disabled = true;
    try {
      const res = await api.gitStashPush(cwd, { message: stashInput.value.trim(), includeUntracked: untrackedBox.checked });
      stashForm.hidden = true;
      if (res.empty) {
        window.toast?.('보관할 변경사항이 없습니다', { kind: 'info', timeout: 2500 });
      } else {
        window.refreshGit?.(true);
        refreshStashes();
        window.toast?.('변경사항을 잠시 보관했습니다', {
          timeout: 10000,
          action: { label: '되돌리기', run: async () => { await api.gitStashPop(cwd, 'stash@{0}'); window.refreshGit?.(true); refreshStashes(); } }
        });
      }
    } catch (error) { window.report?.(error); }
    finally { stashSubmit.disabled = false; }
  };

  async function discardFile(cwd, file, kind) {
    try {
      const row = [...changesList.querySelectorAll('.change-file')].find(node => node.dataset.file === file && node.dataset.kind === kind);
      await confirmDiscard({ cwd, file, kind, anchor: row?.closest('.change-row'),
        retry: () => discardFile(cwd, file, kind), summary: row?.querySelector('.change-stat')?.textContent,
        valid: () => window.reviewCwd?.() === cwd,
        apply: (expected, id) => api.gitDiscard(cwd, file, kind, expected, id) });
    } catch (error) { window.report?.(error); }
  }

  function decorateChangeRows() {
    const cwd = window.reviewCwd?.();
    if (!cwd || !changesList) return;
    for (const line of changesList.querySelectorAll('.change-row')) {
      if (line.querySelector('.change-discard')) continue;
      const fileBtn = line.querySelector('.change-file');
      const kind = fileBtn?.dataset.kind;
      const file = fileBtn?.dataset.file;
      if (!file) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stage-toggle change-discard';
      btn.title = btn.ariaLabel = file + ' 파일 동작';
      btn.setAttribute('aria-haspopup', 'menu');
      window.setPanelIcon(btn, 'more');
      btn.onclick = () => {
        const rect = btn.getBoundingClientRect();
        const mark = line.querySelector('.review-mark');
        window.showContextMenu([
          ...(mark ? [[mark.title, () => mark.click()]] : []),
          ['변경 미리보기', () => line.querySelector('.diff-preview')?.click()],
          ...(['new', 'unstaged'].includes(kind) ? [null,
            [kind === 'new' ? '새 파일 삭제…' : '변경 버리기…', () => discardFile(cwd, file, kind)]] : [])
        ], rect.right - 180, rect.bottom + 2, file + ' 파일 동작');
      };
      line.onkeydown = event => {
        if (event.key === 'Escape') { event.stopPropagation(); fileBtn.focus(); }
      };
      line.append(btn);
    }
  }

  async function refreshStashes() {
    const cwd = window.reviewCwd?.();
    if (!cwd) { stashDetails.hidden = true; return; }
    try {
      const list = await api.gitStashList(cwd);
      stashDetails.hidden = !list.length;
      stashCount.textContent = `잠시 보관 ${list.length}`;
      stashListEl.replaceChildren(...list.map(item => {
        const row = document.createElement('div');
        row.className = 'git-stash-row';
        const label = document.createElement('span');
        label.className = 'git-stash-label';
        label.textContent = item.message || item.ref;
        label.title = `${item.ref} · ${item.message}`;
        const actions = document.createElement('span');
        actions.className = 'git-stash-actions';
        const pop = document.createElement('button');
        pop.type = 'button';
        pop.className = 'ghost';
        pop.textContent = '꺼내기';
        pop.onclick = async () => {
          try { await api.gitStashPop(cwd, item.ref); window.refreshGit?.(true); refreshStashes(); }
          catch (error) { window.report?.(error); }
        };
        const apply = document.createElement('button');
        apply.type = 'button';
        apply.className = 'ghost';
        apply.textContent = '적용';
        apply.onclick = async () => {
          try { await api.gitStashApply(cwd, item.ref); window.refreshGit?.(true); }
          catch (error) { window.report?.(error); }
        };
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'ghost';
        drop.textContent = '버리기';
        drop.onclick = async () => {
          const ok = await window.confirmAction?.({
            title: '보관 항목을 버릴까요?',
            target: `${item.ref} · ${item.message}`,
            result: '보관된 변경 내용이 영구적으로 삭제됩니다.',
            confirmLabel: '버리기',
            danger: true
          });
          if (!ok) return;
          try { await api.gitStashDrop(cwd, item.ref); refreshStashes(); }
          catch (error) { window.report?.(error); }
        };
        actions.append(pop, apply, drop);
        row.append(label, actions);
        return row;
      }));
    } catch {
      stashDetails.hidden = true;
    }
  }

  if (changesList) {
    new MutationObserver(() => {
      decorateChangeRows();
      refreshStashes();
    }).observe(changesList, { childList: true });
  }

  window.hermitChangesExtra = { refreshStashes, discardFile };
}
