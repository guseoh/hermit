// 지난 대화를 읽는 자리: Claude Code·Codex가 남긴 대화 기록 하나를 보인다. 목록은 기록 한 화면(records.mjs)이 맡는다.
// 기록은 읽기만 한다(main/transcripts.cjs). 이어서 열기는 원래 폴더에서 그 CLI의 대화 재개로 새 터미널을 띄운다.
// 긴 대화는 수천 항목이라 보이는 줄만 만든다(core/virtual-list.mjs).
import { computeVirtualWindow } from '../core/virtual-list.mjs';
import { foldItems, findMatches, folderLabel } from '../core/transcript-rules.mjs';

const AGENTS = { claude: 'Claude Code', codex: 'Codex' };
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const iconButton = (icon, label, action) => {
  const node = button('', action);
  node.className = 'icon-button';
  node.title = node.ariaLabel = label;
  setPanelIcon(node, icon);
  return node;
};
const clock = at => (Number.isFinite(at) ? new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// 높이가 저마다 다른 줄의 가상 목록. 그린 줄의 실제 높이를 재어 두고, 위쪽 높이가 달라지면 스크롤을 그만큼 옮긴다.
export function virtualRows({ scroller, estimate, render, keyOf, onRender = () => {} }) {
  const top = element('div'), body = element('div', 'transcript-rows'), bottom = element('div');
  scroller.append(top, body, bottom);
  const heights = new Map(), mounted = new Map();
  let items = [], frame = 0, width = 0;
  const heightOf = (item, index) => heights.get(keyOf(item, index)) ?? estimate(item);
  const offsetOf = index => { let sum = 0; for (let i = 0; i < index; i++) sum += Math.max(16, heightOf(items[i], i)); return sum; };

  function draw(pass = 0) {
    cancelAnimationFrame(frame); frame = 0;
    if (!scroller.isConnected || !scroller.clientHeight) return;
    const win = computeVirtualWindow({ items, scrollTop: scroller.scrollTop, viewportHeight: scroller.clientHeight, getKey: keyOf, getHeight: heightOf, threshold: 40 });
    const wanted = new Set(win.visibleIndices);
    for (const [index, node] of mounted) if (!wanted.has(index)) { node.remove(); mounted.delete(index); }
    let before = body.firstChild;
    for (const index of win.visibleIndices) {
      let node = mounted.get(index);
      if (!node) { node = render(items[index], index); node.dataset.index = index; mounted.set(index, node); }
      if (node === before) before = before.nextSibling; else body.insertBefore(node, before);
    }
    top.style.height = win.topSpacer + 'px'; bottom.style.height = win.bottomSpacer + 'px';
    // 처음 그린 줄은 어림한 높이와 다르다. 화면 위쪽 줄이 달라진 만큼 스크롤을 옮겨 보던 자리를 지킨다.
    let changed = false, shift = 0, at = win.topSpacer;
    for (const index of win.visibleIndices) {
      const known = Math.max(16, heightOf(items[index], index)), real = mounted.get(index).offsetHeight;
      if (Math.abs(real - known) > 0.5 && real) { changed = true; heights.set(keyOf(items[index], index), real); if (at + known <= scroller.scrollTop) shift += real - known; }
      at += known;
    }
    if (win.virtualized && shift) scroller.scrollTop += shift;
    if (win.virtualized && changed && pass < 4) return draw(pass + 1);
    onRender();
  }
  const schedule = () => { frame ||= requestAnimationFrame(() => draw()); };
  scroller.addEventListener('scroll', schedule, { passive: true });
  const observer = new ResizeObserver(() => {
    // 폭이 바뀌면 줄바꿈이 달라진다. 안 보이는 줄의 높이는 다시 어림한다.
    if (scroller.clientWidth !== width) { width = scroller.clientWidth; heights.clear(); }
    schedule();
  });
  observer.observe(scroller);
  return {
    set(next) { items = next; heights.clear(); for (const node of mounted.values()) node.remove(); mounted.clear(); draw(); },
    refresh(index) { mounted.get(index)?.remove(); mounted.delete(index); if (items[index]) heights.delete(keyOf(items[index], index)); draw(); },
    // 어림한 높이로 먼저 뛰고, 그 자리의 실제 높이를 잰 뒤 다시 맞춘다.
    reveal(index, align = 'center') {
      for (let pass = 0; pass < 3; pass++) {
        const y = offsetOf(index), h = heightOf(items[index], index);
        scroller.scrollTop = align === 'start' ? y : Math.max(0, y - Math.max(0, scroller.clientHeight - h) / 2);
        draw();
      }
      return mounted.get(index) ?? null;
    },
    toEnd() { for (let pass = 0; pass < 3; pass++) { scroller.scrollTop = scroller.scrollHeight; draw(); } },
    nodes: () => mounted, draw: schedule,
    dispose() { observer.disconnect(); cancelAnimationFrame(frame); }
  };
}

// area()는 이어서 열 칸이다.
export function createReader({ area }) {
  const state = { current: null, items: [], open: new Set(), matches: [], match: -1, request: 0 };

  const main = element('div', 'transcripts-main');
  const header = element('header', 'transcripts-header');
  const heading = element('div', 'transcripts-heading');
  const title = element('strong'), meta = element('small');
  heading.append(title, meta);
  const find = element('div', 'transcripts-find');
  const findInput = element('input');
  findInput.type = 'search'; findInput.placeholder = '이 대화에서 찾기'; findInput.spellcheck = false;
  findInput.setAttribute('aria-label', '이 대화에서 찾기');
  const findCount = element('small');
  findCount.setAttribute('role', 'status');
  find.append(findInput, findCount, iconButton('chevron-up', '이전 결과 (Shift+Enter)', () => step(-1)), iconButton('chevron-down', '다음 결과 (Enter)', () => step(1)));
  const resume = button('이어서 열기', () => resumeCurrent());
  resume.className = 'primary';
  header.append(heading, find, resume);
  const reader = element('div', 'transcripts-reader');
  reader.tabIndex = 0; reader.setAttribute('aria-label', '대화 내용');
  const note = element('div', 'transcripts-note');
  note.setAttribute('role', 'status');
  main.append(header, note, reader);

  const messages = virtualRows({ scroller: reader, estimate: estimateItem, keyOf: (_, index) => index, render: messageRow, onRender: highlight });

  async function openConversation(item) {
    const request = ++state.request;
    state.current = item;
    header.hidden = false;
    title.textContent = item.title; title.title = item.title;
    meta.textContent = [AGENTS[item.provider], folderLabel(item.cwd), clock(item.updatedAt)].filter(Boolean).join(' · ');
    meta.title = item.cwd;
    resume.disabled = !item.cwd;
    resume.title = item.cwd ? item.cwd + '에서 이 대화를 이어 엽니다' : '기록에 폴더가 없어 이어 열 수 없습니다';
    state.items = []; state.open.clear(); state.matches = []; state.match = -1; findInput.value = ''; showFind();
    messages.set([]);
    note.textContent = '대화를 읽는 중…';
    let result;
    try { result = await api.transcriptRead({ provider: item.provider, id: item.id }); }
    catch (error) { if (request === state.request) note.textContent = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''); return; }
    if (request !== state.request || !main.isConnected) return;
    state.items = foldItems(result.items);
    note.textContent = !state.items.length ? '이 기록에는 보여 줄 대화가 없습니다.' : result.trimmed ? '기록이 커서 오래된 도구 출력 ' + result.trimmed.toLocaleString() + '개를 뺐습니다.' : '';
    if (result.model) meta.textContent = [AGENTS[item.provider], result.model, folderLabel(item.cwd), clock(item.updatedAt)].filter(Boolean).join(' · ');
    messages.set(state.items);
    messages.toEnd();
  }

  function estimateItem(item) {
    if (item.role === 'tools') return 32;
    if (item.role === 'note') return 40;
    return 52 + Math.ceil((item.text.length + (item.text.match(/\n/g)?.length ?? 0) * 50) / 70) * 20;
  }

  function messageRow(item, index) {
    const row = element('article', 'transcript-item');
    row.dataset.role = item.role;
    if (item.role === 'note') { row.textContent = item.text; return row; }
    if (item.role === 'tools') {
      const open = state.open.has(index);
      const failed = item.tools.filter(tool => tool.failed).length;
      const toggle = button('', () => { if (state.open.has(index)) state.open.delete(index); else state.open.add(index); messages.refresh(index); messages.nodes().get(index)?.querySelector('button')?.focus({ preventScroll: true }); });
      toggle.className = 'ghost transcript-tools-toggle';
      toggle.setAttribute('aria-expanded', String(open));
      const arrow = element('span', 'transcript-arrow');
      setPanelIcon(arrow, 'chevron-down');
      toggle.append(arrow, element('span', '', '도구 ' + item.tools.length.toLocaleString() + '번'), element('span', 'transcript-tools-names', item.names));
      if (failed) toggle.append(element('span', 'transcript-tools-failed', '실패 ' + failed));
      row.append(toggle);
      if (open) for (const tool of item.tools) {
        const box = element('div', 'transcript-tool');
        const head = element('div', 'transcript-tool-name', tool.name);
        if (tool.failed) head.append(element('span', 'transcript-tools-failed', '실패'));
        box.append(head);
        if (tool.input) box.append(element('pre', '', tool.input));
        if (tool.output) box.append(element('pre', 'transcript-tool-output', tool.output));
        row.append(box);
      }
      return row;
    }
    const head = element('div', 'transcript-head');
    head.append(element('span', '', item.role === 'user' ? '나' : AGENTS[state.current.provider]), element('time', '', clock(item.at)),
      iconButton('copy', '이 글 복사', async () => { await api.copy(item.text); toast('복사했습니다.', { kind: 'info', timeout: 1400 }); }));
    const body = element('div', 'transcript-body');
    // 내가 쓴 글은 적은 그대로, 에이전트의 글은 Markdown으로 보인다.
    if (item.role === 'user') body.textContent = item.text; else markdown.renderMarkdown(body, item.text);
    row.append(head, body);
    return row;
  }

  // ── 대화 안에서 찾기 ──
  function showFind() {
    findCount.textContent = !findInput.value.trim() ? '' : state.matches.length ? (state.match + 1) + '/' + state.matches.length : '없음';
  }
  function runFind() {
    state.matches = findMatches(state.items, findInput.value);
    state.match = state.matches.length ? state.matches.length - 1 : -1;   // 최근 것부터
    reveal();
  }
  function step(delta) {
    if (!state.matches.length) return;
    state.match = (state.match + delta + state.matches.length) % state.matches.length;
    reveal();
  }
  function reveal() {
    showFind();
    const index = state.matches[state.match];
    if (index === undefined) { highlight(); return; }
    if (state.items[index].role === 'tools' && !state.open.has(index)) { state.open.add(index); messages.refresh(index); }
    const row = messages.reveal(index);
    // 한 글이 화면보다 길면 글 안에서 처음 나온 자리로 옮긴다.
    const range = row && rangesIn(row, findInput.value)[0], box = range?.getBoundingClientRect(), frame = reader.getBoundingClientRect();
    if (box && (box.top < frame.top || box.bottom > frame.bottom)) reader.scrollTop += box.top - frame.top - reader.clientHeight / 3;
    highlight();
  }
  function rangesIn(root, query) {
    const needle = query.trim().toLowerCase(), out = [];
    if (!needle) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()) && out.length < 500;) {
      const text = node.data.toLowerCase();
      if (text.length !== node.data.length) continue;
      for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) { const range = new Range(); range.setStart(node, at); range.setEnd(node, at + needle.length); out.push(range); }
    }
    return out;
  }
  function highlight() {
    const all = [], current = [];
    if (findInput.value.trim()) for (const [index, row] of messages.nodes()) (index === state.matches[state.match] ? current : all).push(...rangesIn(row, findInput.value));
    CSS.highlights.set('transcript-find', new Highlight(...all));
    CSS.highlights.set('transcript-find-current', new Highlight(...current));
  }

  // 이미 열려 있는 대화면 새로 띄우지 않고 그 터미널로 간다(같은 대화를 두 곳에서 이어 쓰면 기록이 섞인다).
  async function resumeCurrent() {
    const item = state.current;
    if (!item?.cwd) return;
    const running = [...panes.values()].find(pane => !pane.exited && [pane.session?.id, pane.tab?.task?.sessionId, pane.tab?.task?.threadId, window.hermitSessions?.get?.(pane.id)?.sessionId].includes(item.id));
    if (running) { selectTab(running.tab, false); selectPane(running, true); toast('이미 열려 있는 대화라 그 터미널로 옮겼습니다.', { kind: 'info', timeout: 2500 }); return; }
    const chat = [...window.hermitAgentChat?.activeChats.values() ?? []].find(one => one.tab.workArea && one.getState().provider === item.provider && one.getState().sessionId === item.id);
    if (chat) { activateWorkAreaTab(chat.tab); toast('이미 열려 있는 대화라 그 채팅으로 옮겼습니다.', { kind: 'info', timeout: 2500 }); return; }
    resume.disabled = true;
    try { await openWorkspace(item.cwd, item.provider, { id: item.id }, localStorage.getItem('agent-exe-' + item.provider) || undefined, area()); }
    finally { resume.disabled = false; }
  }

  let finding = 0;
  findInput.oninput = () => { clearTimeout(finding); finding = setTimeout(runFind, 150); };
  findInput.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); clearTimeout(finding); if (state.matches.length) step(event.shiftKey ? 1 : -1); else runFind(); }
    else if (event.key === 'Escape' && findInput.value) { event.preventDefault(); event.stopPropagation(); findInput.value = ''; runFind(); reader.focus(); }
  };
  main.addEventListener('keydown', event => {
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyF' && state.current) { event.preventDefault(); event.stopPropagation(); findInput.focus(); findInput.select(); }
  }, true);

  header.hidden = true;
  return { main, state, openConversation, onShow: () => messages.draw(), dispose: () => { messages.dispose(); clearTimeout(finding); CSS.highlights.delete('transcript-find'); CSS.highlights.delete('transcript-find-current'); } };
}
