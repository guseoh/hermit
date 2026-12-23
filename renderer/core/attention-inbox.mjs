// Phase 7B: Attention Inbox (확인함) pure model + persistent read-state + inline sidebar view.
// Separates read vs resolved, badge event count vs filtered session count, and groups per session.

import { waitName } from './state-names.mjs';

export const INBOX_READ_KEY = 'hermit-inbox-read-v1';

export const INBOX_GROUPS = Object.freeze(['approval', 'failure', 'done']);

export function classifyInboxCategory(entry) {
  if (!entry) return 'done';
  if (entry.category && INBOX_GROUPS.includes(entry.category)) return entry.category;
  if (entry.kind === 'approval' || entry.kind === 'input' || entry.state === 'waiting') return 'approval';
  if (entry.kind === 'failure' || entry.kind === 'disconnected' || entry.state === 'failed') return 'failure';
  return 'done';
}

export function inboxEventKey(entry) {
  if (entry?.requestId) return `req:${entry.sessionId || ''}:${entry.requestId}`;
  if (entry?.noticeKey) return `notice:${entry.noticeKey}`;
  return `ev:${entry?.sessionId || ''}:${entry?.category || classifyInboxCategory(entry)}:${entry?.waitSeq ?? entry?.id ?? ''}`;
}

