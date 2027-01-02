// 대화 연결(main/links)이 보내는 것을 받아 상태를 잇는다(명세 6절 B-4). DOM도 IPC도 없다.
//  - 번호가 이어질 때만 접는다. 건너뛰면 지금 모습(snapshot)을 다시 받고, 그 뒤에 온 것을 이어 접는다.
//  - 저장된 채팅의 줄과는 시작 시각으로 잇는다.
import { emptyConversation, foldAll } from './conversation-events.mjs';

export function createTalkSync() {
  let state = emptyConversation(0), seq = 0;
  /** @type {Map<number, any[]>} 앞이 빠져 아직 접지 못한 것 */
  const held = new Map();
  function drain() {
    for (const n of [...held.keys()]) if (n <= seq) held.delete(n);
    while (held.has(seq + 1)) { state = foldAll(state, held.get(seq + 1) ?? []); held.delete(++seq); }
  }
  return {
    get state() { return state; },
    get seq() { return seq; },
    /** 새로 연 대화의 처음 모습. 번호가 다시 시작한다. */
    reset(snapshot) { state = snapshot.state; seq = snapshot.seq; held.clear(); },
    /** @returns {'changed'|'same'|'gap'} gap이면 지금 모습을 다시 받아야 한다. */
    take(data) {
      const before = state;
      if (data.snapshot) { if (data.seq > seq) { state = data.snapshot.state; seq = data.seq; } }
      else if (data.seq > seq) held.set(data.seq, data.events);
      drain();
      return held.size ? 'gap' : state === before ? 'same' : 'changed';
    }
  };
}

/**
 * 대화의 요청마다 채팅의 어느 줄인지 정한다. turn이 null이면 새 줄이 필요하다. 이미 저장된 것보다 앞선 요청은 내놓지 않는다.
 * @param {any[]} turns 채팅의 줄(시간 차례) @param {import('./conversation-events.mjs').Conversation} state
 * @returns {{ n: number, conv: import('./conversation-events.mjs').Turn, turn: any }[]}
 */
export function pairTurns(turns, state) {
  const own = turns.filter(turn => turn.role !== 'system'), used = new Set(), latest = own.at(-1)?.startedAt ?? 0, pairs = [];
  let next = 0;
  for (const conv of [...state.before, ...(state.turn ? [state.turn] : [])]) {
    if (!conv.startedAt) { if (!own.length) pairs.push({ n: conv.n, conv, turn: null }); continue; } // 지난 글: 이미 저장된 것이 있으면 그것을 쓴다
    // 시간순으로 이어진 줄은 앞에서부터 다시 찾지 않는다.
    while (next < own.length && used.has(own[next])) next++;
    // 보내는 중에 창이 꺼진 줄은 시작 시각이 조금 이르다.
    const turn = next === own.length ? null : own[next].startedAt === conv.startedAt ? own[next]
      : own.find(item => !used.has(item) && item.startedAt === conv.startedAt) ?? own.find(item => !used.has(item) && item.status === 'streaming' && conv.by === 'user' && item.startedAt <= conv.startedAt) ?? null;
    if (turn) used.add(turn);
    if (turn || conv.startedAt > latest) pairs.push({ n: conv.n, conv, turn });
  }
  return pairs;
}
