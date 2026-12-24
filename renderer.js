
const api = window.workbench;
const byId = id => document.getElementById(id);

const groups = new Map();
const tabs = new Map();
const panes = new Map();
let active = null;
let scratchCurrent = null;
let scratchChoosing = false;
let cachedHomeDir = '';
api.home().then(home => { cachedHomeDir = home; }).catch(() => {});
let fitFrame = 0;
const currentPane = () => active?.activePane;
let selectionFrame;
// T07: 현재 화면·입력 대상·마지막 터미널·고정 리뷰를 따로 계산한다(renderer/core/selection.mjs).
let selectionState = null;
function focusTarget() {
  const element = document.activeElement;
  const section = element?.closest?.('.terminal-pane');
  // 가려진 터미널에 남은 초점은 입력 대상이 아니다.
  if (section?.dataset.paneId) return section.getClientRects().length ? { kind: 'terminal', paneId: section.dataset.paneId } : null;
  if (element?.closest?.('.agent-chat-tab')) return { kind: 'chat' };
  if (element?.closest?.('.work-document, .note-host, [data-note-file]')) return { kind: 'editor' };
  if (element && element !== document.body && element.matches?.('textarea, input, [contenteditable=true], .cm-content')) return { kind: 'editor' };
  return null;
}
function syncSelectedTerminal() {
  cancelAnimationFrame(selectionFrame);
  const pane = currentPane();
  const rows = byId('terminal-rows');
  if (rows) markSelectedTerminal(rows, pane);
  const model = window.hermitSelectionModel;
  const viewTab = active ?? (typeof focusedPanel !== 'undefined' ? focusedPanel?.workArea?.current : null) ?? null;
  if (model) selectionState = model.computeSelection({ viewTab: viewTab && !viewTab.panes && viewTab.host?.classList.contains('agent-chat-tab') ? { ...viewTab, chat: true } : viewTab,
    pane, focus: focusTarget(), pinnedPaneId: window.hermitReviewPin?.pinnedId?.() ?? null, previous: selectionState });
  document.dispatchEvent(new CustomEvent('hermit-selection', {detail:{paneId:pane?.id, selection: selectionState}}));
  selectionFrame = requestAnimationFrame(() => {
    const pane = currentPane();
    const host = byId('terminal-rows');
    if (!host) return;
    markSelectedTerminal(host,pane)?.scrollIntoView({block:'nearest',inline:'nearest'});
  });
}

window.hermitSelection = { get: () => selectionState, sync: () => syncSelectedTerminal() };
// 초점만 옮겨 간 경우(편집기·채팅 입력창 클릭, 늦게 잡히는 편집기 초점): 입력 대상만 다시 계산한다.
document.addEventListener('focusin', () => {
  const model = window.hermitSelectionModel;
  if (!model || !selectionState) return;
  const input = model.computeSelection({ viewTab: { panes: selectionState.view?.kind === 'terminal' ? [] : null }, pane: null, focus: focusTarget() }).input;
  if (JSON.stringify(input) !== JSON.stringify(selectionState.input)) {
    selectionState = { ...selectionState, input };
    document.dispatchEvent(new CustomEvent('hermit-selection', { detail: { paneId: currentPane()?.id, selection: selectionState } }));
  }
});
function markSelectedTerminal(host, pane) {
  const row = pane && host.querySelector('[data-terminal-row="' + CSS.escape(pane.id) + '"]');
  for (const old of host.querySelectorAll('[data-current=true], [aria-current=true]')) {
    if (old !== row) { delete old.dataset.current; old.removeAttribute('aria-current'); }
  }
  if (row && (row.dataset.current !== 'true' || row.getAttribute('aria-current') !== 'true')) {
    row.dataset.current = 'true';
    row.setAttribute('aria-current', 'true');
  }
  return row;
}

// 터미널 설정 모듈(renderer/core/terminal-config.mjs)이 없을 때 쓰는 기본 색: CSS 토큰(--terminal, --text, --terminal-selection).
function terminalThemeFromCss() {
  const palette = getComputedStyle(document.documentElement);
  const foreground = palette.getPropertyValue('--text').trim();
  return {
    background: palette.getPropertyValue('--terminal').trim(),
    foreground,
    cursor: foreground,
    selectionBackground: palette.getPropertyValue('--terminal-selection').trim()
  };
}

// ── 토스트 알림 ─────────────────────────────────────────────────────────
// 예전 하단 상태 줄(#status) 대신 오른쪽 아래에 잠깐 띄운다. 오류는 더 오래 남고, 마우스를 올리면 사라지지 않는다.
const toastHost = document.createElement('div');
toastHost.id = 'toasts';
toastHost.setAttribute('role', 'status');
toastHost.setAttribute('aria-live', 'polite');
document.body.append(toastHost);
const toastLimit = 2;
const recentNotices = [];
// T05: 알림 대상(작업·터미널)으로 이동. 작업이 있으면 그 작업 세션, 없으면 그 터미널 탭을 열고 입력 초점을 준다.
function openNoticeTarget(target) {
  const task = target?.taskId && typeof tasks !== 'undefined' ? tasks.find(item => item.id === target.taskId) : null;
  if (task) return chooseTask(task);
  const pane = target?.paneId ? panes.get(target.paneId) : null;
  if (pane && !pane.exited) { selectTab(pane.tab, true); return; }
  if (pane) { selectTab(pane.tab, true); status('그 터미널은 이미 끝났습니다.'); return; }
  status('알림의 대상이 닫혔습니다.');
}
function noticeRow(item) {
  const row = document.createElement('p');
  row.className = 'notice-row';
  row.dataset.noticeId = item.id;
  row.dataset.state = item.resolved ? 'resolved' : item.read ? 'read' : 'unread';
  const text = document.createElement('span');
  text.className = 'notice-row-text';
  text.textContent = (item.resolved ? '해결됨 · ' : item.read ? '' : '새 알림 · ') + item.text + (item.count > 1 ? ' ×' + item.count : '');
  row.append(text);
  const run = fn => () => { toolsDialog.close(); item.read = true; return Promise.resolve().then(fn).catch(report); };
  // 대상이 있으면 '이동'은 늘 있다(주 동작이 이미 이동·작업 열기면 따로 두지 않는다).
  const opens = action => action && (action.id === 'open' || ['이동', '작업 열기'].includes(action.label));
  if (item.target && !opens(item.action) && !(item.actions ?? []).some(opens)) row.append(button('이동', run(() => openNoticeTarget(item.target))));
  if (item.action) row.append(button(item.action.label, run(item.action.run)));
  for (const extra of item.actions ?? []) if (extra.run !== item.action?.run) row.append(button(extra.label, run(extra.run)));
  if (!item.resolved) row.append(button('해결', () => { item.resolved = true; row.remove(); }));
  return row;
}
window.showRecentNotices = () => {
  const body = toolDialog('최근 알림');
  if (!recentNotices.length) body.textContent = '최근 알림이 없습니다.';
  for (const item of recentNotices) {
    body.append(noticeRow(item));
    item.read = true;
  }
};
// 사건 ID(또는 그 대상)로 알림을 찾아 대상에게 간다: Windows 알림을 눌렀을 때와 이력에서 '이동'을 눌렀을 때 같은 길이다.
window.hermitNotices = {
  list: () => recentNotices.slice(),
  find: id => recentNotices.find(item => item.id === id || item.key === id) ?? null,
  open(id, fallbackTarget = null) {
    const item = this.find(id);
    if (item) item.read = true;
    const target = item?.target ?? fallbackTarget;
    if (target) return openNoticeTarget(target);
    if (item?.action) return Promise.resolve().then(item.action.run).catch(report);
  },
  openTarget: openNoticeTarget
};

// T05 알림 하나를 정책에 따라 보낸다: Windows 알림(창을 보지 않을 때)과 토스트·이력은 같은 사건 ID를 쓴다.
// looking: 사용자가 지금 그 대상을 보고 있는가. 반환: { native, toast } 실제로 보인 경로.
async function notifyEvent({ title, body = '', kind = 'info', target = null, eventKey, action, actions, looking = false, enabled = true, group }) {
  const rules = window.hermitNoticeRules;
  const id = rules?.noticeKey({ eventKey, text: title, target }) ?? eventKey ?? null;
  const policy = rules?.noticePolicy({ enabled, focused: document.hasFocus(), hidden: document.hidden, looking, kind }) ?? { native: enabled, toast: true };
  const summary = String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  let native = false;
  if (policy.native) {
    native = await api.notify({ title: String(title).slice(0, 200), body: summary, eventKey: id ?? undefined,
      ...(target?.taskId ? { taskId: target.taskId } : {}), ...(target?.paneId ? { paneId: target.paneId } : {}) }).catch(() => false);
  }
  // Windows 알림이 실제로 떴으면 토스트는 이력에만. 메인이 '창이 포커스됨'으로 거절했으면 토스트로 보인다.
  const showToast = policy.toast || (policy.native && !native);
  toast(summary ? title + ' · ' + summary : title, { kind, eventKey: id ?? undefined, target, action, actions, historyOnly: !showToast, group });
  return { native, toast: showToast };
}
window.notifyEvent = notifyEvent;

// group(3차 분석 C3): { key, item, summary(items), open } — 같은 key의 알림이 떠 있으면 새 상자를 띄우지 않고 그 상자에 묶는다.
// 이력(recentNotices)에는 하나씩 남고, 화면에는 'N개 터미널 · 시작 실패 · 이름, 이름' 한 장만 보인다.
function toast(message, { kind = 'info', timeout, action, actions, eventKey, target, historyOnly = false, group } = {}) {
  const text = String(message ?? '').trim();
  if (!text) return null;
  // 사건 ID: 준 eventKey, 없으면 대상+문구(대상이 다르면 같은 문구라도 다른 사건), 둘 다 없으면 예전처럼 동작·문구.
  const derived = window.hermitNoticeRules?.noticeKey({ eventKey, text, target }) ?? null;
  const key = derived ?? (action ? action.run : text);
  if (!action && target) action = { label: '이동', run: () => openNoticeTarget(target) };
  const prior = derived && recentNotices.find(n => n.key === key && n.text === text && !n.resolved);
  const same = [...toastHost.children].find(n => !n.dataset.leaving && !n.notice.resolved && n.notice.key === key && n.dataset.text === text && n.dataset.kind === kind);
  if (same) {
    same.notice.count++;
    same.notice.read = false;
    same.notice.at = Date.now();
    if (action) same.notice.action = action;
    if (actions) same.notice.actions = actions;
    same.querySelector('.toast-text').textContent = text + ' ×' + same.notice.count;
    same.restartTimer();
    return same;
  }
  const node = document.createElement('div');
  node.className = 'toast';
  node.notice = prior || {id: typeof key === 'string' ? key : crypto.randomUUID(), text, key, action, count: 0, kind, target: target ?? null};
  if (action) node.notice.action = action;
  if (actions) node.notice.actions = actions;
  node.notice.read = false;
  node.notice.at = Date.now();
  node.notice.count++;
  if (prior) recentNotices.splice(recentNotices.indexOf(prior),1);
  recentNotices.unshift(node.notice);
  recentNotices.length = Math.min(50, recentNotices.length);
  if (historyOnly) return null;
  const grouped = group?.key ? [...toastHost.children].find(n => !n.dataset.leaving && n.dataset.group === group.key) : null;
  if (grouped) {
    grouped.groupItems.push(group.item ?? text);
    const label = grouped.querySelector('.toast-text');
    label.textContent = group.summary ? group.summary(grouped.groupItems) : grouped.groupItems.length + '개 알림 · ' + grouped.groupItems.join(', ');
    label.title = grouped.groupItems.join('\n');
    if (group.open) {
      grouped.notice.action = { label: '모아 보기', run: group.open };
      const primary = grouped.querySelector('.toast-action:not(.toast-action-secondary)');
      if (primary) primary.textContent = '모아 보기';
    }
    grouped.restartTimer();
    return grouped;
  }
  if (group?.key) { node.dataset.group = group.key; node.groupItems = [group.item ?? text]; }
  node.dataset.kind = kind;
  node.dataset.text = text;
  node.dataset.noticeId = node.notice.id;
  const body = document.createElement('span');
  body.className = 'toast-text';
  body.textContent = text + (node.notice.count > 1 ? ' ×'+node.notice.count : '');
  body.title = text; // 좁은 화면에서 줄 수를 넘기면 잘리므로 전체 문구는 툴팁으로
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.ariaLabel = '알림 닫기';
  close.title = '닫기';
  close.textContent = '×';
  if (typeof setPanelIcon === 'function') setPanelIcon(close, 'close');
  const dismiss = () => {
    clearTimeout(node.timer);
    node.dataset.leaving = 'true';
    setTimeout(() => node.remove(), 160);
  };
  close.onclick = dismiss;
  const duration = timeout ?? (kind === 'error' ? 9000 : action ? 10000 : 4000);
  node.restartTimer = () => {
    clearTimeout(node.timer);
    if (!node.contains(document.activeElement)) node.timer = setTimeout(dismiss, duration);
  };
  node.onfocusin = () => clearTimeout(node.timer);
  node.onfocusout = node.restartTimer;
  node.onmouseenter = () => clearTimeout(node.timer);
  node.onmouseleave = node.restartTimer;
  node.append(body);
  if (action) {
    const act = document.createElement('button');
    act.type = 'button';
    act.className = 'toast-action';
    act.textContent = action.label;
    if (action.title) act.title = action.title;
    act.onclick = () => { dismiss(); node.notice.read = true; Promise.resolve().then(node.notice.action.run).catch(report); };
    node.append(act);
  }
  // 복구 동작이 둘 이상이면 토스트에는 하나 더(첫 번째 추가 동작)만, 나머지는 최근 알림에서 고른다.
  const second = (actions ?? []).find(item => item.run !== action?.run && item.label !== action?.label);
  if (second) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'toast-action toast-action-secondary';
    more.textContent = second.label;
    more.onclick = () => { dismiss(); node.notice.read = true; Promise.resolve().then(second.run).catch(report); };
    node.append(more);
  }
  node.append(close);
  toastHost.append(node);
  while (toastHost.children.length > toastLimit) toastHost.firstElementChild.remove();
  node.restartTimer();
  return node;
}

function status(message, kind = 'info') {
  byId('status').textContent = message ?? '';
  toast(message, { kind });
}

function report(error) {
  const message = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  byId('status').textContent = message ?? '';
  window.hermitErrorLog?.report(error);
  // T05: 앱 오류는 같은 문구끼리 한 사건으로 모으고, 잘린 문구·스택은 '상세 보기'에서 본다.
  toast(message, { kind: 'error', eventKey: 'error:' + message.slice(0, 200),
    action: { label: '상세 보기', run: () => showErrorDetail(message, error?.stack) } });
}
function showErrorDetail(message, stack) {
  const body = toolDialog('오류 상세');
  const pre = document.createElement('pre');
  pre.className = 'error-detail';
  pre.textContent = message + (stack && !String(stack).includes(message) ? '\n\n' + stack : stack ? '\n\n' + String(stack).split('\n').slice(1).join('\n') : '');
  body.append(pre, button('복사', () => api.copy(pre.textContent).then(() => toast('오류 내용을 복사했습니다.'))));
}

function button(label, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.onclick = () => Promise.resolve().then(action).catch(report);
  return element;
}


function trackPointer(event, move, finish) {
  const pointerId = event.pointerId;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const stop = next => {
    controller.abort();
    finish(next);
  };

  window.addEventListener('pointermove', next => {
    if (next.pointerId !== pointerId) return;
    if (!(next.buttons & 1)) stop(null);
    else move(next);
  }, options);
  window.addEventListener('pointerup', next => {
    if (next.pointerId === pointerId) stop(next);
  }, options);
  window.addEventListener('pointercancel', next => {
    if (next.pointerId === pointerId) stop(null);
  }, options);
  window.addEventListener('blur', () => stop(null), { signal: controller.signal });
}

// 스크래치(플로팅) 터미널 머리줄의 셸 칩. 누르면 그 셸로, 가운데 클릭·×로 닫고, 두 번 누르면 이름을 바꾼다.
function renderSidebar() {
  const strip = byId('scratch-tabs');
  const floating = byId('floating-terminal');
  if (floating) floating.dataset.focused = String(Boolean(active && !active.workArea));
  if (scratchCurrent && (!tabs.has(scratchCurrent.id) || scratchCurrent.workArea)) {
    scratchCurrent = dockTabs().at(-1) ?? null;
    if (scratchCurrent && !scratchChoosing) scratchCurrent.host.hidden = false;
  }
  const nodes = dockTabs().map(tab => {
    const chip = document.createElement('div');
    chip.className = 'scratch-tab';
    chip.dataset.terminalTabId = tab.id;
    const isCurrent = !scratchChoosing && tab === scratchCurrent;
    chip.dataset.active = String(isCurrent);
    const select = button('', () => { scratchChoosing = false; setDrawer(true); selectTab(tab); });
    select.setAttribute('role', 'tab');
    select.setAttribute('aria-selected', String(isCurrent));
    const label = document.createElement('span');
    label.className = 'scratch-tab-label';
    label.textContent = tab.name;
    const icon = typeof tabIcon === 'function' ? tabIcon(tab) : document.createElement('span');
    const state = typeof stateGlyph === 'function' && typeof tabState === 'function' ? stateGlyph(tabState(tab)) : null;
    select.append(icon, label, ...(state ? [state] : []));
    const where = tab.activePane?.promptDirectory || tab.activePane?.cwd || '';
    const kind = tab.activePane ? paneTitle(tab.activePane.launcher) : '';
    select.title = [kind, where].filter(Boolean).join(' · ') + ' · 두 번 눌러 이름 변경';
    select.ondblclick = () => editInline(label, name => renameTab(tab, name));
    select.addEventListener('auxclick', event => { if (event.button === 1) closeTab(tab); });
    const close = button('', () => closeTab(tab));
    close.className = 'icon-button';
    close.title = close.ariaLabel = tab.name + ' 닫기';
    setPanelIcon(close, 'close');
    chip.append(select, close);
    return chip;
  });
  if (scratchChoosing && dockTabs().length > 0) {
    const chip = document.createElement('div');
    chip.className = 'scratch-tab';
    chip.dataset.active = 'true';
    chip.dataset.placeholder = 'true';
    const select = button('', () => byId('empty-terminal').querySelector('button')?.focus());
    select.setAttribute('role', 'tab');
    select.setAttribute('aria-selected', 'true');
    const icon = document.createElement('span');
    icon.className = 'work-tab-icon';
    if (typeof setPanelIcon === 'function') setPanelIcon(icon, 'plus');
    const label = document.createElement('span');
    label.className = 'scratch-tab-label';
    label.textContent = '새 탭';
    select.append(icon, label);
    const close = button('', () => closeScratchChooser(true));
    close.className = 'icon-button';
    close.title = close.ariaLabel = '새 탭 취소';
    if (typeof setPanelIcon === 'function') setPanelIcon(close, 'close');
    chip.append(select, close);
    nodes.push(chip);
  }
  window.scratchNotes?.render(nodes);
  strip.replaceChildren(...nodes);
  const selected = strip.querySelector('[aria-selected=true]');
  if (selected && strip.scrollWidth>strip.clientWidth) selected.scrollIntoView({block:'nearest',inline:'nearest'});
}