export function createInboxStore({ readKeys = [] } = {}) {
  const events = new Map(); // key -> normalized item
  const readSet = new Set(Array.isArray(readKeys) ? readKeys : []);
  let selectedKey = null;

  function upsert(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const category = classifyInboxCategory(raw);
    const key = inboxEventKey({ ...raw, category });
    const prev = events.get(key);
    const item = {
      key,
      id: raw.id || key,
      sessionId: raw.sessionId || raw.paneId || '',
      projectKey: raw.projectKey || '',
      project: raw.project || '',
      title: raw.title || raw.name || '세션',
      summary: raw.summary || raw.detail || '',
      category,
      kind: raw.kind || category,
      requestId: raw.requestId || null,
      waitSeq: Number.isInteger(raw.waitSeq) ? raw.waitSeq : null,
      at: Number.isFinite(raw.at) ? raw.at : (prev?.at ?? Date.now()),
      resolved: Boolean(raw.resolved ?? prev?.resolved ?? false),
      resolvedReason: raw.resolvedReason ?? prev?.resolvedReason ?? null,
      read: readSet.has(key),
      // Keep original execution failure record intact even when acknowledged
      failurePreserved: category === 'failure' ? true : Boolean(raw.failurePreserved)
    };
    events.set(key, item);
    // Never auto-change user's selected row when a new event arrives
    return item;
  }

  function resolve(keyOrReqId, reason = 'accepted') {
    let changed = 0;
    for (const item of events.values()) {
      if (item.key === keyOrReqId || (item.requestId && item.requestId === keyOrReqId)) {
        item.resolved = true;
        item.resolvedReason = reason;
        changed++;
      }
    }
    return changed;
  }

  // 세션의 지금 상태에 맞춘다: 기다림이 끝났거나 다음 요청으로 넘어간 승인, 벗어난 실패는 해결된 것으로 바꾼다.
  // 어디서 답했든(터미널·왼쪽·승인 바) 상태 하나만 보고 지운다. 기록은 남긴다(확인함의 지난 항목).
  function reconcile(sessions = [], { complete = false } = {}) {
    const live = new Map(sessions.map(session => [session.sessionId, session]));
    let changed = 0;
    for (const item of events.values()) {
      if (item.resolved || item.category === 'done' || !item.sessionId) continue;
      const now = live.get(item.sessionId);
      if (!now && !complete) continue;
      const open = item.category === 'approval'
        ? now?.state === 'waiting' && (now.requestId ?? null) === item.requestId
        : now?.state === 'failed';
      if (open) continue;
      item.resolved = true;
      item.resolvedReason = now ? 'state-changed' : 'closed';
      changed++;
    }
    return changed;
  }

  function markRead(key) {
    const item = events.get(key);
    if (!item) return false;
    // Reading an approval/input request does NOT resolve it!
    readSet.add(key);
    item.read = true;
    return true;
  }

  function markAllDoneRead() {
    let count = 0;
    for (const item of events.values()) {
      if (item.category === 'done' && !item.read) {
        readSet.add(item.key);
        item.read = true;
        count++;
      }
    }
    return count;
  }

  function select(key) {
    selectedKey = events.has(key) ? key : null;
    return selectedKey;
  }

  function removeSession(sessionId) {
    for (const [k, item] of [...events.entries()]) {
      if (item.sessionId === sessionId) events.delete(k);
    }
    if (selectedKey && !events.has(selectedKey)) selectedKey = null;
  }

  function sortedItems() {
    const all = [...events.values()];
    const approval = all
      .filter(i => i.category === 'approval')
      .sort((a, b) => Number(a.resolved) - Number(b.resolved) || a.at - b.at); // unresolved first, oldest first
    const failure = all
      .filter(i => i.category === 'failure')
      .sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.at - a.at);
    const done = all
      .filter(i => i.category === 'done')
      .sort((a, b) => b.at - a.at); // newest first
    return { approval, failure, done };
  }

  function groupBySession(list) {
    const map = new Map();
    for (const item of list) {
      const sid = item.sessionId || item.key;
      if (!map.has(sid)) map.set(sid, { sessionId: sid, title: item.title, project: item.project, items: [] });
      map.get(sid).items.push(item);
    }
    return [...map.values()];
  }

  function counts() {
    let unresolvedApprovals = 0;
    let unresolvedFailures = 0;
    let unreadDone = 0;
    const sessionIds = new Set();
    for (const item of events.values()) {
      if (item.category === 'approval' && !item.resolved) {
        unresolvedApprovals++;
        if (item.sessionId) sessionIds.add(item.sessionId);
      } else if (item.category === 'failure' && !item.resolved) {
        unresolvedFailures++;
        if (item.sessionId) sessionIds.add(item.sessionId);
      } else if (item.category === 'done' && !item.read) {
        unreadDone++;
        if (item.sessionId) sessionIds.add(item.sessionId);
      }
    }
    return {
      badgeEvents: unresolvedApprovals + unresolvedFailures + unreadDone,
      matchingSessions: sessionIds.size,
      unresolvedApprovals,
      unresolvedFailures,
      unreadDone
    };
  }

  return {
    upsert,
    resolve,
    reconcile,
    markRead,
    markAllDoneRead,
    select,
    getSelected: () => selectedKey,
    removeSession,
    sortedItems,
    groupBySession,
    counts,
    exportReadKeys: () => [...readSet].slice(-500),
    get: key => events.get(key) ?? null,
    size: () => events.size
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let initialRead = [];
  try { initialRead = JSON.parse(localStorage.getItem(INBOX_READ_KEY) || '[]'); } catch {}
  const store = createInboxStore({ readKeys: initialRead });
  let inboxOpen = false;

  function persistRead() {
    try { localStorage.setItem(INBOX_READ_KEY, JSON.stringify(store.exportReadKeys())); } catch {}
  }

  const requestIdOf = item => (item.state === 'waiting' && item.pane?.runId ? `${item.pane.runId}:${item.waitSeq ?? 0}` : null);
  // complete: items가 열린 세션 전부일 때만 true. 목록에 없는(닫힌) 세션의 기록도 해결로 바꾼다.
  function syncFromItems(items = [], { complete = false } = {}) {
    store.reconcile(items.map(item => ({ sessionId: item.id, state: item.state, requestId: requestIdOf(item) })), { complete });
    for (const item of items) {
      if (item.state === 'waiting') {
        store.upsert({
          sessionId: item.id,
          projectKey: item.projectFolder || '',
          project: item.project || '',
          title: item.resolvedName || item.name || item.agent || '세션',
          summary: item.detectedSummary || item.text || waitName(item.waitKind),
          category: 'approval',
          kind: item.waitKind === 'approval' || item.waitKind === 'permission' ? 'approval' : 'input',
          requestId: requestIdOf(item),
          waitSeq: item.waitSeq ?? 0,
          at: item.waitingSince || item.signalAt || Date.now(),
          resolved: false
        });
      } else if (item.state === 'failed') {
        store.upsert({
          sessionId: item.id,
          projectKey: item.projectFolder || '',
          project: item.project || '',
          title: item.resolvedName || item.name || item.agent || '세션',
          summary: item.text || '실행 실패',
          category: 'failure',
          kind: 'failure',
          at: item.signalAt || Date.now(),
          resolved: false
        });
      } else if (item.state === 'done') {
        store.upsert({
          sessionId: item.id,
          projectKey: item.projectFolder || '',
          project: item.project || '',
          title: item.resolvedName || item.name || item.agent || '세션',
          summary: item.text || '완료',
          category: 'done',
          kind: 'done',
          at: item.signalAt || Date.now(),
          resolved: true
        });
      }
    }
  }

  function renderInboxInto(host, { onClose = undefined, onJump = undefined } = {}) {
    if (!host) return;
    const { approval, failure, done } = store.sortedItems();
    const c = store.counts();
    const wrap = document.createElement('section');
    wrap.className = 'sidebar-inbox-view';
    wrap.setAttribute('aria-label', '확인함');

    const head = document.createElement('header');
    head.className = 'sidebar-inbox-head';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ghost';
    back.textContent = '← 트리';
    back.onclick = () => { inboxOpen = false; onClose?.(); };
    const title = document.createElement('strong');
    title.textContent = `확인함 · 사건 ${c.badgeEvents}건`;
    const bulkDone = document.createElement('button');
    bulkDone.type = 'button';
    bulkDone.className = 'ghost';
    bulkDone.textContent = '완료 모두 읽음';
    bulkDone.disabled = c.unreadDone === 0;
    bulkDone.onclick = () => { store.markAllDoneRead(); persistRead(); renderInboxInto(host, { onClose, onJump }); };
    head.append(back, title, bulkDone);
    wrap.append(head);

    const sections = [
      ['승인·입력 대기', approval],
      ['실패·연결 미확인', failure],
      ['완료', done]
    ];
    for (const [label, list] of sections) {
      const sec = document.createElement('div');
      sec.className = 'sidebar-inbox-section';
      const h = document.createElement('div');
      h.className = 'sidebar-inbox-section-title';
      h.textContent = `${label} (${list.length})`;
      sec.append(h);
      if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = '항목 없음';
        sec.append(empty);
      } else {
        for (const group of store.groupBySession(list)) {
          for (const ev of group.items) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'sidebar-inbox-row';
            row.dataset.category = ev.category;
            row.dataset.read = String(ev.read);
            row.dataset.resolved = String(ev.resolved);
            row.setAttribute('aria-current', String(store.getSelected() === ev.key));
            row.textContent = `${ev.title} · ${ev.summary}`;
            row.onclick = () => {
              store.select(ev.key);
              store.markRead(ev.key);
              persistRead();
              onJump?.(ev);
            };
            sec.append(row);
          }
        }
      }
      wrap.append(sec);
    }
    host.replaceChildren(wrap);
  }

  window.hermitInbox = {
    store,
    isOpen: () => inboxOpen,
    open: () => { inboxOpen = true; window.scheduleTerminalList?.(); },
    close: () => { inboxOpen = false; window.scheduleTerminalList?.(); },
    toggle: () => { inboxOpen = !inboxOpen; window.scheduleTerminalList?.(); },
    syncFromItems,
    renderInboxInto,
    counts: () => store.counts()
  };
}
