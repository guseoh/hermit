// 대화 상태를 화면 조각으로 바꾼다(명세 6절 B-4). DOM도 IPC도 없다.
// 상태는 conversation-events.mjs가 정한다. 여기서는 어떻게 부르고 묶어 보일지만 정하고, 모르는 것은 모른다고 적는다.
import { parsePatch, textPatch } from '../git/diff.mjs';
import { dangerMarks } from './approval-request.mjs';
import { ENDS, askDetail, blank, endText } from './conversation-events.mjs';

/**
 * @typedef {import('./conversation-events.mjs').Conversation} Conversation
 * @typedef {import('./conversation-events.mjs').Ask} Ask
 * @typedef {import('./conversation-events.mjs').Item} Item
 */
const baseName = file => String(file ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
const samePath = file => file.replace(/\\/g, '/').toLowerCase();
const firstLine = text => String(text ?? '').trim().split(/\r?\n/, 1)[0];
/** @param {Conversation} state */
export const turnOf = (state, n) => state.turn?.n === n ? state.turn
  : state.before[n - 1]?.n === n ? state.before[n - 1] : state.before.find(turn => turn.n === n) ?? null;

// 새 항목은 현재 요청 끝에 붙고 늦게 온 수정은 원래 자리에 남는다.
/** @param {Item[]} items */
export function firstTurnItem(items, n) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid].turn < n) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ── 승인과 질문
const picked = ask => ask.options.find(option => option.id === ask.choice?.optionId) ?? null;
const ALLOWED = { once: '허락함', session: '이 대화에서 계속 허락함', rule: '앞으로 묻지 않게 허락함', always: '계속 허락함' };
/** 이 요청에 어떻게 답했나. 답하지 못하고 끝난 것은 허락도 거절도 아니다. */
function askResult(ask) {
  if (ask.status === 'open') return '승인 기다림';
  if (ask.status === 'expired') return '답하기 전에 끝남';
  const option = picked(ask);
  return option?.allow ? ALLOWED[option.scope] ?? '허락함' : '거절함';
}
function fieldAnswer(field, ask) {
  const value = ask.choice?.content?.[field.id], note = ask.fields.find(item => item.noteFor === field.id), extra = note && ask.choice?.content?.[note.id];
  const name = one => field.options?.find(option => option.value === one)?.label ?? (one === true ? '예' : one === false ? '아니요' : String(one));
  const said = blank(value) ? '' : (Array.isArray(value) ? value : [value]).map(name).join(', ');
  return [said, extra && (said ? `(${extra})` : extra)].filter(Boolean).join(' ') || '답하지 않음';
}
function askedPiece(ask, key) {
  if (ask.kind === 'approval') return { type: 'asked', key, refs: [ask], plan: ask.plan, lines: [[ask.plan ? '계획' : ask.command || ask.title, ask.plan ? (ask.status !== 'answered' ? askResult(ask) : picked(ask)?.allow ? '이 계획대로 하기로 함' : '계획을 고치기로 함') : askResult(ask)]] };
  const lines = ask.status === 'expired' ? [[ask.title || ask.fields[0]?.label || '질문', '답하기 전에 끝남']]
    : ask.choice?.action === 'accept' ? ask.fields.filter(field => !field.noteFor).map(field => [field.label, fieldAnswer(field, ask)]) : [[ask.title || ask.fields[0]?.label || '질문', '건너뜀']];
  return { type: 'asked', key, refs: [ask], plan: '', lines };
}

