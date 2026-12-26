// C2 Peek(미리보기 카드): 왼쪽 패널 행에서 Space나 눈 아이콘으로 그 터미널의 지금 화면을 읽기 전용 카드로 본다.
// 마우스를 올렸을 때 저절로 열지 않는다(T-D4). 1초에 네 번 다시 읽는다.
// Enter = 그 터미널로 이동, Esc = 닫고 원래 포커스로. 질문·승인 대기면 [이동해서 답하기].
// 카드 안의 직접 허용·거절은 Claude 권한 요청에만 둔다(패널 머리와 같은 세대 확인).
// 화면 글은 textContent로만 넣는다(터미널 출력은 외부 문자열).
const refreshMs = 150;
let open = null; // { id, card, screen, head, actions, returnFocus, timer, lastText, lastKey }

function itemFor(id) {
  return typeof terminalItems === 'function' ? terminalItems().find(item => item.id === id) ?? null : null;
}

// 화면에 보이는 행(위로 올려 보고 있으면 그 자리). 꺾인 행은 이어 원래 줄로(카드 폭이 터미널과 다르다).
function screenText(pane) {
  const buffer = pane?.terminal?.buffer?.active;
  if (!buffer || typeof readTerminalRows !== 'function') return '';
  let start = buffer.viewportY;
  while (start > 0 && buffer.getLine(start)?.isWrapped) start--;
  return readTerminalRows(buffer, start, buffer.viewportY - start + pane.terminal.rows);
}

function stateText(item) {
  const glyphs = window.hermitGlyphs;
  const state = glyphs?.glyphState ? glyphs.glyphState(item) : item.state;
  const label = glyphs?.stateDisplayLabel ? glyphs.stateDisplayLabel(state) : (window.hermitTerminalModel?.stateLabels?.[item.state] ?? '');
  return { state, label };
}

function renderLayout(item) {
  const { panels, rects } = currentSplitSnapshot;
  const area = item.tab?.workArea;
  const index = panels.indexOf(area?.panel);
  const visible = area?.current === item.tab;
  const { layout, card } = open;
  const height = Math.min(120, Math.floor(card.clientHeight / 3), card.clientHeight - open.actions.offsetHeight - open.head.offsetHeight - 140);
  const width = card.clientWidth - 24;
  const names = panels.map((p,i) => i === index ? item.resolvedName || item.name : p.workArea.current?.name);
  const focus = panels.findIndex(p => p.dataset.focused === 'true');
  const key = JSON.stringify([rects, index, visible, focus, names, width, height]);
  if (key === open.layoutKey) return open.location;
  open.layoutKey = key;
  layout.hidden = true;
  layout.replaceChildren();
  open.location = '';
  if (index < 0 || rects.length < 2 || rects.some(r => !r.width || !r.height)) return '';
  open.location = window.hermitSidebarModel?.computeLocationGlyph(rects, index, { visible })?.tooltip
    || [item.location, visible ? '보이는 중' : '가려짐'].filter(Boolean).join(' · ');
  if (height < 72 || width <= 0) return open.location;
  const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top));
  const w = Math.max(...rects.map(r => r.left + r.width)) - left;
  const h = Math.max(...rects.map(r => r.top + r.height)) - top;
  const scale = Math.min(width / w, height / h);
  const x = v => Math.round((width - w * scale) / 2 + (v - left) * scale);
  const y = v => Math.round((height - h * scale) / 2 + (v - top) * scale);
  const cells = [];
  for (const [i,r] of rects.entries()) {
    const cw = x(r.left + r.width) - x(r.left), ch = y(r.top + r.height) - y(r.top);
    if (cw < 26 || ch < 20) return open.location;
    const cell = document.createElement('span');
    cell.className = 'peek-cell';
    cell.dataset.compact = String(cw < 56);
    cell.dataset.input = String(i === focus);
    if (i === index) cell.dataset.preview = visible ? 'visible' : 'hidden';
    Object.assign(cell.style, { left: x(r.left)+'px', top: y(r.top)+'px', width: cw+'px', height: ch+'px' });
    cell.textContent = String(i+1).padStart(2,'0') + (cw >= 56 && names[i] ? ' ' + names[i] : '');
    cells.push(cell);
  }
  layout.style.height = height+'px';
  layout.append(...cells);
  layout.hidden = false;
  return open.location;
}

