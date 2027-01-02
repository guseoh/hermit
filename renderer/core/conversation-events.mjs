// 대화 하나의 상태(명세 6절 B-1). 연결이 보낸 사건을 차례로 접어 화면이 그릴 값으로 만든다. DOM도 IPC도 없다.
// 지키는 것:
//  - 끝났다는 말을 들어야 끝이다. 모르는 끝은 완료가 아니다.
//  - 한 요청에 답은 한 번만. 끊기거나 거둔 요청은 '만료'이고, 허락으로도 거절로도 적지 않는다.
//  - 지난 연결의 사건과 앞 요청의 늦은 끝은 버린다.
import { approvalRequest } from './approval-request.mjs';

const MAX_OUTPUT = 40000, MAX_UNKNOWN = 30;

/**
 * @typedef {{ optionId?: string, action?: string, content?: Record<string, any> }} Choice
 * @typedef {{ id: string, allow: boolean, scope: string, label: string, ends?: boolean }} AskOption
 * @typedef {{ id: string, kind: string, label: string, required?: boolean, secret?: boolean, noteFor?: string, options?: { value: string, label: string, hint?: string, other?: boolean }[] }} AskField
 * @typedef {{ id: string, kind: 'approval'|'question', turn: number, toolId: string, blocking: boolean, status: 'open'|'answered'|'expired', choice: Choice|null, title: string, reason: string, command: string, cwd: string, files: string[], diffs: Diff[], plan: string, options: AskOption[], fields: AskField[], at: number, closedAt: number }} Ask
 * @typedef {{ path: string, change: string, before: string|null, after: string, patch: string }} Diff  내용은 앞뒤 글(before·after)이나 패치 글 가운데 하나로 온다
 * @typedef {{ id: string, label: string, value: any, choices: { value: string, label: string, hint?: string }[] }} Option
 * @typedef {Record<string, any> & { type: string }} Item
 * @typedef {{ n: number, by: 'user'|'agent', promptId: any, startedAt: number, firstAt: number, endedAt: number, seen: boolean, cancelling: boolean, end: null|{ reason: string, by?: string, message?: string } }} Turn
 * @typedef {{ generation: number, link: 'on'|'off'|'lost', title: string, turn: Turn|null, before: Turn[], items: Item[], asks: Ask[], plan: null|{ id: string, turn: number, text: string, entries: { text: string, status: string }[] }, usage: any, options: Option[], background: number|null, unknown: Record<string, number> }} Conversation
 */

/** generation: 연결 번호. 다시 붙을 때마다 커진다. before: 지난 턴(어떻게 끝났는지). background: 뒤에서 도는 일의 수. 끊겨서 모르면 null. @returns {Conversation} */
export const emptyConversation = (generation = 0) => ({ generation, link: 'on', title: '', turn: null, before: [], items: [], asks: [], plan: null, usage: null, options: [], background: 0, unknown: {} });

const running = state => Boolean(state.turn && !state.turn.end);
const turnNo = state => state.turn?.n ?? 0;
const swap = (list, at, value) => list.map((item, i) => i === at ? value : item);
const time = event => Number.isFinite(event.at) ? event.at : 0;
const push = (state, item) => ({ ...state, items: [...state.items, item] });
const defined = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

const rejected = ask => ask.status === 'answered' && ask.options.some(o => o.id === ask.choice?.optionId && !o.allow);
const allowed = ask => ask.status === 'answered' && ask.options.some(o => o.id === ask.choice?.optionId && o.allow);