// ── 변경 줄
const readDiffs = new WeakMap(); // 답이 흘러오는 동안 같은 변경을 다시 읽지 않는다
/** 변경 하나의 줄들. unknown: 내용이 오지 않아 무엇을 고쳤는지 모른다. */
export function diffRows(diff) {
  if (readDiffs.has(diff)) return readDiffs.get(diff);
  const { rows, truncated } = parsePatch(diff.patch || (diff.after || diff.before ? textPatch(diff.before ?? '', diff.after) : ''));
  const count = type => rows.filter(row => row.type === type).length;
  const lines = (count('hunk') > 1 ? rows : rows.filter(row => row.type !== 'hunk')).map(row => ({ type: row.type, text: row.type === 'hunk' ? row.header : row.text.slice(1), line: row.newNumber || row.oldNumber }));
  const result = { rows: lines, truncated, added: count('add'), removed: count('remove'), unknown: !lines.length && !['delete', 'move'].includes(diff.change) };
  readDiffs.set(diff, result);
  return result;
}
export const CHANGED = { add: '만듦', edit: '고침', delete: '지움', move: '옮김' };
function filePiece(tool, diff, key, { ask, lost }) {
  const verb = tool.status === 'done' ? CHANGED[diff.change] ?? '바꿈'
    : ask?.status === 'open' ? '승인 기다림'
      : tool.status === 'running' ? '고치는 중' : tool.status === 'denied' ? '거절함' : tool.status === 'failed' ? '고치지 못함' : lost ? '확인 안 됨' : '멈춤';
  return { type: 'file', key, refs: [tool, ask, lost], path: diff.path, name: baseName(diff.path), change: diff.change, status: tool.status, verb, note: ask?.status === 'answered' ? askResult(ask) : '', ...diffRows(diff) };
}

// ── 접는 줄(읽기·검색·명령·생각)
const VERBS = { read: '읽기', search: '검색', execute: '실행', edit: '수정', think: '생각', fetch: '가져오기', delete: '지우기', move: '옮기기' };
function stepOf(item, index, ask) {
  const key = 'i' + index;
  if (item.type === 'thought') return { key, kind: 'think', verb: '생각', target: '', status: 'done', note: '', output: item.text, cut: false, at: item.at, endedAt: item.at };
  const names = item.kind === 'read' && item.files.length ? item.files.map(baseName).join(', ') : firstLine(item.title || item.command).replace(item.kind === 'search' ? /^Search(ing)?\s+(for\s+)?/i : /^$/, ''); // '검색 Search …'처럼 두 번 말하지 않는다
  return { key, kind: item.kind, verb: VERBS[item.kind] ?? '도구', target: names, full: item.command || item.title, status: item.status, note: ask ? askResult(ask) : '', output: item.output, cut: item.cut, exitCode: item.exitCode, at: item.at, endedAt: item.endedAt };
}
function countLabel(tools) {
  const files = new Set(tools.filter(tool => tool.kind === 'read').flatMap(tool => tool.files.map(samePath))).size;
  const count = test => tools.filter(test).length;
  return [[files, `파일 ${files}개 읽음`], ...[[tool => tool.kind === 'read' && !tool.files.length, '읽기'], [tool => tool.kind === 'search', '검색'], [tool => tool.kind === 'execute', '명령'], [tool => !['read', 'search', 'execute'].includes(tool.kind), '도구']]
    .map(([test, name]) => { const n = count(test); return [n, name === '명령' ? `명령 ${n}번 실행` : `${name} ${n}번`]; })].filter(([n]) => n).map(([, text]) => text).join(', ');
}
const waitedMs = asks => asks.filter(ask => ask.closedAt).reduce((sum, ask) => sum + ask.closedAt - ask.at, 0);
/** 묶음에 걸린 시간. 사용자의 답을 기다린 시간은 뺀다. 시각을 모르면 0. */
function groupMs(tools, asks) {
  if (!tools.length || tools.some(tool => !tool.at || !tool.endedAt)) return 0;
  return Math.max(0, Math.max(...tools.map(tool => tool.endedAt)) - Math.min(...tools.map(tool => tool.at)) - waitedMs(asks));
}
/** 도는 묶음의 시간을 어디부터 셀지. 끝났을 때의 값(groupMs)과 이어지게 기다린 만큼 미룬다. 모르면 0. */
const groupSince = (tools, asks) => tools.length && tools.every(tool => tool.at) ? Math.min(...tools.map(tool => tool.at)) + waitedMs(asks) : 0;
function stepsPiece(group, askOf, thinking) {
  const items = group.map(entry => entry.item), tools = items.filter(item => item.type === 'tool'), asks = tools.map(askOf).filter(Boolean);
  const steps = group.map(({ item, index }) => stepOf(item, index, item.type === 'tool' ? askOf(item) : null));
  const now = steps.findLast(step => step.status === 'running'), waiting = asks.some(ask => ask.status === 'open'), failed = tools.filter(tool => tool.status === 'failed').length;
  const only = tools.length === 1 ? steps.find(step => step.kind !== 'think') ?? steps[0] : null;
  const label = now ? [waiting ? '승인 기다림' : now.verb + ' 중', now.target].filter(Boolean).join(' · ')
    : !tools.length ? (thinking ? '생각하는 중' : '생각함')
      : only ? [only.verb, only.target].filter(Boolean).join(' ') : countLabel(tools.filter(tool => tool.status !== 'denied')) || '도구';
  return { type: 'steps', key: steps[0].key, refs: [...items, ...asks, thinking], label, live: Boolean(now) || thinking, waiting, failed, denied: tools.filter(tool => tool.status === 'denied').length, stopped: tools.filter(tool => tool.status === 'stopped').length, ms: groupMs(tools, asks), since: now && !waiting ? groupSince(tools, asks) : 0, steps };
}

