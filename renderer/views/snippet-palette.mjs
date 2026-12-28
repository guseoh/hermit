// 스니펫 팔레트(Ctrl+Shift+S): 자주 쓰는 명령·에이전트 요청을 골라 활성 터미널에 붙여 넣는다(Enter는 보내지 않는다).
// '@'로 시작하면 활성 터미널 저장소의 파일을 찾아 '@경로'를 넣는다(Claude Code·Codex가 파일 참조로 읽는다).
// 사용자 스니펫은 hermit-snippets-v1에 저장한다. 기본 스니펫은 같은 이름의 사용자 스니펫이 있으면 가려진다.
export const storageKey = 'hermit-snippets-v1';
export const builtInSnippets = [
  { name: 'bug', title: '버그 수정 요청', body: '버그를 고쳐 주세요.\n증상: \n재현 방법: \n기대 동작: \n\n원인을 먼저 찾아 설명하고, 고친 뒤 관련 테스트를 실행해 결과를 알려 주세요.' },
  { name: 'review', title: '코드 리뷰 요청', body: '현재 변경사항을 리뷰해 주세요.\n중점: \n\n정확성 문제, 놓친 경계 조건, 테스트 공백을 심각한 순서로 정리하고, 각 항목에 파일과 줄을 적어 주세요. 코드는 고치지 마세요.' },
  { name: 'test', title: '테스트 작성 요청', body: '테스트를 추가해 주세요.\n대상: \n\n정상 경로와 경계 조건, 실패 경로를 나눠 작성하고, 실행 결과를 알려 주세요. 기존 테스트 스타일을 따르세요.' },
  { name: 'refactor', title: '리팩터링 요청', body: '동작을 바꾸지 않고 정리해 주세요.\n대상: \n목표: \n\n바꾸기 전후로 테스트를 실행해 동작이 같은지 확인하세요.' },
  { name: 'explain', title: '코드 설명 요청', body: '이 코드가 어떻게 동작하는지 설명해 주세요.\n대상: \n\n흐름, 핵심 자료 구조, 주의할 점을 순서대로 짚고, 코드는 고치지 마세요.' },
  { name: 'git-status', title: 'git 상태와 최근 커밋', body: 'git status --short; git log --oneline -5' }
];

export function normalizeSnippets(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  return list.filter(item => item && typeof item.name === 'string' && /^[\w.-]{1,40}$/.test(item.name) && typeof item.body === 'string' && item.body.length <= 20000)
    .filter(item => !seen.has(item.name) && seen.add(item.name))
    .map(item => ({ name: item.name, title: String(item.title || item.name).slice(0, 80), body: item.body, custom: true })).slice(0, 200);
}

export function allSnippets(custom) {
  const mine = normalizeSnippets(custom);
  return [...mine, ...builtInSnippets.filter(snippet => !mine.some(item => item.name === snippet.name))];
}