function renderScratchChooser() {
  const title = byId('terminal-start-title');
  if (title) title.textContent = dockTabs().length ? '새 탭' : '스크래치 터미널 · 작업과 무관한 셸';
  const shellsHost = byId('scratch-shell-choices');
  const agentsHost = byId('scratch-agent-choices');
  if (!shellsHost || !agentsHost) return;
  const profiles = window.hermitProfiles?.list() ?? [];
  const defaultId = window.hermitProfiles?.defaultId ?? 'powershell';
  const shells = profiles.filter(p => !p.agent && p.available !== false);
  shells.sort((a, b) => (b.id === defaultId) - (a.id === defaultId));
  if (!shells.length) {
    const fallback = button('', () => { scratchChoosing = false; return newDockTerminal(); });
    fallback.id = 'open-workspace-shell';
    const icon = document.createElement('span');
    if (typeof setPanelIcon === 'function') setPanelIcon(icon, 'terminal');
    const name = document.createElement('span');
    name.textContent = 'PowerShell';
    const kbd = document.createElement('kbd');
    kbd.textContent = 'Ctrl+Shift+`';
    fallback.append(icon, name, kbd);
    shellsHost.replaceChildren(fallback);
  } else {
    shellsHost.replaceChildren(...shells.map((profile, index) => {
      const item = button('', async () => {
        scratchChoosing = false;
        setDrawer(true);
        return openProfileTerminal(profile.cwd || await api.home(), profile.id, null);
      });
      if (index === 0) item.id = 'open-workspace-shell';
      item.dataset.scratchProfile = profile.id;
      const icon = document.createElement('span');
      if (typeof setPanelIcon === 'function') setPanelIcon(icon, profile.icon || 'terminal');
      const name = document.createElement('span');
      name.textContent = window.hermitTextUtils ? window.hermitTextUtils.shortProfileName(profile) : profile.name;
      item.append(icon, name);
      if (index === 0) {
        const kbd = document.createElement('kbd');
        kbd.textContent = 'Ctrl+Shift+`';
        item.append(kbd);
      }
      return item;
    }));
  }
  const agentDefs = [
    ['claude', 'Claude'],
    ['codex', 'Codex'],
    ['agy', 'Antigravity']
  ];
  agentsHost.replaceChildren(...agentDefs.map(([provider, label]) => {
    const item = button('', async () => {
      scratchChoosing = false;
      setDrawer(true);
      const cwd = await api.home();
      return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, null);
    });
    item.dataset.scratchAgent = provider;
    const mark = window.hermitGlyphs?.agentTile ? window.hermitGlyphs.agentTile(provider, { size: 18 }) : (typeof agentMark === 'function' ? agentMark(provider) : document.createElement('span'));
    const text = document.createElement('span');
    text.textContent = label;
    item.append(mark, text);
    return item;
  }));
}

function openScratchChooser() {
  window.scratchNotes?.hide();
  setDrawer(true);
  scratchChoosing = true;
  if (scratchCurrent && !scratchCurrent.workArea) scratchCurrent.host.hidden = true;
  renderScratchChooser();
  byId('empty-terminal').hidden = false;
  renderSidebar();
  byId('empty-terminal').querySelector('button')?.focus();
}

function closeScratchChooser(focusPrevious = true) {
  if (!scratchChoosing) return;
  scratchChoosing = false;
  if (scratchCurrent && tabs.has(scratchCurrent.id) && !scratchCurrent.workArea) {
    scratchCurrent.host.hidden = false;
    byId('empty-terminal').hidden = true;
    if (focusPrevious) selectTab(scratchCurrent, true);
    else renderSidebar();
  } else {
    byId('empty-terminal').hidden = dockTabs().length > 0;
    renderSidebar();
  }
}

byId('empty-terminal').addEventListener('keydown', event => {
  if (event.key === 'Escape' && scratchChoosing && dockTabs().length) {
    event.preventDefault();
    event.stopPropagation();
    closeScratchChooser(true);
    return;
  }
  const items = [...byId('empty-terminal').querySelectorAll('button:not([hidden]):not(:disabled)')];
  const index = items.indexOf(document.activeElement);
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || !items.length) return;
  event.preventDefault();
  items[(next + items.length) % items.length].focus();
});
document.addEventListener('hermit-profiles-change', () => renderScratchChooser());

const resultPinsKey = 'workbench.result-pins';
let resultPins = [];
try {
  const saved = JSON.parse(localStorage.getItem(resultPinsKey) ?? '[]');
  if (Array.isArray(saved)) resultPins = saved.filter(record => record?.id && record.cwd && typeof record.text === 'string');
} catch {}

function availableResults() {
  const activeRecords = [...panes.values()].flatMap(pane => pane.records ?? []).filter(record => !record.hidden);
  const ids = new Set(activeRecords.map(record => record.id));
  return [...resultPins.filter(pin => !ids.has(pin.id)), ...activeRecords].sort((a,b) => a.at - b.at);
}

function filteredResults() {
  const fleet = Boolean(window.hermitReviewPin?.isFleetMode?.());
  const scope = fleet ? 'all' : byId('results-scope').value;
  const query = byId('results-search').value.trim().toLowerCase();
  const targetPane = window.hermitReviewPin?.getPane?.() ?? (window.hermitReviewPin?.hasClosedPin() ? null : currentPane());
  if (window.hermitReviewPin?.hasClosedPin()) return [];
  const records = scope === 'session' ? (targetPane?.records ?? []).filter(record => !record.hidden) : availableResults();
  return records.filter(record => (scope !== 'pinned' || resultPins.some(pin => pin.id === record.id)) &&
    (scope !== 'failed' || record.ok === false) &&
    (!query || record.text.toLowerCase().includes(query) || record.label.toLowerCase().includes(query)));
}

function toggleResultPin(pane, record) {
  const previous = resultPins;
  const pinned = previous.some(pin => pin.id === record.id);
  if (!pinned && (previous.length >= 30 || record.text.length > 32000)) {
    byId('results-feedback').textContent = '최대 30개, 항목당 32,000자까지 고정할 수 있습니다.';
    return;
  }
  const next = pinned ? previous.filter(pin => pin.id !== record.id) :
    [...previous, { id: record.id, label: record.label, text: record.text, output: record.output, ok: record.ok,
      sourceCwd: record.sourceCwd, duration: record.duration, at: record.at, selected: false, cwd: terminalFolderKey(pane.cwd) }];
  localStorage.setItem(resultPinsKey, JSON.stringify(next.map(pin => ({ ...pin, selected: false }))));
  resultPins = next;
  renderResults();
}

const liveRunOf = pane => (pane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) ?? null : null);

let exportUpdateFrame = 0;
function scheduleUpdateExportButtons() {
  if (exportUpdateFrame) return;
  exportUpdateFrame = requestAnimationFrame(() => {
    exportUpdateFrame = 0;
    updateExportButtons();
  });
}

function updateExportButtons() {
  const records = filteredResults();
  const count = records.filter(record => record.selected).length;
  const disabled = !count;
  byId('copy').disabled = disabled;
  byId('save').disabled = disabled;
  byId('attach-terminal-results').disabled = disabled;
  window.ptyBridge?.refreshTargetLabels?.();
  const all = byId('select-all');
  all.disabled = !records.length;
  byId('selected-count').textContent = count + '개 선택';
  const clearBtn = byId('clear-selected-results');
  if (clearBtn) clearBtn.hidden = !count;
  const compareBtn = byId('compare-results');
  if (compareBtn) compareBtn.hidden = count !== 2;
  const activeReviewPane = window.hermitReviewPin?.getPane?.() ?? currentPane();
  const clearAllBtn = byId('clear-results');
  if (clearAllBtn) clearAllBtn.hidden = window.hermitUi?.isNext() || !(activeReviewPane?.records?.length);
  // 선택 막대는 고른 것이 있을 때만 나타난다(설계 §3.6). 전체 선택은 막대 안과 Ctrl+A.
  byId('results-actions').hidden = !count || byId('results-panel').dataset.collapsed === 'true';
  all.hidden = records.every(record => record.selected);
  // 숫자는 작업 결과만 센다. 셸 명령의 성공은 작업의 성공이 아니다(U15).
  const counts = window.hermitResultModel?.resultCounts({ run: liveRunOf(activeReviewPane), verification: activeReviewPane?.tab?.task?.verification, records: activeReviewPane?.records ?? [] });
  const badge = counts?.results ? String(counts.results) : '';
  if (byId('review-results-count').textContent !== badge) byId('review-results-count').textContent = badge;
  window.hermitDockRail?.sync?.();
}

function setRowSelected(row, selected) {
  const record = row.resultRecord;
  if (!record || record.selected === selected) return;
  record.selected = selected;
  row.dataset.selected = String(selected);
  const box = row.querySelector('input[type=checkbox]');
  if (box) box.checked = selected;
  refreshRecordChip(record);
}

// 결과 복사 글. 출력은 ANSI 제어열·끝 공백을 지운다.
const ansiPattern = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
function resultCopyText(record, kind) {
  const command = record.command ?? record.label ?? '';
  const output = String(record.output ?? '').replace(ansiPattern, '').replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
  if (kind === 'command') return command;
  if (kind === 'output') return output;
  const code = Number.isFinite(record.exitCode) ? record.exitCode : record.ok ? 0 : null;
  const status = record.ok === false ? '실패' + (code === null ? '' : ' (종료 코드 ' + code + ')') : record.ok ? '성공' : '결과 모름';
  const when = record.at ? new Date(record.at).toLocaleString('ko-KR', { hour12: false }) : '';
  const meta = [status, when, record.duration >= 1000 ? formatDuration(record.duration) : '', record.sourceCwd ?? ''].filter(Boolean).join(' · ');
  return '```powershell\n' + command + '\n```\n' + meta + (output ? '\n\n```text\n' + output + '\n```' : '\n\n(출력 없음)');
}
function resultCopyItems(record) {
  const copyAs = (kind, done) => async () => {
    try { await api.copy(resultCopyText(record, kind)); byId('results-feedback').textContent = done; toast(done, { kind: 'info', timeout: 2000 }); }
    catch (error) { report(error); }
  };
  return [
    ['명령 복사', copyAs('command', '명령을 복사했습니다.')],
    ['출력 복사', copyAs('output', '출력을 복사했습니다.'), !String(record.output ?? '').trim()],
    ['전체 복사 (명령·상태·출력)', copyAs('all', '명령·상태·출력을 복사했습니다.')]
  ];
}

function resultRow(pane, record) {
  if (window.hermitResultCard?.create) {
    return window.hermitResultCard.create(pane, record, {
      resultPins,
      toggleResultPin,
      resultCopyText,
      resultCopyItems,
      refreshRecordChip,
      updateExportButtons,
      formatDuration,
      showSource,
      deleteRecord: () => {
        const owner = [...panes.values()].find(p => p.records?.includes(record));
        if (owner?.records) {
          const idx = owner.records.indexOf(record);
          if (idx >= 0) {
            disposeRecord(record);
            owner.records.splice(idx, 1);
          }
        }
        resultPins = resultPins.filter(pin => pin.id !== record.id);
        localStorage.setItem(resultPinsKey, JSON.stringify(resultPins.map(pin => ({ ...pin, selected: false }))));
        renderResults();
        window.hermitTopBar?.schedule?.();
      }
    });
  }
  const row = document.createElement('div');
  row.className = 'result-row';
  row.resultRecord = record;
  return row;
}

// §3: 결과 목록 드래그 칠하기 선택, Shift+클릭 범위, Ctrl+A / Esc / Space / Shift+↑↓.
let resultAnchorIndex = -1;
let suppressResultClick = false;
const commandsList = byId('commands');

// 새 화면은 '선택'을 누른 뒤에만 고른다(U16). 이전 화면은 늘 고를 수 있다.
let resultSelectMode = false;
const resultsSelecting = () => resultSelectMode || !window.hermitUi?.isNext();
function setResultSelecting(on) {
  resultSelectMode = on;
  commandsList.dataset.selecting = String(resultsSelecting());
  if (!on) clearSelectedResults();
  renderResults();
}
function toggleResultRow(row, open = row.dataset.open !== 'true') {
  row.resultRecord.open = open;
  row.dataset.open = String(open);
  row.querySelector('.result-open')?.setAttribute('aria-expanded', String(open));
}
commandsList.addEventListener('click', event => {
  if (resultsSelecting()) return;
  const row = event.target.closest('.result-row');
  if (!row || event.target.closest('.command-preview, .result-quick-actions, .result-location, .result-card-output')) return;
  event.preventDefault(); // 이름표를 눌러도 숨은 체크박스가 바뀌지 않게
  toggleResultRow(row);
});

commandsList.addEventListener('click', event => {
  if (!suppressResultClick) return;
  suppressResultClick = false;
  if (event.target.closest('.command')) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

commandsList.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  if (event.target.closest('.command-preview, .icon-button, .result-quick-actions, .result-location, .result-open')) return;
  const startRow = event.target.closest('.result-row');
  if (!startRow) return;
  if (!resultsSelecting()) return; // 고르기 전에는 누르면 상세를 펼친다(아래 click)
  const rows = [...commandsList.querySelectorAll('.result-row')];
  const startIndex = rows.indexOf(startRow);
  if (startIndex < 0) return;

  event.preventDefault();
  suppressResultClick = true;
  const targetValue = !startRow.resultRecord.selected;

  if (event.shiftKey && resultAnchorIndex >= 0 && resultAnchorIndex < rows.length) {
    const low = Math.min(resultAnchorIndex, startIndex);
    const high = Math.max(resultAnchorIndex, startIndex);
    for (let i = low; i <= high; i++) setRowSelected(rows[i], targetValue);
    resultAnchorIndex = startIndex;
    updateExportButtons();
    startRow.focus();
    return;
  }

  const initial = rows.map(r => !!r.resultRecord.selected);
  setRowSelected(startRow, targetValue);
  resultAnchorIndex = startIndex;
  scheduleUpdateExportButtons();
  document.body.classList.add('painting-results');

  let scrollTimer = 0;
  let lastY = event.clientY;
  const applyToPoint = (clientX, clientY) => {
    const hit = document.elementFromPoint(clientX, clientY)?.closest?.('.result-row');
    let endIndex = hit ? rows.indexOf(hit) : -1;
    if (endIndex < 0) {
      const rect = commandsList.getBoundingClientRect();
      if (clientY < rect.top) endIndex = 0;
      else if (clientY > rect.bottom) endIndex = rows.length - 1;
      else return;
    }
    const low = Math.min(startIndex, endIndex);
    const high = Math.max(startIndex, endIndex);
    for (let i = 0; i < rows.length; i++) {
      setRowSelected(rows[i], i >= low && i <= high ? targetValue : initial[i]);
    }
    resultAnchorIndex = endIndex;
    scheduleUpdateExportButtons();
  };

  trackPointer(event, next => {
    lastY = next.clientY;
    applyToPoint(next.clientX, next.clientY);
    const rect = commandsList.getBoundingClientRect();
    const edge = 24;
    const speed = lastY < rect.top + edge ? -12 : lastY > rect.bottom - edge ? 12 : 0;
    if (speed && !scrollTimer) {
      scrollTimer = setInterval(() => {
        commandsList.scrollTop += speed;
        applyToPoint(next.clientX, lastY);
      }, 40);
    } else if (!speed && scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = 0;
    }
  }, () => {
    if (scrollTimer) clearInterval(scrollTimer);
    document.body.classList.remove('painting-results');
    updateExportButtons();
    setTimeout(() => { suppressResultClick = false; }, 0);
  });
});

commandsList.addEventListener('keydown', event => {
  const rows = [...commandsList.querySelectorAll('.result-row')];
  if (!rows.length) return;
  if (event.ctrlKey && (event.key === 'a' || event.key === 'A')) {
    event.preventDefault();
    if (!resultsSelecting()) { for (const row of rows) row.resultRecord.selected = true; setResultSelecting(true); return; }
    rows.forEach(row => setRowSelected(row, true));
    updateExportButtons();
    return;
  }
  if (event.key === 'Escape') {
    if (!resultsSelecting()) return;
    event.preventDefault();
    if (resultSelectMode) return setResultSelecting(false);
    rows.forEach(row => setRowSelected(row, false));
    updateExportButtons();
    return;
  }
  const current = document.activeElement?.closest?.('.result-row');
  const index = rows.indexOf(current);
  if (!resultsSelecting() && (event.key === ' ' || event.key === 'Enter') && document.activeElement === current && index >= 0) {
    event.preventDefault();
    toggleResultRow(current);
    return;
  }
  if (event.key === ' ' && index >= 0) {
    event.preventDefault();
    setRowSelected(current, !current.resultRecord.selected);
    resultAnchorIndex = index;
    updateExportButtons();
    return;
  }
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && index >= 0) {
    const nextIndex = Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    if (nextIndex === index) return;
    event.preventDefault();
    if (event.shiftKey && resultsSelecting()) {
      const target = !rows[nextIndex].resultRecord.selected;
      setRowSelected(rows[nextIndex], target);
      updateExportButtons();
    }
    rows[nextIndex].focus();
  }
});

byId('clear-selected-results')?.addEventListener('click', () => {
  if (resultSelectMode) return setResultSelecting(false);
  for (const row of commandsList.querySelectorAll('.result-row')) setRowSelected(row, false);
  updateExportButtons();
});

// 결과 선택 해제 Esc(어디에 포커스가 있든): 복사 버튼을 누른 뒤에는 포커스가 #commands 밖에 있어 위 목록 Esc가 돌지 않았다.
// 터미널 안 Esc(PSReadLine 줄 지우기·에이전트 중단)와 열린 대화상자·팝오버·입력칸의 Esc는 가로채지 않는다.
function clearSelectedResults() {
  let cleared = 0;
  for (const row of commandsList.querySelectorAll('.result-row')) {
    if (row.resultRecord?.selected) { setRowSelected(row, false); cleared++; }
  }
  for (const record of filteredResults()) {
    if (record.selected) { record.selected = false; refreshRecordChip(record); cleared++; }
  }
  if (cleared) updateExportButtons();
  return cleared;
}
window.clearSelectedResults = clearSelectedResults;
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const active = document.activeElement;
  if (active?.closest?.('.terminal-pane, .xterm')) return;
  if (active?.matches?.('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable="true"]')) return;
  if (document.querySelector('dialog[open], :popover-open')) return;
  if (!filteredResults().some(record => record.selected)) return;
  event.preventDefault();
  clearSelectedResults();
});

function renderAgentSummary(pane, list) {
  if (window.hermitUi?.isNext() && window.hermitRunPanel) return window.hermitRunPanel.renderAgentResult(pane, list);
  const old = list.querySelector('.agent-result-summary');
  const current = pane && byId('results-scope').value === 'session' && !byId('results-search').value.trim();
  const item = current && typeof paneItem === 'function' ? paneItem(pane) : null;
  if (!item || item.agent === 'shell') { old?.remove(); return false; }
  const box = old || document.createElement('section');
  box.className = 'agent-result-summary';
  const status = item.text || window.hermitWorkState.workStateName(item);
  const session = item.session;
  const rows = [
    [item.agent, status],
    [session?.modelSource === 'screen' ? '화면 기준' : '세션', [session?.model, session?.effort].filter(Boolean).join(' · ')],
    ['인계', item.handoff?.label],
    ['시작', item.startedAt && new Date(item.startedAt).toLocaleTimeString('ko-KR')],
    ['최근 신호', item.signalAt && new Date(item.signalAt).toLocaleTimeString('ko-KR')]
  ];
  const fragment = document.createDocumentFragment();
  for (const [key,value] of rows) if (value) {
    const row = document.createElement('div');
    const label = document.createElement('strong');
    label.textContent = key;
    row.append(label,document.createTextNode(String(value)));
    fragment.append(row);
  }
  if (window.hermitPeek?.open) {
    const peek = document.createElement('button');
    peek.type = 'button';
    peek.textContent = '터미널 미리보기';
    peek.onclick = () => {
      if (panes.get(item.id) === pane) window.hermitPeek.open(item, peek);
    };
    fragment.append(peek);
  }
  if (old && old.contains(document.activeElement)) return true;
  box.replaceChildren(fragment);
  if (!old) list.prepend(box);
  return true;
}

