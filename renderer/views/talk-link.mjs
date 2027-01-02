// 대화 연결(main/links)을 채팅 탭에 잇는다(명세 6절 B-4). 요청을 보내고, 온 상태를 채팅의 줄로 옮기고, 끝난 것을 알린다.
//  - 상태는 연결이 접은 것을 그대로 쓴다. 여기서 끝났다고 정하지 않는다.
//  - 보냈는지 모르는 글과 답은 다시 보내지 않는다.
// 요소를 만들지 않는다. 그리기는 talk-view.mjs다.
import { conversationState, emptyConversation, fold } from '../core/conversation-events.mjs';
import { createTalkSync, pairTurns } from '../core/talk-sync.mjs';
import { askBrief, askSummary, firstTurnItem, talkMode, turnOf, turnRecord, unwrap } from '../core/talk-model.mjs';
import { confirmFirstSend, isAgent } from './provider-ui.mjs';

const STUCK_MS = 10000;
/** 대화 연결을 쓸 수 있는 CLI와 켜는 설정의 저장 키. 따로 켠다: 실제로 확인한 정도가 다르다. @type {Record<string, string>} */
const KEYS = { codex: 'hermit-talk-v1', agy: 'hermit-talk-agy-v1' };
/** 등록한 ACP 에이전트는 이 길밖에 없어 늘 켜져 있다. */
export const talkEnabled = provider => Object.hasOwn(KEYS, provider) ? localStorage.getItem(KEYS[provider]) === '1' : isAgent(provider);
/** 모델을 넘기지 못하는 채팅이면 그 까닭. 단추와 새 작업 창이 같은 글을 쓴다. */
export const modelLock = (provider, talk = talkEnabled(provider)) => provider === 'agy' && !talk
  ? 'Antigravity 채팅의 지금 방식은 모델과 추론 수준을 넘기지 못해 CLI 기본값으로 답합니다. 설정에서 Antigravity 대화 연결을 켜면 고를 수 있습니다.' : '';
export const setTalkEnabled = (provider, on) => { if (on) localStorage.setItem(KEYS[provider], '1'); else localStorage.removeItem(KEYS[provider]); };
/** 대화 연결로 열 수 있는 채팅. 리드는 계획 전용 흐름이 따로 있어 지금 방식을 쓴다. */
export const talkFits = chat => (Object.hasOwn(KEYS, chat.provider) || isAgent(chat.provider)) && !chat.leadState;

// 상태를 읽는 함수도 줄마다 만들지 않고 공유한다.
class TurnLink {
  constructor(history, n, epoch) {
    this.history = history;
    this.n = n;
    this.epoch = epoch;
    this.record = null;
  }
  get state() { return this.history.state; }
}

const tabs = new Map(); // chatId → 받는 함수
window.workbench?.onTalkEvent?.(data => tabs.get(data.id)?.(data));
async function call(name, ...args) {
  const { value, error } = await api[name](...args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code, ask: error.ask });
  return value;
}
/** 창이나 서비스가 이 대화를 이미 들고 있는가. 묻기만 하고 아무것도 띄우지 않는다. */
export const hasLiveTalk = chatId => api.talkSnapshot ? call('talkSnapshot', chatId).then(Boolean, () => false) : Promise.resolve(false);
const isRunning = state => Boolean(state.turn && !state.turn.end);
/** 두 상태 사이에 달라진 요청의 번호들. */
function touched(before, after) {
  const numbers = new Set();
  for (const name of ['items', 'asks', 'before']) {
    const old = before[name], next = after[name];
    if (old === next) continue;
    for (let i = 0, count = Math.max(old.length, next.length); i < count; i++) {
      if (old[i] !== next[i]) for (const one of [old[i], next[i]]) if (one) numbers.add(one.turn ?? one.n);
    }
  }
  if (before.turn !== after.turn) for (const turn of [before.turn, after.turn]) if (turn) numbers.add(turn.n);
  if ((before.plan !== after.plan || before.usage !== after.usage) && after.turn) numbers.add(after.turn.n); // 글은 그대로여도 실행 탭이 달라진다
  return numbers;
}

/**
 * hooks: begin(turn) 이미 도는 요청을 만났다 · settle(turn, status, message) 요청이 끝났다 · waiting(ask|null) 답을 기다리는 것이 바뀌었다 · changed() 그 밖의 상태가 바뀌었다 · session(id).
 */
