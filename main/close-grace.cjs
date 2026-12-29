// 닫은 셸을 잠깐 살려 둔다. 시간은 닫은 순간부터 한 번만 재고, 그동안 입력은 받지 않는다(main.cjs의 입력 길이 has()를 본다).
// 시계를 메인이 쥐므로 창을 다시 불러오거나 앱을 끌 때도 남는 프로세스가 없다.
function createCloseGrace({ close, alive = () => true, delay = 10000, settle = 600, set = setTimeout, clear = clearTimeout }) {
  const waiting = new Map();
  function finish(id, ended) {
    const entry = waiting.get(id);
    if (!entry) return false;
    waiting.delete(id);
    clear(entry.timer);
    if (ended) close(id);
    entry.resolve(ended);
    return true;
  }
  return {
    has: id => waiting.has(id),
    /** 시간이 지나 끝냈으면 true, 되돌렸으면 false. */
    later(id) {
      const entry = waiting.get(id);
      if (entry) return entry.promise;
      if (!alive(id)) return Promise.resolve(true);
      const next = {};
      next.promise = new Promise(resolve => { next.resolve = resolve; });
      next.timer = set(() => finish(id, true), delay);
      waiting.set(id, next);
      return next.promise;
    },
    /** 되돌린다. 이미 끝냈으면 false. */
    keep: id => finish(id, false),
    /** 기다리지 않고 모두 끝낸다(앱 종료, 화면 다시 부르기, 작업 폴더 지우기). */
    flush() { const ids = [...waiting.keys()]; for (const id of ids) finish(id, true); return ids.length; },
    /** 모두 끝내고, 폴더를 놓을 시간을 준다. */
    async flushAndSettle() { if (this.flush()) await new Promise(done => set(done, settle)); }
  };
}
module.exports = { createCloseGrace };
