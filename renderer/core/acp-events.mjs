// ACP(에이전트 공통 연결 규격, v1) 메시지를 대화 사건으로 옮긴다. 접는 규칙은 conversation-events.mjs에 있다.
// 규격에 없는 어댑터의 확장은 여기서만 안다. 모르는 메시지는 버리지 않고 unknown으로 센다.
const AUTH = -32000, LIMIT = -32003;
// 뜻은 알지만 대화에 그리지 않는 것. 모델·모드·명령 목록은 연결(B-2)이 따로 읽는다.
const QUIET = new Set(['available_commands_update', 'config_option_update', 'current_mode_update']);
const STATUS = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'failed' };
const STOPS = { end_turn: 'end', cancelled: 'cancelled', max_tokens: 'max', max_turn_requests: 'max', refusal: 'refusal' };

const textOf = blocks => (blocks ?? []).filter(block => block?.type === 'text').map(block => block.text).join('\n');
// 배열로 온 명령은 띄어쓰기가 든 칸을 따옴표로 묶어 원래 뜻을 남긴다.
const commandOf = input => Array.isArray(input?.command) ? input.command.map(part => /[\s"]/.test(part) ? JSON.stringify(part) : part).join(' ') : typeof input?.command === 'string' ? input.command : undefined;
const pathsOf = list => list?.map(item => item.path);
const diffsOf = content => content?.filter(block => block?.type === 'diff').map(({ path, oldText, newText }) => ({ path, before: oldText ?? null, after: newText ?? '' }));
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
  const toolCall = params.toolCall ?? {}, options = params.options ?? [];
  return compact({ type: 'approval', askId, toolId: toolCall.toolCallId, title: toolCall.title, command: commandOf(toolCall.rawInput), cwd: toolCall.rawInput?.cwd, files: pathsOf(toolCall.locations), diffs: diffsOf(toolCall.content),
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

function planEvent(update) {
  const plan = update.plan ?? update, entries = plan.entries?.map(entry => ({ text: entry.content, status: entry.status }));
  return compact({ type: 'plan', planId: plan.planId, entries, text: plan.type === 'markdown' ? plan.content : undefined, removed: update.sessionUpdate === 'plan_removed' || undefined });
}
function infoEvents(update) {
  const status = update._meta?.codex?.threadStatus?.type, events = [];
  if (typeof update.title === 'string') events.push({ type: 'title', title: update.title });
  if (status) events.push({ type: 'activity', active: status === 'active', ...(status === 'systemError' ? { failed: true } : {}) });
  return events.length ? events : [{ type: 'unknown', name: 'session_info_update' }];
}
function updateEvents(update) {
  const name = update?.sessionUpdate;
  if (QUIET.has(name)) return [];
  if ((name === 'agent_message_chunk' || name === 'agent_thought_chunk') && update.content?.type === 'text') return [compact({ type: 'delta', text: update.content.text, messageId: update.messageId, thought: name === 'agent_thought_chunk' || undefined })];
  if (name === 'tool_call' || name === 'tool_call_update') return [toolEvent(update)];
  if (['plan', 'plan_update', 'plan_removed'].includes(name)) return [planEvent(update)];
  if (name === 'usage_update') return [compact({ type: 'usage', used: update.used, size: update.size, cost: update.cost })];
  if (name === 'session_info_update') return infoEvents(update);
  return [{ type: 'unknown', name }];
}

function errorEvent(promptId, error) {
  const reason = error.code === AUTH ? 'auth' : error.code === LIMIT ? 'limit' : error.data && 'exitCode' in error.data ? 'lost' : 'failed';
  // 둘째 줄부터는 CLI의 기록(경로가 섞인다)이라 첫 줄만 보인다.
  return { type: 'error', promptId, reason, message: String(error.message ?? '').split('\n', 1)[0].slice(0, 400) };
}

/**
 * 연결 하나를 읽는다. 보낸 메시지(out)와 받은 메시지를 온 차례대로 넣는다. 요청과 답을 번호로 이으므로 연결마다 새로 만든다.
 * 요청 번호는 연결마다 0부터 다시 시작하므로 askId에 연결 번호를 붙인다.
 * @returns {(message: any, from?: { out?: boolean, at?: number }) => any[]}
 */
export function createAcpReader(generation = 0) {
  const sent = new Map(), askId = id => `${generation}:${id}`;
  const outgoing = message => {
    const { id, method, params } = message;
    if (method === 'session/cancel') return [{ type: 'cancel' }];
    if (method === undefined) return message.result?.outcome?.outcome === 'selected' ? [{ type: 'answer', askId: askId(id), choice: { optionId: message.result.outcome.optionId } }]
      : message.result?.action ? [{ type: 'answer', askId: askId(id), choice: compact({ action: message.result.action, content: message.result.content }) }] : [{ type: 'withdrawn', askId: askId(id) }];
    if (method === 'session/prompt') { sent.set(id, method); return [{ type: 'prompt', promptId: id, text: textOf(params?.prompt) }]; }
    if (method === '_session/steering') { sent.set(id, method); return [{ type: 'steer', steerId: id, text: textOf(params?.prompt) }]; }
    return [];
  };
  const incoming = message => {
    const { id, method, params } = message;
    if (method === undefined) {
      const asked = sent.get(id); sent.delete(id);
      if (asked === '_session/steering') return [{ type: 'steered', steerId: id, ok: ['injected', 'startedNewTurn'].includes(message.result?.outcome) }];
      if (asked !== 'session/prompt') return [];
      return [message.error ? errorEvent(id, message.error) : { type: 'done', promptId: id, reason: STOPS[message.result?.stopReason] ?? 'unknown' }];
    }
    if (method === 'session/update') return updateEvents(params?.update);
    if (method === 'session/request_permission') return [approvalEvent(askId(id), params)];
    if (method === 'elicitation/create' && params?.mode === 'form') return [questionEvent(askId(id), params)];
    if (method === '$/cancel_request') return [{ type: 'withdrawn', askId: askId(params?.requestId) }];
    return [{ type: 'unknown', name: method }];
  };
  return (message, { out = false, at = 0 } = {}) => (out ? outgoing(message) : incoming(message)).map(event => ({ ...event, generation, at }));
}