function renderHead(item) {
  const head = open.head;
  const { state, label } = stateText(item);
  const location = renderLayout(item) || item.location;
  const liveRun = item.pane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(item.pane.runId) : null;
  const actionKey = [state, liveRun?.waitSeq ?? 0, liveRun?.waitKind ?? item.pane?.detectedWaitKind ?? ''].join('|');
  const key = [item.agent, state, item.name, item.project, location, actionKey].join('|');
  if (open.lastKey === key) return;
  open.lastKey = key;
  const glyphs = window.hermitGlyphs;
  const icon = document.createElement('span');
  icon.className = 'peek-state';
  icon.dataset.state = state;
  if (glyphs?.stateIconSvg && state !== 'idle') icon.append(glyphs.stateIconSvg(state, { size: 14 }));
  const tile = glyphs?.agentTile ? glyphs.agentTile(item.agent, { size: 14 }) : document.createElement('span');
  const name = document.createElement('strong');
  name.className = 'peek-name';
  name.textContent = item.resolvedName || item.name || window.hermitTerminalModel?.agentLabel?.(item.agent) || '터미널';
  const meta = document.createElement('small');
  meta.className = 'peek-meta';
  meta.textContent = [label, item.project, location].filter(Boolean).join(' · ');
  head.replaceChildren(icon, tile, name, meta);
  open.card.setAttribute('aria-label', '미리보기: ' + name.textContent + (label ? ' · ' + label : ''));
  if (open.actionKey !== actionKey) {
    open.actionKey = actionKey;
    renderActions(item);
  }
}

function renderActions(item) {
  const waiting = item.state === 'waiting';
  const go = button(waiting ? '이동해서 답하기' : '이동', () => goTo());
  go.className = waiting ? 'peek-go primary' : 'peek-go';
  go.title = '그 터미널로 이동 (Enter)';
  const extra = waiting && item.agent === 'claude' ? window.hermitApprovals?.decisionButtons?.(item, { onSettled: () => close() }) ?? [] : [];
  const closeButton = button('닫기', () => close());
  closeButton.className = 'peek-close';
  closeButton.title = '닫기 (Esc)';
  open.actions.replaceChildren(...extra, go, closeButton);
}

function tick() {
  if (!open || document.hidden) return; // 창이 숨은 동안에는 읽지 않는다. 보이면 다음 차례에 그린다
  const item = itemFor(open.id);
  if (!item?.pane || !panes.has(item.pane.id)) { close(false); return; }
  if (open.size !== innerWidth + '/' + innerHeight) {
    open.size = innerWidth + '/' + innerHeight;
    place(open.card, open.returnFocus);
  }
  const liveRun = item.pane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(item.pane.runId) : null;
  const currentWaitSeq = liveRun?.waitSeq ?? 0;
  if (open.shownWaitSeq === undefined) open.shownWaitSeq = currentWaitSeq;
  renderHead(item);
  const text = screenText(item.pane);
  const textChanged = text !== open.lastText;
  const requestChanged = currentWaitSeq !== open.shownWaitSeq;
  // Keep the selected text stable while the header follows the actual request.
  // Never let a user decide a new request against a stale preview (even if screen text did not change).
  const selection = window.getSelection();
  const hasSelection = Boolean(selection?.rangeCount && !selection.isCollapsed &&
    selection.getRangeAt(0).intersectsNode(open.screen));
  const held = hasSelection && (textChanged || requestChanged || open.deferred);
  if (held) {
    open.deferred = true;
    if (textChanged || requestChanged) open.deferredEvents = (open.deferredEvents || 0) + 1;
    for (const btn of open.actions.querySelectorAll('[data-decision]')) {
      btn.disabled = true;
      btn.title = requestChanged
        ? '새 승인 요청이 도착했습니다. 최신 출력을 먼저 확인하세요.'
        : '선택을 해제하고 최신 출력을 확인하세요.';
    }
    const meta = open.head.querySelector('.peek-meta');
    if (meta) {
      meta.dataset.held = 'true';
      let heldTag = meta.querySelector('.peek-held-tag');
      if (!heldTag) {
        heldTag = document.createElement('span');
        heldTag.className = 'peek-held-tag';
        meta.append(' · ', heldTag);
      }
      heldTag.textContent = `선택 중 갱신 보류${open.deferredEvents ? ` (+${open.deferredEvents})` : ''}`;
      if (!open.actions.querySelector('.peek-jump-latest')) {
        const jumpBtn = button('최신으로 이동', () => {
          window.getSelection()?.removeAllRanges?.();
          open.deferred = false;
          open.deferredEvents = 0;
          open.shownWaitSeq = currentWaitSeq;
          open.lastKey = open.actionKey = null;
          tick();
          open.screen.scrollTop = open.screen.scrollHeight;
        });
        jumpBtn.className = 'peek-jump-latest ghost';
        open.actions.prepend(jumpBtn);
      }
    }
    return;
  }
  if (open.deferred) {
    open.deferred = false;
    open.deferredEvents = 0;
    open.actions.querySelector('.peek-jump-latest')?.remove();
    open.lastKey = open.actionKey = null;
    renderHead(item);
  }
  open.shownWaitSeq = currentWaitSeq;
  if (textChanged) {
    const atBottom = open.screen.scrollTop + open.screen.clientHeight >= open.screen.scrollHeight - 4;
    open.lastText = text;
    open.screen.textContent = text || '(빈 화면)';
    if (atBottom) open.screen.scrollTop = open.screen.scrollHeight;
  }
}