function renderResults() {
  const list = byId('commands');
  const stickToBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  // 새 기록이 와도 보던 행과 키보드 초점을 지킨다.
  const scrollTop = list.scrollTop;
  const focusedId = document.activeElement?.closest?.('#commands .result-row')?.resultRecord?.id;
  list.dataset.selecting = String(resultsSelecting());
  list.replaceChildren();
  byId('results-feedback').textContent = '';
  if (window.hermitReviewPin?.hasClosedPin?.()) {
    const banner = document.createElement('div');
    banner.className = 'agent-result-summary pinned-closed-banner';
    const msg = document.createElement('span');
    msg.textContent = '고정한 터미널이 종료되었습니다. 새 터미널로 명령을 보내지 않습니다.';
    const unpinBtn = button('고정 해제', () => window.hermitReviewPin.unpin());
    unpinBtn.className = 'ghost';
    banner.append(msg, unpinBtn);
    list.append(banner);
    updateExportButtons();
    return;
  }
  const pane = window.hermitReviewPin?.getPane?.() ?? currentPane();
  const records = filteredResults();
  const hasAgent = renderAgentSummary(pane, list);
  if (window.hermitUi?.isNext()) {
    renderShellRecords(pane, list, records, hasAgent);
    list.scrollTop = scrollTop;
    if (focusedId) [...list.querySelectorAll('.result-row')].find(row => row.resultRecord.id === focusedId)?.focus({ preventScroll: true });
    updateExportButtons();
    return;
  }
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'empty results-empty';
    const searching = byId('results-search').value.trim() || ['pinned', 'failed'].includes(byId('results-scope').value);
    empty.dataset.emptyKind = !pane ? 'disconnected' : searching ? 'no-match' : hasAgent ? 'agent-only' : 'no-records';
    empty.textContent = !pane ? '연결된 터미널이 없습니다. 터미널을 열어 명령을 실행하세요.' : searching ? '조건에 맞는 결과가 없습니다.'
      : hasAgent && window.hermitUi?.isNext() ? ''
      : hasAgent ? 'PowerShell 명령 기록이 없습니다. 에이전트 요약과 변경 탭을 확인하세요.' : '기록 없음 · PowerShell 프롬프트에서 실행한 명령 결과가 여기에 쌓입니다.';
    if (empty.textContent) list.append(empty);
    // 결과가 있는 다른 터미널로 가는 길(가장 최근 것).
    const other = pane && !searching ? [...panes.values()].filter(item => item !== pane && item.records?.length)
      .sort((a, b) => (b.records.at(-1).at ?? 0) - (a.records.at(-1).at ?? 0))[0] : null;
    if (other) {
      const name = other.tab?.task?.name ?? other.tab?.name ?? '다른 터미널';
      const link = button(name + '의 결과 ' + other.records.length + '개 보기', () => {
        if (other.tab.workArea) activateWorkAreaTab(other.tab);
        else { setDrawer(true); selectTab(other.tab, true); }
        selectPane(other, true);
      });
      link.className = 'link-button results-other';
      list.append(link);
    }
  } else {
    // Oldest first, matching the order selected results are copied in.
    for (const record of records) list.append(resultRow([...panes.values()].find(p => p.records?.includes(record)) ?? pane, record));
    if (stickToBottom) list.scrollTop = list.scrollHeight;
  }
  updateExportButtons();
}


// 새 화면의 셸 기록: 작업 결과 아래에 접어 두고, 찾거나 범위를 바꾸면 바로 보인다.
const shellRecordsKey = 'hermit-shell-records-v1';
let shellRecordsOpen = localStorage.getItem(shellRecordsKey) === 'open';
function openShellRecords(open = true) {
  shellRecordsOpen = open;
  localStorage.setItem(shellRecordsKey, open ? 'open' : 'closed');
  if (!open && resultSelectMode) resultSelectMode = false;
}
window.showShellRecords = () => { openShellRecords(); renderResults(); };
function renderShellRecords(pane, list, records, hasAgent) {
  const say = (text, kind) => { const node = document.createElement('p'); node.className = 'rp-empty'; node.dataset.emptyKind = kind; node.textContent = text; list.append(node); };
  const scope = byId('results-scope').value, query = byId('results-search').value.trim();
  const filtered = Boolean(query) || scope !== 'session';
  if (!pane && !filtered) return say('연결된 터미널이 없습니다. 터미널을 열어 명령을 실행하세요.', 'disconnected');
  if (!hasAgent && !filtered) say(window.hermitResultModel.emptyResultText(), 'no-results');
  if (filtered && !records.length) {
    say('조건에 맞는 결과가 없습니다.', 'no-match');
    const reset = button('필터 초기화', () => { byId('results-search').value = ''; byId('results-scope').value = 'session'; renderResults(); });
    reset.className = 'nx-btn results-reset';
    return list.append(reset);
  }
  const hidden = filtered ? 0 : (pane.records ?? []).filter(record => record.hidden).length;
  if (!records.length && !hidden) return;
  const open = filtered || shellRecordsOpen;
  const head = document.createElement('div');
  head.className = 'shell-records-head';
  const failed = records.filter(record => record.ok === false).length;
  const label = `셸 기록 ${records.length}건` + (failed ? ` · 실패 ${failed}` : '');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'shell-records-toggle';
  toggle.disabled = filtered;
  toggle.setAttribute('aria-expanded', String(open));
  const chevron = document.createElement('span');
  setPanelIcon(chevron, open ? 'chevron-down' : 'chevron-right');
  toggle.append(...(filtered ? [] : [chevron]), document.createTextNode(label));
  toggle.onclick = () => { openShellRecords(!open); renderResults(); byId('commands').querySelector('.shell-records-toggle')?.focus(); };
  head.append(toggle);
  if (open && records.length) {
    const select = button(resultSelectMode ? '선택 끝내기' : '선택', () => setResultSelecting(!resultSelectMode));
    select.className = 'nx-btn';
    select.setAttribute('aria-pressed', String(resultSelectMode));
    head.append(select);
  }
  if (!filtered) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'nx-icon shell-records-more';
    more.title = more.ariaLabel = '셸 기록 정리';
    more.setAttribute('aria-haspopup', 'menu');
    setPanelIcon(more, 'more');
    more.onclick = () => showRecordsMenu(pane, more);
    head.append(more);
  }
  list.append(head);
  if (open) for (const record of records) list.append(resultRow([...panes.values()].find(p => p.records?.includes(record)) ?? pane, record));
}

// 숨기기는 되돌릴 수 있고, 삭제는 대상과 건수를 확인한 뒤에만 한다. 둘 다 메뉴를 연 터미널만 건드린다(U13·U16).
function showRecordsMenu(pane, anchor) {
  const rect = anchor.getBoundingClientRect();
  const shown = pane.records.filter(record => !record.hidden), hidden = pane.records.length - shown.length;
  showContextMenu([
    [`이 목록에서 숨기기 (${shown.length}건)`, () => hideRecords(pane, shown), !shown.length],
    [`숨긴 기록 다시 보기 (${hidden}건)`, () => { for (const record of pane.records) record.hidden = false; recordsChanged(); }, !hidden],
    null,
    [`기록 삭제… (${pane.records.length}건)`, () => deleteRecords(pane).catch(report), !pane.records.length]
  ], rect.right - 220, rect.bottom + 2, '셸 기록 정리');
}
function recordsChanged() { renderResults(); window.hermitTopBar?.schedule?.(); }
function hideRecords(pane, records) {
  for (const record of records) { record.hidden = true; record.selected = false; }
  recordsChanged();
  toast(`셸 기록 ${records.length}건을 숨겼습니다.`, { kind: 'info', timeout: 8000, action: { label: '실행 취소', run: () => { for (const record of records) record.hidden = false; recordsChanged(); } } });
}
async function deleteRecords(pane) {
  const { remove, keep } = window.hermitResultModel.deletionPlan(pane.records, resultPins.map(pin => pin.id));
  if (!remove.length) return toast('보관한 결과만 남아 있어 지울 것이 없습니다.', { kind: 'info', timeout: 3000 });
  if (!await window.confirmAction({ title: `셸 기록 ${remove.length}건을 지울까요?`, target: pane.tab?.task?.name ?? pane.tab?.name ?? '이 터미널',
    result: '명령과 출력 기록이 사라집니다. 되돌릴 수 없습니다.' + (keep ? ` 보관한 결과 ${keep}건은 남습니다.` : ''), confirmLabel: `${remove.length}건 삭제`, danger: true })) return;
  const gone = new Set(remove);
  for (const record of remove) disposeRecord(record);
  pane.records = pane.records.filter(record => !gone.has(record)); // 묻는 동안 새로 온 기록은 남는다
  recordsChanged();
  toast(`셸 기록 ${remove.length}건을 지웠습니다.`, { kind: 'info', timeout: 2500 });
}

// 계획 03.3 S1: 분할선·사이드바를 끄는 동안 PTY 크기가 초당 수십 번 바뀌면 ConPTY와 에이전트 TUI가 화면을 매번 다시 그렸다.
// 화면 맞춤(xterm fit)은 곧바로 한다. PTY 크기 변경은 처음 바뀔 때 곧바로 보내고, 계속 바뀌면 150ms에 한 번까지만 보낸다.
// C6(메모 10) 재현 하니스(test/smoke/9zc-c5-c6.cjs) 측정: 출력이 흐르는 동안 xterm과 ConPTY의 크기가 어긋난 시간만큼
// ConPTY의 커서 이동이 다른 행 수에서 그려져 스크롤백에 같은 줄이 쌓였다. 마지막 변경 뒤 150ms를 기다리던 방식은
// 창 리사이즈에서 34~41줄이 겹쳤고(행이 바뀔 때 400ms로 늘려도 그대로), 창을 쉬지 않고 끌면 끝날 때까지 보내지 않아 권한 상자
// 15개가 스크롤백에 남기도 했다. 곧바로 보내고 150ms에 한 번까지로 묶으면 겹침 6~15줄, 남은 상자 0.
// 분할선을 끄는 동안에는 보내지 않고 놓을 때 한 번 보낸다(끄는 동안 여러 번 보내면 줄이 빠지거나 겹쳤다).
// 숨은 패인은 scheduleFit이 맞추지 않으므로 보일 때 한 번 보낸다.
const ptyResizeGap = 150;
function fitPane(pane) {
  if (!pane.host.clientWidth || !pane.host.clientHeight) return;
  const buffer = pane.terminal.buffer.active;
  const anchor = buffer.type === 'normal' && buffer.viewportY < buffer.baseY ? buffer.viewportY : null;
  // U3: 숨어 있는 동안 WebGL을 뗀 패인은 곧 다시 붙는다. 지금 DOM 칸 폭으로 맞추면 열 수가 51→48로 바뀌었다가
  // 붙은 뒤 51로 돌아와 터미널·PTY 크기가 탭을 볼 때마다 두 번 바뀌었다. 다시 붙인 뒤(terminal-webgl의 refit)나
  // 붙이지 못했을 때 한 번만 맞춘다. 그 사이(최대 약 160ms)는 이전 열 수로 그린다.
  // 이전 출력을 읽는 중이면 미루지 않는다: 렌더러와 크기가 어긋난 동안 스크롤하면 읽던 줄이 1줄 밀렸다(t11-scroll-restore).
  // 설정에서 GPU 가속을 끄면 다시 붙지 않으므로 미루지 않는다.
  if (pane.webglParked && (anchor !== null || window.hermitTerminalRenderer?.state !== 'ready' || window.hermitTerminalConfig?.get().webgl === false)) pane.webglParked = false;
  if (pane.webglParked) { window.hermitTerminalRenderer.syncVisibility?.(); return; }
  pane.fittedBox = pane.host.clientWidth + 'x' + pane.host.clientHeight;
  pane.fit.fit();
  if (anchor !== null && pane.terminal.buffer.active === buffer && buffer.viewportY !== anchor)
    pane.terminal.scrollToLine(Math.min(anchor,buffer.baseY));
  pane.syncScrollable?.();
  if (!pane.running) return;
  clearTimeout(pane.resizeTimer);
  pane.resizeTimer = 0;
  if (document.querySelector('.workspace-divider[data-resizing]')) return;
  const wait = ptyResizeGap - (performance.now() - (pane.lastPtyResizeAt ?? -Infinity));
  if (wait <= 0) sendPtyResize(pane);
  else pane.resizeTimer = setTimeout(() => sendPtyResize(pane), wait);
}

function sendPtyResize(pane) {
  pane.resizeTimer = 0;
  const { cols, rows } = pane.terminal;
  if (!pane.running || !panes.has(pane.id) || (pane.size?.cols === cols && pane.size?.rows === rows)) return;
  pane.size = { cols, rows };
  pane.lastPtyResizeAt = performance.now();
  pane.ptyResizes = (pane.ptyResizes ?? 0) + 1;
  api.resize(pane.id, cols, rows).then(() => { pane.ptyResizeRetried = false; }, error => {
    // T11: 보내지 못한 크기는 보낸 것으로 치지 않는다. 한 번 다시 맞춰 마지막 크기가 PTY에 닿게 한다.
    if (pane.size?.cols === cols && pane.size?.rows === rows) pane.size = null;
    if (!panes.has(pane.id) || !pane.running) return;
    if (!pane.ptyResizeRetried) { pane.ptyResizeRetried = true; setTimeout(() => { if (panes.has(pane.id)) sendPtyResize(pane); }, 300); }
    else report(error);
  });
}

// T11: 패인의 실제 크기가 바뀌면(숨은 탭이 다시 보일 때 0→실제 크기, 분할·병합·탭 이동 뒤 포함) 그 패인만 맞춘다.
// 탭 전환의 scheduleFit이 이미 맞췄으면(fittedBox 같음) 건너뛴다.
const paneResizeQueue = new Set();
let paneResizeFrame = 0;
const paneResizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
  for (const entry of entries) if (entry.target.hermitPane) paneResizeQueue.add(entry.target.hermitPane);
  if (paneResizeQueue.size && !paneResizeFrame) paneResizeFrame = requestAnimationFrame(() => {
    paneResizeFrame = 0;
    for (const pane of paneResizeQueue) {
      if (panes.has(pane.id) && pane.host.clientWidth && pane.host.clientHeight &&
        pane.fittedBox !== pane.host.clientWidth + 'x' + pane.host.clientHeight) fitPane(pane);
    }
    paneResizeQueue.clear();
  });
}) : null;

function scheduleFit() {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    for (const tab of tabs.values()) {
      if (!tab.host.hidden && tab.host.getClientRects().length) tab.panes.forEach(fitPane);
    }
  });
}

// 터미널 탭의 상태 배지·복사·메뉴는 그 탭이 보이는 탭바 오른쪽에 둔다(플로팅 터미널이면 그 머리줄에).
function refreshPaneControls(tab) {
  const pane = tab.activePane;
  if (!pane) return;
  const host = tab.workArea ? (tab.workArea.current === tab ? tab.workArea.actions : null) : byId('dock-pane-actions');
  if (host && pane.actions.parentElement !== host) host.replaceChildren(pane.actions);
  pane.section.dataset.active = 'true';
}

// 지금 사용자가 보고 있는 터미널인가(창이 보이고, 그 탭이 앞에 있고, 창에 포커스가 있다).
function paneInView(pane) {
  return !document.hidden && document.hasFocus() && currentPane() === pane;
}
// 프롬프트 뒤에 친 명령(프롬프트 표시부터 커서까지). 여러 줄로 감긴 입력도 한 줄로 잇는다.
function typedCommand(pane) {
  const buffer = pane.terminal.buffer.active;
  const start = pane.prompt?.marker?.line;
  const end = buffer.baseY + buffer.cursorY;
  if (!Number.isInteger(start) || start < 0 || end < start || end - start > 20) return '';
  let text = '';
  for (let row = start; row <= end; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    text += line.translateToString(true, row === start ? pane.prompt.column : 0);
  }
  // 2줄 내장 프롬프트(경로·브랜치\n❯ )가 길면 경로만으로 80자를 넘어 실제 입력이 잘린다. 프롬프트 기호 뒤만 읽는다.
  const arrow = text.lastIndexOf('❯');
  if (arrow >= 0) text = text.slice(arrow + 1);
  return text.trim().slice(0, 80);
}
// 터미널을 보면 확인하지 않은 결과를 본 것으로 한다.
function markPaneSeen(pane) {
  if (pane?.lastResult && !pane.lastResult.seen) { pane.lastResult.seen = true; window.hermitWork?.signal(pane.id, { kind: 'mark-seen' }); window.scheduleTerminalList?.(); }
  // 작업·실행 기록의 '확인하지 않은 완료'도 같이 지운다(목록·탭·현황판이 같은 순간에 바뀐다).
  window.hermitSeePane?.(pane);
}

function selectPane(pane, focus = false) {
  if (focus && pane.tab.workArea) window.hermitControl?.close({ focus: false });
  flushHiddenPaneAll(pane);
  const tab = pane.tab;
  const changed = tab.activePane !== pane;
  tab.activePane = pane;
  syncSelectedTerminal();
  const needsSelect = active !== tab || (tab.workArea ? tab.workArea.current !== tab : scratchCurrent !== tab);
  if (needsSelect) selectTab(tab, false);
  if (active !== tab) return;
  markPaneSeen(pane);
  refreshPaneControls(tab);
  window.hermitAgentStrip?.syncAll?.();
  if (changed) {
    status(pane.message ?? '');
    scheduleResults();
  }
  if (focus) pane.terminal.focus();
}

function selectTab(tab, focus = true) {
  if (focus && tab?.workArea) window.hermitControl?.close({ focus: false });
  if (tab && !tab.workArea) {
    window.scratchNotes?.hide();
    scratchChoosing = false;
    // 분할 터미널은 패널에 붙기 전에 여기를 지나 scratchCurrent가 될 수 있다. 이미 작업 영역에 붙은 탭은 숨기지 않는다
    // (숨기면 그 패널이 빈 화면이 되고, 현재 탭이라 눌러도 돌아오지 않았다).
    if (scratchCurrent && scratchCurrent !== tab && !scratchCurrent.workArea) scratchCurrent.host.hidden = true;
    scratchCurrent = tab;
  }
  active = tab ?? null;
  byId('empty-terminal').hidden = !scratchChoosing && dockTabs().length > 0;
  if (!dockTabs().length && !byId('floating-terminal').hidden) renderScratchChooser();
  status(active?.activePane?.message ?? '');
  if (active) {
    if (active.workArea) {
      showWorkAreaTab(active);
      if (focus) focusWorkspacePanel(active.workArea.panel);
    } else {
      active.host.hidden = false;
      if (focus) focusWorkspacePanel(terminalDock);
    }
    refreshPaneControls(active);
    scheduleFit();
    if (!active.workArea) window.hermitTerminalRenderer?.syncVisibility?.();
    if (focus) active.activePane?.terminal.focus();
  }
  // T07: 탭 표시·초점이 확정된 뒤 한 번(현재 화면·입력 대상이 같은 순간을 본다).
  syncSelectedTerminal();
  if (!byId('floating-terminal').hidden) renderSidebar();
  scheduleResults();
  window.hermitTopBar?.schedule?.();
}

// T07: 탭·패인 전환의 결과 목록 다시 그리기(회당 7~15ms)는 선택 표시가 그려진 뒤로 미룬다(같은 프레임 안에서 여러 번이면 한 번).
let resultsTimer = 0;
function scheduleResults() {
  if (resultsTimer) return;
  resultsTimer = requestAnimationFrame(() => setTimeout(() => { resultsTimer = 0; renderResults(); }, 0));
}
window.flushResultsForTest = () => { if (resultsTimer) { cancelAnimationFrame(resultsTimer); resultsTimer = 0; } renderResults(); };

