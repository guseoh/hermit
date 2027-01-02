// 대화 연결로 도는 채팅의 그리기(명세 6절 B-4): 접는 작업 줄, 고친 파일, 끼워 넣은 글, 승인·질문 카드.
// 무엇을 보일지는 core/talk-model.mjs가 정한다. 여기서는 그대로 그리고, 누른 것을 talk-link.mjs에 넘긴다.
//  - 같은 조각은 같은 노드를 쓴다. 답이 흘러오는 동안에도 펼친 줄과 고른 글자가 풀리지 않는다.
//  - 답할 카드는 대화 맨 끝 한 자리에 두고, 포커스를 빼앗지 않는다. 쓰던 답은 카드가 닫힐 때까지 지킨다.
import { conversationState } from '../core/conversation-events.mjs';
import { askCard, endActions, questionContent, turnOf, turnPieces } from '../core/talk-model.mjs';
import { durationText } from '../core/time-format.mjs';
import { keepOpen } from '../ui/keep-open.mjs';
import { liveTime } from '../ui/live-time.mjs';
import { el, icon } from '../ui/morph.mjs';
import { renderMarkdownInto } from './chat-turn-view.mjs';
import { commandNodes, dangerLines } from './danger-text.mjs';
import { isAgent } from './provider-ui.mjs';

const ROWS = 12;
const ICONS = { read: 'file-text', search: 'search', execute: 'terminal', edit: 'file-pen', think: 'sparkles' };
const STEER = { sending: '끼워 넣는 중', sent: '끼워 넣음', failed: '끼워 넣지 못함', unknown: '들어갔는지 모름' };
const SIGN = { add: '+', remove: '−', context: ' ', hunk: '' };
const same = (a, b) => a?.length === b.length && a.every((item, i) => item === b[i]);
const button = (label, className, onclick, ...more) => el('button', { class: className, onclick }, label, ...more);
const copy = text => api.copy(text).then(() => toast('복사했습니다.', { kind: 'info', timeout: 1600 }), report);

function markdown(text, className) {
  const node = el('div', { class: 'chat-md-host ' + className });
  renderMarkdownInto(node, text, null);
  return node;
}
function stat({ added, removed }) {
  return el('span', { class: 'talk-stat' }, added ? el('b', {}, '+' + added) : null, removed ? el('i', {}, '−' + removed) : null);
}
/** 변경 줄. 길면 앞만 보이고, 누르면 그 자리에서 다 편다. */
function diffBody(piece, whole, onWhole) {
  if (piece.unknown) return el('p', { class: 'talk-quiet' }, '변경 내용은 알려 오지 않았습니다.');
  if (!piece.rows.length) return null;
  const rows = whole ? piece.rows : piece.rows.slice(0, ROWS), left = piece.rows.length - rows.length;
  return el('div', { class: 'talk-diff-wrap' },
    el('pre', { class: 'talk-diff', tabindex: '0', 'aria-label': piece.name + ' 변경' }, rows.map(row => el('span', { data: { row: row.type } }, row.type === 'hunk' ? '⋯ ' + row.text : SIGN[row.type] + ' ' + row.text))),
    left ? button(`변경 전체 보기 (${left}줄 더)`, 'talk-more', onWhole) : null,
    whole && piece.truncated ? el('p', { class: 'talk-quiet' }, '너무 길어 여기까지만 보입니다.') : null);
}

