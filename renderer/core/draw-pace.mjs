// 흘러오는 답을 언제 그릴지 정한다. 프레임을 그린 뒤 두 주기쯤은 브라우저가 다음 화면 주기에 맞춰서만 그려,
// 답이 오는 대로 그리면 그사이 친 글자가 최대 한 주기(60Hz에서 16.7ms) 늦는다. 그래서 치는 동안에는 글자를 그린 바로 다음 프레임에 그린다.
// 글자와 같은 프레임에 그리면 그 프레임이 길어져 오히려 늦었다(측정: docs/design/hermit-redesign-progress.md).

/** 글자가 이보다 오래 멈추면 치는 중으로 보지 않는다(ms). */
export const TYPING_SPAN = 300;
/** 치는 중이어도 온 답을 이보다 오래 미루지 않는다(ms). */
export const DRAW_HOLD = 120;

/** draw: 밀린 답을 모두 그린다. 나머지는 시험에서 바꿔 끼우는 시계다. */
export function createDrawPace(draw, {
  now = () => performance.now(), frame = fn => requestAnimationFrame(fn), cancelFrame = id => cancelAnimationFrame(id),
  later = (fn, ms) => setTimeout(fn, ms), cancelLater = id => clearTimeout(id)
} = {}) {
  let typedAt = -Infinity, waiting = false, asked = null, timer = null;
  const settle = () => { if (timer !== null) cancelLater(timer); timer = null; };
  function ask() {
    settle();
    asked ??= frame(() => { asked = null; waiting = false; draw(); });
  }
  return {
    /** 그릴 답이 왔다. */
    want() {
      waiting = true;
      if (asked !== null || timer !== null) return;
      if (now() - typedAt < TYPING_SPAN) timer = later(ask, DRAW_HOLD); else ask();
    },
    /** 사용자가 글자를 쳤다. */
    typed() {
      typedAt = now();
      if (!waiting || asked !== null) return;
      settle();
      asked = frame(() => { asked = null; ask(); });
    },
    /** 예약을 거둔다. 바로 그렸거나 탭을 닫을 때 부른다. */
    stop() {
      settle();
      if (asked !== null) cancelFrame(asked);
      asked = null;
      waiting = false;
    }
  };
}