function recordCommand(pane, encodedCommand, outcome = {}) {
  const terminal = pane.terminal;
  const buffer = terminal.buffer.active;
  const marker = terminal.registerMarker();
  if (!marker) return true;

  const start = pane.prompt;
  pane.prompt = { marker, column: buffer.cursorX, cwd: pane.promptDirectory };
  if (!start) return true;

  const first = start.marker.line;
  // The start marker stays alive while a record uses it, so the terminal can show the block.
  const release = () => start.marker.dispose();
  if (!encodedCommand) { release(); return true; }

  let command;
  try {
    command = new TextDecoder().decode(Uint8Array.from(atob(encodedCommand), byte => byte.charCodeAt(0)));
  } catch {
    release();
    return true;
  }

  const label = command.split(/\r?\n/, 1)[0].trim();
  if (!label) { release(); return true; }
  const last = marker.line;
  if (first < 0 || last < first) {
    release();
    pane.message = '터미널 버퍼를 초과한 명령은 결과 목록에 담을 수 없습니다.';
    if (currentPane() === pane) status(pane.message);
    return true;
  }

  let text = '';
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row);
    if (!line || (row === last && pane.prompt.column === 0)) break;
    if (row > first && !line.isWrapped) text += '\n';
    text += line.translateToString(row !== last, row === first ? start.column : 0,
      row === last ? pane.prompt.column : undefined);
  }

  const lines = text.trimEnd().split('\n');
  let entered = lines.findIndex(line => line.trimEnd().endsWith(label));
  // 명령 줄이 터미널 폭에 꼭 맞으면 ConPTY가 줄바꿈 없이 출력을 잇고 xterm은 다음 행을 이어진 줄(isWrapped)로 본다.
  // 그러면 한 줄에 '프롬프트> 명령 출력'이 붙으므로 명령 바로 뒤에서 나눈다.
  if (entered < 0) {
    const joined = lines.findIndex(line => line.includes(label + ' ') || line.includes(label + '\t'));
    if (joined >= 0) {
      const cut = lines[joined].indexOf(label) + label.length;
      lines.splice(joined, 1, lines[joined].slice(0, cut), lines[joined].slice(cut).trimStart());
      entered = joined;
    }
  }
  const output = entered >= 0 ? lines.slice(entered + 1).join('\n').trimEnd() : text.trimEnd();
  if (entered >= 0) {
    lines[entered] = label;
    text = lines.slice(entered).join('\n');
  } else {
    text = command + (text ? '\n' + text.trimEnd() : '');
  }
  const maxRecordChars = 65536;
  const clipRecord = value => value.length > maxRecordChars ? value.slice(0, maxRecordChars) + '\n… (64KB 초과로 잘림)' : value;
  const record = {
    id: crypto.randomUUID(), text: clipRecord(text), output: clipRecord(output), label: label.slice(0, 180), command: clipRecord(command), selected: false,
    sourceCwd: start.cwd, ok: outcome.ok, duration: outcome.duration, exitCode: outcome.exitCode, at: Date.now(), marker: start.marker,
    // 블록 끝(이 프롬프트 줄). 고정 헤더가 블록 범위를 안다. 커서가 그대로라 marker와 같은 줄이다.
    endMarker: terminal.registerMarker()
  };
  // ConPTY가 마지막 출력 행을 그리기 전에 OSC를 보내는 경우, 내장 두 줄 프롬프트가
  // 완성된 뒤에만 누락된 행을 복원한다. 입력·프롬프트 자체는 기록하지 않는다.
  if (pane.prompt.column === 0 && entered >= 0) {
    const prompt = pane.prompt;
    setTimeout(() => {
      if (pane.prompt !== prompt || !pane.records.includes(record) || prompt.marker.line < 0) return;
      const row = prompt.marker.line;
      const cursorRow = buffer.baseY + buffer.cursorY;
      if (cursorRow < row + 2 || buffer.getLine(cursorRow)?.translateToString(true) !== '❯') return;
      // 경로 줄은 row 다음 행에서 새로 시작해(isWrapped 아님) ❯ 행 바로 위까지 꺾여 이어진다. 좁은 터미널에서
      // 경로가 두 행으로 꺾이면 row가 경로의 첫 행이 되므로(row+1이 이어진 행), 그 행을 빠진 출력으로 붙이지 않는다.
      if (buffer.getLine(row + 1)?.isWrapped) return;
      for (let index = row + 2; index < cursorRow; index++) if (!buffer.getLine(index)?.isWrapped) return;
      const line = buffer.getLine(row);
      const tail = line?.translateToString(true);
      if (!tail) return;
      const extra = (line.isWrapped || !record.output ? '' : '\n') + tail;
      record.output = clipRecord(record.output + extra);
      record.text = clipRecord(record.text + (record.output === tail ? '\n' : '') + extra);
      if (byId('results-panel').dataset.review === 'results') renderResults();
    }, 100);
  }
  pane.records.push(record);
  decorateRecord(pane, record);
  pane.syncSticky?.();
  // 터미널 모델의 "결과" 축: 마지막으로 끝난 명령. 지금 보고 있는 터미널이면 바로 본 것으로 둔다.
  pane.lastResult = { ok: record.ok, at: record.at, duration: record.duration, exitCode: record.exitCode, command: record.label.slice(0, 80), seen: paneInView(pane) };
  window.hermitWork?.signal(pane.id, { kind: 'command-result', result: pane.lastResult });
  if (record.ok === false) {
    document.dispatchEvent(new CustomEvent('hermit-shell-command-failed', {
      detail: { pane, command: record.label, exitCode: record.exitCode, at: record.at }
    }));
  }
  window.scheduleTerminalList?.();
  if (pane.records.length > 50) disposeRecord(pane.records.shift());
  // N1: 셸 명령이 기준 시간(기본 30초) 이상 걸리고 창/탭을 보고 있지 않으면 알림을 보낸다(에이전트 TUI 제외).
  if (!isAgentLauncher(pane.launcher) && pane.agentState !== 'started' && Number.isFinite(record.duration)) {
    let pref = { enabled: true, thresholdSec: 30 };
    try { pref = { ...pref, ...JSON.parse(localStorage.getItem('hermit-long-cmd-v1') ?? '{}') }; } catch {}
    if (pref.enabled && record.duration >= (Number(pref.thresholdSec) || 30) * 1000) {
      // T05: 포커스 정책은 notifyEvent 한 곳에서(보고 있으면 이력만, 창을 안 보면 Windows 알림, 그 밖엔 토스트).
      notifyEvent({
        title: `${record.label.slice(0, 80)} · ${record.ok === false ? '실패' : '완료'} · ${formatDuration(record.duration)}`,
        body: pane.promptDirectory || pane.cwd || '', kind: record.ok === false ? 'error' : 'info',
        target: { paneId: pane.id, ...(pane.tab?.task?.id ? { taskId: pane.tab.task.id } : {}) },
        eventKey: 'command:' + pane.id + ':' + record.at, looking: paneInView(pane), enabled: typeof appPreferences === 'undefined' || appPreferences.notifications
      }).catch(() => {});
    }
  }
  if (currentPane() === pane) renderResults();
  window.hermitTopBar?.schedule?.();
  return true;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return ms + 'ms';
  if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + 's';
  return Math.floor(ms / 60000) + 'm ' + Math.round(ms % 60000 / 1000) + 's';
}

function recordStatusText(record) {
  return (record.ok === false ? '✕' : record.ok ? '✓' : '•') + (Number.isFinite(record.duration) ? ' ' + formatDuration(record.duration) : '');
}

// 칩이 놓일 오른쪽 칸에 이미 글자가 있는지(긴 경로로 프롬프트 줄이 끝까지 찬 경우).
function chipCovered(terminal, row, length) {
  const line = terminal.buffer.normal.getLine(row);
  return !!line?.translateToString(false, Math.max(0, terminal.cols - length - 1), terminal.cols).trim();
}

// A chip at the right end of each command's prompt line marks the block in the terminal itself.
// Clicking it selects the result for copying, like ticking it in the results panel.
function decorateRecord(pane, record) {
  let decoration;
  try {
    decoration = pane.terminal.registerDecoration({ marker: record.marker, anchor: 'right', x: 0, width: 10, layer: 'top' });
  } catch { return; }
  if (!decoration) return;
  record.decoration = decoration;
  decoration.onRender(element => {
    // 출력마다 도는 자리라 바뀐 값만 쓴다.
    const text = recordStatusText(record);
    const put = (key, value) => { if (element.dataset[key] !== value) element.dataset[key] = value; };
    if (!element.classList.contains('command-chip')) element.classList.add('command-chip');
    put('status', record.ok === false ? 'failed' : record.ok ? 'ok' : 'unknown');
    put('selected', String(record.selected));
    put('covered', String(chipCovered(pane.terminal, record.marker.line, text.length)));
    if (element.textContent !== text) element.textContent = text;
    const title = record.label + '\n' + (record.ok === false ? '실패' : record.ok ? '성공' : '상태 알 수 없음') +
      (Number.isFinite(record.duration) ? ' · ' + formatDuration(record.duration) : '') + '\n클릭해 복사할 결과로 선택';
    if (element.title !== title) element.title = title;
    if (element.dataset.bound) return;
    element.dataset.bound = 'true';
    element.addEventListener('mousedown', event => event.stopPropagation());
    element.addEventListener('click', event => {
      event.stopPropagation();
      showRecordMenu(pane, record, element);
    });
  });
}

// VS Code's command decoration menu: copy the output, copy command and output, rerun, or mark the
// result for a multi-result copy in the review panel.
const recordMenu = document.createElement('div');
recordMenu.className = 'status-menu terminal-copy-menu record-menu';
recordMenu.popover = 'auto';
document.body.append(recordMenu);

function canRerun(pane) {
  return pane.running && (pane.launcher === 'shell' || pane.launcher === 'pwsh') && pane.agentState !== 'started';
}

function emptyPrompt(pane) {
  const buf = pane.terminal.buffer.active;
  const prompt = pane.prompt;
  return panes.get(pane.id) === pane && currentPane() === pane && canRerun(pane) &&
    pane.atPrompt && !pane.commandRunning && buf.type === 'normal' &&
    prompt?.marker?.line >= 0 && buf.baseY + buf.cursorY >= prompt.marker.line &&
    buf.cursorX === 2 && buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) === '❯' &&
    !window.hermitModelSwitch?.isInputDirty(pane.id);
}

async function prepareCommand(pane,record) {
  const command = record.command || record.label;
  const cwd = pane.promptDirectory || pane.cwd;
  const prompt = pane.prompt;
  const safe = emptyPrompt(pane) && !/[\x00-\x1f\x7f]/.test(command);
  if (!await confirmAction({
    title:'명령 다시 실행 준비', target:pane.tab.name + ' · ' + cwd,
    result:command, note:safe ? '입력 후 직접 Enter를 누르세요.' : '빈 프롬프트를 확인할 수 없어 복사만 가능합니다.',
    confirmLabel:safe ? '입력란에 넣기' : '명령 복사'
  })) return;
  if (!safe) return api.copy(command);
  if (pane.prompt !== prompt || !emptyPrompt(pane) || cwd !== (pane.promptDirectory || pane.cwd)) return;
  await api.input(pane.id, command);
  pane.terminal.focus();
}

function showRecordMenu(pane, record, anchor) {
  if (recordMenu.matches(':popover-open')) recordMenu.hidePopover();
  const title = document.createElement('strong');
  title.textContent = record.label;
  // C3: 명령·출력 복사, 다시 실행, 채팅으로, 줄바꿈 없이 보기(C4), 인계에 이 블록만(E5).
  const items = [
    ['명령 복사', async () => { await api.copy(record.command ?? record.label); terminalMessage(pane, '명령을 복사했습니다.'); }, false],
    ['출력 복사', async () => { await api.copy(record.output ?? ''); terminalMessage(pane, '명령 출력을 복사했습니다.'); }, !record.output],
    ['명령과 출력 복사', async () => { await api.copy(record.text); terminalMessage(pane, '명령과 출력을 복사했습니다.'); }, false],
    ['다시 실행', () => prepareCommand(pane, record).catch(report), !canRerun(pane)],
    ['채팅으로 보내기', () => window.hermitChat?.sendRecord(pane, record), !window.hermitChat],
    ['줄바꿈 없이 보기', () => window.hermitTextViewer?.open({ title: record.label, source: '명령 블록', text: record.text, area: pane.tab.workArea ?? workAreaFor() }), !window.hermitTextViewer],
    ['인계에 이 블록만', () => openHandoff(pane, { pane, excerpt: { label: record.label, text: record.text } }), typeof openHandoff !== 'function'],
    [record.selected ? '복사 대상에서 빼기' : '복사 대상으로 선택', () => {
      record.selected = !record.selected;
      refreshRecordChip(record);
      if (currentPane() === pane) renderResults();
    }, false]
  ];
  recordMenu.replaceChildren(title, ...items.map(([label, action, disabled]) => {
    const item = button(label, async () => { recordMenu.hidePopover(); await action(); });
    item.disabled = disabled;
    return item;
  }));
  const rect = anchor.getBoundingClientRect();
  recordMenu.style.left = Math.max(4, Math.min(rect.right - 220, innerWidth - 228)) + 'px';
  recordMenu.style.top = Math.max(4, rect.bottom + 4) + 'px';
  recordMenu.showPopover();
  const height = recordMenu.getBoundingClientRect().height;
  if (rect.bottom + 4 + height > innerHeight - 4) recordMenu.style.top = Math.max(4, Math.min(rect.top - 4 - height, innerHeight - 4 - height)) + 'px';
  recordMenu.querySelector('button:not(:disabled)')?.focus();
}

// Ctrl+Up / Ctrl+Down: scroll the focused shell to the previous / next recorded command.
function focusedTerminalPane() {
  return panes.get(document.activeElement?.closest?.('.terminal-pane')?.dataset.paneId);
}

function scrollToCommand(direction) {
  const pane = focusedTerminalPane();
  if (!pane) return;
  const top = pane.terminal.buffer.active.viewportY;
  const target = window.hermitCommandBlocks.nextBlockLine(pane.records.map(record => record.marker?.line), top, direction);
  if (target === undefined) {
    if (direction > 0) pane.terminal.scrollToBottom();
    return;
  }
  pane.terminal.scrollToLine(target);
}

// C3 Ctrl+Shift+Up / Down: 이전·다음 실패한 명령 블록으로. 없으면 알리고 그대로 둔다.
function scrollToFailedCommand(direction) {
  const pane = focusedTerminalPane();
  if (!pane) return;
  const top = pane.terminal.buffer.active.viewportY;
  const failed = pane.records.filter(record => record.ok === false);
  const target = window.hermitCommandBlocks.nextBlockLine(failed.map(record => record.marker?.line), top, direction);
  if (target === undefined) {
    toast(failed.length ? (direction < 0 ? '위쪽에 실패한 명령이 더 없습니다.' : '아래쪽에 실패한 명령이 더 없습니다.') : '이 터미널에 실패한 명령이 없습니다.', { kind: 'info', timeout: 1600 });
    return;
  }
  pane.terminal.scrollToLine(target);
  const element = failed.find(record => record.marker?.line === target)?.decoration?.element;
  if (element) {
    element.classList.remove('command-chip-flash');
    requestAnimationFrame(() => element.classList.add('command-chip-flash'));
    setTimeout(() => element.classList.remove('command-chip-flash'), 900);
  }
}

// C3 고정 헤더: 위로 올려 긴 출력을 읽는 동안 그 출력이 속한 명령 한 줄을 화면 위에 고정한다. 누르면 블록 시작으로.
// 맨 아래(따라가는 중)와 대체 화면(TUI)에서는 숨긴다. 에이전트가 돌고 있으면 그 출력은 블록으로 보지 않는다.
function commandBlocksFor(pane) {
  const blocks = pane.records.map(record => ({ start: record.marker?.line ?? -1, end: record.endMarker?.line ?? -1, record }));
  if (pane.commandRunning && !pane.atPrompt && pane.agentState !== 'started' && pane.prompt?.marker?.line >= 0) {
    blocks.push({ start: pane.prompt.marker.line, end: null, label: pane.commandRunning.text || '실행 중인 명령' });
  }
  return blocks;
}

function attachCommandSticky(pane) {
  const sticky = document.createElement('button');
  sticky.type = 'button';
  sticky.className = 'command-sticky';
  sticky.hidden = true;
  const state = document.createElement('span');
  state.className = 'command-sticky-state';
  const label = document.createElement('span');
  label.className = 'command-sticky-label';
  sticky.append(state, label);
  sticky.addEventListener('mousedown', event => event.preventDefault());
  sticky.addEventListener('click', () => {
    const line = pane.stickyBlock?.start;
    if (line >= 0) pane.terminal.scrollToLine(line);
    pane.terminal.focus();
  });
  pane.host.append(sticky);
  let frame = 0;
  const sync = () => {
    frame = 0;
    if (!panes.has(pane.id)) return;
    const buffer = pane.terminal.buffer.active;
    const block = buffer.type === 'normal' && buffer.viewportY < buffer.baseY
      ? window.hermitCommandBlocks?.stickyBlock(commandBlocksFor(pane), buffer.viewportY) ?? null
      : null;
    pane.stickyBlock = block;
    // 출력·스크롤마다 도는 자리라 바뀐 값만 쓴다(3차 분석 성능 래칫에서 가장 많이 남은 쓰기).
    if (sticky.hidden !== !block) sticky.hidden = !block;
    if (!block) return;
    const record = block.record;
    const text = record?.label ?? block.label;
    const put = (node, key, value) => { if (node.getAttribute(key) !== value) node.setAttribute(key, value); };
    const putText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    put(sticky, 'data-status', record ? (record.ok === false ? 'failed' : record.ok ? 'ok' : 'unknown') : 'running');
    putText(state, record ? recordStatusText(record) : '…');
    putText(label, text);
    put(sticky, 'title', text + '\n눌러서 이 명령의 시작으로 이동');
    put(sticky, 'aria-label', '고정된 명령: ' + text + ' · 눌러서 시작으로 이동');
  };
  pane.syncSticky = () => { if (!frame) frame = requestAnimationFrame(sync); };
  pane.terminal.onScroll(pane.syncSticky);
  pane.terminal.buffer.onBufferChange(pane.syncSticky);
}

function refreshRecordChip(record) {
  const element = record.decoration?.element;
  if (element) element.dataset.selected = String(record.selected);
}

// C4 긴 줄 보기: 선택 영역이 있으면 그것(xterm이 꺾인 행을 이어 준다), 없으면 최근 출력(마지막 2,000행)을
// 원래 줄로 이어 읽기 전용 탭에 연다. 블록 하나는 블록 메뉴의 '줄바꿈 없이 보기'가 연다.
const unwrapRecentRows = 2000;

// C1: 앱을 닫을 때 저장할 기록. TUI가 대체 화면을 쓰고 있어도 일반 화면(셸 기록)을 읽는다. 마지막 1,000줄.
// T11: 되살린 이전 세션 기록(구분선 위)은 빼고 이번 세션 출력만 저장한다. 다시 열 때 기록이 겹겹이 쌓이지 않는다.
window.paneHistoryText = (pane, maxLines = 1000) => unwrappedRecent(pane, { buffer: pane.terminal.buffer.normal, rows: maxLines * 2,
  from: window.hermitTerminalScroll?.historyStartRow(pane.historyMarker, 0) ?? 0 })
  .split('\n').slice(-maxLines).join('\n');