/** @returns {Conversation} */
function start(state, by, event) {
  // 앞 턴의 끝을 듣지 못했는데 새 턴이 열리면, 앞 턴은 끝을 모르는 채로 닫는다.
  const base = running(state) ? finish(state, { reason: 'replaced' }, event) : state;
  return { ...base, before: base.turn ? [...base.before, base.turn] : base.before, turn: { n: turnNo(base) + 1, by, promptId: event.promptId ?? null, startedAt: time(event), firstAt: 0, endedAt: 0, seen: by === 'agent', cancelling: false, end: null } };
}
/** 턴을 닫는다. 끝을 듣지 못한 도구는 '멈춤'이고, 턴을 붙잡고 있던 요청은 '만료'다. 멈추지 않는 질문은 끝난 뒤에도 답할 수 있어 남긴다. */
function finish(state, end, event) {
  const lost = end.reason === 'lost';
  return { ...state,
    turn: { ...state.turn, end, endedAt: time(event) },
    items: state.items.map(item => item.type === 'tool' && item.status === 'running' ? { ...item, status: 'stopped', endedAt: time(event) } : item),
    asks: state.asks.map(ask => ask.status === 'open' && (ask.blocking || lost) ? { ...ask, status: 'expired', closedAt: time(event) } : ask) };
}
// 누가 멈췄나: 사용자가 취소했거나, 승인을 거절했거나(Codex는 거절하면 요청 전체가 끝난다), 에이전트 쪽이다.
function cancelledBy(state) {
  if (state.turn.cancelling) return 'user';
  const last = state.asks.filter(ask => ask.turn === state.turn.n && ask.status === 'answered').at(-1);
  return last && rejected(last) ? 'denied' : 'agent';
}
const ending = (state, event) => event.reason === 'cancelled' ? { reason: 'cancelled', by: cancelledBy(state) } : { reason: event.reason ?? 'unknown', ...(event.message === undefined ? {} : { message: event.message }) };
const seen = state => state.turn.seen ? state : { ...state, turn: { ...state.turn, seen: true } };
// 우리 요청의 끝인가. 앞 요청의 늦은 끝은 버린다.
const mine = (state, event) => running(state) && state.turn.by === 'user' && state.turn.promptId === (event.promptId ?? null);

// 도구의 끝을 정한다. 허락을 받지 못한 도구는 돌지 않은 것이라 실패가 아니다.
function toolStatus(state, event, old) {
  const before = old.status, exit = event.exitCode === undefined ? old.exitCode : event.exitCode; // 끝 번호는 상태보다 먼저 올 수 있다. null은 번호 없이 멈춘 것.
  if (event.status === 'running') return before === 'running' ? 'running' : before;
  if (event.status !== 'failed') return event.status ?? before;
  const ask = state.asks.filter(item => item.toolId === event.toolId).at(-1);
  if (ask && rejected(ask)) return 'denied';
  if ((ask && !allowed(ask)) || exit === null) return 'stopped';
  return 'failed';
}
function foldTool(state, event) {
  const at = state.items.findLastIndex(item => item.type === 'tool' && item.id === event.toolId);
  if (at < 0 && state.asks.some(ask => ask.plan && ask.toolId === event.toolId)) return state; // 계획 승인의 결과. 승인 자리에 이미 보인다.
  /** @type {Item} */
  const old = at < 0 ? { type: 'tool', id: event.toolId, turn: turnNo(state), kind: 'other', title: '', command: '', cwd: '', files: [], diffs: [], output: '', cut: false, status: 'running', at: time(event), endedAt: 0 } : state.items[at];
  const status = toolStatus(state, event, old);
  const output = ((event.output ?? old.output) + (event.append ?? '')).replace(/\r\n/g, '\n');
  const next = { ...old, ...defined({ kind: event.kind, title: event.title, command: event.command, cwd: event.cwd, files: event.files, diffs: event.diffs, exitCode: event.exitCode }),
    status, output: output.slice(-MAX_OUTPUT), cut: old.cut || output.length > MAX_OUTPUT, endedAt: status === 'running' ? 0 : old.endedAt || time(event) };
  return at < 0 ? push(state, next) : { ...state, items: swap(state.items, at, next) };
}

// 질문을 답 글로도 한 번 더 보내는 연결이 있다. 글자까지 같을 때만 지운다.
const questionText = fields => fields.filter(f => !f.noteFor).map(f => [f.label, ...(f.options ?? []).filter(o => !o.other).map(o => '- ' + o.label)].join('\n')).join('\n\n');
const dropEcho = (state, text) => {
  const last = state.items.at(-1);
  return last?.type === 'agent' && text.trim() && last.text.trim() === text.trim() ? { ...state, items: state.items.slice(0, -1) } : state;
};
function foldAsk(state, event) {
  if (state.asks.some(ask => ask.id === event.askId)) return state;
  const question = event.type === 'question', fields = event.fields ?? [];
  const base = question ? dropEcho(state, questionText(fields)) : state;
  /** @type {Ask} */
  const ask = { id: event.askId, kind: question ? 'question' : 'approval', turn: turnNo(state), toolId: event.toolId ?? '', blocking: !question || event.blocking !== false, status: 'open', choice: null,
    title: event.title ?? event.message ?? '', reason: event.reason ?? '', command: event.command ?? '', cwd: event.cwd ?? '', files: event.files ?? [], diffs: event.diffs ?? [], plan: event.plan ?? '', options: event.options ?? [], fields, at: time(event), closedAt: 0 };
  const shown = base.items.some(item => item.type === 'tool' && item.id === ask.toolId);
  return { ...(shown ? base : push(base, { type: 'ask', id: ask.id, turn: ask.turn, at: ask.at })), asks: [...base.asks, ask] };
}
function closeAsk(state, id, change) {
  const at = state.asks.findIndex(ask => ask.id === id && ask.status === 'open');
  return at < 0 ? state : { ...state, asks: swap(state.asks, at, { ...state.asks[at], ...change }) };
}
// 비밀 값은 보낼 때만 쓰고 상태에는 남기지 않는다.
function keepable(ask, choice) {
  const secret = new Set(ask.fields.filter(f => f.secret).map(f => f.id));
  return choice.content ? { ...choice, content: Object.fromEntries(Object.entries(choice.content).map(([id, value]) => [id, secret.has(id) ? '(가림)' : value])) } : { ...choice };
}