// 이름이 검색어로 시작 > 제목에 포함 > 본문에 포함 순.
export function matchSnippets(list, query) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return list;
  const scored = [];
  for (const snippet of list) {
    const name = snippet.name.toLowerCase();
    const title = snippet.title.toLowerCase();
    const score = name.startsWith(needle) ? 0 : title.includes(needle) || name.includes(needle) ? 1 : snippet.body.toLowerCase().includes(needle) ? 2 : -1;
    if (score >= 0) scored.push([score, snippet]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const load = () => { try { return JSON.parse(localStorage.getItem(storageKey) ?? '[]'); } catch { return []; } };
  const save = list => localStorage.setItem(storageKey, JSON.stringify(normalizeSnippets(list).map(({ name, title, body }) => ({ name, title, body }))));

  const palette = document.createElement('div');
  palette.id = 'snippet-palette';
  palette.className = 'command-palette';
  palette.popover = 'auto';
  palette.setAttribute('role', 'dialog');
  palette.setAttribute('aria-label', '스니펫 팔레트');
  const input = document.createElement('input');
  input.type = 'text';
  input.spellcheck = false;
  input.placeholder = '스니펫 찾기 · @로 파일 경로 넣기';
  input.setAttribute('aria-label', '스니펫 또는 @파일 검색');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', 'snippet-palette-list');
  const list = document.createElement('div');
  list.id = 'snippet-palette-list';
  list.setAttribute('role', 'listbox');
  const footer = document.createElement('div');
  footer.className = 'snippet-palette-footer';
  const manage = button('스니펫 관리…', () => { palette.hidePopover(); showSnippetManager(); });
  manage.className = 'ghost';
  const hint = document.createElement('small');
  hint.textContent = 'Enter로 활성 터미널에 붙여넣기 · Esc 닫기';
  footer.append(hint, manage);
  palette.append(input, list, footer);
  document.body.append(palette);

  let targetPane = null;
  let items = [];
  let index = 0;
  let files = null;

  async function fileList() {
    if (files) return files;
    const pane = window.ptyBridge.activePane();
    const cwd = pane?.cwd ?? reviewCwd();
    files = cwd ? await api.gitListFiles(cwd).catch(() => ({ root: null, files: [] })) : { root: null, files: [] };
    return files;
  }

  async function render() {
    const text = input.value;
    if (text.startsWith('@')) {
      const { root, files: names } = await fileList();
      if (input.value !== text) return;
      items = root ? window.hermitTextUtils.rankFiles(names, text.slice(1), 30).map(name => ({ kind: 'file', title: name, value: '@' + name + ' ' })) : [];
      if (!root) items = [{ kind: 'empty', title: '활성 터미널이 Git 저장소가 아닙니다.' }];
    } else {
      items = matchSnippets(allSnippets(load()), text).map(snippet => ({ kind: 'snippet', title: snippet.title, detail: snippet.body.split('\n')[0], name: snippet.name, value: snippet.body }));
    }
    index = Math.min(index, Math.max(0, items.length - 1));
    list.replaceChildren(...items.map((item, position) => {
      const row = document.createElement('div');
      row.className = 'palette-item';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(position === index));
      const label = document.createElement('span');
      label.textContent = item.title;
      row.append(label);
      if (item.detail || item.name) {
        const small = document.createElement('small');
        small.textContent = item.name ? '/' + item.name + (item.detail ? ' · ' + item.detail : '') : item.detail;
        row.append(small);
      }
      row.onmousedown = event => event.preventDefault();
      row.onclick = () => choose(position);
      return row;
    }));
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'palette-empty';
      empty.textContent = '일치하는 스니펫이 없습니다.';
      list.append(empty);
    }
    list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }

  async function choose(position) {
    const item = items[position];
    if (!item?.value) return;
    if (!targetPane || targetPane !== currentPane() || targetPane.exited) {
      window.toast?.('터미널이 바뀌었습니다. 붙여넣을 곳에서 다시 여세요.', { kind: 'warn' });
      return;
    }
    palette.hidePopover();
    await window.ptyBridge.pasteToActiveTerminal(item.value, { pane: targetPane, label: item.kind === 'file' ? item.title : '스니펫 · ' + item.title });
  }

  input.oninput = () => { index = 0; render(); };
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!items.length) return;
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      render();
    } else if (event.key === 'Enter') { event.preventDefault(); choose(index); }
    else if (event.key === 'Escape') { event.preventDefault(); palette.hidePopover(); }
  };
  palette.addEventListener('mousedown', event => { if (event.target !== input && !event.target.closest('button')) event.preventDefault(); });

  function openSnippetPalette(prefix = '') {
    targetPane = currentPane();
    hint.textContent = [targetPane?.tab?.name || '현재 터미널', 'Enter 붙여넣기 · 실행하지 않음', 'Esc 닫기'].join(' · ');
    files = null;
    input.value = prefix;
    index = 0;
    if (!palette.matches(':popover-open')) palette.showPopover();
    input.focus();
    render();
  }

  function showSnippetManager() {
    const content = toolDialog('스니펫 관리');
    const custom = normalizeSnippets(load());
    content.append(toolElement('p', '내 스니펫은 같은 이름의 기본 스니펫을 가립니다. 이름은 영문·숫자·.-_만 씁니다.', 'tool-muted'));
    for (const snippet of custom) {
      const row = toolElement('div', '', 'tool-row tool-list-row');
      const text = toolElement('div');
      text.append(toolElement('strong', snippet.title), toolElement('div', '/' + snippet.name, 'tool-muted'));
      const actions = toolElement('div', '', 'tool-actions');
      actions.append(button('편집', () => edit(snippet)), button('삭제', async () => {
        if (!await confirmAction({ title: '스니펫을 지울까요?', target: snippet.title, confirmLabel: '삭제', danger: true })) return;
        save(custom.filter(item => item.name !== snippet.name));
        showSnippetManager();
      }));
      row.append(text, actions);
      content.append(row);
    }
    const form = toolElement('form', '', 'tool-form snippet-editor');
    const name = toolElement('input');
    name.placeholder = '이름 (예: deploy)';
    name.setAttribute('aria-label', '스니펫 이름');
    const title = toolElement('input');
    title.placeholder = '제목';
    title.setAttribute('aria-label', '스니펫 제목');
    const body = toolElement('textarea');
    body.rows = 6;
    body.placeholder = '붙여 넣을 내용';
    body.setAttribute('aria-label', '스니펫 내용');
    const feedback = toolElement('p', '', 'tool-error');
    feedback.hidden = true;
    const submit = toolElement('button', '저장');
    submit.className = 'primary';
    form.append(name, title, body, feedback, submit);
    let editing = null;
    function edit(snippet) { editing = snippet.name; name.value = snippet.name; title.value = snippet.title; body.value = snippet.body; name.focus(); }
    form.onsubmit = event => {
      event.preventDefault();
      const next = { name: name.value.trim(), title: title.value.trim() || name.value.trim(), body: body.value };
      if (!normalizeSnippets([next]).length || !next.body.trim()) { feedback.textContent = '이름(영문·숫자·.-_)과 내용을 입력하세요.'; feedback.hidden = false; return; }
      save([...custom.filter(item => item.name !== editing && item.name !== next.name), next]);
      showSnippetManager();
    };
    content.append(toolElement('h3', '새 스니펫 · 편집'), form);
  }

  window.hermitSnippets = { open: openSnippetPalette, manage: showSnippetManager };
}
