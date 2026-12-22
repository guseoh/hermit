// diff 줄별 리뷰 노트: 변경 검토 패널에서 고른 줄에 노트를 달고, 목록·줄 아래 카드로 보여 주며,
// 에이전트 작업에 보내거나 현재 브랜치의 GitHub PR에 줄 코멘트로 올린다. 노트 형식·정렬은 review-notes.js.
// renderer/workspace에서 옮겼다. 바깥(refreshGit·openPatch)이 쓰는 함수만 window로 내보낸다.
// 저장소(root)별로 노트를 모은다. 'workbench-' 키라서 상태 파일에도 저장된다.
const reviewNotesKey = 'workbench-review-notes-v1';
let reviewNoteStore = reviewNotes.load(localStorage.getItem(reviewNotesKey));
let reviewNotesSending = false;
let reviewNotesPublishing = false;

function notesRoot() {
  return currentCommitState()?.snapshot?.root || null;
}

function notesFor(root = notesRoot()) {
  return root ? reviewNoteStore[root] ?? [] : [];
}

function saveReviewNotes(root, notes) {
  if (notes.length) reviewNoteStore[root] = notes;
  else delete reviewNoteStore[root];
  localStorage.setItem(reviewNotesKey, JSON.stringify(reviewNoteStore));
  renderReviewNotes();
  if (chosenPatch) renderInlineNotes(chosenPatch);
}

function renderReviewNotes() {
  const root = notesRoot();
  const notes = reviewNotes.sortNotes(notesFor(root));
  const panel = byId('review-notes');
  panel.hidden = !notes.length;
  if (!notes.length) return;
  byId('review-notes-count').textContent = '리뷰 노트 ' + notes.length + '개';
  const list = byId('review-notes-list');
  list.replaceChildren();
  for (const note of notes) {
    const item = button(reviewNotes.location(note), () => revealReviewNote(note));
    const preview = document.createElement('small');
    preview.textContent = note.body.split('\n')[0];
    item.append(preview);
    item.title = reviewNotes.location(note) + '\n' + note.body;
    list.append(item);
    if (note.status) {
      item.append(document.createTextNode(' · ' + note.status));
      const original = document.createElement('details');
      original.append(toolElement('summary', '원래 코드'), toolElement('pre', note.lines.map(line => line.text).join('\n')));
      list.append(original);
      const setStatus = value => saveReviewNotes(root, notesFor(root).map(entry => entry.id === note.id ? { ...entry, status: value } : entry));
      if (note.status !== '해결') list.append(button('해결', () => setStatus('해결')));
      list.append(button('재요청 준비', () => setStatus(null)));
    }
  }
  const target = window.ptyBridge?.activePane();
  byId('review-notes-target').textContent = target ? '붙여 넣을 터미널: ' + target.tab.name : '열린 터미널이 없으면 클립보드에 복사합니다';
  byId('send-review-notes').disabled = reviewNotesSending || !notes.some(note => !note.status);
  byId('publish-review-notes').disabled = reviewNotesPublishing || !notes.length;
}

function revealReviewNote(note) {
  const state = currentCommitState();
  const cwd = state?.cwd;
  const entry = state?.snapshot.files.find(file => file.name === note.file && file.kind === note.kind)
    ?? state?.snapshot.files.find(file => file.name === note.file);
  if (cwd && !entry && note.lines.some(line => line.side === 'new')) {
    return showSource(cwd, note.file, reviewNotes.anchor(note).line, null, true).catch(report);
  }
  if (!cwd || !entry) { status(note.file + '은(는) 지금 변경 목록에 없습니다.'); return; }
  const row = [...byId('changes-list').querySelectorAll('.change-file')]
    .find(element => element.dataset.file === entry.name && element.dataset.kind === entry.kind);
  openPatch(cwd, entry, row).then(() => {
    const target = byId('patch-lines').querySelector('[data-note-id="' + CSS.escape(note.id) + '"]');
    target?.scrollIntoView({ block: 'center' });
  });
}