/** @type {Record<string, (state: any, event: any) => any>} */
const FOLD = {
  prompt: (state, event) => push(start(state, 'user', event), { type: 'user', id: String(event.promptId ?? ''), text: event.text ?? '', turn: turnNo(state) + 1, at: time(event) }),
  // 지난 대화의 내 글. 그때 어떻게 끝났는지는 알 수 없으므로 끝난 턴으로만 둔다. 뒤따르는 답과 도구는 이 턴에 붙는다.
  past(state, event) {
    const last = state.items.at(-1);
    if (last?.type === 'user' && last.id === event.messageId && state.turn?.end?.reason === 'past') return { ...state, items: swap(state.items, state.items.length - 1, { ...last, text: last.text + '\n' + event.text }) };
    const next = finish(start(state, 'user', { at: 0 }), { reason: 'past' }, { at: 0 });
    return push(next, { type: 'user', id: event.messageId, text: event.text, turn: next.turn.n, at: 0 });
  },
  background: (state, event) => event.count === state.background ? state : { ...state, background: event.count },
  // 에이전트가 일하기 시작했거나 쉰다(v1의 확장). 우리 요청은 그 요청의 끝(done·error)으로만 닫는다: 계획 승인처럼 쉰다고 알린 뒤에도 이어진다.
  activity: (state, event) => event.active ? (running(state) ? seen(state) : start(state, 'agent', event))
    : running(state) && state.turn.by === 'agent' ? finish(state, event.failed ? { reason: 'failed' } : { reason: 'rest' }, event) : state,
  // v2: 요청의 답은 '받았다'는 뜻이고, 끝은 idle로 온다. 받았다는 말을 듣기 전의 idle은 앞 턴의 것이다.
  accepted: (state, event) => mine(state, event) ? seen(state) : state,
  idle: (state, event) => running(state) && state.turn.seen ? finish(event.message ? dropEcho(state, event.message) : state, ending(state, event), event) : state,
  delta(state, event) {
    const type = event.thought ? 'thought' : 'agent', id = event.messageId ?? '', last = state.items.at(-1);
    if (last?.type === type && last.id === id && last.turn === turnNo(state)) return { ...state, items: swap(state.items, state.items.length - 1, { ...last, text: last.text + event.text }) };
    return push(state, { type, id, text: event.text, turn: turnNo(state), at: time(event) });
  },
  tool: foldTool,
  approval: foldAsk,
  question: foldAsk,
  // 이미 보낸 답이다. 보내도 되는지는 보내기 전에 answerProblem으로 정한다. 여기서 값을 다시 따지면 가린 비밀 값이 틀린 답이 된다.
  answer(state, event) {
    if (!state.asks.some(ask => ask.id === event.askId && ask.status === 'open')) return state;
    return closeAsk(state, event.askId, { status: 'answered', choice: keepable(state.asks.find(ask => ask.id === event.askId), event.choice), closedAt: time(event) });
  },
  // 보냈지만 이미 죽은 연결이라 전해지지 않은 답.
  unsent(state, event) {
    const at = state.asks.findIndex(ask => ask.id === event.askId && ask.status === 'answered');
    return at < 0 ? state : { ...state, asks: swap(state.asks, at, { ...state.asks[at], status: 'expired', choice: null }) };
  },
  withdrawn: (state, event) => closeAsk(state, event.askId, { status: 'expired', closedAt: time(event) }),
  steer: (state, event) => push(state, { type: 'user', id: String(event.steerId), text: event.text ?? '', steer: 'sending', turn: turnNo(state), at: time(event) }),
  steered(state, event) {
    const at = state.items.findIndex(item => item.steer === 'sending' && item.id === String(event.steerId));
    return at < 0 ? state : { ...state, items: swap(state.items, at, { ...state.items[at], steer: event.ok ? 'sent' : 'failed' }) };
  },
  cancel: state => running(state) ? { ...state, turn: { ...state.turn, cancelling: true } } : state,
  done: (state, event) => mine(state, event) ? finish(state, ending(state, event), event) : state,
  error: (state, event) => mine(state, event) ? finish(dropEcho(state, event.message ?? ''), ending(state, { reason: 'failed', message: '', ...event }), event) : state,
  plan: (state, event) => ({ ...state, plan: event.removed ? null : { id: event.planId ?? '', turn: turnNo(state), text: event.text ?? '', entries: event.entries ?? [] } }),
  usage: (state, event) => ({ ...state, usage: defined({ used: event.used, size: event.size, cost: event.cost }) }),
  title: (state, event) => ({ ...state, title: event.title }),
  options: (state, event) => ({ ...state, options: event.options }),
  unknown(state, event) {
    const name = String(event.name ?? '');
    return Object.hasOwn(state.unknown, name) || Object.keys(state.unknown).length < MAX_UNKNOWN ? { ...state, unknown: { ...state.unknown, [name]: (state.unknown[name] ?? 0) + 1 } } : state;
  }
};