export function createTalkView({ chat, timeline, reading, nearEnd }) {
  const tail = el('div', { class: 'talk-tail', role: 'region', 'aria-label': '답할 것' });
  const stuck = el('div', { class: 'talk-stuck', hidden: true, role: 'status' });
  timeline.append(tail);
  // 맨 끝을 보고 있었으면 입력칸이 커지거나 창이 좁아져도 끝(답할 단추)이 가려지지 않게 따라간다.
  let atEnd = true;
  timeline.addEventListener('scroll', () => { atEnd = nearEnd(); }, { passive: true });
  const fit = new ResizeObserver(() => {
    if (atEnd) timeline.scrollTop = timeline.scrollHeight;
    for (const card of cards.values()) card.resize?.();
  });
  fit.observe(timeline);
  fit.observe(tail);
  let ends = null; // 마지막 요청 밑의 다음에 할 일
  const cards = new Map(), queued = new Set(); // 열린 요청의 카드, '다음 차례로' 옮긴 끼워 넣기

  // ── 턴의 조각
  const PAINT = {
    text(entry, piece) {
      if (!entry.cache) entry.node.classList.add('chat-md-host');
      entry.cache = renderMarkdownInto(entry.node, piece.text, entry.cache);
    },
    steps(entry, piece) {
      const badges = [piece.failed && `실패 ${piece.failed}`, piece.denied && `거절 ${piece.denied}`, piece.stopped && `멈춤 ${piece.stopped}`].filter(Boolean);
      entry.details ??= lineOf(entry, () => paintSteps(entry));
      entry.details.dataset.state = piece.waiting ? 'waiting' : piece.live ? 'working' : piece.failed ? 'failed' : 'done';
      entry.head.replaceChildren(el('span', { class: 'talk-line-text', title: piece.label }, piece.label), ...badges.map(text => el('span', { class: 'talk-badge', data: { bad: text.startsWith('실패') } }, text)), piece.since ? liveTime(el('span', { class: 'talk-ms' }), piece.since) : piece.ms >= 1000 ? el('span', { class: 'talk-ms' }, durationText(piece.ms, { precise: true })) : '');
      if (entry.details.open) paintSteps(entry);
    },
    file(entry, piece) {
      if (!entry.details) { entry.details = lineOf(entry, () => {}); entry.details.open = true; }
      const done = piece.status === 'done';
      entry.details.dataset.state = done ? 'done' : piece.status === 'failed' ? 'failed' : piece.verb === '승인 기다림' ? 'waiting' : piece.status === 'running' ? 'working' : 'stopped';
      entry.head.replaceChildren(el('span', { class: 'talk-line-text', title: piece.path }, el('b', {}, piece.name), ' ' + piece.verb), stat(piece), piece.note ? el('span', { class: 'talk-badge' }, piece.note) : '');
      const paint = () => entry.body.replaceChildren(...[diffBody(piece, entry.whole, () => { entry.whole = true; paint(); entry.body.querySelector('pre')?.focus(); })].filter(Boolean));
      paint();
    },
    steer(entry, piece) {
      const again = piece.status === 'failed' && !queued.has(piece.id) ? button('다음 차례로', 'talk-link', () => { queued.add(piece.id); chat.input.addToQueue(piece.text); entry.refs = null; chat.view.scheduleTurnRender(entry.turn); }) : null;
      entry.node.replaceChildren(el('div', { class: 'chat-user-band talk-steer', data: { state: piece.status } }, el('div', { class: 'chat-user-content' }, el('div', { class: 'chat-user-text' }, piece.text)),
        el('span', { class: 'chat-user-meta' }, queued.has(piece.id) ? '다음 차례로 옮김' : STEER[piece.status] ?? '', again)));
    },
    asked(entry, piece) {
      entry.node.replaceChildren(...piece.lines.map(([name, said]) => el('p', { class: 'talk-asked' }, el('span', { class: 'talk-asked-name', title: name }, name), el('b', {}, said))), ...(piece.plan ? [markdown(piece.plan, 'talk-plan')] : []));
    },
    end(entry, piece) {
      entry.node.replaceChildren(el('p', { class: 'talk-end', data: { tone: piece.tone }, role: piece.tone === 'error' ? 'alert' : null }, piece.text));
      if (!piece.last) return;
      const { turn } = entry, known = !isAgent(chat.provider);
      const acts = endActions(turnOf(turn.talk.state, turn.talk.n).end, { text: Boolean(turn.userText || turn.attachments.length), models: !chat.input.composerBar.modelLocked(), compact: chat.provider === 'codex', login: known, error: Boolean(piece.text) });
      const run = { restore: () => chat.input.restoreDraft(turn.userText, turn.attachments), model: () => setTimeout(chat.input.composerBar.openModelPopover), /* 이 누름이 창 밖을 누른 것으로 읽히지 않게 */ compact: () => chat.input.restoreDraft('/compact'),
        handoff: () => openHandoff(chat.link.handoffSource(), { reason: 'quota' }), error: () => copy(piece.text), changes: () => { openReview('changes'); refreshGit(true); },
        login: () => openWorkspace(chat.workCwd || undefined, chat.provider, undefined, localStorage.getItem('agent-exe-' + chat.provider) || undefined, chat.tab.workArea) };
      if (acts.length) entry.node.append(ends = el('div', { class: 'talk-end-acts', role: 'group', 'aria-label': '다음에 할 일' }, acts.map((act, i) => button(act.label, i ? 'talk-link' : 'talk-act', () => Promise.resolve(run[act.id]()).catch(report)))));
    }
  };
  // 접었다 펴는 한 줄. 속은 펼 때 그린다.
  function lineOf(entry, onOpen) {
    entry.head = el('span', { class: 'talk-line-head' });
    entry.body = el('div', { class: 'talk-line-body' });
    const details = el('details', { class: 'talk-line' }, el('summary', {}, icon('chevron', 'talk-chevron'), entry.head), entry.body);
    details.addEventListener('toggle', () => { if (details.open) onOpen(); });
    entry.node.replaceChildren(details);
    return details;
  }
  function paintSteps(entry) {
    const open = entry.openSteps ??= new Set();
    entry.body.replaceChildren(...entry.piece.steps.map(step => {
      const head = [icon(ICONS[step.kind] ?? 'wrench'), el('span', { class: 'talk-step-verb' }, step.verb), el('span', { class: 'talk-step-target', title: step.full ?? '' }, step.target),
        step.status === 'failed' ? el('span', { class: 'talk-badge', data: { bad: true } }, Number.isInteger(step.exitCode) ? `실패 · 종료 코드 ${step.exitCode}` : '실패') : step.status === 'denied' ? el('span', { class: 'talk-badge' }, '거절함') : step.status === 'stopped' ? el('span', { class: 'talk-badge' }, '멈춤') : '',
        step.note && step.status !== 'denied' ? el('span', { class: 'talk-badge' }, step.note) : ''];
      if (!step.output.trim() && step.full === step.target) return el('div', { class: 'talk-step' }, head);
      const details = el('details', { class: 'talk-step' }, el('summary', {}, head));
      const fill = () => {
        if (details.childElementCount > 1) return;
        details.append(...[step.full && step.full !== step.target ? el('pre', { class: 'talk-out', tabindex: '0' }, step.full) : null,
          step.output.trim() ? el('pre', { class: 'talk-out', tabindex: '0' }, (step.cut ? '— 앞부분은 길어서 줄임 —\n' : '') + step.output) : null, button('복사', 'talk-link', () => copy(step.output || step.full))].filter(Boolean));
      };
      if (open.has(step.key)) fill();
      return keepOpen(details, open, step.key, fill);
    }));
  }

  /** 턴 하나를 그린다. 돌려주는 값: 아래 줄에 쓸 진행 문구와, 답 글이 있는지. */
  function draw(turn) {
    const { state, n } = turn.talk, pieces = turnPieces(state, n);
    if (!turn.talkHost) {
      turn.talkHost = el('div', { class: 'talk-body' });
      turn.mdHost.before(turn.talkHost);
      turn.toolsHost.remove();
      turn.mdHost.remove();
      turn.talkNodes = new Map();
    }
    const nodes = turn.talkNodes, seen = new Set(), end = pieces.at(-1)?.type === 'end' ? pieces.at(-1) : null;
    if (end) { end.last = state.turn?.n === n; end.refs = [...end.refs, end.last]; } // 다음에 할 일은 마지막 요청에만 둔다
    if (state.turn?.n === n && !end) ends?.remove();
    let at = turn.talkHost.firstChild;
    for (const piece of pieces) {
      let entry = nodes.get(piece.key);
      if (entry?.type !== piece.type) { entry?.node.remove(); entry = { type: piece.type, turn, node: el('div', { class: 'talk-piece', data: { piece: piece.type } }), refs: null, cache: null }; nodes.set(piece.key, entry); }
      seen.add(piece.key);
      if (entry.node === at) at = at.nextSibling; else turn.talkHost.insertBefore(entry.node, at);
      if (same(entry.refs, piece.refs)) continue;
      entry.piece = piece;
      entry.refs = piece.refs;
      PAINT[piece.type](entry, piece);
    }
    for (const [key, entry] of nodes) if (!seen.has(key)) { entry.node.remove(); nodes.delete(key); }
    const live = state.turn?.n === n && !state.turn.end, now = live ? conversationState(state) : null;
    return { waiting: ['approval', 'input'].includes(now?.state), progress: !live ? '' : now.state === 'approval' ? '승인을 기다리는 중' : now.state === 'input' ? '답을 기다리는 중' : chat.talk.stopping() || state.turn.cancelling ? '멈추는 중…' : '응답 생성 중…', answered: pieces.some(piece => piece.type === 'text') };
  }

  // ── 답할 카드
  async function reply(card, choice, after = 'next') {
    if (card.busy || cards.get(card.id) !== card || !chat.talk.state.asks.some(a => a.id === card.id && a.status === 'open')) return;
    card.dismiss?.();
    card.busy = true;
    for (const item of card.node.querySelectorAll('button,input,textarea')) item.disabled = true;
    const inside = card.node.contains(document.activeElement) || document.activeElement === document.body;
    try { await chat.talk.answer(card.id, choice); }
    catch (error) {
      // 갔는지 모르는 답은 다시 보내지 않는다. 지금 상태가 오면 카드가 그에 맞게 바뀐다.
      const sure = ['CHOICE', 'REQUIRED'].includes(error.code);
      toast(error.code === 'ANSWERED' ? '이미 답한 요청입니다.' : sure ? error.message : `답을 보내지 못했습니다. ${error.message}`, { kind: 'warn', timeout: 4000 });
      if (sure) { card.busy = false; for (const item of card.node.querySelectorAll('button,input,textarea')) item.disabled = false; }
      return;
    }
    if (after === 'input') chat.input.composerBar.focus();
    else if (inside && after !== 'stay') { if (!focusAsk()) chat.input.composerBar.focus(); }
  }
  const actButton = (label, className, onclick, key = '') => el('button', { class: className, onclick, 'aria-keyshortcuts': key || null }, label, key ? el('kbd', { 'aria-hidden': 'true' }, key) : null);

  function approvalNode(card, model) {
    const deny = model.buttons.find(item => item.role === 'deny'), press = item => reply(card, { optionId: item.id }, model.plan && item.role === 'deny' ? 'input' : 'next');
    const folder = (model.cwd || chat.workCwd || '').split(/[\\/]/).filter(Boolean).at(-1);
    const where = [folder && `${folder} 폴더`, model.shell && `${model.shell}에서`].filter(Boolean).join(' · ');
    const once = model.buttons.find(item => item.role === 'allow');
    const wider = model.buttons.filter(item => item.role === 'wide');
    const reject = model.buttons.filter(item => item.role === 'deny');
    const review = (options = once ? [once] : []) => {
      if (card.busy || card.dismiss || cards.get(card.id) !== card) return;
      const body = el('div', { class: 'talk-review-body', tabindex: '0' },
        el('p', {}, model.cwd || chat.workCwd || '폴더 미확인'),
        model.command ? el('pre', {}, commandNodes(model.command, model.marks)) : null,
        model.plan ? el('pre', {}, model.plan) : null,
        model.files.map(file => el('div', {}, el('strong', {}, file.path), diffBody(file, true, null))),
        model.others.map(name => el('p', {}, name)),
        model.reason ? el('p', {}, model.reason) : null,
        model.danger || model.problem ? el('p', { class: 'talk-ask-warn' }, icon('shield-alert'), dangerLines(model.dangers, [model.problem])) : null);
      const close = () => { dialog.close(); dialog.remove(); card.dismiss = null; };
      const dismiss = () => { close(); chat.input.composerBar.focus(); };
      const positives = model.complete ? options.map(item =>
        actButton(item.role === 'allow' && !model.plan ? '이번만 허락' : item.label, 'talk-act', () => press(item))) : [];
      const broader = model.complete && wider.length && options !== wider
        ? actButton('허용 범위…', 'talk-link', () => { close(); review(wider); }) : null;
      const dialog = el('dialog', { class: 'talk-review', 'aria-label': model.title },
        el('strong', {}, model.title), body,
        el('div', { class: 'talk-ask-acts' }, actButton('닫기', 'talk-link', dismiss),
          reject.map(item => actButton(item.label, 'talk-act', () => press(item))), positives, broader));
      dialog.oncancel = event => { event.preventDefault(); dismiss(); };
      dialog.onkeydown = event => {
        event.stopPropagation();
        if (event.repeat || event.isComposing || ['KeyY', 'KeyN'].includes(event.code)) event.preventDefault();
      };
      card.dismiss = close;
      card.node.append(dialog);
      dialog.showModal();
      body.focus();
    };
    const fits = () => {
      const outer = timeline.getBoundingClientRect(), box = node.getBoundingClientRect();
      const clipped = [...node.querySelectorAll('.talk-ask-cmd,.talk-diff-wrap,.talk-more')].some(part =>
        part.matches('.talk-more') || part.scrollHeight > part.clientHeight + 1 || part.scrollWidth > part.clientWidth + 1);
      return box.height > 0 && box.top >= outer.top - 1 && box.bottom <= outer.bottom + 1 && !clipped;
    };
    const allow = () => {
      if (!once || !model.complete || model.careful || !fits() || card.compact) return review();
      press(once);
    };
    const acts = reject.map(item => actButton(item.label, 'talk-act', () => press(item), item === deny ? 'N' : ''));
    if (once && model.complete) acts.push(actButton(model.careful ? '전체 내용 확인' : model.plan ? once.label : '이번만 허락', 'talk-act primary', allow, 'Y'));
    if (wider.length && model.complete) acts.push(actButton('허용 범위…', 'talk-link', () => review(wider)));
    const files = [...model.files.map(file => {
      const body = el('div'), paint = whole => body.replaceChildren(...[diffBody(file, whole, () => paint(true))].filter(Boolean));
      paint(false);
      return el('div', { class: 'talk-ask-file' }, el('p', { title: file.path }, el('b', {}, file.name), ` ${file.verb}`, stat(file)), body);
    }), ...model.others.map(file => el('p', { class: 'talk-ask-file', title: file }, file))];
    const node = el('section', { class: 'talk-ask', tabindex: '-1', role: 'group', 'aria-label': model.title, data: { ask: card.id, kind: model.plan ? 'plan' : 'approval', careful: model.careful } },
      el('header', {}, icon(model.command ? 'square-terminal' : model.plan ? 'list-checks' : 'file-pen'), el('strong', {}, model.title), el('span', { class: 'talk-ask-where', title: model.cwd }, where)),
      model.command ? el('pre', { class: 'talk-ask-cmd', tabindex: '0', 'aria-label': '명령' }, commandNodes(model.command, model.marks)) : null,
      model.plan ? markdown(model.plan, 'talk-plan') : null, ...files,
      model.reason ? el('p', { class: 'talk-ask-why' }, '이유: ' + model.reason) : null,
      model.danger || model.problem ? el('p', { class: 'talk-ask-warn' }, icon('shield-alert'), dangerLines(model.dangers, [model.problem])) : null,
      el('div', { class: 'talk-ask-acts' }, acts, deny && !model.plan ? actButton('거절하고 다르게 시키기…', 'talk-link', () => reply(card, { optionId: deny.id }, 'input')) : null),
      model.ends ? el('p', { class: 'talk-quiet' }, '거절하면 이 요청이 끝납니다.') : null);
    const compact = actButton('승인 요청 · 전체 내용 확인', 'talk-act talk-compact', () => review());
    compact.hidden = true;
    node.prepend(compact);
    card.review = () => review();
    card.resize = () => {
      if (!timeline.clientHeight) return; // 숨은 탭의 높이 0은 좁은 것이 아니다
      const small = timeline.clientHeight < 245;
      if (small === card.compact) return;
      card.compact = small;
      compact.hidden = !small;
      node.classList.toggle('is-compact', small);
    };
    card.keys = { KeyY: allow, KeyN: () => deny && press(deny) };
    return node;
  }

  // some: 꼭 답할 칸이 섞여 있다. 그때만 나머지에 (선택)을 붙인다.
  function fieldNode(field, draft, changed, some) {
    const id = 'talk-' + crypto.randomUUID(), set = (key, value) => { draft[key] = value; changed(); };
    const note = field.note ? el('input', { class: 'talk-input', type: field.note.secret ? 'password' : 'text', placeholder: '덧붙일 말', 'aria-label': `${field.label} — 덧붙일 말`, oninput: event => set(field.note.id, event.target.value) }) : null;
    const legend = field.label + (some && !field.required ? ' (선택)' : '');
    if (['choice', 'multi', 'flag'].includes(field.kind)) {
      const options = field.kind === 'flag' ? [{ value: true, label: '예' }, { value: false, label: '아니요' }] : field.options ?? [], multi = field.kind === 'multi';
      return el('fieldset', { class: 'talk-field' }, el('legend', {}, legend), field.hint ? el('p', { class: 'talk-quiet' }, field.hint) : null,
        options.map(option => el('label', { class: 'talk-option' }, el('input', { type: multi ? 'checkbox' : 'radio', name: id, onchange: event => set(field.id, multi ? (event.target.checked ? [...(draft[field.id] ?? []), option.value] : (draft[field.id] ?? []).filter(value => value !== option.value)) : option.value) }),
          el('span', {}, el('b', {}, option.other ? '다른 답' : option.label), option.other ? el('small', {}, '아래 칸에 적으세요') : option.hint ? el('small', {}, option.hint) : null))), note);
    }
    const input = field.secret || field.kind === 'number' ? el('input', { class: 'talk-input', id, type: field.secret ? 'password' : 'text', inputmode: field.kind === 'number' ? 'decimal' : null, autocomplete: 'off', oninput: event => set(field.id, event.target.value) })
      : el('textarea', { class: 'talk-input', id, rows: '2', oninput: event => set(field.id, event.target.value) });
    return el('div', { class: 'talk-field' }, el('label', { for: id }, legend), field.hint ? el('p', { class: 'talk-quiet' }, field.hint) : null, input, note);
  }
  function questionNode(card, model) {
    const draft = {}, all = card.ask.fields;
    const warn = el('p', { class: 'talk-ask-warn', hidden: true, role: 'alert', id: 'talk-error-' + crypto.randomUUID() });
    const required = model.fields.filter(field => field.required || field.note?.required);
    const optional = model.fields.filter(field => !required.includes(field));
    const boxes = new Map();
    let invalid = null;
    const clear = () => {
      invalid?.removeAttribute('aria-invalid');
      invalid?.removeAttribute('aria-describedby');
      invalid = null;
      warn.hidden = true;
    };
    const build = field => {
      const box = fieldNode(field, draft, () => { if (box.contains(invalid)) clear(); }, required.length > 0);
      boxes.set(field.id, box);
      if (field.note) boxes.set(field.note.id, box);
      return box;
    };
    const fields = el('div', { class: 'talk-fields' }, required.map(build),
      optional.length && required.length ? el('details', { class: 'talk-optional' },
        el('summary', {}, '선택 항목 ' + optional.length + '개'), optional.map(build)) : optional.map(build));
    const submit = () => {
      clear();
      const content = questionContent(all, draft), missing = all.find(field => field.required && !(field.id in content)), empty = !Object.keys(content).length, wrong = all.find(field => Number.isNaN(content[field.id]));
      if (!missing && !wrong && !empty) return reply(card, { action: 'accept', content });
      const error = missing || wrong || model.fields[0];
      const box = boxes.get(error?.id) ?? fields;
      const section = box.closest('details');
      if (section) section.open = true;
      box.append(warn);
      warn.hidden = false;
      warn.textContent = missing ? `'${missing.label}'에 답해야 보낼 수 있습니다.` : wrong ? `'${wrong.label}'에는 숫자를 적으세요.` : empty ? "답을 고르거나 적으세요. 답하지 않으려면 '건너뛰기'를 누르세요." : '';
      invalid = error?.noteFor ? box.querySelector('input.talk-input:last-of-type') : box.querySelector('input,textarea');
      invalid?.setAttribute('aria-invalid', 'true');
      invalid?.setAttribute('aria-describedby', warn.id);
      invalid?.focus();
    };
    const node = el('section', { class: 'talk-ask', tabindex: '-1', role: 'group', 'aria-label': model.title, data: { ask: card.id, kind: 'question' } },
      el('header', {}, icon('message-circle-question'), el('strong', {}, model.title), el('span', { class: 'talk-ask-where' }, model.blocking ? '' : '답을 기다리지 않고 일을 이어 갑니다')),
      model.message ? el('p', { class: 'talk-ask-why' }, model.message) : null,
      fields,
      el('div', { class: 'talk-ask-acts' }, actButton('답하기', 'talk-act primary', submit), actButton('건너뛰기', 'talk-act', () => reply(card, { action: 'decline' }))));
    node.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.classList.contains('talk-input')) { event.preventDefault(); submit(); } });
    return node;
  }
  function makeCard(state, ask) {
    const card = { id: ask.id, ask, node: null, keys: {}, busy: false, sig: '' }, model = askCard(state, ask);
    card.node = ask.kind === 'question' ? questionNode(card, model) : approvalNode(card, model);
    card.node.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); chat.input.composerBar.focus(); return; }
      const typing = event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement;
      if (event.repeat && event.key === 'Enter') { event.preventDefault(); return; }
      if (typing || event.isComposing || event.repeat || event.ctrlKey || event.altKey || event.metaKey || !Object.hasOwn(card.keys, event.code)) return;
      event.preventDefault();
      card.keys[event.code](); // 한글 자판에서도 같은 자리의 글쇠로 듣는다
    });
    return card;
  }
  /** 열린 요청의 카드를 지금 상태에 맞춘다. */
  function drawAsks() {
    const state = chat.talk.state, open = state.asks.filter(ask => ask.status === 'open'), follow = nearEnd();
    for (const [id, card] of cards) if (!open.some(ask => ask.id === id)) { const had = card.node.contains(document.activeElement); card.dismiss?.(); card.node.remove(); cards.delete(id); if (had && !card.busy) chat.input.composerBar.focus(); }
    let added = false;
    for (const ask of open) {
      const tool = state.items.find(item => item.type === 'tool' && item.id === ask.toolId), old = cards.get(ask.id);
      if (old && (ask.kind === 'question' || old.tool === tool || old.busy)) continue; // 쓰던 답을 지운 채 다시 그리지 않는다
      const card = Object.assign(makeCard(state, ask), { tool }), had = old?.node.contains(document.activeElement);
      cards.set(ask.id, card);
      if (old) { old.dismiss?.(); old.node.replaceWith(card.node); if (had) card.node.focus(); } else { tail.append(card.node); added = true; }
    }
    if (!chat.talk.canQueue()) stuck.hidden = true;
    if (added && follow) timeline.scrollTop = timeline.scrollHeight;
    reading.sync();
  }
  /** 목록에서 누른 답. 카드의 단추와 같은 길로 보내므로 둘을 거의 동시에 눌러도 한 번만 간다. 이미 답한 요청이면 false. */
  function press(id, role) {
    const card = cards.get(id), open = chat.talk.openAsk();
    if (!card || card.busy || open?.id !== id || !open[role]) return false;
    reply(card, { optionId: askCard(chat.talk.state, card.ask).buttons.find(item => item.role === role).id }, 'stay');
    return true;
  }
  /** 답할 카드로 간다. id가 없으면 가장 먼저 답할 것. 없으면 false. */
  function focusAsk(id = null) {
    const card = (id && cards.get(id)) || [...cards.values()].find(item => !item.busy);
    if (!card) return false;
    card.resize?.(); // 막 앞으로 온 탭은 크기를 아직 다시 재지 않았다
    if (card.review && (card.compact || card.node.offsetHeight > timeline.clientHeight)) {
      card.review();
      return true;
    }
    card.node.scrollIntoView({ block: 'nearest' });
    (id && card.ask.kind === 'question' && card.node.querySelector('input,textarea') || card.node).focus();
    return true;
  }
  function showStuck() {
    stuck.replaceChildren(el('span', {}, '멈추라고 했지만 CLI가 답하지 않습니다.'), button('연결 끊기', 'talk-act', () => { stuck.hidden = true; chat.talk.disconnect().catch(report); }));
    stuck.hidden = false;
    tail.append(stuck);
  }
  return { tail, draw, drawAsks, press, focusAsk, showStuck, close: () => { fit.disconnect(); for (const card of cards.values()) card.dismiss?.(); } };
}
