// PTY 출력 펌프(설계 §14 4단계 '쓰기 펌프'):
//  - 묶어 보내기: PTY 조각마다 IPC를 보내지 않고 짧게(delay ms) 모아 한 번에 보낸다. 모인 양이 maxBatch를 넘으면 바로 보낸다.
//  - 흐름 제어: 렌더러는 xterm이 다 그린 양을 ack로 알린다. 아직 그리지 못한 양이 high를 넘으면 PTY를 멈추고(pause),
//    low 아래로 내려오면 다시 흐르게 한다(resume). 출력 폭주 때 렌더러 쓰기 대기와 메모리가 끝없이 쌓이지 않는다.
//  - 막힘 방지: 멈춘 뒤 stallMs 동안 ack가 없으면(렌더러가 바쁘거나 ack를 잃음) 그리지 못한 양을 잊고 다시 흐르게 한다.
//    잊은 양은 따로 적어 둔다(forgiven). ack는 보낸 순서대로 오므로, 그 뒤에 늦게 온 ack는 잊은 양부터 갚는다.
//    그러지 않으면 늦은 ack가 새로 보낸 양을 깎아 미처리량이 실제보다 작아지고, 흐름 제어가 한동안 멈추지 않는다.
// 시간·전송은 주입받아 node --test로 검사한다.
//  - 앞선 보내기(leadingBytes>0일 때): 한동안(quietMs) 조용하다 온 작은 조각(키 에코·짧은 응답)은 기다리지 않고 바로 보낸다.
//    Windows 타이머 해상도(약 15.6ms) 때문에 8ms 묶음이 타건마다 8~16ms 에코 지연이 됐다. 뒤따라 쏟아지는 출력은 그대로 묶는다.
function createPtyPump({
  send, delay = 8, maxBatch = 64 * 1024, high = 512 * 1024, low = 128 * 1024, stallMs = 2000,
  leadingBytes = 0, quietMs = 16, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout
}) {
  const states = new Map();
  let activeId = null;
  let lastInputAt = new Map();
  let inputGraceUntil = 0;

  function setActive(id) {
    activeId = id ?? null;
  }

  function releaseDeferred() {
    if (!inputGraceUntil) return;
    inputGraceUntil = 0;
    let stagger = 0;
    for (const [id, st] of states) {
      if (id === activeId || !st.deferred) continue;
      clearTimer(st.timer);
      st.deferred = false;
      stagger = Math.min(16, stagger + 4);
      st.timer = setTimer(() => flush(id), stagger);
    }
  }

  function noteInput(id) {
    if (!id) return;
    activeId = id;
    const t = now();
    lastInputAt.set(id, t);
    inputGraceUntil = t + 40;
    // 다른 터미널에 우선권을 주느라 멈춘 셸도 직접 입력하면 원래 한도까지 쓸 수 있다.
    const state = states.get(id);
    if (state?.paused && state.backgroundPause && state.pending < high) resume(state);
  }

  function attach(id, session) {
    states.set(id, { session, chunks: [], size: 0, timer: null, pending: 0, forgiven: 0, paused: false, watchdog: null, pauses: 0, lastSent: -Infinity, immediate: 0 });
  }

  function data(id, text) {
    const state = states.get(id);
    if (!state) return;
    const t = now();
    const recentInput = lastInputAt.has(id) && (t - lastInputAt.get(id)) <= 150;
    const isActive = activeId === id;
    const fastEcho = (isActive && recentInput && !state.paused && text.length <= Math.max(leadingBytes, 2048));
    const quiet = leadingBytes > 0 && !state.timer && !state.size && !state.paused &&
      text.length <= leadingBytes && t - state.lastSent >= quietMs;
    state.chunks.push(text);
    state.size += text.length;
    // 다른 셸은 입력 에코를 먼저 보낸다. 연속 타건에도 첫 기한을 늘리지 않고 두 묶음이면 바로 비운다.
    if (!isActive && t < inputGraceUntil && state.size < 2 * maxBatch) {
      if (!state.timer) {
        state.deferred = true;
        state.timer = setTimer(() => flush(id), inputGraceUntil - t);
      }
      return;
    }
    if (fastEcho || quiet) {
      state.immediate++;
      flush(id);
      if (fastEcho) releaseDeferred();
      return;
    }
    if (state.size >= maxBatch) flush(id);
    else if (!state.timer) {
      // 직전 묶음이 크고 연속 출력 중이면 한 프레임까지 모은다. 입력 직후와 짧은 출력은 기존 지연을 유지한다.
      const streaming = isActive && !recentInput && state.lastSize >= 8192 && t - state.lastSent < quietMs;
      const batchDelay = streaming ? Math.max(delay, 16) : delay;
      state.timer = setTimer(() => flush(id), batchDelay);
    }
  }

  function flush(id) {
    const state = states.get(id);
    if (!state) return;
    if (state.timer) { clearTimer(state.timer); state.timer = null; }
    state.deferred = false;
    if (!state.size) return;
    const text = state.chunks.length === 1 ? state.chunks[0] : state.chunks.join('');
    state.chunks.length = 0;
    state.size = 0;
    state.pending += text.length;
    state.lastSent = now();
    state.lastSize = text.length;
    send(id, text);
    // 여러 셸이 쏟아낼 때 최근 입력한 셸 앞에 수 MB의 출력이 한꺼번에 쌓이지 않게 한다.
    const background = activeId && id !== activeId && high > 128 * 1024;
    if (!state.paused && (state.pending > high || (background && state.pending >= 128 * 1024))) pause(state, background);
  }

  function pause(state, background) {
    try { state.session.pause(); } catch {}
    state.paused = true;
    state.backgroundPause = !!background;
    state.resumeBelow = background ? Math.min(low, 64 * 1024) : low;
    state.pauses++;
    state.watchdog = setTimer(() => { state.watchdog = null; state.forgiven += state.pending; state.pending = 0; resume(state); }, stallMs);
  }

  function resume(state) {
    if (state.watchdog) { clearTimer(state.watchdog); state.watchdog = null; }
    if (!state.paused) return;
    state.paused = false;
    try { state.session.resume(); } catch {}
  }

  // 렌더러가 다 그린 양.
  function ack(id, count) {
    const state = states.get(id);
    if (!state || !Number.isFinite(count) || count <= 0) return;
    const late = Math.min(state.forgiven, count);
    state.forgiven -= late;
    state.pending = Math.max(0, state.pending - (count - late));
    if (state.paused && state.pending < state.resumeBelow) resume(state);
  }

  // 끝날 때: 남은 출력을 먼저 보내고(종료 알림보다 앞서게) 잊는다.
  function detach(id) {
    const state = states.get(id);
    if (!state) return;
    flush(id);
    if (state.watchdog) clearTimer(state.watchdog);
    states.delete(id);
    lastInputAt.delete(id);
    if (activeId === id) activeId = null;
  }

  // 렌더러를 다시 불러오면 ack가 끊기므로 모두 다시 흐르게 한다.
  function reset() {
    for (const state of states.values()) { state.pending = 0; state.forgiven = 0; resume(state); }
  }

  return { attach, data, flush, ack, detach, reset, setActive, noteInput, state: id => states.get(id) };
}

module.exports = { createPtyPump };