function foldLink(state, event) {
  if (event.status === 'on') return event.generation > state.generation ? { ...state, link: 'on', generation: event.generation } : state; // 번호가 커져야 지난 연결의 사건을 가릴 수 있다
  if ((event.generation ?? state.generation) !== state.generation || state.link !== 'on') return state;
  // off: 쉬어서 우리가 내렸다. lost: 끊겼다. 어느 쪽이든 그 연결에 물린 요청에는 더 답할 수 없다.
  const closed = running(state) ? finish(state, { reason: 'lost' }, event) : { ...state, asks: state.asks.map(ask => ask.status === 'open' ? { ...ask, status: 'expired', closedAt: time(event) } : ask) };
  const items = closed.items.some(item => item.steer === 'sending') ? closed.items.map(item => item.steer === 'sending' ? { ...item, steer: 'unknown' } : item) : closed.items;
  // 뒤에서 돌던 일이 있었으면 아직 도는지 모른다(null). 끝났다고 하지 않는다.
  return { ...closed, items, background: closed.background > 0 ? null : closed.background, link: event.status === 'off' ? 'off' : 'lost' };
}

/**
 * 사건 하나를 접는다. 바뀐 것이 없으면 받은 상태를 그대로 돌려준다.
 * @param {Conversation} state @returns {Conversation}
 */
export function fold(state, event) {
  if (!event || typeof event !== 'object') return state;
  if (event.type === 'link') return foldLink(state, event);
  if (state.link !== 'on' || (event.generation !== undefined && event.generation !== state.generation)) return state;
  const next = Object.hasOwn(FOLD, event.type) ? FOLD[event.type](state, event) : FOLD.unknown(state, { name: event.type });
  return answered(event) && running(next) && !next.turn.firstAt && time(event) ? { ...next, turn: { ...next.turn, firstAt: time(event) } } : next;
}
// 첫 응답으로 치는 것: 답 글, 도구, 묻는 말. 생각은 아직 답이 아니다.
const answered = event => event.type === 'delta' ? !event.thought && Boolean(event.text) : ['tool', 'approval', 'question'].includes(event.type);
/** @param {Conversation} state @returns {Conversation} */
export const foldAll = (state, events) => events.reduce(fold, state);

export const blank = value => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
function fieldProblem(field, value) {
  if (blank(value)) return field.required ? 'required' : '';
  const known = one => (field.options ?? []).some(option => option.value === one);
  if (field.kind === 'choice') return known(value) ? '' : 'choice';
  if (field.kind === 'multi') return Array.isArray(value) && value.every(known) ? '' : 'choice';
  if (field.kind === 'flag') return typeof value === 'boolean' ? '' : 'choice';
  if (field.kind === 'number') return Number.isFinite(value) ? '' : 'choice';
  return typeof value === 'string' ? '' : 'choice';
}
/** 이 답을 보내도 되나. ''이면 된다. 아니면 까닭: missing | answered | expired | choice | required. @param {Conversation} state @param {Choice} choice */
export function answerProblem(state, askId, choice) {
  const ask = state.asks.find(item => item.id === askId);
  if (!ask) return 'missing';
  if (ask.status !== 'open') return ask.status;
  if (ask.kind === 'approval') return ask.options.some(option => option.id === choice?.optionId) ? '' : 'choice';
  if (choice?.action !== 'accept') return ['decline', 'cancel'].includes(choice?.action ?? '') ? '' : 'choice';
  return ask.fields.map(field => fieldProblem(field, choice.content?.[field.id])).find(Boolean) ?? '';
}