function place(card, anchor) {
  const sidebar = document.getElementById('workspaces-panel');
  const side = sidebar && !sidebar.hidden ? sidebar.getBoundingClientRect() : null;
  const anchorRect = anchor?.getBoundingClientRect?.();
  const left = Math.round((side?.width ? side.right : anchorRect?.right ?? 0) + 8);
  const width = Math.max(280, Math.min(640, innerWidth - left - 16));
  const height = Math.max(200, Math.min(440, innerHeight - 96));
  const top = Math.max(48, Math.min((anchorRect?.top ?? 80) - 40, innerHeight - height - 40));
  Object.assign(card.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
}

function goTo() {
  if (!open) return;
  const item = itemFor(open.id);
  close(false);
  if (item && typeof goToTerminal === 'function') goToTerminal(item);
  if (document.body.dataset.overlay === 'left') window.closePanelOverlay?.();
}

// 원래 포커스로 돌아간다. 왼쪽 목록은 출력이 바뀌면 행을 새로 그리므로 끊긴 단추면 같은 터미널의 새 행을 찾는다.
function close(restore = true) {
  if (!open) return;
  const { id, card, timer, returnFocus } = open;
  clearInterval(timer);
  open = null;
  card.remove();
  document.removeEventListener('pointerdown', outside, true);
  if (!restore) return;
  const target = returnFocus?.isConnected ? returnFocus
    : document.querySelector('[data-terminal-row="' + CSS.escape(id) + '"] :is(.terminal-row-main, .sn-row-main)');
  target?.focus({ preventScroll: true });
}

function outside(event) {
  if (!open || open.card.contains(event.target) || event.target.closest?.('.terminal-row-peek')) return;
  close(false);
}

function openPeek(item, anchor) {
  if (!item?.pane) return null;
  if (open?.id === item.id) { close(); return null; }
  close(false);
  const card = document.createElement('section');
  card.className = 'peek-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'false');
  card.dataset.paneId = item.pane.id;
  const head = document.createElement('header');
  head.className = 'peek-head';
  const screen = document.createElement('pre');
  screen.className = 'peek-screen';
  screen.tabIndex = 0;
  screen.setAttribute('aria-label', '터미널 화면(읽기 전용)');
  const actions = document.createElement('footer');
  actions.className = 'peek-actions';
  const layout = document.createElement('div');
  layout.className = 'peek-layout';
  layout.setAttribute('aria-hidden', 'true');
  card.append(head, layout, screen, actions);
  card.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Enter' && !event.target.closest('button')) { event.preventDefault(); event.stopPropagation(); goTo(); }
    else if (event.key === ' ' && event.target === screen) { event.preventDefault(); close(); }
  });
  document.body.append(card);
  open = { id: item.id, card, layout, screen, head, actions, returnFocus: anchor ?? document.activeElement, timer: 0, lastText: null, lastKey: null };
  tick();
  open.screen.scrollTop = open.screen.scrollHeight;
  open.timer = setInterval(tick, refreshMs);
  document.addEventListener('pointerdown', outside, true);
  screen.focus({ preventScroll: true });
  return card;
}

window.hermitPeek = { open: openPeek, close: () => close(), isOpen: () => !!open, openId: () => open?.id ?? null };