// ── 턴
/** 지난 대화를 읽었는데 답이 없는 요청. 하던 중에 복사했거나 끝나기 전에 끊긴 것이다. */
export const NO_ANSWER = '이 요청의 답은 기록에 없습니다.';
const WHO = { user: '멈췄습니다.', denied: '거절해서 이 요청이 끝났습니다.', agent: '에이전트가 요청을 멈췄습니다.' };
/** 요청이 어떻게 끝났는지. 잘 끝났거나 아직 도는 중이면 null. */
function endPiece(turn) {
  const end = turn?.end;
  if (!end || ['end', 'rest', 'past'].includes(end.reason)) return null;
  const quiet = end.reason === 'cancelled';
  const text = quiet ? WHO[end.by] ?? WHO.agent : endText(end) || (end.reason === 'failed' ? '실패했습니다.' : end.reason === 'auth' ? '로그인이 필요합니다. 터미널에서 로그인한 뒤 다시 보내세요.' : '어떻게 끝났는지 듣지 못했습니다. 결과를 확인하세요.');
  return { type: 'end', key: 'end', refs: [end], tone: quiet ? 'quiet' : 'error', text: end.reason === 'lost' ? text + ' 하던 일이 어디까지 됐는지 모릅니다.' : text };
}

/** @typedef {{ text?: boolean, models?: boolean, compact?: boolean, login?: boolean, error?: boolean }} EndFacts 이 채팅에서 할 수 있는 것 */
/** @type {Record<string, [string, ((facts: EndFacts) => unknown)?]>} */
const END_ACTS = {
  restore: ['글 되살리기', facts => facts.text], model: ['모델 바꾸기', facts => facts.models], handoff: ['다른 에이전트로 이어받기'], login: ['터미널에서 로그인', facts => facts.login],
  compact: ['압축 명령 넣기', facts => facts.compact], changes: ['변경 보기'], error: ['오류 복사', facts => facts.error]
};
const END_ORDER = { cancelled: ['restore'], limit: ['model', 'handoff', 'restore'], auth: ['login', 'restore'], full: ['compact', 'model', 'restore'], lost: ['changes', 'restore'], unknown: ['changes', 'restore'] };
/**
 * 잘 끝나지 않은 요청 다음에 할 수 있는 일(셋까지). 어디까지 됐는지 모르면 다시 보내기보다 한 일을 보는 것이 먼저다. 어느 것도 스스로 보내지 않는다.
 * @param {EndFacts} facts @returns {{ id: string, label: string }[]}
 */
export function endActions(end, facts = {}) {
  if (!end || ['end', 'rest', 'past'].includes(end.reason)) return [];
  const ids = END_ORDER[end.reason] ?? (Object.hasOwn(ENDS, end.reason) ? ['restore', 'error'] : END_ORDER.unknown);
  return ids.filter(id => !END_ACTS[id][1] || END_ACTS[id][1](facts)).map(id => ({ id, label: END_ACTS[id][0] }));
}

/**
 * 요청 하나를 화면 조각으로: text(답) · steps(접는 줄) · file(고친 파일) · steer(끼워 넣은 글) · asked(답한 질문과 계획) · end(끝난 까닭).
 * key는 같은 조각을 알아보는 값이고, refs가 그대로면 다시 그리지 않아도 된다.
 * @param {Conversation} state
 */
