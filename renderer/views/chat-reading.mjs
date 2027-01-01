// 대화의 이어 읽기: 읽던 자리를 기억하고, 떠난 사이 온 글에 선을 긋고, '아래로' 단추에 지금 일을 적는다.
// 자리와 문구의 규칙은 core/read-place.mjs가 정한다. 선은 노드를 끼우지 않고 표시만 달아, 그리는 쪽의 순서를 건드리지 않는다.
import { keepPlace, nowLine, placeAt, placeOf, placeTop, PLACES_KEY, readPlaces } from '../core/read-place.mjs';

const UNITS = '.chat-turn, .talk-piece, .chat-md-host:not(:empty)', TICK = 15000;
const load = () => readPlaces(localStorage.getItem(PLACES_KEY));

/** facts(): nowLine에 넘길 지금 사실. id: 대화 ID. */
export function createReading({ timeline, jumpBtn, id, facts, nearEnd }) {
  let atEnd = true, saveTimer = 0, tick = 0, away = null, fresh = false, held = null, tool = { text: '', at: 0 };
  const visible = () => timeline.clientHeight > 0 && !document.hidden;
  const boxes = () => {
    const base = timeline.getBoundingClientRect().top - timeline.scrollTop;
    return [...timeline.querySelectorAll('.chat-turn')].map(node => { const box = node.getBoundingClientRect(); return { id: node.dataset.turnId, top: box.top - base, height: box.height }; });
  };
  const place = () => (atEnd ? null : placeAt(boxes(), timeline.scrollTop));
  function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!timeline.clientHeight) return;
    held = place();
    localStorage.setItem(PLACES_KEY, JSON.stringify(keepPlace(load(), id, held)));
  }
  const toEnd = () => { atEnd = true; timeline.scrollTop = timeline.scrollHeight; };
  /** 저장한 자리로 간다. 위쪽 지난 차례는 가까이 가야 그려져 높이가 바뀌므로, 자리가 잡힐 때까지 몇 번 다시 맞춘다. */
  function settle(target) {
    let left = 12, stop = false;
    const cancel = () => { stop = true; };
    for (const type of ['wheel', 'pointerdown', 'keydown']) timeline.addEventListener(type, cancel, { once: true, passive: true });
    const step = () => {
      if (stop || !timeline.isConnected || !timeline.clientHeight) return;
      const top = placeTop(boxes(), target);
      if (top === null) { toEnd(); return; }
      atEnd = false;
      if (Math.abs(timeline.scrollTop - top) > 1) timeline.scrollTop = top;
      if (left-- > 0) requestAnimationFrame(step);
    };
    step();
  }
  function restore() {
    const target = placeOf(load(), id);
    held = target;
    if (target) settle(target); else toEnd();
  }

  // 떠난 사이 온 첫 글 위의 선. 다시 떠날 때 지운다.
  function leave() {
    if (away) return;
    if (saveTimer) save();
    timeline.querySelectorAll('[data-new-from]').forEach(node => node.removeAttribute('data-new-from'));
    away = [...timeline.querySelectorAll(UNITS)].at(-1) ?? timeline;
  }
  function back() {
    if (!away) return;
    const last = away, units = [...timeline.querySelectorAll(UNITS)], from = units.indexOf(last);
    away = null;
    const first = last !== timeline && from >= 0 ? units[from + 1] : null;
    if (first) first.dataset.newFrom = 'true';
    if (atEnd) toEnd(); else if (held) settle(held);
    sync();
  }
  const seen = () => { if (visible()) back(); else leave(); };

  /** 단추의 글과 보임. 끝을 보고 있으면 숨기고, 위에 있을 때는 일하는 중이거나 새 글이 있을 때만 보인다. */
  function sync() {
    const now = facts();
    if (now.doing !== tool.text) tool = { text: now.doing, at: now.doing ? Date.now() : 0 };
    const show = !atEnd && (fresh || now.busy || now.asking);
    if (jumpBtn.hidden !== !show) jumpBtn.hidden = !show;
    if (show) {
      const text = '아래로 ↓ ' + nowLine({ ...now, doingAt: tool.at });
      if (jumpBtn.textContent !== text) jumpBtn.textContent = text;
    }
    const need = show && now.busy && visible();
    if (need && !tick) tick = setInterval(sync, TICK);
    else if (!need && tick) { clearInterval(tick); tick = 0; }
  }
  timeline.addEventListener('scroll', () => {
    if (!timeline.clientHeight) return;
    atEnd = nearEnd();
    if (atEnd) fresh = false;
    saveTimer ||= setTimeout(save, 250);
    sync();
  }, { passive: true });
  jumpBtn.onclick = () => { toEnd(); fresh = false; save(); sync(); };
  const size = new ResizeObserver(seen);
  size.observe(timeline);
  document.addEventListener('visibilitychange', seen);

  return {
    restore, sync,
    /** 맨 끝을 보고 있는가. 가려진 탭은 높이가 0이라 재지 못하므로 떠나기 전의 값을 쓴다. */
    following: () => (timeline.clientHeight ? nearEnd() : atEnd),
    /** 새 글이 왔다. 끝을 보고 있었으면 그리는 쪽이 따라 내려간다. */
    news() { if (!atEnd) fresh = true; sync(); },
    close() { if (saveTimer) save(); clearInterval(tick); size.disconnect(); document.removeEventListener('visibilitychange', seen); }
  };
}
