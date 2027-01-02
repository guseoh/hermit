// ACP(에이전트 공통 연결 규격) 메시지를 대화 사건으로 옮긴다. 접는 규칙은 conversation-events.mjs에 있다.
// v1과 v2를 다 읽는다. v2는 승인의 이유와 스스로 연 턴의 끝을 알려 주지만 아직 굳지 않은 규격이라, 못 쓰는 CLI(Antigravity)는 v1로 붙는다.
// 규격에 없는 어댑터의 확장은 여기서만 안다. 모르는 메시지는 버리지 않고 unknown으로 센다.
import { blank } from './conversation-events.mjs';

const AUTH = -32000, LIMIT = -32003, LOST = 1001; // LOST는 codex-acp의 번호: CLI가 죽었다
// 뜻은 알지만 아직 쓰지 않는 것. cursor_update는 분기할 자리라 '복사해서 열기'(B-6)에서 쓴다.
const QUIET = new Set(['available_commands_update', 'current_mode_update', 'cursor_update', 'token_usage', 'replay_complete']);
const STATUS = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'failed' };
const STOPS = { end_turn: 'end', cancelled: 'cancelled', max_tokens: 'max', max_turn_requests: 'max', refusal: 'refusal' };

const textOf = blocks => (blocks ?? []).filter(block => block?.type === 'text').map(block => block.text).join('\n');
// 배열로 온 명령은 띄어쓰기가 든 칸을 따옴표로 묶어 원래 뜻을 남긴다.
const commandOf = input => Array.isArray(input?.command) ? input.command.map(part => /[\s"]/.test(part) ? JSON.stringify(part) : part).join(' ') : typeof input?.command === 'string' ? input.command : undefined;
const pathsOf = list => list?.map(item => item.path);
const CHANGES = { modify: 'edit', update: 'edit' };
// v2는 여러 파일의 패치를 한 글로 보낼 수 있다. 파일 수와 맞게 나뉠 때만 나눈다. 못 나누면 첫 파일에 통째로 두어, 나머지는 내용을 모르는 것이 된다.
function patchDiffs({ changes, patch }) {
  const text = patch?.text ?? '', parts = text.split(/^(?=diff --git )/m).filter(Boolean);
  return changes.map((change, i) => ({ path: change.path ?? change.newPath ?? change.to ?? '', change: CHANGES[change.operation] ?? change.operation, before: null, after: '', patch: parts.length === changes.length ? parts[i] : i ? '' : text }));
}
const textDiff = ({ path, oldText, newText, _meta }) => ({ path, change: CHANGES[_meta?.kind] ?? _meta?.kind ?? (oldText == null ? 'add' : 'edit'), before: oldText ?? null, after: newText ?? '', patch: '' });
const diffsOf = content => content?.filter(block => block?.type === 'diff').flatMap(block => Array.isArray(block.changes) ? patchDiffs(block) : [textDiff(block)]);
const compact = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null));

function toolEvent(update) {
  const said = update.content?.filter(block => block?.type === 'content' && block.content?.type === 'text').map(block => block.content.text).join('\n');
  const event = compact({ type: 'tool', toolId: String(update.toolCallId), kind: update.kind, title: update.title, command: commandOf(update.rawInput), cwd: update.rawInput?.cwd,
    files: pathsOf(update.locations), diffs: diffsOf(update.content), status: STATUS[update.status], output: said || undefined, append: update._meta?.terminal_output_delta?.data });
  const exit = update._meta?.terminal_exit;
  return exit ? { ...event, exitCode: exit.exit_code ?? null } : event; // null: 끝 번호 없이 멈췄다
}

// 허락의 범위. '이 대화에서만'은 그렇다고 아는 선택지에만 붙인다. Codex의 명령 규칙은 대화가 끝나도 남는다.
const SCOPES = { allow_for_session: 'session', accept_execpolicy_amendment: 'rule' };
const optionOf = option => ({ id: option.optionId, allow: option.kind.startsWith('allow'), scope: option.kind.endsWith('_once') ? 'once' : SCOPES[option.optionId] ?? 'always', label: option.name,
  ...(option.optionId === 'cancel' ? { ends: true } : {}) }); // Codex: 거절하면 요청 전체가 끝난다
function approvalEvent(askId, params) {
  const toolCall = params.subject?.toolCall ?? params.toolCall ?? {}, options = params.options ?? [];
  return compact({ type: 'approval', askId, toolId: toolCall.toolCallId, title: toolCall.title ?? params.title, reason: params.description, command: commandOf(toolCall.rawInput), cwd: toolCall.rawInput?.cwd, files: pathsOf(toolCall.locations), diffs: diffsOf(toolCall.content),
    plan: typeof toolCall.rawInput?.plan === 'string' ? toolCall.rawInput.plan : undefined, options: options.map(optionOf) });
}

const choicesOf = schema => (schema?.oneOf ?? schema?.anyOf ?? schema?.enum?.map(value => ({ const: value })))
  ?.map(item => compact({ value: item.const, label: item.title ?? String(item.const), hint: item.description, other: item.const === 'None of the above' || undefined }));