function unwrappedRecent(pane, { buffer = pane.terminal.buffer.active, rows: span = unwrapRecentRows, from = 0 } = {}) {
  const last = Math.min(buffer.length - 1, buffer.baseY + buffer.cursorY);
  let first = Math.max(from, last - span + 1);
  while (first > from && buffer.getLine(first)?.isWrapped) first--;
  const rows = [];
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row);
    if (line) rows.push({ text: line.translateToString(false), wrapped: line.isWrapped });
  }
  return window.hermitCommandBlocks.unwrapRows(rows).join('\n');
}

function openUnwrappedView(pane) {
  if (!pane || !window.hermitTextViewer) return null;
  const source = pane.tab?.task?.name ?? pane.tab?.name ?? paneTitle(pane.launcher);
  const selection = pane.terminal.hasSelection() ? pane.terminal.getSelection() : '';
  const text = selection
    ? selection.split(/\r?\n/).map(line => line.trimEnd()).join('\n')
    : unwrappedRecent(pane);
  return window.hermitTextViewer.open({ title: selection ? '선택 영역' : '최근 출력', source, text, area: pane.tab.workArea ?? workAreaFor() });
}
window.openUnwrappedView = openUnwrappedView;

// C5: 인계로 연 새 패인에 '이전 터미널 기록 보기'를 둔다. 원래 터미널이 열려 있으면 지금 기록을, 닫혔으면
// 인계할 때 떠 둔 기록(최근 2,000행)을 긴 줄 보기 탭에 연다. ×로 숨긴다.
function attachPreviousHistory(pane, source) {
  if (!pane?.section || !source?.pane) return;
  const sourceId = source.pane.id;
  const name = source.name || paneTitle(source.pane.launcher);
  const snapshot = panes.has(sourceId) ? unwrappedRecent(source.pane) : '';
  const bar = document.createElement('div');
  bar.className = 'pane-history-link';
  const open = button('이전 터미널 기록 보기', pane.openPreviousHistory = () => {
    const live = panes.get(sourceId);
    window.hermitTextViewer?.open({ title: '이전 터미널 기록', source: name + (live ? '' : ' · 인계 때 기록'),
      text: live ? unwrappedRecent(live) : snapshot, area: pane.tab.workArea ?? workAreaFor() });
  });
  open.className = 'pane-history-open';
  open.title = name + '의 기록을 줄바꿈 없이 엽니다';
  const hide = button('', () => bar.remove());
  hide.className = 'icon-button pane-history-hide';
  hide.title = hide.ariaLabel = '숨기기';
  setPanelIcon(hide, 'close');
  bar.append(open, hide);
  pane.section.append(bar);
  pane.previousHistory = { sourceId, name };
}
window.attachPreviousHistory = attachPreviousHistory;

function disposeRecord(record) {
  record?.decoration?.dispose();
  record?.marker?.dispose();
  record?.endMarker?.dispose();
}


function terminalMessage(pane, message) {
  pane.message = message;
  if (currentPane() === pane) status(message);
}

function paneTitle(launcher) {
  return { shell: 'PowerShell', codex: 'Codex', claude: 'Claude', agy: 'Antigravity', 'claude-login': 'Claude 로그인', pwsh: 'PowerShell 7', wsl: 'WSL',
    gitbash: 'Git Bash', cmd: 'cmd', custom: '터미널' }[launcher] ?? launcher;
}

function isShellLauncher(launcher) {
  return ['shell', 'pwsh', 'wsl', 'gitbash', 'cmd', 'custom'].includes(launcher);
}
// prompt.ps1의 에이전트 마커를 실행 기록(main/runs.cjs)에 알린다.
//  started;<이름>;<실행 ID> · returned;<종료 코드> · missing. 로그인처럼 에이전트 이름이 없는 시작은 실행으로 세지 않는다.
function reportRunMarker(pane, state, value, runId) {
  let input = null;
  if (state === 'started' && pane.agentName) {
    input = { kind: 'run-start', agent: pane.agentName, runId: runId || undefined, cwd: pane.promptDirectory || pane.cwd, taskId: pane.tab.task?.id };
  } else if (state === 'returned') {
    const code = value === undefined || value === '' ? undefined : Number(value);
    input = { kind: 'run-end', exitCode: Number.isInteger(code) ? code : undefined };
  } else if (state === 'missing') input = { kind: 'run-missing' };
  if (input) api.runReport({ ...input, paneId: pane.id }).catch(() => {});
}

// 에이전트 CLI의 시작(started)·복귀(returned)·미발견(missing). PowerShell을 거친 실행은 터미널 표지(OSC 777)로,
// 셸 없이 바로 띄운 실행은 메인이 돌려준 실행 ID와 프로세스 종료로 같은 함수를 부른다.
// value: started면 에이전트 이름, returned면 종료 코드.
function applyAgentMarker(pane, state, value, runId) {
  pane.agentState = state;
  if (['missing','returned'].includes(state)) {
    agentStartDone(pane);
    pane.cancelInitialPrompt?.(state === 'missing' ? 'cli-missing' : 'cli-exited');
    window.hermitDeliveries?.detach(pane.id);
  }
  // started 뒤의 세 번째 값: PowerShell에서 직접 친 에이전트 이름(prompt.ps1의 PreCommandLookupAction).
  if (state === 'started') {
    pane.atPrompt = false;
    pane.agentName = isAgentLauncher(value) ? value : (isAgentLauncher(pane.launcher) ? pane.launcher : null);
    // U4-D: 직접 실행한 에이전트(작업 아님)도 숨겨진 refs/workbench/checkpoints 아래에 세션 시작 기준점을 남긴다.
    if (!pane.tab?.task && !pane.baselineCheckpoint && (pane.promptDirectory || pane.cwd) && api.checkpointCreate) {
      const baseCwd = pane.promptDirectory || pane.cwd;
      api.checkpointCreate(baseCwd, pane.id, '세션 시작').then(snap => {
        if (snap?.ref && panes.has(pane.id) && !pane.baselineCheckpoint) {
          pane.baselineCheckpoint = { taskId: pane.id, ref: snap.ref, commit: snap.commit ?? '' };
        }
      }).catch(() => {});
    }
  } else if (state === 'returned' || state === 'missing') {
    pane.agentName = null;
  }
  reportRunMarker(pane, state, value, runId);
  // T04: 다른 에이전트가 떴으면 기다리던 첫 요청(인계 본문)의 타이머·배너를 곧바로 정리한다.
  if (state === 'started') pane.revalidateInitialPrompt?.();
  if (state === 'started') setPaneBadge(pane, launcherName(pane.agentName ?? pane.launcher, true) + ' 실행 중');
  else if (state === 'missing') setPaneBadge(pane, '실행 실패', 'error');
  else setPaneBadge(pane, null);
  if (state === 'missing' || state === 'returned') {
    applyAgentExit(pane,{missing:state==='missing',exitCode:Number(value),previous:pane.hookState});
  }
  if (state === 'returned') {
    document.dispatchEvent(new CustomEvent('workbench-agent-returned', { detail: pane.id }));
  }
  if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
  window.hermitAgentStrip?.syncPane?.(pane);
}
// 셸 없이 띄운 CLI가 끝났다: 프로세스 종료가 곧 복귀다. 실행마다 한 번만 처리한다.
function directAgentEnded(pane, code, lost = false) {
  if (!pane.direct || pane.directEnded) return;
  pane.directEnded = true;
  // 실행 서비스가 죽어 끝난 것은 CLI의 종료가 아니다(종료 코드를 모른다).
  if (!lost) applyAgentMarker(pane, 'returned', code ?? '');
  window.hermitPaneEnded?.show(pane);
}

function isAgentLauncher(launcher) {
  return hermitAgents.isAgent(launcher);
}
function siblingTabNames(tab) {
  const peers = tab.workArea ? [...tab.workArea.tabs] : dockTabs();
  return peers.filter(other => other !== tab && other.name).map(other => other.task?.name ?? other.name);
}
function computeTabBaseName(tab, cwd, launcher) {
  if (tab.customName) return tab.customName;
  if (tab.task) return tab.task.name;
  const profile = tab.profileId && window.hermitProfiles?.list().find(item => item.id === tab.profileId);
  if (profile && !profile.builtIn) return profile.name;
  if (tab.terminalTitle && isAgentLauncher(launcher)) return tab.terminalTitle;
  if (isShellLauncher(launcher) && cwd) {
    const folder = window.hermitTextUtils?.folderBaseName(cwd, cachedHomeDir);
    if (folder) return folder;
  }
  return window.hermitTextUtils?.shortProfileName(profile, paneTitle(launcher)) || paneTitle(launcher);
}
function refreshTabTitle(tab, cwd, launcher) {
  if (!tab || tab.task || tab.customName) return;
  const base = computeTabBaseName(tab, cwd, launcher);
  if (base === tab.baseName && tab.name) return;
  tab.baseName = base;
  tab.name = window.hermitTextUtils ? window.hermitTextUtils.uniqueTabTitle(base, siblingTabNames(tab)) : base;
  if (tab.workArea) renderWorkArea(tab.workArea);
  else renderSidebar();
}

// 상태 배지는 평소(연결됨)에는 숨기고, 연결 중·입력 대기·종료처럼 알아야 할 때만 보인다.
// U4-C: 'Claude 실행 중' 같은 중복 실행 알약은 탭 상태 아이콘이 대신하므로 화면에서 숨긴다.
function setPaneBadge(pane, text, kind = 'info') {
  pane.badge.textContent = text ?? '';
  const redundantRunning = kind === 'info' && typeof text === 'string' && /실행 중$/.test(text.trim());
  pane.badge.hidden = !text || redundantRunning;
  pane.badge.dataset.kind = kind;
}

// 터미널 탭 하나에는 터미널 하나만 둔다. 나란히 보려면 작업 영역을 분할한다(분할은 panels.js 트리 하나).
// session: 작업 세션의 에이전트 대화({ id }) — Codex는 codex resume, Claude Code는 이어 열기 또는 그 ID로 새 대화.
// T22 실행 서비스: 앱을 다시 켜면 서비스에 살아 있는 터미널을 탭 기록 ID(historyIdFor)로 찾아 새로 띄우지 않고 다시 붙는다.
// restoreWorkbenchLayout이 시작할 때 목록을 받아 두고, 탭의 첫 패인을 열 때 하나씩 가져간다(같은 터미널에 두 번 붙지 않게).
window.hermitServiceLive = (() => {
  let byHistory = new Map(), rest = [];
  return {
    async load() {
      const list = await api.serviceLive?.().catch(() => []) ?? [];
      byHistory = new Map(); rest = [];
      for (const item of list) {
        if (item.meta?.historyId && !byHistory.has(item.meta.historyId)) byHistory.set(item.meta.historyId, item);
        else rest.push(item);
      }
      return list.length;
    },
    peek: historyId => (historyId && byHistory.get(historyId)) || null,
    take(historyId) { const item = this.peek(historyId); if (item) byHistory.delete(historyId); return item; },
    // 배치에 없어 아무 탭도 가져가지 않은 터미널(배치 저장 전 꺼짐 등). keep에 든 기록 ID(나중에 붙을 작업 세션)는 남긴다.
    remaining(keep = new Set()) {
      const left = [...[...byHistory.values()].filter(item => !keep.has(item.meta.historyId)), ...rest];
      byHistory = new Map([...byHistory].filter(([key]) => keep.has(key)));
      rest = [];
      return left;
    }
  };
})();

// 셸 시작 진단: 첫 프롬프트를 기다리는 동안 패인 안 배너로 알린다(아래 watchShellStart). 기준 시간은 시험에서 줄일 수 있게 여기 둔다.
// (예전 3차 분석 B1의 알림 방식은 Charcoal 재설계의 배너로 바뀌었는데, 옛 함수가 같은 이름으로 남아 있었다.)
window.hermitShellStart = { showMs: 300, slowMs: 3000, stuckMs: 10000 };

