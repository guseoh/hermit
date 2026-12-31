// Markdown 파일 고치기(소스 탭의 '편집'). 글을 그대로 고친다. 서식 편집기는 문서 전체를 다시 써서 고치지 않은 줄까지 바꾸므로 쓰지 않는다.
//  - 편집을 시작할 때 파일을 다시 읽는다. 저장은 사용자가 할 때만 한다(에이전트가 같은 파일을 고치고 있을 수 있다).
//  - 그 사이 파일이 바뀌었으면 덮지 않고 묻는다. 저장하지 않은 글이 있으면 탭과 앱을 닫기 전에 묻는다.
const lf = text => String(text ?? '').replace(/\r\n/g, '\n');
const messageOf = error => (error?.message ?? String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** tab에 dirty와 beforeClose를 단다. onChange()는 저장할 것이 생기거나 없어졌을 때 불린다. */
export function createMarkdownEdit({ root, path, tab, onChange, reveal }) {
  const editor = document.createElement('textarea');
  editor.className = 'note-source source-edit';
  editor.spellcheck = false;
  editor.hidden = true;
  editor.setAttribute('aria-label', path + ' 편집');
  let base = '', saving = null;
  const sync = () => { tab.dirty = editor.value !== base; onChange(); };
  const reset = text => { base = lf(text); editor.value = base; sync(); };

  /** 파일을 다시 읽어 편집칸에 넣는다. 고치던 글이 있으면 그대로 둔다. 고칠 수 없으면 까닭을 알리고 false. */
  async function load() {
    if (tab.dirty) return true;
    try {
      const file = await window.workbench.filesRead(root, path);
      if (file.utf8 === false) throw new Error('UTF-8이 아닌 파일은 고칠 수 없습니다. 외부 편집기로 여세요.');
      if (!tab.dirty) reset(file.text);
      return true;
    } catch (error) { window.toast?.(messageOf(error), { kind: 'warn' }); return false; }
  }

  async function write() {
    for (let from = base; ;) {
      const text = editor.value;
      const result = await window.workbench.filesWriteMarkdown(root, path, text, { base: from });
      if (!result.conflict) { base = lf(text); sync(); return true; }
      reveal();
      const choice = await window.confirmAction({ title: '편집하는 동안 파일이 바뀌었습니다', target: path,
        result: '덮어쓰면 다른 곳에서 바뀐 내용이, 불러오면 여기서 고친 내용이 사라집니다.', confirmLabel: '덮어쓰기', secondaryLabel: '바뀐 파일 불러오기', danger: true });
      if (choice === 'secondary') { reset(result.text); return true; }
      if (choice !== true) return false;
      from = result.text; // 묻는 사이 또 바뀌면 다시 묻는다
    }
  }
  /** 저장했으면 true. 실패하거나 취소하면 고친 글을 그대로 둔다. */
  function save() {
    saving ??= write().catch(error => { window.toast?.('저장하지 못했습니다 · ' + messageOf(error), { kind: 'error' }); return false; }).finally(() => { saving = null; });
    return saving;
  }

  tab.dirty = false;
  tab.beforeClose = async () => {
    if (saving) await saving;
    if (!tab.dirty) return true;
    reveal();
    const choice = await window.confirmAction({ title: '고친 내용을 저장할까요?', target: path, confirmLabel: '저장하고 닫기', secondaryLabel: '저장하지 않고 닫기' });
    if (choice === 'secondary') { reset(base); return true; }
    return choice === true && await save() && !tab.dirty;
  };
  editor.addEventListener('input', sync);
  editor.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); save(); return; }
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
    const edit = window.hermitTextUtils.continueList(editor.value, editor.selectionStart, editor.selectionEnd);
    if (!edit) return;
    event.preventDefault();
    editor.setSelectionRange(edit.start, edit.end);
    document.execCommand(edit.text ? 'insertText' : 'delete', false, edit.text); // 되돌리기(Ctrl+Z)에 남는다
  });
  return { editor, load, save };
}