// G4d: 지금 비교 대상. 검토 패널의 줄 diff는 미커밋(HEAD → 작업 트리)이라 예전 노트(compare 없음)는 미커밋으로 본다.
function noteCompare() {
  const scope = window.hermitReviewScope;
  if (!scope || scope.scope() === 'uncommitted') return 'uncommitted|HEAD';
  return scope.scope() + '|' + (scope.result()?.baseRef ?? '');
}

function renderInlineNotes(patch) {
  const area = byId('patch-lines');
  for (const node of area.querySelectorAll('.review-note-card')) node.remove();
  if (chosenPatch !== patch) return;
  const compare = noteCompare();
  for (const note of notesFor().filter(item => item.file === patch.name && item.kind === patch.kind && (item.compare ?? 'uncommitted|HEAD') === compare)) {
    const spot = reviewNotes.anchor(note);
    const row = patch.rows.get(spot.side + ':' + spot.line);
    const first = note.lines.find(item => item.side === spot.side && item.line === spot.line);
    const card = reviewNoteCard(note, !row || row.querySelector('.patch-code')?.textContent !== first?.text);
    if (row) row.after(card);
    else area.append(card);
  }
}

function reviewNoteCard(note, moved) {
  const card = document.createElement('div');
  card.className = 'review-note-card';
  card.dataset.noteId = note.id;
  card.dataset.moved = String(moved);
  const header = document.createElement('header');
  const where = document.createElement('span');
  where.textContent = '리뷰 노트 · ' + reviewNotes.location(note);
  const actions = document.createElement('span');
  actions.append(
    button('고치기', () => editReviewNote(card, note)),
    button('지우기', () => saveReviewNotes(notesRoot(), notesFor().filter(item => item.id !== note.id)))
  );
  header.append(where, actions);
  const body = document.createElement('div');
  body.textContent = note.body;
  card.append(header, body);
  return card;
}

// 노트 입력칸. after 뒤에 끼워 넣고, 저장하면 onSave(본문)를 부른다.
// 입력칸은 한 번에 하나만 열고, 닫힐 때(저장·취소·다른 입력칸으로 바뀜) onClose를 부른다.
let openNoteEditor = null;
function reviewNoteEditor(after, initial, onSave, onClose) {
  openNoteEditor?.close();
  const editor = document.createElement('div');
  editor.className = 'review-note-editor';
  const input = document.createElement('textarea');
  input.maxLength = 4000;
  input.placeholder = '이 줄에 대한 리뷰 노트 (Ctrl+Enter로 저장, Esc로 취소)';
  input.value = initial;
  const error = document.createElement('small');
  const handle = {
    close() {
      if (openNoteEditor === handle) openNoteEditor = null;
      editor.remove();
      onClose?.();
    }
  };
  const save = () => {
    try { onSave(input.value); handle.close(); }
    catch (problem) { error.textContent = problem.message; }
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && event.ctrlKey) { event.preventDefault(); save(); }
    if (event.key === 'Escape') { event.preventDefault(); handle.close(); }
  };
  const actions = document.createElement('div');
  actions.append(button('취소', () => handle.close()), button('저장', save));
  editor.append(input, error, actions);
  after.after(editor);
  openNoteEditor = handle;
  input.focus();
  return handle;
}

function editReviewNote(card, note) {
  // 앞서 연 입력칸이 닫히면서(같은 카드면) 카드를 다시 보이게 하므로, 숨기기는 새 입력칸을 연 뒤에 한다.
  reviewNoteEditor(card, note.body, body => {
    const updated = reviewNotes.createNote({ ...note, body, now: note.at });
    if (note.patchHash) Object.assign(updated,{patchHash:note.patchHash,base:note.base,target:note.target});
    saveReviewNotes(notesRoot(), notesFor().map(item => item.id === note.id ? updated : item));
  }, () => { card.hidden = false; });
  card.hidden = true;
}