async function openPane(tab, cwd, launcher, executable, session, behind = false) {
  const openedAt=performance.now();
  const openedWallAt=Date.now();
  // 다시 붙을 서비스 터미널: 탭의 첫 패인만(분할로 더한 패인은 새로 띄운다).
  const live = tab.attachLive ?? (!tab.panes.length && typeof historyIdFor === 'function' ? window.hermitServiceLive.take(historyIdFor(tab)) : null);
  delete tab.attachLive;
  const id = live?.id ?? crypto.randomUUID();
  const section = document.createElement('section');
  section.className = 'terminal-pane';
  section.dataset.paneId = id;
  section.setAttribute('aria-label', paneTitle(launcher) + ' 터미널');
  const badge = document.createElement('span');
  badge.className = 'pane-state';
  badge.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'pane-actions';
  const context = button('', () => showTerminalCopyMenu(pane, context));
  context.className = 'icon-button';
  context.title = '터미널 메뉴 (복사·지우기·결과)';
  context.setAttribute('aria-label', context.title);
  context.setAttribute('aria-haspopup', 'menu');
  setPanelIcon(context, 'more');
  // 작업 영역에서는 ⋯을 숨기고 탭 줄의 ⋯(패널 메뉴)가 터미널 동작까지 맡는다. 스크래치에서만 보인다.
  context.classList.add('pane-terminal-menu');
  actions.append(badge, context);
  const host = document.createElement('div');
  host.className = 'pane-screen';
  section.append(host);

  const palette = getComputedStyle(document.documentElement);
  // 글꼴·색·커서·스크롤백은 터미널 설정을 따른다(window.hermitTerminalConfig). 탭의 프로필 스킴이 있으면 그것을 쓴다.
  const configured = window.hermitTerminalConfig?.options({ tab }) ?? {
    scrollback: 10000, fontFamily: palette.getPropertyValue('--terminal-font').trim(), fontSize: 14, theme: terminalThemeFromCss()
  };
  const terminal = new Terminal({
    ...configured,
    windowsPty: { backend: 'conpty', ...(api.windowsBuild ? { buildNumber: api.windowsBuild } : {}) },
    // registerDecoration (command chips) is still a proposed API in xterm 6.
    allowProposedApi: true
  });
  const fit = new FitAddon.FitAddon();
  terminal.loadAddon(fit);
  const pane = { id, tab, cwd, launcher, section, host, terminal, fit, badge, actions, records: [], running: false, session, openedAt: openedWallAt };
  // U3: 맞춤을 미룬 패인(fitPane 참고)은 렌더러와 열·행 수가 어긋나 있어 특정 줄로 옮기면 1줄 밀린다.
  // 기록·검색 이동처럼 위치를 정해 옮길 때는 미뤘던 맞춤을 먼저 한다. 휠처럼 상대 이동은 그대로 둔다.
  const scrollToLine = terminal.scrollToLine.bind(terminal);
  // 크기를 바꾼 같은 작업 안에서 옮기면 xterm 스크롤 영역이 새 크기를 아직 몰라 다시 1줄 밀리므로, 다음 프레임에 한 번 더 맞춘다.
  terminal.scrollToLine = line => {
    const settled = pane.webglParked;
    if (settled) { pane.webglParked = false; fitPane(pane); }
    scrollToLine(line);
    if (settled) requestAnimationFrame(() => {
      const buffer = terminal.buffer.active, target = Math.min(line, buffer.baseY);
      if (panes.get(pane.id) === pane && buffer.type === 'normal' && Math.abs(buffer.viewportY - target) === 1) scrollToLine(target);
    });
  };
  tab.panes.push(pane);
  tab.activePane = pane;
  panes.set(id, pane);
  window.scheduleTerminalList?.();
  tab.host.append(section);
  setPaneBadge(pane, '연결 중');
  terminal.open(host);
  attachCommandSticky(pane);
  window.hermitCommandGutter?.attach(pane);
  // WebGL 렌더러(renderer/core/terminal-webgl.mjs). 없거나 실패하면 DOM 렌더러 그대로.
  window.hermitTerminalRenderer?.attach(pane);
  window.hermitTerminalFeatures?.attach(pane);
  window.hermitAgentStrip?.attach?.(pane);
  window.hermitCliStatus?.attach(pane);

  section.addEventListener('focusin', () => selectPane(pane));
  terminal.onTitleChange(title => {
    if (!isAgentLauncher(pane.launcher) || pane.tab.task || pane.tab.customName) return;
    const clean = String(title ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    if (!clean || /^(?:Administrator:\s*)?(?:Windows\s+PowerShell|Select\s+|[A-Za-z]:\\)/i.test(clean)) return;
    pane.tab.terminalTitle = clean.slice(0, 48);
    refreshTabTitle(pane.tab, pane.cwd, pane.launcher);
  });
  terminal.parser.registerOscHandler(777, data => {
    const [type, encodedCommand, succeeded, elapsed, exitCode] = data.split(';');
    if (type === 'workbench-directory') {
      try { pane.promptDirectory = new TextDecoder().decode(Uint8Array.from(atob(encodedCommand), c => c.charCodeAt(0))); }
      catch { pane.promptDirectory = ''; }
      if (pane.promptDirectory && isShellLauncher(pane.launcher)) refreshTabTitle(pane.tab, pane.promptDirectory, pane.launcher);
      return true;
    }
    if (type === 'workbench-agent') {
      applyAgentMarker(pane, encodedCommand, succeeded, elapsed);
      return true;
    }
    // 프롬프트가 그려졌다 = PSReadLine이 입력을 기다린다. Enter를 보내면(아래 onData) 명령이 돌기 시작한 것으로 본다.
    // Shift+Enter가 PSReadLine 줄 추가와 TUI 줄바꿈 중 무엇을 보낼지 이 값으로 고른다(terminal-config.mjs).
    if (type === 'workbench-prompt') {
      if (pane.promptLatencyMs == null) {
        pane.promptLatencyMs = Math.round(performance.now()-openedAt);
        shellStartReady(pane);
      }
      pane.atPrompt = true;
      shellStartReady(pane);
      if (pane.commandRunning) { pane.commandRunning = null; window.hermitWork?.signal(pane.id, { kind: 'command-end' }); window.scheduleTerminalList?.(); }
      window.hermitAgentStrip?.syncPane?.(pane, { onlyIfVisible: true });
    }
    const recorded = type === 'workbench-prompt' && recordCommand(pane, encodedCommand, {
      ok: succeeded === undefined ? undefined : succeeded === '1',
      duration: Number.isFinite(Number(elapsed)) && elapsed !== undefined ? Number(elapsed) : undefined,
      // 네이티브 명령의 종료 코드(prompt.ps1이 바뀌었을 때만 보낸다). 없으면 성공 0으로 본다.
      exitCode: /^-?\d+$/.test(exitCode ?? '') ? Number(exitCode) : undefined
    });
    if (recorded) window.hermitAgentStrip?.syncPane?.(pane, { onlyIfVisible: true });
    return recorded;
  });
  terminal.onData(data => {
    if (data !== '\x1b[I' && data !== '\x1b[O') {
      pane.inputRevision = (pane.inputRevision ?? 0) + 1;
      pane.collapseShellStartBanner?.();
      if (pane === currentPane()) noteActiveInputGrace();
    }
    if (pane.atPrompt && data.includes('\r')) {
      pane.atPrompt = false;
      // 터미널 모델의 "프로세스" 축: 프롬프트에서 Enter를 눌렀다 = 이 명령이 돌기 시작했다(끝나면 workbench-prompt가 지운다).
      pane.commandRunning = { text: typedCommand(pane), at: Date.now() };
      window.hermitWork?.signal(pane.id, { kind: 'command-start', detail: pane.commandRunning.text });
      window.scheduleTerminalList?.();
      window.hermitAgentStrip?.syncPane?.(pane, { onlyIfVisible: true });
    }
    if (pane.running) {
      api.input(pane.id, data).catch(report);
      // Broadcast Input 활성 시 다른 열린 분할 패인에도 동일 키 입력 전파
      if (broadcastActive && pane.tab?.workArea && typeof leaves === 'function') {
        for (const leaf of leaves()) {
          const other = leaf.workArea?.current?.activePane;
          if (other && other !== pane && other.running) api.input(other.id, data).catch(() => {});
        }
      }
    }
    if (pane.launcher === 'codex' || pane.launcher === 'claude' || pane.runId || pane.agentState === 'started') {
      document.dispatchEvent(new CustomEvent('workbench-terminal-input', { detail: { id: pane.id, data } }));
    }
  });

  if (behind) {
    // 뒤에서 여는 작업(다음 단계의 자동 시작 등): 보던 화면과 입력 중인 터미널을 그대로 두고, 크기는 그 칸에 보이는 터미널과 맞춘다.
    tab.activePane = pane;
    const seen = tab.workArea.current;
    if (seen?.panes?.length === 1 && seen.activePane) terminal.resize(seen.activePane.terminal.cols, seen.activePane.terminal.rows);
  } else selectPane(pane, true);
  fitPane(pane);
  scheduleFit();
  pane.host.hermitPane = pane;
  paneResizeObserver?.observe(pane.host);
  const { cols, rows } = terminal;
  pane.size = { cols, rows };
  // 다시 붙는 터미널은 메인 프로세스나 서비스가 출력을 재생하므로 저장해 둔 기록을 덧쓰지 않는다.
  if (live) delete tab.pendingHistory;
  // C1: 저장해 둔 이전 세션 기록을 새 셸보다 먼저 흐리게 쓴다(크기를 맞춘 뒤라야 구분선이 새 화면 바로 위에 온다).
  if (tab.pendingHistory) {
    const saved = tab.pendingHistory;
    delete tab.pendingHistory;
    const restore = window.hermitRestoreHistory;
    if (restore && saved.text) {
      // T11: 구분선 줄(화면 바로 위 스크롤백)에 표식을 단다. 새 세션 출력은 그 다음 줄부터 — 저장할 때 이전 기록과 나눈다.
      // 새 화면 첫 줄에 달면 ConPTY가 시작하며 화면을 지울 때(ED) xterm이 그 줄의 표식을 버린다.
      // DOM→WebGL 전환이나 scheduleFit으로 행 수가 몇 줄 늘어도 구분선이 보이는 화면으로 끌려 내려오지 않도록 rows+4를 쓰고,
      // 쓰기와 표식 등록이 끝난 뒤 PTY를 시작한다.
      await new Promise(resolve => terminal.write(restore.historyBlock(saved.text, restore.historyStamp(saved.savedAt), rows + 4), () => {
        if (panes.has(pane.id)) {
          const buffer = terminal.buffer.normal, here = buffer.baseY + buffer.cursorY;
          for (let row = here; row >= Math.max(0, here - 600); row--) {
            const line = buffer.getLine(row);
            if (!line || line.isWrapped) continue;
            let full = line.translateToString(true), end = row;
            while (buffer.getLine(end + 1)?.isWrapped) { end++; full += buffer.getLine(end).translateToString(true); }
            if (!full.trimEnd().startsWith('— 이전 세션 기록')) continue;
            pane.historyMarker = terminal.registerMarker(end - here);
            break;
          }
        }
        resolve();
      }));
      pane.restoredHistory = { savedAt: saved.savedAt };
    }
  }
  terminal.onWriteParsed(() => { pane.historyDirty = true; });
  try {
    const taskCfg = pane.tab?.task;
    const reservation = taskCfg?.modelReservation?.provider === launcher ? taskCfg.modelReservation : null;
    const nextCfg = pane.tab?.resumeConfig ?? reservation;
    delete pane.tab.resumeConfig;
    if (nextCfg) { pane.nextModel = nextCfg.model; pane.nextEffort = nextCfg.effort; }
    const localShell = !live && (launcher === 'shell' || launcher === 'pwsh');
    pane.noProfile = localShell && Boolean(tab.noProfile || window.hermitTerminalConfig?.get().skipPowerShellProfile);
    const launchOptions = (taskCfg?.model || taskCfg?.effort || taskCfg?.permission || nextCfg?.model || nextCfg?.effort || pane.noProfile)
      ? { model: nextCfg ? nextCfg.model : taskCfg?.model ?? null, effort: nextCfg ? nextCfg.effort : taskCfg?.effort ?? null, permission: taskCfg?.permission ?? nextCfg?.permission ?? null, ...(pane.noProfile ? { noProfile: true } : {}) }
      : undefined;
    // 셸 없이 직접 실행(실험, 기본 꺼짐). 실행 ID를 여기서 정해 훅·실행 기록·종료가 같은 실행을 가리키게 한다.
    const direct = !live && isAgentLauncher(launcher) && window.hermitTerminalConfig?.get().directAgent === true;
    if (localShell && !pane.shellReady) watchShellStart(pane);
    else if (!live && isAgentLauncher(launcher)) watchAgentStart(pane);
    const meta = { historyId: typeof historyIdFor === 'function' ? historyIdFor(tab) ?? null : null, profileId: tab.profileId ?? null, taskId: tab.task?.id ?? null,
      ...(pane.noProfile ? { noProfile: true } : {}) };
    let started;
    if (live) {
      const attached = await api.serviceAttach(id);
      started = { ...attached.meta?.launch, direct: attached.meta?.direct };
      pane.attachedLive = true;
      // 서비스 쪽 크기를 이 패인에 맞춘다(재생이 끝난 뒤 다시 그리게).
      api.resize(id, cols, rows).catch(() => {});
    } else started = await api.spawn(id, cwd, cols, rows, launcher, executable, session ?? undefined,
      direct ? { ...launchOptions, direct: true, runId: crypto.randomUUID() } : launchOptions, meta);
    // U6-B: 실제로 붙은 시작 권한(못 붙였으면 null → 'CLI 기본 권한').
    if (!live && reservation && panes.has(id) && !pane.exited && taskCfg.modelReservation === reservation) {
      delete taskCfg.modelReservation;
      persist();
    }
    pane.launchConfig = {model:started?.model,effort:started?.effort};
    pane.launchPermission = started?.permission ?? null;
    // 고른 모델·추론·권한 가운데 CLI에 넘기지 못한 것. 고른 대로 시작한 것처럼 보이지 않게 알린다.
    pane.launchDropped = window.hermitHandoffTarget?.droppedText(started?.dropped) ?? '';
    if (pane.launchDropped) toast(launcherName(launcher, true) + ' · ' + pane.launchDropped, { kind: 'warn', timeout: 8000, eventKey: 'launch-dropped:' + pane.id });
    if (started?.direct && panes.has(id)) {
      pane.direct = started.direct;
      applyAgentMarker(pane, 'started', launcher, started.direct);
      if (pane.exited) directAgentEnded(pane, pane.exitCode);
    } else if (direct && started?.directReason) {
      toast(launcherName(launcher, true) + '을(를) 직접 실행하지 못해 PowerShell로 열었습니다 · ' + started.directReason, { eventKey: 'direct-fallback:' + launcher + ':' + started.directReason });
    }
    pane.wantedPermission = launchOptions?.permission ?? null;
    if (!panes.has(id)) {
      await api.close(id);
      return;
    }
    if (!pane.exited) {
      pane.running = true;
      // 실행 기록에 올리는 사용자 정의 CLI: 시작을 알린다(끝은 PTY 종료로 main이 닫는다).
      if (launcher === 'custom' && executable?.track) {
        api.runReport({ kind: 'run-start', paneId: id, agent: 'custom', label: executable.label, cwd, taskId: pane.tab.task?.id }).catch(() => {});
      }
      if (!pane.agentState) setPaneBadge(pane, ['shell', 'pwsh', 'wsl'].includes(launcher) ? null : launcherName(launcher, true) + ' 시작 중');
      if (active === pane.tab) fitPane(pane);
    }
  } catch (error) {
    if (!panes.has(id)) return;
    setPaneBadge(pane, '연결 실패', 'error');
    terminalMessage(pane, error.message);
    pane.exited = true;
    window.hermitWork?.signal(pane.id, { kind: 'process-exit' });
  }
  if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
  onWorkspaceLayoutChanged?.();
  window.scheduleTerminalList?.();
  return pane;
}

// setup(tab): 탭바에 붙기 전에 이름·작업을 정한다(작업 세션 탭이 'Claude 1' 같은 이름으로 잠깐 보이지 않게).
function openTab(group, cwd = group.path, launcher = 'shell', executable, session, area, activate = true, setup) {
  const host = document.createElement('div');
  host.className = 'terminal-tab';
  const tab = { id: crypto.randomUUID(), name: '', group, host, panes: [], activePane: null };
  group.tabs.push(tab);
  tabs.set(tab.id, tab);
  setup?.(tab);
  if (!tab.task && !tab.customName) {
    const base = computeTabBaseName(tab, cwd, launcher);
    tab.baseName = base;
    const peers = area ? [...area.tabs].filter(other => other !== tab && other.name).map(other => other.task?.name ?? other.name) : siblingTabNames(tab);
    tab.name = window.hermitTextUtils ? window.hermitTextUtils.uniqueTabTitle(base, peers) : base;
  }
  if (area) attachWorkAreaTab(tab, area, activate);
  else {
    if (!activate) host.hidden = true;
    byId('terminals').append(host);
  }
  if (activate) selectTab(tab);
  const behind = !activate && Boolean(tab.task && area?.current && area.current !== tab);
  return openPane(tab, cwd, launcher, executable, session, behind);
}

function terminalFolderKey(path) {
  return path?.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

function findFolderPane(path, dockOnly = false) {
  const key = terminalFolderKey(path);
  return [...panes.values()].reverse().find(pane => !pane.exited && (!dockOnly || !pane.tab.workArea) &&
    terminalFolderKey(pane.cwd) === key);
}

// The floating terminal is global, so it lists every floating shell regardless of the task in front.
function dockTabs() {
  return [...tabs.values()].filter(tab => !tab.workArea);
}

function dockPane() {
  if (scratchCurrent && tabs.has(scratchCurrent.id) && !scratchCurrent.workArea) return scratchCurrent.activePane;
  return active && !active.workArea ? active.activePane : null;
}

// area를 주면 작업 영역의 탭으로, 아니면 플로팅 터미널에 연다.
function openWorkspace(path, launcher = 'shell', session, executable, area, activate = true, setup) {
  const key = terminalFolderKey(path);
  let group = groups.get(key);
  if (!group) {
    const name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
    group = { name, path, tabs: [] };
    groups.set(key, group);
  }
  return openTab(group, path, launcher, executable, session, area, activate, setup);
}

function shellStartReady(pane) {
  if (!pane) return;
  pane.shellReady = true;
  pane.shellStartPending = false;
  window.hermitWork?.signal(pane.id, { kind: 'shell-ready' });
  pane.cancelShellStart?.();
  window.scheduleTerminalList?.();
}

// 에이전트 탭은 셸이 뜬 뒤에야 CLI가 뜬다. 그동안도 목록에 '시작 중'으로 보인다(P1-1).
// CLI가 뜨면 실행 기록의 상태가 이어받으므로 여기서는 못 떴을 때만 끈다. 표지가 끝내 오지 않으면 20초 뒤 끈다.
function watchAgentStart(pane) {
  if (pane.shellReady || pane.exited) return;
  pane.shellStartPending = true;
  window.hermitWork?.signal(pane.id, { kind: 'shell-pending' });
  window.scheduleTerminalList?.();
  const timer = setTimeout(() => { if (panes.has(pane.id) && !pane.exited) agentStartDone(pane); }, 20000);
  pane.cancelShellStart = () => clearTimeout(timer);
}
function agentStartDone(pane) {
  if (!pane.shellStartPending) return;
  pane.cancelShellStart?.();
  pane.shellStartPending = false;
  window.hermitWork?.signal(pane.id, { kind: 'shell-ready' });
  window.scheduleTerminalList?.();
}

function watchShellStart(pane) {
  if (!pane || pane.shellReady || pane.exited) return;
  pane.shellStartPending = true;
  window.hermitWork?.signal(pane.id, { kind: 'shell-pending' });
  pane.shellStartAt = Date.now();
  pane.shellStartElapsedMs = 0;
  let banner = null;
  let msgEl = null;
  let actionsEl = null;
  let showTimer = 0;
  let elapsedTimer = 0;
  let dismissed = false;

  const ensureBanner = () => {
    if (banner || !pane.section?.isConnected || pane.shellReady || pane.exited || dismissed) return;
    banner = document.createElement('div');
    banner.className = 'shell-start-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    msgEl = document.createElement('span');
    msgEl.className = 'shell-start-msg';
    msgEl.textContent = '셸 시작 중… 첫 프롬프트를 기다리는 중입니다.';
    actionsEl = document.createElement('span');
    actionsEl.className = 'shell-start-actions';
    actionsEl.hidden = true;
    const waitBtn = document.createElement('button');
    waitBtn.type = 'button';
    waitBtn.className = 'shell-start-btn';
    waitBtn.textContent = '계속 기다리기';
    waitBtn.onclick = () => { dismissed = true; cleanup(); };
    actionsEl.append(waitBtn);
    if (!pane.noProfile) {
      const noProfBtn = document.createElement('button');
      noProfBtn.type = 'button';
      noProfBtn.className = 'shell-start-btn primary';
      noProfBtn.textContent = '프로필 없이 새 셸 열기';
      noProfBtn.onclick = () => {
        window.newShellTabNoProfile?.(pane.cwd, pane.tab?.workArea, pane.launcher);
      };
      actionsEl.append(noProfBtn);
    }
    banner.append(msgEl, actionsEl);
    const strip = pane.section.querySelector('.agent-strip');
    if (strip) strip.before(banner);
    else pane.section.append(banner);
  };

  const cleanup = () => {
    if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = 0; }
    if (banner) { banner.remove(); banner = null; }
    pane.cancelShellStart = null;
    pane.collapseShellStartBanner = null;
  };

  pane.cancelShellStart = cleanup;
  pane.collapseShellStartBanner = () => {
    if (banner) banner.dataset.compact = 'true';
  };

  const limits = window.hermitShellStart;
  showTimer = setTimeout(() => {
    showTimer = 0;
    if (pane.shellReady || pane.exited || !panes.has(pane.id)) { cleanup(); return; }
    ensureBanner();
    elapsedTimer = setInterval(() => {
      if (pane.shellReady || pane.exited || !panes.has(pane.id)) { cleanup(); return; }
      const elapsed = Date.now() - pane.shellStartAt;
      const phase = ms => ms >= limits.stuckMs ? 2 : ms >= limits.slowMs ? 1 : 0;
      const prevPhase = phase(pane.shellStartElapsedMs);
      pane.shellStartElapsedMs = elapsed;
      const nextPhase = phase(elapsed);
      if (elapsed >= limits.slowMs && msgEl) {
        const waited = window.hermitTime.durationText(elapsed);
        msgEl.textContent = elapsed >= limits.stuckMs
          ? `첫 프롬프트 대기 ${waited} · 프로필 로딩 중일 수 있습니다. 현재 셸은 유지합니다.`
          : `첫 프롬프트 대기 중 (${waited})`;
      }
      if (elapsed >= limits.stuckMs && actionsEl) actionsEl.hidden = false;
      if (nextPhase !== prevPhase) {
        window.scheduleTerminalList?.();
        window.hermitAgentStrip?.syncPane?.(pane, { onlyIfVisible: true });
      }
    }, Math.min(500, Math.max(50, limits.slowMs)));
  }, limits.showMs);
}

window.newShellTabNoProfile = async (cwd, area = workAreaFor(), launcher = 'shell') => {
  const safeLauncher = launcher === 'pwsh' ? 'pwsh' : 'shell';
  const targetCwd = cwd || currentPane()?.promptDirectory || workFolder() || await api.home();
  return openWorkspace(targetCwd, safeLauncher, undefined, undefined, area, true, tab => {
    tab.noProfile = true;
    tab.customName = (safeLauncher === 'pwsh' ? 'PowerShell 7' : 'PowerShell') + ' (프로필 생략)';
  });
};

// 터미널의 에이전트가 더는 답할 수 없게 되었다(CLI 종료·셸 종료·터미널 닫기). 오케스트레이션 단계가 이 신호로 끝난다(F-19).
function announceAgentGone(pane, reason, exitCode = null) {
  const task = pane.tab?.task;
  // 작업을 새 탭으로 다시 연 뒤 예전 탭을 닫는 경우: 작업은 새 탭에서 이어지므로 끝난 것이 아니다.
  const current = task && window.taskSessionInfo?.(task.id)?.pane;
  if (task && (!current || current === pane)) document.dispatchEvent(new CustomEvent('hermit-agent-gone', { detail: { pane, task, reason, exitCode } }));
}

function disposePane(pane) {
  pane.cancelShellStart?.();
  pane.cancelInitialPrompt?.();
  if (pane._bgChunks?.length) {
    const dropped = pane._bgChunks.reduce((n, s) => n + s.length, 0);
    pane._bgChunks.length = 0;
    if (dropped) api.ptyAck?.(pane.id, dropped);
  }
  hiddenOutputPanes.delete(pane);
  outputFeedQueue.delete(pane);
  paneResizeQueue.delete(pane);
  paneResizeObserver?.unobserve(pane.host);
  delete pane.host.hermitPane;
  pane.historyMarker?.dispose();
  window.hermitDeliveries?.detach(pane.id);
  panes.delete(pane.id);
  window.hermitWork?.remove(pane.id);
  announceAgentGone(pane, 'closed');
  if (window.hermitReviewPin?.pinnedId?.() === pane.id) window.hermitReviewPin.onClose();
  window.hermitModelSwitch?.clearPane?.(pane.id);
  pane.prompt?.marker.dispose();
  pane.records.forEach(disposeRecord);
  window.hermitPortBanner?.clear(pane);
  window.hermitAgentDetector?.clear(pane);
  window.hermitQuotaWatch?.clear(pane);
  window.hermitAgentStrip?.detach?.(pane);
  window.hermitRecapBar?.detach?.(pane);
  window.hermitTerminalRenderer?.release?.(pane);
  pane.disposeCliStatus?.();
  pane.terminal.dispose();
  pane.actions.remove();
  pane.section.remove();
  api.close(pane.id).catch(report);
}

function removeTab(tab) {
  tabs.delete(tab.id);
  tab.group.tabs.splice(tab.group.tabs.indexOf(tab), 1);
  tab.host.remove();
  removeWorkAreaTab(tab);
}

// 에이전트가 작업 중이면 확인을 받는다. 대화는 CLI가 세션 파일에 이미 써 두어 다시 열면 이어진다.
async function closeTab(tab, { confirm = true } = {}) {
  if (!tab.panes) return closeDocumentTab(tab);
  const working = tab.panes.find(pane => !pane.exited && pane.hookState === 'working');
  if (confirm && working && !await confirmAction({
    title: launcherName(working.launcher) + '가 작업 중입니다',
    target: tab.name + '\n' + working.cwd,
    result: '터미널을 닫으면 진행 중인 응답이 중단됩니다.',
    note: '대화 기록은 남아 있어 작업을 다시 열면 이어서 할 수 있습니다.',
    confirmLabel: '닫기', danger: true
  })) return false;
  const area = tab.workArea;
  const wasActive = active === tab;
  const wasScratchCurrent = scratchCurrent === tab;
  const neighbor = wasScratchCurrent && !window.scratchNotes?.current ? window.scratchNotes?.neighbor(tab) : null;
  tab.panes.forEach(disposePane);
  removeTab(tab);
  if (wasScratchCurrent) {
    scratchCurrent = neighbor?.panes ? neighbor : dockTabs().at(-1) ?? null;
    if (scratchCurrent && !window.scratchNotes?.current) scratchCurrent.host.hidden = false;
  }
  if (neighbor?.icon === 'note') window.scratchNotes.show(neighbor);
  else if (wasActive) {
    const current = area?.current === tab ? null : area?.current;
    if (current && !current.panes) { selectTab(null); activateWorkAreaTab(current); }
    else selectTab(current ?? (area ? [...tabs.values()].reverse().find(item => item.workArea?.current === item) : scratchCurrent) ?? null);
  } else {
    byId('empty-terminal').hidden = dockTabs().length > 0;
  }
  renderSidebar();
  window.scheduleTerminalList?.();
  return true;
}

// 터미널에서 실행한 에이전트 CLI의 표시 이름.
function launcherName(launcher, short = false) {
  return (short ? hermitAgents.short(launcher) : hermitAgents.name(launcher)) || paneTitle(launcher);
}

function closePane(pane, options) {
  return closeTab(pane.tab, options);
}

// 출력 감지기(포트 배너·패턴 워처·한도 감지·agy 소진)는 xterm 쓰기 핫패스에서 떼어 짧게 모아 한 번에 돈다.
// 키 에코 한 글자마다 정규식 검사를 동기로 돌리지 않는다. 모은 글이 넘치면 최근 128KB만 본다.
const outputFeedQueue = new Map();
let outputFeedTimer = 0;
function flushOutputFeeds() {
  outputFeedTimer = 0;
  const iter = outputFeedQueue.entries().next();
  if (iter.done) return;
  const [pane, text] = iter.value;
  outputFeedQueue.delete(pane);
  if (panes.has(pane.id)) {
    try {
      window.hermitPortBanner?.feed(pane, text);
      window.hermitOutputWatcher?.feed(pane, text);
      window.hermitQuotaWatch?.feed(pane, text);
      window.hermitAgentDetector?.feed(pane, text);
      if ((window.hermitTerminalConfig?.runningAgent(pane) ?? pane.launcher) === 'agy') window.hermitAgentUsage?.feedAgyOutput(pane, text);
    } catch (error) { console.error(error); }
  }
  if (outputFeedQueue.size) outputFeedTimer = setTimeout(flushOutputFeeds, 24);
}
function queueOutputFeed(pane, data) {
  const previous = outputFeedQueue.get(pane);
  let next = previous ? previous + data : data;
  if (next.length > 32768) next = next.slice(-32768);
  outputFeedQueue.set(pane, next);
  if (!outputFeedTimer) outputFeedTimer = setTimeout(flushOutputFeeds, 40);
}

// 06: 숨은 패인의 대량 출력을 32KB 이하 안전한 조각(UTF-16 서로게이트·ESC 보존)으로 나눠
// 라운드로빈으로 공정하게 공급해 메인 스레드 정지와 활성 입력 에코 지연을 막는다.
const hiddenOutputPanes = new Set();
let bgFlushTimer = 0;
let activeInputGraceUntil = 0;

function noteActiveInputGrace() {
  activeInputGraceUntil = performance.now() + 40;
}

function isPaneVisible(pane) {
  if (!pane) return false;
  if (pane === currentPane()) return true;
  const tab = pane.tab;
  if (!tab || tab.activePane !== pane) return false;
  return !tab.workArea || tab.workArea.active === tab;
}

function safeSliceLimit(str, limit = 32768) {
  if (str.length <= limit) return str.length;
  let cut = limit;
  const lastEsc = str.lastIndexOf('\x1b', cut - 1);
  if (lastEsc > cut - 32 && lastEsc > 0) cut = lastEsc;
  const code = str.charCodeAt(cut - 1);
  if (code >= 0xD800 && code <= 0xDBFF) cut -= 1;
  return cut > 0 ? cut : limit;
}

function takeHiddenSlice(pane, limit = 32768) {
  if (!pane?._bgChunks?.length) return '';
  let head = pane._bgChunks[0];
  if (head.length <= limit) {
    let out = pane._bgChunks.shift();
    while (pane._bgChunks.length && out.length + pane._bgChunks[0].length <= limit) {
      out += pane._bgChunks.shift();
    }
    return out;
  }
  const cut = safeSliceLimit(head, limit);
  pane._bgChunks[0] = head.slice(cut);
  return head.slice(0, cut);
}

function flushHiddenPaneAll(pane) {
  if (!pane?._bgChunks?.length) return;
  const id = pane.id;
  const buf = pane.terminal?.buffer?.active;
  const atBottom = buf ? buf.viewportY >= buf.baseY : false;
  const joined = pane._bgChunks.length === 1 ? pane._bgChunks[0] : pane._bgChunks.join('');
  pane._bgChunks.length = 0;
  hiddenOutputPanes.delete(pane);
  if (!joined) return;
  pane.terminal.write(window.hermitMapTerminalOutput?.(pane, joined) ?? joined, () => {
    api.ptyAck?.(id, joined.length);
    // 쓰기가 끝나기 전에 패인이 닫혔으면(panes에서 빠짐) 해제된 xterm을 건드리지 않는다.
    if (atBottom && panes.get(id) === pane) pane.terminal.scrollToBottom();
  });
  pane.lastOutputAt = Date.now();
  pane.outputCount = (pane.outputCount ?? 0) + 1;
  queueOutputFeed(pane, joined);
}
window.flushHiddenPaneOutput = flushHiddenPaneAll;

function scheduleBgFlush(delayMs = 0) {
  if (bgFlushTimer || !hiddenOutputPanes.size) return;
  bgFlushTimer = setTimeout(() => {
    bgFlushTimer = 0;
    if (!hiddenOutputPanes.size) return;
    const now = performance.now();
    if (activeInputGraceUntil > now) {
      scheduleBgFlush(Math.min(20, Math.ceil(activeInputGraceUntil - now)));
      return;
    }
    const queue = [...hiddenOutputPanes];
    const pane = queue[0];
    hiddenOutputPanes.delete(pane);
    if (!panes.has(pane.id) || !pane._bgChunks?.length) {
      if (hiddenOutputPanes.size) scheduleBgFlush(0);
      return;
    }
    if (isPaneVisible(pane)) {
      flushHiddenPaneAll(pane);
      if (hiddenOutputPanes.size) scheduleBgFlush(0);
      return;
    }
    const slice = takeHiddenSlice(pane, 32768);
    if (pane._bgChunks.length) hiddenOutputPanes.add(pane);
    if (slice) {
      const id = pane.id;
      pane.terminal.write(window.hermitMapTerminalOutput?.(pane, slice) ?? slice, () => api.ptyAck?.(id, slice.length));
      pane.lastOutputAt = Date.now();
      pane.outputCount = (pane.outputCount ?? 0) + 1;
      queueOutputFeed(pane, slice);
    }
    if (hiddenOutputPanes.size) scheduleBgFlush(4);
  }, delayMs);
}

api.onData((id, data) => {
  const pane = panes.get(id);
  // xterm이 다 쓴 뒤 main에 알린다(PTY 흐름 제어, main/pty-pump.cjs). 닫힌 터미널 몫은 바로 갚는다.
  if (!pane) { api.ptyAck?.(id, data.length); return; }
  const visible = isPaneVisible(pane);
  if (visible) {
    if (pane._bgChunks?.length) flushHiddenPaneAll(pane);
    pane.terminal.write(window.hermitMapTerminalOutput?.(pane, data) ?? data, () => api.ptyAck?.(id, data.length));
    pane.lastOutputAt = Date.now();
    pane.outputCount = (pane.outputCount ?? 0) + 1;   // 붙여 넣은 뒤 출력이 왔는지(pty-bridge 자동 제출 확인)
    window.hermitSidebarSparkline?.record(id, data.length);
    queueOutputFeed(pane, data);
    if (pane.shellStartPending && data.trim().length > 0) pane.collapseShellStartBanner?.();
    if (pane === currentPane() && activeInputGraceUntil > 0) {
      activeInputGraceUntil = 0;
      if (hiddenOutputPanes.size) scheduleBgFlush(0);
    }
  } else {
    (pane._bgChunks ??= []).push(data);
    hiddenOutputPanes.add(pane);
    window.hermitSidebarSparkline?.record(id, data.length);
    scheduleBgFlush(0);
  }
});
api.onExit((id, code, reason) => {
  const pane = panes.get(id);
  if (!pane) return;
  flushHiddenPaneAll(pane);
  pane.cancelShellStart?.();
  pane.shellStartPending = false;
  pane.running = false;
  pane.exited = true;
  pane.cancelInitialPrompt?.();
  window.hermitDeliveries?.detach(pane.id);
  pane.exitCode = code;
  pane.exitReason = reason ?? null;
  window.hermitWork?.signal(pane.id, { kind: 'process-exit', exitCode: code });
  announceAgentGone(pane, reason === 'service-lost' ? 'service-lost' : 'shell-exited', code);
  // T23: 실행 서비스가 비정상 종료되어 끝난 터미널. 자동으로 다시 실행하지 않는다.
  const lost = reason === 'service-lost';
  directAgentEnded(pane, code, lost);
  setPaneBadge(pane, lost ? '서비스 장애로 끝남' : '종료 ' + code, lost || code ? 'error' : 'info');
  window.hermitPortBanner?.clear(pane);
  window.hermitAgentDetector?.clear(pane);
  // 셸 없이 띄운 에이전트는 칸 아래 띠가 끝을 알린다.
  if (lost || !pane.direct) terminalMessage(pane, lost ? '실행 서비스가 비정상 종료되어 이 터미널이 끝났습니다. 자동으로 다시 실행하지 않습니다.' : '세션 종료 (' + code + ')');
  if (pane.tab.workArea) renderWorkArea(pane.tab.workArea);
  window.scheduleTerminalList?.();
  document.dispatchEvent(new CustomEvent('workbench-terminal-ended', { detail: id }));
});
new ResizeObserver(scheduleFit).observe(byId('terminals'));
new ResizeObserver(scheduleFit).observe(byId('panel-tree'));


// 터미널 열기 대화상자: 도구(셸·에이전트 CLI)와 위치(새 탭·오른쪽·아래), 시작 폴더를 고른다.
let launcherFile;
let launchProbeEpoch = 0;
async function checkLauncher(explicit, refresh = false) {
  const epoch = ++launchProbeEpoch;
  const tool = byId('launch-kind').value;
  const submit = byId('launch-dialog').querySelector('button[type=submit]');
  const info = byId('launcher-info');
  const controls = ['retry-launcher', 'browse-launcher', 'launcher-help'].map(byId);
  controls.forEach(control => { control.hidden = true; });
  launcherFile = null;
  const agent = hermitAgents.isAgent(tool);
  submit.disabled = agent;
  info.textContent = agent ? '실행 환경 확인 중…' : '';
  if (!agent) return;
  let result;
  try {
    result = await api.agentProbe(tool, launchDirectory, explicit ?? localStorage.getItem('agent-exe-' + tool), refresh);
  } catch (error) {
    if (epoch === launchProbeEpoch) info.textContent = error.message;
  }
  if (epoch !== launchProbeEpoch) return;
  if (result) {
    launcherFile = result.file;
    if (explicit) localStorage.setItem('agent-exe-' + tool, explicit);
    info.textContent = result.version;
    submit.disabled = false;
  } else {
    if (info.textContent === '실행 환경 확인 중…') info.textContent = tool + ' 실행 파일을 찾거나 실행하지 못했습니다.';
    controls[0].hidden = controls[1].hidden = false;
    controls[2].hidden = tool !== 'claude';
  }
}
byId('launch-kind').onchange = () => checkLauncher();
byId('retry-launcher').onclick = () => checkLauncher(undefined, true);
byId('browse-launcher').onclick = async () => {
  try {
    const executable = await api.agentBrowse();
    if (executable && byId('launch-dialog').open) await checkLauncher(executable);
  } catch (error) { report(error); }
};
byId('launcher-help').onclick = event => {
  event.preventDefault();
  api.claudeHelp().catch(report);
};

let launchArea;
let launchDirectory;
// 터미널 열기: 도구(셸·에이전트), 위치, 폴더, 그리고 새 worktree에서 열지 고른다. folder를 주면 그 폴더로 시작한다.
function openLaunchDialog(area = workAreaFor(), folder, { worktree = false } = {}) {
  launchArea = area;
  launchDirectory = folder ?? area.current?.activePane?.cwd ?? area.current?.cwd ?? workFolder();
  if (!launchDirectory) return api.home().then(home => openLaunchDialog(area, home, { worktree }));
  byId('launch-cwd').textContent = launchDirectory;
  byId('launch-kind').value = 'shell';
  byId('launch-position').value = 'tab';
  byId('launch-worktree').checked = worktree;
  byId('launch-worktree-note').hidden = !worktree;
  byId('launch-error').hidden = true;
  byId('launch-dialog').showModal();
  checkLauncher();
}
byId('launch-worktree').onchange = () => {
  byId('launch-worktree-note').hidden = !byId('launch-worktree').checked;
  byId('launch-error').hidden = true;
};
// 스크래치의 +: 새 탭 선택 화면을 연다. 바로 셸이 필요하면 Ctrl+Shift+`.
byId('open-terminal').onclick = event => {
  const trigger = event.currentTarget;
  const esc = e=>{if(e.key==='Escape') {contextMenu.hidePopover();trigger.focus();}};
  contextMenu.addEventListener('keydown',esc);
  contextMenu.addEventListener('beforetoggle',function cleanup(e){
    if(e.newState!=='closed') return;
    contextMenu.removeEventListener('keydown',esc);
    contextMenu.removeEventListener('beforetoggle',cleanup);
  });
  if (!dockTabs().length && !window.scratchNotes?.current) return openScratchChooser();
  const r = trigger.getBoundingClientRect();
  const menu = entries => showContextMenu(entries,r.left,r.bottom,'스크래치 새 탭');
  const choices = id => [...byId(id).querySelectorAll('button')].map(btn=>[btn.querySelector('span:nth-child(2)')?.textContent || btn.innerText || btn.textContent,()=>btn.click()]);
  renderScratchChooser();
  menu([
    ['새 터미널 ›',()=>menu(choices('scratch-shell-choices'))],
    ['새 Markdown 메모',()=>newNote('scratch')],
    ['기존 메모 열기',()=>showMarkdownNotes('scratch')],
    null,['에이전트 실행 ›',()=>menu(choices('scratch-agent-choices'))],
    ['웹 미리보기 · 작업 영역',()=>openPreviewPanel()],
    ...window.scratchNotes.recent()
  ]);
};
byId('scratch-tabs').addEventListener('keydown',event=>{
  const nodes = [...event.currentTarget.querySelectorAll('[role=tab]')];
  const i = nodes.indexOf(event.target);
  if (i<0) return;
  const index = {ArrowLeft:(i+nodes.length-1)%nodes.length,ArrowRight:(i+1)%nodes.length,Home:0,End:nodes.length-1}[event.key];
  if (index==null) return;
  event.preventDefault();
  nodes[index].click();
  byId('scratch-tabs').querySelector('[aria-selected=true]')?.focus();
});
byId('browse-cwd').onclick = async () => {
  try {
    const directory = await api.folder();
    if (directory && byId('launch-dialog').open) {
      launchDirectory = directory;
      byId('launch-cwd').textContent = directory;
      checkLauncher();
    }
  } catch (error) { report(error); }
};
byId('cancel-launch').onclick = () => byId('launch-dialog').close('cancel');
byId('launch-dialog').querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const cwd = launchDirectory;
  const launcher = byId('launch-kind').value;
  const position = byId('launch-position').value;
  if (hermitAgents.isAgent(launcher) && !launcherFile) return;
  const executable = launcherFile ?? undefined;
  const area = launchArea && panelTree.contains(launchArea.panel) ? launchArea : workAreaFor();
  if (byId('launch-worktree').checked) {
    // worktree를 만드는 동안 화면을 열어 두고, 실패하면 이유를 보인다(Git 저장소가 아니면 만들 수 없다).
    const submit = byId('launch-dialog').querySelector('button[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    byId('launch-error').hidden = true;
    try {
      if (executable && hermitAgents.isAgent(launcher)) localStorage.setItem('agent-exe-' + launcher, executable);
      await openWorktreeTerminal({ folder: cwd, launcher, area, position });
      byId('launch-dialog').close();
    } catch (error) {
      byId('launch-error').textContent = ipcMessage(error) + ' 체크를 끄면 선택한 폴더에서 바로 엽니다.';
      byId('launch-error').hidden = false;
    } finally { submit.disabled = false; }
    return;
  }
  byId('launch-dialog').close();
  try {
    if (position === 'tab') await openWorkspace(cwd, launcher, undefined, executable, area);
    else {
      const pane = await openWorkspace(cwd, launcher, undefined, executable, null, false);
      if (pane && panes.has(pane.id)) {
        placeWorkspacePanel(mountTerminalPanel(pane), area.panel, position);
        selectTab(pane.tab, true);
      }
    }
  } catch (error) { report(error); }
};

function readTerminalRows(buffer, start, count) {
  let text = '';
  const end = Math.min(start + count, buffer.length);
  for (let index = start; index < end; index++) {
    const line = buffer.getLine(index);
    if (!line) continue;
    if (index > start && !line.isWrapped) text += '\n';
    text += line.translateToString(index + 1 === end || !buffer.getLine(index + 1)?.isWrapped);
  }
  return text.trimEnd();
}

function recentContext(pane) {
  const buffer = pane.terminal.buffer.active;
  const alternate = buffer.type === 'alternate';
  let end = buffer.length;
  if (!alternate) {
    const cursor = buffer.baseY + buffer.cursorY;
    while (end > cursor + 1 && !buffer.getLine(end - 1)?.translateToString(true).trim()) end--;
  }
  const start = Math.max(0, end - (alternate ? pane.terminal.rows : 200));
  return { text: readTerminalRows(buffer, start, end - start), alternate };
}

function showRecentContext(pane) {
  const { text, alternate } = recentContext(pane);
  byId('context-note').textContent = paneTitle(pane.launcher) + (alternate
    ? ' · 현재 화면' : ' · 터미널 최근 최대 200줄');
  byId('context-text').value = text;
  byId('copy-context').disabled = !text;
  byId('context-dialog').showModal();
};
byId('context-text').oninput = () => {
  byId('copy-context').disabled = !byId('context-text').value.trim();
};
byId('copy-context').onclick = async () => {
  try {
    await api.copy(byId('context-text').value);
    byId('context-dialog').close();
    status('미리보기 내용을 복사했습니다.');
  } catch (error) { report(error); }
};




function editInline(label, save) {
  const input = document.createElement('input');
  input.className = 'inline-title';
  input.value = label.textContent;
  input.maxLength = 60;
  input.setAttribute('aria-label', '이름 변경');
  label.after(input);
  label.hidden = true;
  let finished = false;
  let saveAfterComposition = false;

  const finish = accept => {
    if (finished) return;
    finished = true;
    const name = input.value.trim();
    input.remove();
    label.hidden = false;
    if (accept && name) save(name);
  };

  input.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') saveAfterComposition = true;
      if (event.key === 'Escape') saveAfterComposition = false;
      return;
    }
    if (!['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    finish(event.key === 'Enter');
  };
  input.addEventListener('compositionend', () => {
    if (saveAfterComposition) requestAnimationFrame(() => finish(true));
    saveAfterComposition = false;
  });
  input.onblur = () => finish(true);
  input.focus();
  input.select();
}

function renameTab(tab, name) {
  // 채팅 탭과 아직 띄우지 않은 셸 탭은 터미널 목록(tabs)에 없지만 작업 영역의 탭이다.
  if (!tabs.has(tab.id) && !tab.workArea) return;
  tab.customName = name;
  tab.baseName = name;
  tab.name = name;
  if (tab.workArea) renderWorkArea(tab.workArea);
  if (!tab.workArea) renderSidebar();
  onWorkspaceLayoutChanged?.();
}


function selectedText() {
  return filteredResults().filter(record => record.selected).map(record => record.text).join('\r\n\r\n');
}
byId('results-search').oninput = byId('results-scope').onchange = renderResults;
// 좁은 검토 패널(새 화면): 찾기 칸이 잘리는 대신 단추로 접어 두고, 누르면 그 줄을 찾기 칸이 쓴다. Esc는 단추로 돌아간다(U14).
byId('results-search-open').onclick = () => { byId('results-filter').dataset.searching = 'true'; byId('results-search').focus(); };
byId('results-search').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || byId('results-filter').dataset.searching !== 'true') return;
  event.preventDefault();
  event.stopPropagation();
  delete byId('results-filter').dataset.searching;
  if (byId('results-search').value) { byId('results-search').value = ''; renderResults(); }
  byId('results-search-open').focus();
});
byId('results-search').addEventListener('blur', () => { if (!byId('results-search').value.trim()) delete byId('results-filter').dataset.searching; });
byId('select-all').onclick = () => {
  const records = filteredResults();
  const select = !records.every(record => record.selected);
  for (const record of records) {
    record.selected = select;
    refreshRecordChip(record);
  }
  renderResults();
};
byId('copy').onclick = async () => {
  try {
    await api.copy(selectedText());
    byId('results-feedback').textContent = '클립보드에 복사했습니다. Esc로 선택을 해제합니다.';
    toast('선택한 결과를 복사했습니다 (Esc로 선택 해제)', { kind: 'info', timeout: 2200 });
  } catch (error) { report(error); }
};
byId('save').onclick = async () => {
  try {
    if (await api.save(selectedText())) byId('results-feedback').textContent = '결과를 저장했습니다.';
  } catch (error) { report(error); }
};
byId('clear-results')?.addEventListener('click', event => {
  if (window.hermitReviewPin?.hasClosedPin()) return;
  const pane = window.hermitReviewPin?.getPane() ?? currentPane();
  if (pane?.records?.length) showRecordsMenu(pane, event.currentTarget);
});
byId('compare-results')?.addEventListener('click', () => {
  const picked = filteredResults().filter(r => r.selected);
  if (picked.length !== 2 || !window.hermitResultUtils?.simpleLineDiff) return;
  const [first, second] = picked;
  const beforeOut = resultCopyText(first, 'output');
  const afterOut = resultCopyText(second, 'output');
  const content = toolDialog('명령 결과 비교');
  const meta = document.createElement('p');
  meta.className = 'tool-muted';
  meta.textContent = '이전: ' + first.label + '  →  이후: ' + second.label;
  if (!beforeOut && !afterOut) {
    const empty = document.createElement('p');
    empty.className = 'tool-muted';
    empty.textContent = '두 명령 모두 비교할 출력이 없습니다.';
    content.append(meta, empty);
    return;
  }
  const diffRows = window.hermitResultUtils.simpleLineDiff(beforeOut, afterOut);
  const hasChanges = diffRows.some(r => r.kind !== 'same');
  if (!hasChanges) {
    const sameNote = document.createElement('p');
    sameNote.className = 'tool-muted';
    sameNote.textContent = '두 명령의 출력이 동일합니다 (차이 없음).';
    content.append(meta, sameNote);
  } else {
    content.append(meta);
  }
  const box = document.createElement('div');
  box.className = 'result-diff-view';
  for (const row of diffRows) {
    const line = document.createElement('div');
    line.className = 'result-diff-line';
    line.dataset.kind = row.kind;
    line.textContent = (row.kind === 'add' ? '+ ' : row.kind === 'del' ? '- ' : '  ') + row.text;
    box.append(line);
  }
  content.append(box);
});

