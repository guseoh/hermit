// 참고 자료: 설정의 연결 카드와 새 작업 창의 고르기 칸. 연결한 폴더가 없는 프로젝트에는 아무것도 보이지 않는다.
import { el, icon } from '../ui/morph.mjs';
import { defaultPicks, knowledgeKey, normalizeKnowledge, referenceText } from '../core/knowledge.mjs';
import { spanText } from '../core/side-model.mjs';

let saved;
try { saved = normalizeKnowledge(JSON.parse(localStorage.getItem(knowledgeKey) ?? '{}')); } catch { saved = normalizeKnowledge({}); }
const save = () => { saved = normalizeKnowledge(saved); localStorage.setItem(knowledgeKey, JSON.stringify(saved)); };
const folderOf = project => (project ? saved.projects[projectKey(project)]?.folder ?? null : null);

async function connect(project) {
  const folder = await window.workbench.folder();
  if (!folder) return false;
  saved.projects[projectKey(project)] = { folder, name: projectNameOf(project) };
  save();
  return true;
}
const disconnect = key => { delete saved.projects[key]; save(); };

/** 새 작업 창의 고르기 칸. update(요청)를 부르면 잠시 뒤 찾고, text()가 붙일 글을 준다. */
function picker(project) {
  const folder = folderOf(project);
  if (!folder) return null;
  const node = el('div', { class: 'sd-refs', role: 'group', 'aria-label': '참고 자료' });
  let found = null, picked = new Set(), touched = new Set(), seq = 0, timer = 0;
  const draw = note => node.replaceChildren(el('span', {}, '참고 자료'), ...(note ? [el('p', { class: 'sd-note' }, note)] : [
    ...found.docs.map(doc => {
      const input = el('input', { type: 'checkbox' });
      input.checked = picked.has(doc.path);
      input.onchange = () => { touched.add(doc.path); if (input.checked) picked.add(doc.path); else picked.delete(doc.path); };
      return el('label', { class: 'sd-check', title: [doc.path, '맞은 낱말: ' + doc.matched.join(', '), `${Math.max(1, Math.round(doc.size / 1024))}KB · ${spanText(Date.now() - doc.updatedAt, { ago: true })} 고침`].join('\n') },
        input, el('span', {}, doc.title), el('small', {}, doc.replaced ? '대체된 문서' : doc.matched.slice(0, 3).join(' · ')));
    }),
    el('p', { class: 'sd-note' }, `고른 문서의 경로만 요청 끝에 붙입니다 · 문서 ${found.total}개${found.version ? ' · 버전 ' + found.version.sha : ''}${found.unread ? ` · 읽지 못한 문서 ${found.unread}개` : ''}`)]));
  async function search(query) {
    const mine = ++seq;
    const result = await window.workbench.knowledgeSearch({ folder, query }).then(value => ({ value }), error => ({ error }));
    if (mine !== seq) return;
    found = result.value ?? null;
    if (!found) { picked = new Set(); draw('참고 자료를 읽지 못해 빼고 시작합니다: ' + (window.ipcMessage?.(result.error) ?? result.error.message)); return; }
    // 사람이 켜고 끈 것은 다시 찾아도 지킨다.
    const auto = new Set(defaultPicks(found.docs));
    picked = new Set(found.docs.map(doc => doc.path).filter(file => (touched.has(file) ? picked.has(file) : auto.has(file))));
    draw(found.docs.length ? '' : '요청과 맞는 문서가 없습니다');
  }
  draw('첫 요청을 적으면 관련 문서를 찾습니다');
  return {
    node,
    update(query) { clearTimeout(timer); if (!query.trim()) { seq++; found = null; picked = new Set(); draw('첫 요청을 적으면 관련 문서를 찾습니다'); return; } timer = setTimeout(() => search(query), 350); },
    text: () => (found ? referenceText(found.docs.filter(doc => picked.has(doc.path)), found.version) : ''),
    stop() { clearTimeout(timer); seq++; }
  };
}

/** 설정 '연결'의 카드 내용. */
function settingsRows() {
  const box = el('div', { class: 'knowledge-rows' });
  const draw = () => {
    const project = window.reviewCwd?.() || window.workFolder?.() || null;
    box.replaceChildren(...Object.entries(saved.projects).map(([key, entry]) => el('div', { class: 'settings-hub-row' }, el('span', {}, el('strong', {}, entry.name || key), el('small', {}, entry.folder)),
      el('button', { type: 'button', class: 'ghost', onclick: () => { disconnect(key); draw(); } }, '연결 끊기'))),
    el('div', { class: 'settings-hub-row' }, el('span', {}, el('strong', {}, '문서 폴더 연결'), el('small', {}, project ? `${projectNameOf(project)} 프로젝트에 받아 둔 위키·문서 폴더를 연결합니다. 새 작업 창에서 관련 문서를 골라 경로를 함께 보냅니다. 내려받기와 갱신은 하지 않습니다.` : '먼저 프로젝트의 터미널을 여세요.')),
      el('button', { type: 'button', class: 'ghost', disabled: !project, onclick: () => connect(project).then(done => done && draw()).catch(window.report) }, icon('folder'), '폴더 고르기…')));
  };
  draw();
  return box;
}

window.hermitKnowledge = { folderOf, picker, settingsRows, set(project, folder) { if (folder) saved.projects[projectKey(project)] = { folder, name: projectNameOf(project) }; else delete saved.projects[projectKey(project)]; save(); } };