async function patchHash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
}

byId('add-review-note').onclick = async () => {
  const patch = chosenPatch;
  const root = notesRoot();
  if (!patch?.selected.size) return;
  if (!root) { status('Git 저장소에서만 리뷰 노트를 달 수 있습니다.'); return; }
  const version = await patchHash(patch.content);
  if (!await freshSelection(patch).catch(report)) return;
  const selected = [...patch.selected].sort((a, b) => a[0] - b[0]).map(([, value]) => value);
  reviewNoteEditor(selected.at(-1).row, '', body => {
    const note = reviewNotes.createNote({ file: patch.name, kind: patch.kind, lines: selected, body, compare: noteCompare() });
    note.patchHash = version;
    if (patch.kind === 'base') Object.assign(note,{base:patch.base,target:patch.target});
    saveReviewNotes(root, reviewNotes.addNote(notesFor(root), note));
    for (const value of selected) value.row.setAttribute('aria-pressed', 'false');
    patch.selected.clear();
    byId('attach-chat').disabled = byId('attach-diff').disabled = true;
    byId('add-review-note').disabled = true;
  });
};

// 리뷰 노트를 현재 브랜치의 GitHub PR에 줄 코멘트로 올린다. 외부에 게시되므로 대상 PR과 개수를 확인받는다.
byId('publish-review-notes').onclick = async () => {
  const root = notesRoot();
  const notes = notesFor(root);
  if (!root || !notes.length || reviewNotesPublishing) return;
  reviewNotesPublishing = true;
  renderReviewNotes();
  try {
    const versions = () => Promise.all(notes.map(note => readReviewPatch(root,note)));
    const before = await versions();
    const hashes = await Promise.all(before.map(patchHash));
    if (notes.some((note,i) => note.patchHash && note.patchHash !== hashes[i])) throw new Error('노트의 변경이 달라졌습니다. 최신 변경을 다시 확인하세요.');
        const target = await api.githubReviewTarget(root);
    const accepted = await confirmAction({
      title: 'PR에 리뷰 코멘트를 올릴까요?',
      target: target.repository + ' #' + target.number + ' · ' + target.title + '\n' + target.branch,
      result: '리뷰 노트 ' + notes.length + '개를 GitHub에 줄 코멘트로 게시합니다. 저장소에 접근할 수 있는 사람이 모두 볼 수 있습니다.',
      note: 'PR diff에 없는 줄의 노트가 있으면 리뷰 본문 하나로 모아 올립니다.',
      confirmLabel: '게시'
    });
    if (!accepted) return;
    if (root !== notesRoot() || JSON.stringify(before) !== JSON.stringify(await versions())) {
      throw new Error('변경이 갱신됐습니다. 최신 변경을 다시 확인하세요.');
    }
    const result = await api.githubReviewPublish(root, target.number, notes);
    toast('PR #' + target.number + '에 리뷰 노트 ' + result.comments + '개를 ' + (result.inline ? '줄 코멘트로' : '리뷰 본문으로') + ' 올렸습니다.', {
      kind: 'success', action: { label: 'GitHub에서 보기', run: () => api.githubOpen(target.repository, target.number) }
    });
  } catch (error) { report(error); }
  finally {
    reviewNotesPublishing = false;
    renderReviewNotes();
  }
};

byId('clear-review-notes').onclick = async () => {
  const root = notesRoot();
  const count = notesFor(root).length;
  if (root && count && await confirmAction({
    title: '리뷰 노트를 모두 지울까요?',
    target: root,
    result: '리뷰 노트 ' + count + '개를 삭제합니다. 되돌릴 수 없습니다.',
    confirmLabel: '모두 지우기', danger: true
  })) saveReviewNotes(root, []);
};