// Drag the inner edge of either sidebar to resize it; double-click restores the default width.
for (const [id, variable] of [['workspaces-panel', '--workspaces-custom'], ['results-panel', '--results-custom']]) {
  const panel = byId(id);
  const key = 'workbench-width-' + id;
  const left = id === 'workspaces-panel';
  const apply = width => {
    if (width === null) document.body.style.removeProperty(variable);
    else document.body.style.setProperty(variable, width + 'px');
    scheduleFit();
  };
  const side = left ? 'left' : 'right';
  const nextUi = () => Boolean(window.hermitUi?.isNext() && window.hermitPanelFit);
  const widthKey = () => (nextUi() ? 'hermit-next-width-' + side : key); // 새 화면의 너비는 따로 둔다
  const clamp = width => nextUi() ? window.hermitPanelFit.clampPanelWidth(side, width, innerWidth) : Math.round(left
    ? Math.min(Math.max(width, 220), 420)
    : Math.min(Math.max(width, 280), Math.min(480, Math.max(280, Math.floor(innerWidth * 0.45)))));
  const restore = () => {
    const saved = nextUi() ? window.hermitPanelFit.savedPanelWidth(side, localStorage.getItem(widthKey()), localStorage.getItem(key)) : Number(localStorage.getItem(key));
    apply(saved ? clamp(saved) : null);
  };
  restore();
  document.addEventListener('hermit-ui-change', restore);
  const handle = document.createElement('div');
  handle.className = 'sidebar-resizer';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', (left ? '프로젝트' : '작업 검토') + ' 패널 너비');
  handle.title = '끌어서 너비 조절 · 두 번 클릭하면 기본 너비';
  const store = width => {
    apply(width);
    if (width !== null) localStorage.setItem(widthKey(), String(width));
    else if (nextUi()) localStorage.setItem(widthKey(), String(window.hermitPanelFit.nextWidthLimits[side].base)); // 옛 너비가 되살아나지 않게 기본값을 적는다
    else localStorage.removeItem(key);
  };
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    handle.dataset.resizing = '';
    document.body.classList.add('resizing-sidebar');
    const origin = panel.getBoundingClientRect();
    trackPointer(event, next => {
      store(clamp(left ? next.clientX - origin.left : origin.right - next.clientX));
    }, () => {
      delete handle.dataset.resizing;
      document.body.classList.remove('resizing-sidebar');
      if (nextUi()) fitSidebars(); // 끄는 동안에는 배치를 바꾸지 않고 놓은 뒤 한 번 정한다
    });
  });
  handle.ondblclick = () => { store(null); if (nextUi()) fitSidebars(); };
  handle.onkeydown = event => {
    const step = { ArrowLeft: left ? -16 : 16, ArrowRight: left ? 16 : -16 }[event.key];
    if (!step) return;
    event.preventDefault();
    store(clamp(panel.getBoundingClientRect().width + step));
  };
  panel.append(handle);
}