const KINDS = { boolean: 'flag', number: 'number', integer: 'number', array: 'multi' };
function fieldOf([id, schema], all, required) {
  const options = choicesOf(schema.type === 'array' ? schema.items : schema), codex = schema._meta?.codex;
  const noteFor = codex?.role === 'user_note' ? codex.questionId : id.endsWith('_custom') && all[id.slice(0, -7)] ? id.slice(0, -7) : undefined;
  return compact({ id, kind: KINDS[schema.type] ?? (options ? 'choice' : 'text'), label: schema.title ?? id, hint: schema.description, options, noteFor, required: required.includes(id) || undefined, secret: codex?.isSecret || undefined });
}
function questionEvent(askId, params) {
  const { properties = {}, required = [] } = params.requestedSchema ?? {};
  return compact({ type: 'question', askId, toolId: params.toolCallId, message: params.message, blocking: params._meta?.codex?.delivery !== 'async', fields: Object.entries(properties).map(entry => fieldOf(entry, properties, required)) });
}

/** 요청에 보낼 답. 빈 칸과 묻지 않은 칸은 보내지 않는다. @param {import('./conversation-events.mjs').Ask} ask @param {import('./conversation-events.mjs').Choice} choice */
export function answerResult(ask, choice) {
  if (ask.kind === 'approval') return { outcome: { outcome: 'selected', optionId: choice.optionId } };
  if (choice.action !== 'accept') return { action: choice.action };
  return { action: 'accept', content: Object.fromEntries(ask.fields.map(field => [field.id, choice.content?.[field.id]]).filter(([, value]) => !blank(value))) };
}

function planEvent(update) {
  const plan = update.plan ?? update, entries = plan.entries?.map(entry => ({ text: entry.content, status: entry.status }));
  return compact({ type: 'plan', planId: plan.planId, entries, text: plan.type === 'markdown' ? plan.content : undefined, removed: update.sessionUpdate === 'plan_removed' || undefined });
}
// 모델·추론 수준·권한 모드처럼 고를 수 있는 값. 묶음은 풀어 한 줄로 만든다.
export const optionsOf = list => (list ?? []).map(option => ({ id: option.configId ?? option.id, label: option.name ?? '', value: option.currentValue ?? null,
  choices: (option.options ?? []).flatMap(item => item.options ?? [item]).map(item => compact({ value: item.value, label: item.name ?? String(item.value), hint: item.description })) }));

// full: 대화가 모델이 읽을 수 있는 길이를 넘었다. Codex가 이름으로 알려 줄 때만 안다.
const reasonOf = error => error.data?.codexErrorInfo === 'contextWindowExceeded' ? 'full' : error.code === AUTH ? 'auth' : error.code === LIMIT ? 'limit' : error.code === LOST || (error.data && 'exitCode' in error.data) ? 'lost' : 'failed';
// 둘째 줄부터는 CLI의 기록(경로가 섞인다)이라 첫 줄만 보인다.
const failure = error => ({ reason: reasonOf(error), message: String(error.message ?? '').split('\n', 1)[0].slice(0, 400) });
function stateEvents(update) {
  const events = Array.isArray(update.background) ? [{ type: 'background', count: update.background.length }] : [];
  if (update.state === 'running') return [...events, { type: 'activity', active: true }];
  if (update.state === 'requires_action') return events; // 무엇을 기다리는지는 요청이 따로 온다
  if (update.state === 'unknown') return events; // CLI가 죽어 모른다. 도는 요청이 있었으면 그 끝이 오류로 따로 온다.
  if (update.state !== 'idle') return [{ type: 'unknown', name: 'state_update:' + update.state }];
  return [...events, { type: 'idle', ...(update.stopReason === 'error' ? failure(update.error ?? {}) : { reason: STOPS[update.stopReason] ?? 'unknown' }) }];
}
function infoEvents(update, version) {
  const status = update._meta?.codex?.threadStatus?.type, events = [];
  if (typeof update.title === 'string') events.push({ type: 'title', title: update.title });
  if (version >= 2 && status) return events; // v2에서는 state_update가 더 정확하다
  if (status) events.push({ type: 'activity', active: status === 'active', ...(status === 'systemError' ? { failed: true } : {}) });
  return events.length ? events : [{ type: 'unknown', name: 'session_info_update' }];
}
// v2의 출력은 터미널 번호로, base64 바이트로 온다. 글자가 조각 사이에서 잘릴 수 있어 터미널마다 이어 읽는다.
const bytes = data => Uint8Array.from(atob(data ?? ''), c => c.charCodeAt(0));
function terminalEvents(update, terminals) {
  const terminal = terminals.get(update.terminalId);
  if (!terminal) return []; // 도구보다 먼저 온 터미널. 명령은 도구에 다시 온다.
  if (update.sessionUpdate === 'terminal_output_chunk') return [{ type: 'tool', toolId: terminal.toolId, append: terminal.decoder.decode(bytes(update.data), { stream: true }) }];
  const { output, exitStatus } = update; // 지난 대화의 출력은 조각이 아니라 여기 한 번에 온다
  if (!output && !exitStatus) return [];
  return [{ type: 'tool', toolId: terminal.toolId, ...(output ? { output: new TextDecoder().decode(bytes(output.data)) } : {}), ...(exitStatus ? { exitCode: exitStatus.exitCode ?? null } : {}) }];
}
function updateEvents(update, version, terminals, replaying) {
  const name = update?.sessionUpdate;
  if (QUIET.has(name)) return [];
  if (name === 'user_message_chunk' && replaying && update.content?.type === 'text') return [{ type: 'past', text: update.content.text, messageId: update.messageId ?? '' }];
  if (version >= 2 && name === 'user_message_chunk') return []; // 방금 보낸 글의 되풀이
  if ((name === 'user_message' || name === 'agent_message') && !update.content?.length) return []; // 빈 머리. 글은 조각으로 온다.
  if (name === 'state_update') return stateEvents(update);
  if (name === 'config_option_update') return [{ type: 'options', options: optionsOf(update.configOptions) }];
  if (name === 'terminal_update' || name === 'terminal_output_chunk') return terminalEvents(update, terminals);
  if (name === 'tool_call_content_chunk' && update.content?.type === 'content' && update.content.content?.type === 'text') return [{ type: 'tool', toolId: String(update.toolCallId), append: update.content.content.text }];
  if ((name === 'agent_message_chunk' || name === 'agent_thought_chunk') && update.content?.type === 'text') return [compact({ type: 'delta', text: update.content.text, messageId: update.messageId, thought: name === 'agent_thought_chunk' || undefined })];
  if (name === 'tool_call' || name === 'tool_call_update') {
    for (const block of update.content ?? []) if (block?.type === 'terminal' && !terminals.has(block.terminalId)) terminals.set(block.terminalId, { toolId: String(update.toolCallId), decoder: new TextDecoder() });
    return [toolEvent(update)];
  }
  if (['plan', 'plan_update', 'plan_removed'].includes(name)) return [planEvent(update)];
  if (name === 'usage_update') return [compact({ type: 'usage', used: update.used, size: update.size, cost: update.cost })];
  if (name === 'session_info_update') return infoEvents(update, version);
  return [{ type: 'unknown', name }];
}