export function createTalk(chat, hooks) {
  const { chatId, provider, turns } = chat, sync = createTalkSync();
  let shown = emptyConversation(0), epoch = 0, place = null, capabilities = null, sending = false, stopping = false, closed = false, fetching = false, waitingId = null, ready = null, stuck = null;
  /** @type {Map<number, any>} 이 연결에서 요청 번호 → 채팅의 줄 */
  let rows = new Map();
  let pending = null;
  // 줄마다 대화 전체의 과거 사본을 붙들지 않는다. 다시 연결하면 이전 줄은 마지막 상태에 남긴다.
  let history = { state: shown };
  const now = () => conversationState(sync.state);

  // ── 받기
  function receive(data) {
    if (data.snapshot) { place ??= { cwd: data.snapshot.cwd }; capabilities = data.snapshot.capabilities ?? capabilities; }
    if (sync.take(data) === 'gap') refetch();
    if (sync.state !== shown) update();
  }
  async function refetch() {
    if (fetching) return;
    fetching = true;
    const snapshot = await call('talkSnapshot', chatId).catch(() => null);
    fetching = false;
    if (snapshot && !closed) receive({ id: chatId, seq: snapshot.seq, snapshot });
  }
  function adopt(snapshot) {
    pending = null;
    place = { cwd: snapshot.cwd };
    capabilities = snapshot.capabilities;
    chat.view.syncBranch();
    epoch++;
    rows = new Map();
    shown = emptyConversation(0);
    history = { state: shown };
    sync.reset(snapshot);
    update();
  }
  // 채팅의 줄은 답·도구를 지금 상태에서 읽는다. 연결을 새로 열어도 앞의 줄은 자기가 본 마지막 상태를 지킨다.
  function join(turn, n, conv) {
    turn.talk = new TurnLink(history, n, epoch);
    const read = () => turn.talk.record ??= turnRecord(turn.talk.state, n);
    turn.startedAt = conv.startedAt;
    rows.set(n, turn);
    for (const name of ['assistantText', 'tools']) Object.defineProperty(turn, name, { get: () => read()[name], configurable: true, enumerable: true });
  }
  function newRow(n, conv) {
    const items = sync.state.items;
    let said;
    for (let i = firstTurnItem(items, n); i < items.length && items[i].turn === n; i++) {
      if (items[i].type === 'user' && !items[i].steer) { said = items[i]; break; }
    }
    return { id: 't-' + (turns.length + 1), userText: said?.text ?? '', attachments: [], checkpoint: null, assistantText: '', tools: [], status: 'streaming', startedAt: conv.startedAt, durationMs: 0 };
  }
  function update() {
    const before = shown, state = shown = sync.state, changed = touched(before, state);
    history.state = state;
    // 창과 서비스의 시계가 어긋날 수 있다. 방금 보낸 줄은 전송 뒤 처음 시작한 사용자 요청에 잇는다.
    if (pending && pending === chat.currentTurn && pending.status === 'streaming') {
      for (let n = (before.turn?.n ?? 0) + 1; n <= (state.turn?.n ?? 0); n++) {
        const conv = turnOf(state, n);
        if (!conv?.startedAt || conv.by !== 'user') continue;
        join(pending, n, conv);
        changed.add(n);
        pending = null;
        break;
      }
    }
    if (state.turn?.n !== before.turn?.n || !rows.size) for (const { n, conv, turn } of pairTurns(turns, state)) {
      if (rows.has(n)) continue;
      const row = turn ?? newRow(n, conv);
      join(row, n, conv);
      changed.add(n);
      if (!turn) { const last = turns.at(-1); turns.push(row); if (last) chat.view.scheduleTurnRender(last); }
    }
    const ended = [];
    for (const n of changed) {
      const turn = rows.get(n);
      if (!turn) continue;
      turn.talk.record = null;
      const conv = turnOf(state, n);
      if (turn.status !== 'streaming' || !conv?.end) { chat.view.scheduleTurnRender(turn); continue; }
      turn.talk.record = turnRecord(state, n);
      const { status, errorMessage, durationMs, firstMs, answerId } = turn.talk.record;
      turn.durationMs = durationMs;
      turn.firstMs = firstMs;
      turn.answerId = answerId;
      if (conv.end.reason === 'past') { turn.status = status; chat.view.scheduleTurnRender(turn); } // 지난 글. 끝났다고 알리지 않는다
      else ended.push([turn, status, errorMessage, conv.end.reason]);
    }
    if (!isRunning(state)) endStop();
    for (const [turn, status, message, reason] of ended) { hooks.settle(turn, status, message); if (reason === 'limit') hooks.limited(message); }
    const running = isRunning(state) ? rows.get(state.turn.n) : null;
    if (running && chat.currentTurn !== running) hooks.begin(running);
    const current = now(), waits = ['approval', 'input'].includes(current.state) ? current.ask : null;
    if ((waits?.id ?? null) !== waitingId) { waitingId = waits?.id ?? null; hooks.waiting(waits, waits ? askSummary(state, waits) : ''); }
    chat.view.talk.drawAsks();
    hooks.changed();
  }

  // ── 열기와 보내기
  async function open() {
    if (place?.cwd === chat.workCwd) return;
    if (place) await shut(); // 작업 폴더가 바뀌었다. 같은 대화를 새 폴더에서 다시 연다
    const known = turns.some(turn => turn.role !== 'system' && turn !== chat.currentTurn);
    try {
      adopt(await call('talkOpen', { id: chatId, provider, cwd: chat.workCwd, session: chat.currentSessionId, fork: chat.currentSessionId ? null : chat.forkedFrom, forkAt: chat.currentSessionId ? null : chat.forkedAt, known, executable: localStorage.getItem('agent-exe-' + provider) || undefined }));
    } catch (error) {
      const live = error.code === 'BUSY' ? await call('talkSnapshot', chatId).catch(() => null) : null; // 창을 다시 켠 사이 서비스가 이미 가진 대화
      if (!live) throw error;
      adopt(live);
    }
  }
  async function shut() {
    await call('talkClose', chatId).catch(error => { if (error.code !== 'MISSING') throw error; });
    place = null;
  }
  function about(info) {
    if (info?.capabilities) { capabilities = info.capabilities; chat.view.syncBranch(); }
    if (info?.session) hooks.session(info.session);
  }
  /** 보낸 뒤에 돌아온다. 오류를 던졌으면 보내지 않은 것이다. */
  async function send(text) {
    sending = true;
    stopping = false;
    try {
      await ready;
      for (let left = 1; ;) {
        await open();
        if (stopping) throw Object.assign(new Error('보내기 전에 취소했습니다.'), { code: 'CANCELLED' });
        try {
          // 등록한 에이전트의 권한과 모델은 그 에이전트의 설정을 따른다. 고른 척하지 않는다.
          pending = chat.currentTurn;
          about(await call('talkSend', chatId, text, chat.external ? {} : { mode: talkMode(provider, chat.permissionMode), model: chat.selectedModel || null, reasoning_effort: chat.selectedEffort || null }));
          return;
        } catch (error) {
          pending = null;
          if (error.code === 'CONFIRM') {
            const said = await confirmFirstSend(error.ask);
            if (!said.ok) throw Object.assign(new Error('보내지 않았습니다(처음 전송 확인에서 취소).'), { code: 'CANCELLED' });
            await api.providerConfirm(provider, said.skip);
            continue;
          }
          if (error.code !== 'MISSING' || !left--) throw error;
          place = null; // 서비스가 다시 떠서 이 대화를 모른다. 다시 연다
        }
      }
    } finally { sending = false; hooks.changed(); }
  }
  const steer = text => call('talkSteer', chatId, text);
  const canSteer = () => !sending && !stopping && isRunning(sync.state) && !sync.state.turn?.cancelling && capabilities?.steer === true;
  const answer = (askId, choice) => call('talkAnswer', chatId, askId, choice);

  // ── 멈추기
  function endStop() { clearTimeout(stuck); stuck = null; stopping = false; }
  async function abort() {
    stopping = true;
    hooks.changed();
    if (place) await call('talkCancel', chatId).catch(error => { if (error.code !== 'MISSING') throw error; });
    clearTimeout(stuck);
    if (isRunning(sync.state)) stuck = setTimeout(() => { if (isRunning(sync.state) && !closed) chat.view.talk.showStuck(); }, STUCK_MS);
  }
  /** 멈추라고 해도 답이 없을 때 연결을 끊는다. 하던 일이 어디까지 됐는지는 모르는 것이 된다. */
  async function disconnect() {
    await shut();
    endStop();
    const turn = chat.currentTurn;
    // CLI가 끝났다는 말 없이 닫혔으면 이 요청은 끊긴 것이다. 적어 두지 않으면 도는 중으로 남는다.
    if (turn?.talk) {
      const { state, n, epoch: prior } = turn.talk;
      turn.talk = new TurnLink({ state: fold(state, { type: 'link', status: 'lost', at: Date.now() }) }, n, prior);
    }
    if (turn) hooks.settle(turn, 'error', '연결을 끊었습니다. 하던 일이 어디까지 됐는지 모릅니다.');
    if (waitingId) { waitingId = null; hooks.waiting(null, ''); }
    pending = null;
    shown = emptyConversation(0);
    history = { state: shown };
    epoch++;
    rows = new Map();
    sync.reset({ state: shown, seq: 0 });
    chat.view.talk.drawAsks();
  }

  /** 탭을 열 때 한 번. 서비스에서 이어지던 대화면 지금 모습에 붙고, 저장된 글 없이 대화 번호만 있으면 지난 글을 읽는다. */
  function start() {
    ready ??= (async () => {
      const live = await call('talkSnapshot', chatId).catch(() => null);
      if (closed) return;
      if (live) { adopt(live); hooks.session(live.session); return; }
      const last = turns.findLast(turn => turn.role !== 'system');
      if (last?.status === 'streaming') { last.status = 'error'; last.errorMessage = '앱이 닫히는 사이 연결이 끊겨 결과를 모릅니다.'; chat.view.renderTurnDom(last); }
      if (!turns.length && (chat.currentSessionId || chat.forkedFrom)) { await open(); about(await call('talkLoad', chatId)); }
    })().catch(error => report(error));
    return ready;
  }
  /** 다른 프로그램(터미널)이 이 대화를 이어 쓸 수 있게 놓아준다. */
  async function release() { if (place) await shut(); }
  function close() {
    closed = true;
    endStop();
    tabs.delete(chatId);
    chat.view.talk.close();
    if (place) shut().catch(report);
  }
  tabs.set(chatId, receive);

  return {
    get state() { return sync.state; }, now, start, send, steer, canSteer, answer, abort, disconnect, release, close,
    /** 이 대화를 복사해 갈라 나눌 수 있는가. 아직 붙지 않아 모르면 아니다. */
    canFork: () => capabilities?.fork === true,
    /** 고른 답까지만 복사할 수 있는가. */
    canForkAt: () => capabilities?.fork === true && capabilities.forkAt === true,
    steerSupport: () => place?.cwd === chat.workCwd && typeof capabilities?.steer === 'boolean' ? capabilities.steer : null,
    canQueue: () => sending || isRunning(sync.state),
    /** 붙는 중이라 아직 CLI가 요청을 받지 않았다. */
    starting: () => sending,
    stopping: () => stopping,
    /** 요청이 끝난 뒤에도 뒤에서 도는 일이 있는가. */
    background: () => sync.state.background > 0,
    /** 그 수. 끊겨서 모르면 null. */
    backgroundCount: () => sync.state.background,
    /** 지금 답을 기다리는 요청(왼쪽 목록·관제가 읽는다). 답은 카드와 같은 함수로 보낸다(talk-view의 press). */
    openAsk() {
      const { state, ask } = now();
      return ask && (state === 'approval' || state === 'input') ? askBrief(sync.state, ask) : null;
    },
    /** 지금 도는 도구. 없으면 null. */
    doing() {
      const tool = sync.state.items.findLast(item => item.type === 'tool' && item.status === 'running' && item.turn === sync.state.turn?.n);
      return tool ? { name: tool.kind, command: unwrap(tool.command ?? '').command, file: tool.files?.[0], target: tool.title } : null;
    },
    /** 답을 기다리는 중이면 그 상태. 아니면 null(채팅의 상태를 쓴다). */
    waiting() {
      const { state, ask } = now();
      return ask && (state === 'approval' || state === 'input') ? { state: 'waiting', waitKind: state === 'approval' ? 'approval' : 'question', since: ask.at || null } : null;
    }
  };
}