// 좌우 사이드바 접기: 제목줄의 토글 한 쌍(Alt+1·Alt+2, 터미널 안에서도 앱이 받는다)이 맡는다. window.toggleSidebar(id)로도 부른다.
const sidebarToggles = { 'workspaces-panel': 'window-project-toggle', 'results-panel': 'show-changes' };
const sidebarCollapse = {};
const sidebarAuto = {}; // id → { wanted: 사용자가 펼쳐 두기로 했나, set: 저장하지 않고 접기·펼치기 }
let forcedSidebar = null; // 좁은 창에서 사용자가 직접 펼친 패널
for (const id of ['workspaces-panel', 'results-panel']) {
  const panel = byId(id);
  const toggle = byId(sidebarToggles[id]);
  const key = 'collapsed-' + id;
  const content = panel.querySelectorAll('[data-sidebar-content]');
  const label = id === 'workspaces-panel' ? '왼쪽 목록' : '검토 패널';
  const shortcut = id === 'workspaces-panel' ? ' (Alt+1)' : ' (Alt+2)';
  const setCollapsed = collapsed => {
    const hadFocusInside = collapsed && panel.contains(document.activeElement);
    panel.dataset.collapsed = String(collapsed);
    for (const element of content) element.hidden = collapsed;
    document.body.classList.toggle(key, collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const description = label + (collapsed ? ' 열기' : ' 접기') + shortcut;
    toggle.setAttribute('aria-label', description);
    toggle.title = description;
    if (hadFocusInside) toggle.focus({ preventScroll: true });
    window.syncCornerPanelFlags?.();
    scheduleFit();
    if (id === 'results-panel') updateExportButtons();
  };
  // 3차 분석 C2: 오른쪽 도크는 처음에 접힌 레일로 시작한다(첫 화면 단추를 덜어 낸다). 예전 설치본의 '펼침' 기록은 한 번 접는다.
  // 그 뒤 사용자가 펼치면 그 상태를 기억한다.
  if (id === 'results-panel' && !localStorage.getItem('hermit-dock-default-v3')) {
    localStorage.setItem('hermit-dock-default-v3', '1');
    localStorage.removeItem(key);
  }
  const saved = localStorage.getItem(key);
  const initial = saved === null ? id === 'results-panel' : saved === 'true';
  setCollapsed(initial);
  sidebarAuto[id] = { wanted: !initial, set: setCollapsed };
  sidebarCollapse[id] = collapsed => {
    if (window.hermitUi?.isNext()) { toggleNextPanel(id, collapsed); return; }
    collapsed ??= panel.dataset.collapsed !== 'true';
    sidebarAuto[id].wanted = !collapsed;
    setCollapsed(collapsed);
    localStorage.setItem(key, String(collapsed));
    // 좁은 창에서 직접 펼친 쪽을 남기고 다른 쪽을 접는다. 접을 때는 자동으로 접어 둔 반대쪽을 펼치지 않는다.
    if (!collapsed) forcedSidebar = id;
    else if (forcedSidebar === id) forcedSidebar = null;
    fitSidebars({ reopen: false });
  };
}
function toggleSidebar(id, collapsed) { sidebarCollapse[id](collapsed); }

// 화면 분할·작은 창(F-20): 터미널이 80칸을 지키도록 옆 패널을 접고, 창이 넓어지면 되돌린다.
// 자동으로 접은 것은 저장하지 않는다(사용자가 정한 펼침·접힘은 그대로 남는다).
function sidebarWidth(id) {
  const custom = Number.parseFloat(document.body.style.getPropertyValue(id === 'workspaces-panel' ? '--workspaces-custom' : '--results-custom'));
  if (Number.isFinite(custom)) return custom;
  if (window.hermitUi?.isNext()) return id === 'workspaces-panel' ? 320 : 360; // next-shell.css와 같다
  const [min, ratio, max] = id === 'workspaces-panel' ? [228, 0.185, 268] : [260, 0.25, 360]; // shell.css의 기본 너비와 같다
  return Math.min(max, Math.max(min, innerWidth * ratio));
}
function fitSidebars({ reopen = true } = {}) {
  const fit = window.hermitPanelFit;
  if (!fit) return;
  if (window.hermitUi?.isNext()) { fitNextSidebars(); return; }
  const terminal = currentPane()?.terminal;
  const screen = terminal?.element?.querySelector('.xterm-screen');
  const minTerminal = fit.minTerminalWidth(screen?.clientWidth ? screen.clientWidth / terminal.cols : 0);
  // 38px 좁은 줄(compact)은 자리를 거의 쓰지 않으므로 사용자가 고른 대로 둔다.
  const compact = document.body.classList.contains('compact-workspaces-panel');
  const sizes = { width: innerWidth, minTerminal, left: compact ? 0 : sidebarWidth('workspaces-panel'), right: sidebarWidth('results-panel'), rail: 36,
    wantLeft: sidebarAuto['workspaces-panel'].wanted, wantRight: sidebarAuto['results-panel'].wanted };
  const free = fit.fitPanels(sizes);
  // 다시 다 들어가면 '직접 펼친 쪽'을 잊는다(다음에 좁아질 때는 처음 순서대로).
  if (free.left === sizes.wantLeft && free.right === sizes.wantRight) forcedSidebar = null;
  const shown = forcedSidebar ? fit.fitPanels({ ...sizes, forced: forcedSidebar === 'workspaces-panel' ? 'left' : 'right' }) : free;
  if (compact) shown.left = sizes.wantLeft;
  for (const [id, show] of [['results-panel', shown.right], ['workspaces-panel', shown.left]]) {
    const collapsed = byId(id).dataset.collapsed === 'true';
    if (collapsed !== show || (show && !reopen)) continue;
    sidebarAuto[id].set(!show);
  }
}
// 새 화면의 옆 패널(H-12): 넓으면 자리를 차지해 펼치고, 좁으면 왼쪽은 48px 좁은 줄, 오른쪽은 접힌다.
// 좁을 때 연 패널은 터미널 위에 겹쳐 편다. 터미널의 칸 수는 바뀌지 않는다. Esc나 바깥을 누르면 닫힌다.
let panelOverlay = null;
let autoMaximized = null; // 창이 좁아 한 칸만 크게 보이게 한 패널(넓어지면 되돌린다)
let lastCellWidth = 0;
let lastNextFit = null; // 직전 배치와 그때의 열 수
function panelColumns() {
  if (document.body.classList.contains('panel-maximized')) return 1;
  const tree = node => (node?.classList.contains('workspace-split')
    ? { axis: node.dataset.axis, children: [...node.children].filter(child => child.matches('.workspace-split, .workspace-panel')).map(tree) } : null);
  return window.hermitPanelFit.columnsOf(tree(byId('panel-tree').firstElementChild));
}
// 칸을 나누거나 합치면 옆 패널을 다시 정한다(panels.js syncCornerPanelFlags가 부른다).
window.panelColumnsChanged = () => {
  if (!window.hermitUi?.isNext() || !lastNextFit || panelColumns() === lastNextFit.columns) return;
  fitNextSidebars();
};
function nextPanelSizes(extra = {}) {
  const terminal = currentPane()?.terminal;
  const screen = terminal?.element?.querySelector('.xterm-screen');
  if (screen?.clientWidth && terminal.cols) lastCellWidth = screen.clientWidth / terminal.cols;
  const columns = panelColumns();
  return { width: innerWidth, cell: lastCellWidth || undefined, columns, previous: lastNextFit?.columns === columns ? lastNextFit : null,
    left: sidebarWidth('workspaces-panel'), right: sidebarWidth('results-panel'), dock: 36,
    wantLeft: sidebarAuto['workspaces-panel'].wanted, wantRight: sidebarAuto['results-panel'].wanted,
    compact: document.body.classList.contains('compact-workspaces-panel'),
    forced: forcedSidebar === 'results-panel' ? 'right' : forcedSidebar ? 'left' : null, ...extra };
}
function setPanelOverlay(id) {
  if (panelOverlay === id) return;
  panelOverlay = id;
  if (id) document.body.dataset.overlay = id === 'workspaces-panel' ? 'left' : 'right';
  else delete document.body.dataset.overlay;
  fitNextSidebars();
  if (id === 'workspaces-panel') window.scheduleTerminalList?.();
}
function fitNextSidebars() {
  const sizes = nextPanelSizes();
  const shown = window.hermitPanelFit.fitNextPanels(sizes);
  lastNextFit = { ...shown, columns: sizes.columns };
  // 넓어져 제자리에 펼 수 있으면 겹친 것을 거둔다.
  if (panelOverlay && (panelOverlay === 'workspaces-panel' ? shown.left === 'open' : shown.right)) { panelOverlay = null; delete document.body.dataset.overlay; }
  document.body.dataset.left = shown.left;
  document.body.dataset.dock = shown.dock ? 'shown' : 'hidden';
  for (const [id, show] of [['results-panel', shown.right || panelOverlay === 'results-panel'], ['workspaces-panel', shown.left !== 'hidden' || panelOverlay === 'workspaces-panel']]) {
    if ((byId(id).dataset.collapsed === 'true') === show) sidebarAuto[id].set(!show);
  }
  const narrow = innerWidth < window.hermitPanelFit.HIDE_RAIL_BELOW;
  if (typeof leaves === 'function') {
    if (narrow && leaves().length > 1 && !document.body.classList.contains('panel-maximized')) { autoMaximized = focusedPanel; toggleMaximizedPanel(focusedPanel); }
    else if (!narrow && autoMaximized) { if (autoMaximized.dataset.maximized) toggleMaximizedPanel(autoMaximized); autoMaximized = null; }
  }
  window.syncCornerPanelFlags?.();
  scheduleFit();
}
function toggleNextPanel(id, collapsed) {
  const left = id === 'workspaces-panel';
  const now = window.hermitPanelFit.fitNextPanels(nextPanelSizes());
  const inPlace = left ? now.left === 'open' : now.right;
  const open = collapsed === undefined ? !(inPlace || panelOverlay === id) : !collapsed;
  if (!open) {
    if (panelOverlay === id) { setPanelOverlay(null); if (!inPlace && collapsed === undefined) return; }
    if (!inPlace && collapsed === undefined) return;
    sidebarAuto[id].wanted = false;
    localStorage.setItem('collapsed-' + id, 'true');
    if (forcedSidebar === id) forcedSidebar = null;
    fitNextSidebars();
    return;
  }
  sidebarAuto[id].wanted = true;
  localStorage.setItem('collapsed-' + id, 'false');
  if (left) document.body.classList.remove('compact-workspaces-panel');
  forcedSidebar = id;
  const then = window.hermitPanelFit.fitNextPanels(nextPanelSizes());
  if (left ? then.left === 'open' : then.right) { setPanelOverlay(null); fitNextSidebars(); }
  else setPanelOverlay(id);
}
document.addEventListener('keydown', event => {
  // 터미널이 Esc를 먼저 삼키므로 내려가는 길에 잡는다. 글을 고치는 칸과 그 위에 뜬 스크래치 창·미리보기 카드에서는 그쪽의 Esc가 먼저다.
  if (event.key !== 'Escape' || !panelOverlay || document.querySelector('dialog[open], :popover-open') || event.target.closest?.('.inline-title, #floating-terminal, .peek-card') || (event.target.matches?.('input, textarea:not(.xterm-helper-textarea)') && event.target.value)) return;
  event.preventDefault();
  event.stopPropagation();
  // 겹친 결과 패널에서 고르는 중이면 패널을 닫기 전에 고르기부터 끝낸다. 그대로 닫으면 고른 것이 보이지 않게 남는다.
  if (panelOverlay === 'results-panel' && resultSelectMode) return setResultSelecting(false);
  setPanelOverlay(null);
  currentPane()?.terminal?.focus();
}, true);
document.addEventListener('pointerdown', event => {
  if (!panelOverlay || event.target.closest('#' + panelOverlay + ', #window-bar, #right-dock-rail, dialog, [popover], .peek-card, .toast-host, #toasts')) return;
  setPanelOverlay(null);
}, true);
window.openPanelOverlay = id => toggleNextPanel(id, false);
window.closePanelOverlay = () => setPanelOverlay(null);
document.addEventListener('hermit-ui-change', () => {
  panelOverlay = null;
  delete document.body.dataset.overlay;
  delete document.body.dataset.left;
  delete document.body.dataset.dock;
  lastNextFit = null;
  fitSidebars();
  scheduleFit();
});
addEventListener('resize', () => fitSidebars());
fitSidebars();

// Phase C: 멀티 패인 동시 입력(Broadcast Input) 제어
let broadcastActive = false;
function setBroadcastInput(next) {
  broadcastActive = Boolean(next);
  document.body.classList.toggle('broadcast-input', broadcastActive);
  const badge = byId('status-broadcast-badge');
  if (badge) {
    badge.hidden = !broadcastActive;
    const count = typeof leaves === 'function' ? leaves().filter(l => l.workArea?.current?.activePane?.running).length : 0;
    badge.textContent = 'BROADCAST · ' + Math.max(1, count) + '패인';
  }
  toast(broadcastActive ? '동시 입력(Broadcast) 켜짐 — 모든 분할 패인에 입력됩니다.' : '동시 입력(Broadcast)을 껐습니다.', { kind: broadcastActive ? 'warn' : 'info', timeout: 2200 });
  return broadcastActive;
}
byId('status-broadcast-badge')?.addEventListener('click', () => setBroadcastInput(false));
window.hermitBroadcast = { isActive: () => broadcastActive, set: setBroadcastInput, toggle: () => setBroadcastInput(!broadcastActive) };