/**
 * 연결 하나를 읽는다. 보낸 메시지(out)와 받은 메시지를 온 차례대로 넣는다. 요청과 답을 번호로 이으므로 연결마다 새로 만든다.
 * 요청 번호는 연결마다 0부터 다시 시작하므로 askId에 연결 번호를 붙인다.
 * version: 인사에서 정해진 규격의 판(1 또는 2).
 * @returns {(message: any, from?: { out?: boolean, at?: number }) => any[]}
 */
export function createAcpReader(generation = 0, version = 1) {
  let replaying = null; // 지난 대화를 다시 읽는 중인 요청의 번호
  const sent = new Map(), terminals = new Map(), askId = id => `${generation}:${id}`;
  const outgoing = message => {
    const { id, method, params } = message;
    if (method === 'session/cancel') return [{ type: 'cancel' }];
    if (method === undefined) return message.result?.outcome?.outcome === 'selected' ? [{ type: 'answer', askId: askId(id), choice: { optionId: message.result.outcome.optionId } }]
      : message.result?.action ? [{ type: 'answer', askId: askId(id), choice: compact({ action: message.result.action, content: message.result.content }) }] : [{ type: 'withdrawn', askId: askId(id) }];
    if (method === 'session/prompt') { sent.set(id, method); return [{ type: 'prompt', promptId: id, text: textOf(params?.prompt) }]; }
    if (method === 'session/load' || (method === 'session/resume' && params?.replayFrom)) replaying = id;
    if (method === '_session/steering') { sent.set(id, method); return [{ type: 'steer', steerId: id, text: textOf(params?.prompt) }]; }
    return [];
  };
  const incoming = message => {
    const { id, method, params } = message;
    if (method === undefined) {
      const asked = sent.get(id); sent.delete(id);
      if (id === replaying) replaying = null;
      if (asked === '_session/steering') return [{ type: 'steered', steerId: id, ok: ['injected', 'startedNewTurn'].includes(message.result?.outcome) }];
      if (asked !== 'session/prompt') return message.result?.configOptions ? [{ type: 'options', options: optionsOf(message.result.configOptions) }] : [];
      if (message.error) return [{ type: 'error', promptId: id, ...failure(message.error) }];
      return [version >= 2 ? { type: 'accepted', promptId: id } : { type: 'done', promptId: id, reason: STOPS[message.result?.stopReason] ?? 'unknown' }];
    }
    if (method === 'session/update') return updateEvents(params?.update, version, terminals, replaying !== null);
    if (method === 'session/request_permission') return [approvalEvent(askId(id), params)];
    if (method === 'elicitation/create' && params?.mode === 'form') return [questionEvent(askId(id), params)];
    if (method === '$/cancel_request') return [{ type: 'withdrawn', askId: askId(params?.requestId) }];
    return [{ type: 'unknown', name: method }];
  };
  return (message, { out = false, at = 0 } = {}) => (out ? outgoing(message) : incoming(message)).map(event => ({ ...event, generation, at }));
}