byId('send-review-notes').onclick = async () => {
  const root = notesRoot();
  const notes = notesFor(root).filter(note => !note.status);
  if (!root || !notes.length || reviewNotesSending) return;
  if (window.hermitReviewPin?.hasClosedPin?.()) {
    toast('고정된 검토 대상이 종료되었습니다. 대상을 다시 확인하세요.', { kind: 'warn', timeout: 4000 });
    return;
  }
  const targetPane = window.ptyBridge?.activePane?.();
  const targetCwd = targetPane?.promptDirectory || targetPane?.cwd || '';
  const norm = p => String(p ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  if (targetPane && targetCwd && norm(targetCwd) !== norm(root) && !norm(targetCwd).startsWith(norm(root) + '\\')) {
    toast('현재 활성 터미널의 작업 폴더(worktree)가 리뷰 대상 저장소와 다릅니다. 대상을 확인한 뒤 다시 보내세요.', { kind: 'warn', timeout: 4500 });
    return;
  }
  reviewNotesSending = true;
  renderReviewNotes();
  try {
    // 10.3·R04.2: 파일이 수정됐으면 전송을 보류하고 재검토를 요구한다.
    const latestPatches = await Promise.all(notes.map(note => readReviewPatch(root, note).catch(() => null)));
    const latestHashes = await Promise.all(latestPatches.map(text => text == null ? null : patchHash(text)));
    if (notes.some((note, i) => note.patchHash && latestHashes[i] && note.patchHash !== latestHashes[i])) {
      toast('선택한 파일의 변경 내용이 달라졌습니다. 최신 Diff를 다시 검토한 뒤 전달하세요.', { kind: 'warn', timeout: 4500 });
      return;
    }
    const message = reviewNotes.composeMessage(notes);
    // 10.2·C02.2: 활성 채팅/컴포저에 기존 초안이 있으면 조용히 덮어쓰지 않고 뒤에 추가·취소를 선택하게 한다.
    const activeTab = typeof workAreaFor === 'function' ? workAreaFor()?.current : null;
    const activeChat = activeTab?.isAgentChat ? window.hermitAgentChat?.activeChats?.get?.(activeTab.chatId) : null;
    if (activeChat?.composerBar) {
      const existing = activeChat.composerBar.getValue?.() || '';
      if (existing.trim()) {
        const ok = await confirmAction({
          title: '기존 초안 뒤에 리뷰 의견을 추가할까요?',
          target: activeTab.name || '현재 대화',
          result: `기존 초안을 유지하고 뒤에 리뷰 노트 ${notes.length}개를 한 번만 덧붙입니다. 자동 전송하지 않습니다.`,
          confirmLabel: '뒤에 추가'
        });
        if (!ok) return;
        activeChat.composerBar.setValue?.(existing.trimEnd() + '\n\n' + message);
      } else {
        activeChat.composerBar.setValue?.(message);
      }
      activeChat.composerBar.focus?.();
      toast(`리뷰 초안 ${notes.length}개를 입력창에 담았습니다. 확인 후 직접 전송하세요.`, { kind: 'info', timeout: 3000 });
      return;
    }
    // 활성 터미널(에이전트 TUI)에 붙여 넣는다. 자동 Enter는 절대 붙이지 않는다(10.4).
    const delivered = await window.ptyBridge.pasteToActiveTerminal(message, { label: '리뷰 노트 ' + notes.length + '개', submit: false });
    if (delivered) {
      const sent = new Set(notes.map(note => note.id));
      saveReviewNotes(root, notesFor(root).map(note => sent.has(note.id) ? { ...note, status: '확인 대기' } : note));
    }
  } finally {
    reviewNotesSending = false;
    renderReviewNotes();
  }
};


window.renderReviewNotes = renderReviewNotes;
window.renderInlineNotes = renderInlineNotes;
window.reviewNoteEditorOpen = () => !!openNoteEditor;
window.closeReviewNoteEditor = () => openNoteEditor?.close();