export function turnPieces(state, n) {
  const turn = turnOf(state, n), lost = turn?.end?.reason === 'lost', last = firstTurnItem(state.items, n + 1) - 1;
  const askOf = tool => state.asks.findLast(ask => ask.toolId === tool.id && ask.turn === n) ?? null;
  /** @type {any[]} */
  const pieces = [];
  let group = [];
  const flush = () => { if (group.length) pieces.push(stepsPiece(group, askOf, Boolean(turn && !turn.end && group.at(-1).index === last && group.at(-1).item.type === 'thought'))); group = []; };
  const add = piece => { flush(); pieces.push(piece); };
  for (let index = firstTurnItem(state.items, n); index <= last; index++) {
    const item = state.items[index];
    const key = 'i' + index;
    if (item.type === 'user') { if (item.steer) add({ type: 'steer', key, refs: [item], id: item.id, text: item.text, status: item.steer }); }
    else if (item.type === 'agent') { if (item.text.trim()) add({ type: 'text', key, refs: [item], text: item.text }); }
    else if (item.type === 'thought') { if (item.text.trim()) group.push({ item, index }); }
    else if (item.type === 'ask') { const ask = state.asks.find(one => one.id === item.id); if (ask && ask.status !== 'open') add(askedPiece(ask, key)); }
    else if (item.diffs.length) item.diffs.forEach((diff, i) => add(filePiece(item, diff, key + '-' + i, { ask: askOf(item), lost })));
    else group.push({ item, index });
  }
  flush();
  const end = endPiece(turn) ?? (!pieces.length && turn?.end?.reason === 'past' ? { type: 'end', key: 'end', refs: [turn.end], tone: 'quiet', text: NO_ANSWER } : null);
  return end ? [...pieces, end] : pieces;
}