const samePath = (a, b) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
/** 승인 카드에 보일 것. 무엇을 허락하는지 다 알 때만 complete다. 변경 승인에는 내용이 없을 수 있어 앞서 온 도구에서 찾는다. @param {Conversation} state @param {Ask} ask */
export function askDetail(state, ask) {
  const tool = state.items.find(item => item.type === 'tool' && item.id === ask.toolId);
  const command = ask.command || tool?.command || '', files = ask.files.length ? ask.files : tool?.files ?? [], diffs = ask.diffs.length ? ask.diffs : tool?.diffs ?? [];
  const base = { text: '', files, diffs, cwd: ask.cwd || tool?.cwd || '', danger: '', dangers: [], complete: false, review: true, problem: '' };
  if (ask.plan) return { ...base, text: ask.plan, complete: true };
  if (command) {
    const { text, danger, dangers, complete, review, problem } = approvalRequest({ tools: [{ id: ask.toolId, name: ask.title, done: false, request: { text: command } }] });
    return { ...base, text, danger, dangers, complete, review, problem };
  }
  if (!files.length && !diffs.length) return { ...base, problem: '무엇을 허용하는지 읽지 못했습니다.' };
  const known = diffs.length > 0 && diffs.every(diff => diff.patch || diff.after || diff.before) && files.every(file => diffs.some(diff => samePath(diff.path, file)));
  return { ...base, text: (files.length ? files : diffs.map(diff => diff.path)).join('\n'), complete: known, review: !known || files.length > 1, problem: known ? '' : '어떻게 바꾸는지 변경 내용을 읽지 못했습니다.' };
}

/**
 * 이 요청이 바꾼 파일. 끝난 도구만 치고, 한 파일을 여러 번 고쳤으면 고친 차례대로 diffs에 담는다.
 * mayMiss: 명령도 돌아서 여기 없는 변경이 있을 수 있다.
 * @param {Conversation} state
 */
export function turnFiles(state, turn = turnNo(state)) {
  /** @type {Map<string, { path: string, change: string, diffs: Diff[] }>} */
  const files = new Map();
  const tools = state.items.filter(item => item.type === 'tool' && item.turn === turn);
  for (const diff of tools.filter(tool => tool.status === 'done').flatMap(tool => tool.diffs)) {
    const key = diff.path.replace(/\\/g, '/').toLowerCase(), old = files.get(key);
    files.set(key, { path: diff.path, change: old?.change === 'add' && diff.change === 'edit' ? 'add' : diff.change, diffs: [...(old?.diffs ?? []), diff] });
  }
  return { files: [...files.values()], mayMiss: tools.some(tool => !['edit', 'read', 'search', 'think'].includes(tool.kind) && tool.status !== 'denied') };
}

export const ENDS = { end: 'done', rest: 'idle', past: 'idle', cancelled: 'aborted', limit: 'failed', full: 'failed', failed: 'failed', auth: 'auth', lost: 'disconnected', max: 'blocked', refusal: 'blocked' };
/** @type {Record<string, string>} */
const WHY = { max: '정해진 길이나 횟수에 닿아 멈췄습니다.', refusal: '에이전트가 요청을 거절했습니다.', limit: '사용 한도에 닿았습니다.', full: '대화가 모델이 읽을 수 있는 길이를 넘었습니다.', lost: '연결이 끊겼습니다.' };
/** 끝난 까닭의 글. CLI가 말한 것이 먼저다. 모르면 빈 글. */
export const endText = end => (end?.reason === 'full' ? WHY.full : end?.message || WHY[end?.reason] || '');
/**
 * 지금 상태. 이름은 state-names.mjs의 열쇠다. ask: 먼저 답할 요청(작업 중에도 있을 수 있다).
 * @param {Conversation} state @returns {{ state: string, ask: Ask|null, detail: string }}
 */
export function conversationState(state) {
  const open = state.asks.filter(ask => ask.status === 'open'), ask = open.find(item => item.blocking) ?? open[0] ?? null;
  if (running(state)) return { state: ask?.blocking ? (ask.kind === 'approval' ? 'approval' : 'input') : 'working', ask, detail: ask?.title ?? '' };
  if (ask) return { state: 'input', ask, detail: ask.title };
  const end = state.turn?.end;
  if (!end) return { state: 'idle', ask: null, detail: '' };
  return { state: Object.hasOwn(ENDS, end.reason) ? ENDS[end.reason] : 'unconfirmed', ask: null, detail: endText(end) };
}
