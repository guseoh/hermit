// 변경 탭의 "함께 볼 것": 접혀 있고, 펼칠 때만 Git을 읽는다. 무엇을 왜 보일지는 core/change-insight.mjs가 정한다.
// 파일을 여는 것만 한다. 시험을 돌리거나 검사 결과로 적지 않는다.
import { el } from '../ui/morph.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const body = el('div', { class: 'related-body' });
  const box = el('details', { id: 'related-files', class: 'related-files', hidden: true }, el('summary', {}, '함께 볼 것'), body);
  document.getElementById('review-notes')?.before(box);
  let want = null, shown = '', loading = ''; // want: { cwd, root, names, key }. 커밋과 바꾼 파일이 같으면 다시 읽지 않는다

  const row = ({ file, test, reasons }, { root }) => el('button', { class: 'related-file', title: file, onclick: () => openFileTab(root, file).catch(report) },
    el('span', {}, file.split('/').at(-1), test ? el('small', {}, '시험') : null), el('small', {}, reasons.join(' · ')));
  function paint(result, at) {
    body.replaceChildren(...result.files.map(item => row(item, at)),
      el('p', {}, [!result.files.length && '이름이나 커밋에서 함께 볼 파일을 찾지 못했습니다.', result.missing.length && `시간 안에 읽지 못한 것: ${result.missing.join(', ')}.`, '이름과 커밋만 봤습니다. 빠진 것이 있을 수 있습니다.'].filter(Boolean).join(' ')));
  }
  async function load() {
    const at = want;
    if (!box.open || !at || shown === at.key || loading === at.key) return;
    loading = at.key;
    body.replaceChildren(el('p', {}, '커밋과 시험을 읽는 중…'));
    try {
      const result = await window.workbench.relatedFiles(at.cwd, at.names);
      if (want?.key !== at.key) return;
      paint(result, at);
      shown = at.key;
    } catch (error) {
      if (want?.key === at.key) body.replaceChildren(el('p', {}, '읽지 못했습니다. ' + (window.ipcMessage?.(error) ?? error.message)), el('button', { class: 'ghost', onclick: load }, '다시 읽기'));
    } finally { if (loading === at.key) loading = ''; load(); }
  }
  box.addEventListener('toggle', load);
  document.addEventListener('hermit-git-status', event => {
    const { cwd, snapshot } = event.detail ?? {};
    const names = [...new Set((snapshot?.files ?? []).map(file => file.name))].sort();
    want = snapshot?.root && names.length ? { cwd, root: snapshot.root, names, key: JSON.stringify([snapshot.root, snapshot.head, names]) } : null;
    box.hidden = !want;
    if (want) load();
  });
}