// ── 승인·질문 카드
// PowerShell로 감싼 명령은 속만 보인다. 껍질이 이 모양일 때만 벗긴다.
export function unwrap(command) {
  const match = /^(?:"[^"]*?(?:pwsh|powershell)(?:\.exe)?"|(?:pwsh|powershell)(?:\.exe)?)\s+-Command\s+'((?:[^']|'')*)'$/i.exec(command.trim());
  return match ? { shell: 'PowerShell', command: match[1].replaceAll("''", "'") } : { shell: '', command };
}
function optionButtons(ask, plan, narrow) {
  const allow = ask.options.filter(option => option.allow), deny = ask.options.filter(option => !option.allow);
  const once = allow.find(option => option.scope === 'once') ?? null, prefix = option => /`([^`]+)`/.exec(option.label)?.[1];
  const wide = option => option.scope === 'session' ? '이 대화에서 계속 허락' : option.scope === 'rule' && prefix(option) ? `'${prefix(option)} …' 명령은 앞으로 묻지 않기` : option.label;
  return [
    ...(once ? [{ id: once.id, role: 'allow', label: plan ? '이 계획대로 하기' : '허락' }] : []),
    ...(narrow ? [] : allow.filter(option => option !== once).map(option => ({ id: option.id, role: 'wide', label: wide(option) }))),
    ...deny.map((option, i) => ({ id: option.id, role: 'deny', label: i ? option.label : plan ? '계획 고치기' : '거절' }))
  ];
}
/**
 * 열린 요청의 카드. careful: 위험하거나 길거나 다 알지 못해, 열쇠 한 번으로 허락하지 않게 한다. ends: 거절하면 하던 요청 전체가 끝난다.
 * @param {Conversation} state @param {Ask} ask @returns {any}
 */
export function askCard(state, ask) {
  if (ask.kind === 'question') return { id: ask.id, kind: ask.kind, title: ask.blocking ? '답을 기다립니다' : '물어볼 것이 있습니다', message: ask.fields.some(field => field.label && ask.title.startsWith(field.label)) ? '' : ask.title, blocking: ask.blocking, // Codex는 첫 질문을 머리글로 되풀이한다
    fields: ask.fields.filter(field => !field.noteFor).map(field => ({ ...field, note: ask.fields.find(item => item.noteFor === field.id) ?? null })) };
  const detail = askDetail(state, ask), plan = ask.plan, tool = state.items.find(item => item.type === 'tool' && item.id === ask.toolId);
  const command = ask.command || tool?.command ? unwrap(detail.text) : { shell: '', command: '' };
  const files = command.command || plan ? [] : detail.diffs.map((diff, i) => ({ key: 'f' + i, path: diff.path, name: baseName(diff.path), change: diff.change, verb: CHANGED[diff.change] ?? '바꿈', ...diffRows(diff) }));
  const others = command.command || plan ? [] : detail.files.filter(file => !detail.diffs.some(diff => samePath(diff.path) === samePath(file)));
  return { id: ask.id, kind: ask.kind, blocking: true, title: plan ? '이 계획대로 할까요?' : command.command ? '이 명령을 실행할까요?' : files.length || others.length ? '파일을 이렇게 바꿀까요?' : ask.title || '허락할까요?',
    ...command, plan, files, others, complete: detail.complete && files.every(file => !file.truncated && !file.unknown), cwd: detail.cwd, reason: ask.reason, danger: detail.danger, dangers: detail.dangers, marks: dangerMarks(command.command), problem: detail.problem, careful: !plan && (detail.review || Boolean(detail.danger) || !detail.complete),
    ends: !plan && ask.options.some(option => !option.allow && option.ends), buttons: optionButtons(ask, plan, Boolean(detail.danger) || (!plan && !detail.complete)) };
}
/** 알림에 쓸 한 줄. @param {Conversation} state @param {Ask} ask */
export function askSummary(state, ask) {
  const card = askCard(state, ask);
  return ask.kind === 'question' ? firstLine(card.message || card.fields[0]?.label) : firstLine(card.command) || card.files.map(file => file.name).concat(card.others.map(baseName)).join(', ') || card.title;
}
/** 목록에 보일 요청 하나. 허락은 짧고 위험하지 않은 명령만 목록에서 할 수 있다. @param {Conversation} state @param {Ask} ask */
export function askBrief(state, ask) {
  if (ask.kind === 'question') return { id: ask.id, kind: 'question', text: askSummary(state, ask), code: false, allow: false, deny: false, ends: false };
  const card = askCard(state, ask), has = role => card.buttons.some(button => button.role === role);
  const short = Boolean(card.command) && !card.command.includes('\n') && card.command.length <= 100;
  return { id: ask.id, kind: 'approval', text: card.command || askSummary(state, ask), code: Boolean(card.command),
    allow: short && !card.plan && card.complete && !card.careful && !card.danger && has('allow'), deny: !card.plan && has('deny'), ends: Boolean(card.ends) };
}
/** 질문 카드에 적은 것을 보낼 값으로. 빈 칸은 뺀다. 숫자가 아닌 글은 NaN이 되어 보내기 전에 막힌다. */
export function questionContent(fields, draft) {
  const value = field => { const raw = draft[field.id]; return field.kind === 'number' && typeof raw === 'string' && raw.trim() ? Number(raw) : raw; };
  return Object.fromEntries(fields.map(field => [field.id, value(field)]).filter(([, one]) => !blank(one)));
}

// ── 저장(main/conversations.cjs의 턴 모양)
const NAMES = { read: 'read', search: 'search', execute: 'command_execution', edit: 'file_change' };
const MAX_SAVED_OUTPUT = 8000, MAX_SAVED_EDIT = 60000;
function savedTools(tool) {
  const skipped = { denied: '(거절해서 돌지 않음)', stopped: '(끝나기 전에 멈춤)' }[tool.status];
  const base = { id: tool.id, name: NAMES[tool.kind] ?? (tool.title || tool.kind), input: tool.kind === 'read' && tool.files.length ? tool.files[0] : tool.title || tool.command, output: skipped ?? tool.output.slice(-MAX_SAVED_OUTPUT), done: tool.status !== 'running', isError: tool.status === 'failed', startedAt: tool.at || null, endedAt: tool.endedAt || null };
  return tool.diffs.length ? tool.diffs.map((diff, i) => {
    const { rows } = diffRows(diff), lines = type => rows.filter(row => row.type === type).map(row => row.text).join('\n');
    const edit = { file_path: diff.path, old_string: lines('remove'), new_string: lines('add') };
    return { ...base, id: base.id + (i ? '#' + i : ''), name: 'file_change', input: JSON.stringify(edit.old_string.length + edit.new_string.length > MAX_SAVED_EDIT ? { file_path: diff.path } : edit) };
  }) : [base];
}
const SAVED = { end: 'done', rest: 'done', past: 'idle', cancelled: 'aborted' };
/** 요청 하나를 저장할 값으로. @param {Conversation} state */
export function turnRecord(state, n) {
  const turn = turnOf(state, n), pieces = turnPieces(state, n), end = pieces.find(piece => piece.type === 'end');
  const quote = (name, text) => `> ${name}: ${text.trim().replace(/\r?\n/g, '\n> ')}`;
  const said = pieces.map(piece => piece.type === 'text' ? piece.text.trim()
    : piece.type === 'steer' && piece.status !== 'failed' ? quote(piece.status === 'sent' ? '끼워 넣은 글' : '끼워 넣은 글(들어갔는지 모름)', piece.text)
      : piece.type === 'asked' ? piece.lines.map(([name, answer]) => quote(name, answer)).join('\n') : '').filter(Boolean);
  const status = !turn || !turn.end ? 'streaming' : SAVED[turn.end.reason] ?? 'error';
  const tools = [];
  let answerId = ''; // CLI가 답에 붙인 번호. 이 답까지만 복사할 때 쓴다
  for (let i = firstTurnItem(state.items, n); i < state.items.length && state.items[i].turn === n; i++) {
    const item = state.items[i];
    if (item.type === 'tool') tools.push(...savedTools(item));
    else if (item.type === 'agent' && item.id) answerId = item.id;
  }
  return { status, assistantText: said.join('\n\n'), tools, errorMessage: status === 'error' ? end?.text ?? '' : '', durationMs: turn?.endedAt && turn.startedAt ? turn.endedAt - turn.startedAt : 0, firstMs: turn?.firstAt && turn.startedAt ? Math.max(0, turn.firstAt - turn.startedAt) : null, answerId };
}

// ── 권한. 값은 지금 채팅과 같고(저장 형식 그대로), 이름과 CLI의 모드만 다르다. 묻지 않고 아무 데나 쓰는 모드는 내놓지 않는다.
// CLI마다 첫 줄이 가장 좁은 권한이고, 모르는 값은 그것으로 읽는다. agy의 '계획'은 채팅의 첫 권한이라 따로 둔다. 없으면 다음 권한으로 저절로 넓어진다.
// agy의 default는 '늘 묻기'가 아니라 agy 자신의 권한 설정을 따르는 것이다. 자동 승인으로 설정해 두었으면 묻지 않고 고친다(1.6.4에서 확인). 묻는다고 적지 않는다.
const CODEX = Object.freeze([
  { value: 'default', mode: 'read-only', shortLabel: '물어보고 고치기', label: '물어보고 고치기 · 파일을 고치거나 밖에 닿는 명령은 먼저 묻습니다' },
  { value: 'acceptEdits', mode: 'workspace-write', shortLabel: '편집 허용', label: '편집 허용 · 작업 폴더 안의 편집은 묻지 않습니다' },
  { value: 'auto', mode: 'agent', shortLabel: '자동', label: '자동 · 승인이 필요한 일은 CLI가 검토합니다' }
]);
const AGY = Object.freeze([
  { value: 'plan', mode: 'plan', shortLabel: '계획', label: '계획 · 분석과 계획 수립' },
  { value: 'default', mode: 'default', shortLabel: 'agy 설정대로', label: 'agy 설정대로 · agy의 권한 설정을 따릅니다. 자동 승인으로 설정했으면 묻지 않고 고칩니다' },
  { value: 'acceptEdits', mode: 'accept-edits', shortLabel: '편집 허용', label: '편집 허용 · 작업 폴더 안의 편집은 묻지 않습니다' },
  { value: 'auto', mode: 'auto', shortLabel: '자동', label: '자동 · 편집과 안전한 명령은 묻지 않고, 되돌릴 수 없는 일만 묻습니다' }
]);
export const talkPermissions = provider => provider === 'agy' ? AGY : CODEX;
export const talkPermission = (provider, value) => talkPermissions(provider).find(option => option.value === value) ?? talkPermissions(provider)[0];
export const talkMode = (provider, value) => talkPermission(provider, value).mode;
