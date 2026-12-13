// H1(6단계 §8): 로컬 API의 공통 사건 형식과 명령별 요청·응답 스키마. CLI·local-api·MCP·창이 같은 모양을 쓰고,
// 시험은 실제 응답을 이 스키마로 검사한다. 의존성 없이 JSON Schema의 작은 부분만 쓴다:
// type, enum, const, required, properties, additionalProperties(false), items, minimum, maxLength, pattern, oneOf.

const id = { type: 'string', maxLength: 200 };
const via = { enum: ['service', 'gui', 'file', 'local'] };
const errorObject = {
  type: 'object', required: ['code', 'message', 'retryable', 'exit'],
  properties: { code: { type: 'string' }, message: { type: 'string' }, retryable: { type: 'boolean' }, exit: { type: 'integer' }, original: { type: 'string' }, detail: {} }
};
const failure = { type: 'object', required: ['ok', 'error'], properties: { ok: { const: false }, via, error: errorObject } };
const success = (properties, required = []) => ({ type: 'object', required: ['ok', 'via', ...required], properties: { ok: { const: true }, via, ...properties } });

// 공통 사건: 실행 종류와 무관하게 이 모양 하나(origin: 사건을 낸 곳).
const event = {
  type: 'object', required: ['kind', 'id', 'seq', 'type', 'data', 'at', 'origin'], additionalProperties: false,
  properties: {
    kind: { enum: ['pty', 'chat', 'job', 'pipeline', 'remote', 'provider', 'control', 'service'] },
    id: { type: ['string', 'null'], maxLength: 200 },
    seq: { type: 'integer', minimum: 0 },
    type: { type: 'string', maxLength: 40 },
    data: { type: ['object', 'null'] },
    at: { type: 'integer', minimum: 0 },
    origin: { enum: ['service', 'gui', 'job', 'remote', 'cli', 'mcp', 'provider'] }
  }
};

const controlItems = ['input', 'agentPanes', 'start', 'jobs', 'pipelines', 'remote', 'providers', 'mcp'];
const controlValues = { type: 'object', required: ['read', ...controlItems], properties: Object.fromEntries(['read', ...controlItems].map(k => [k, { type: 'boolean' }])) };
const control = { type: 'object', required: ['stored', 'values', 'reasons'], properties: { stored: controlValues, values: controlValues, reasons: { type: 'object' }, updatedAt: { type: 'integer' }, updatedBy: { type: ['string', 'null'] } } };

const execution = {
  type: 'object', required: ['id', 'kind', 'state', 'owner'],
  properties: {
    id, kind: { enum: ['pty', 'chat', 'job', 'pipeline', 'remote', 'provider'] }, state: { type: 'string', maxLength: 40 },
    owner: { enum: ['service', 'gui', 'job', 'remote'] }, project: { type: ['string', 'null'] }, cwd: { type: ['string', 'null'] },
    startedAt: { type: ['integer', 'null'] }, generation: { type: ['integer', 'string', 'null'] }, label: { type: ['string', 'null'] }, meta: { type: ['object', 'null'] }
  }
};

const ops = Object.freeze({
  'control.get': { summary: '제어 설정(저장값·실제값·끈 이유)', request: { type: 'object', properties: {} }, result: success({ control }, ['control']) },
  'control.set': { summary: '제어 설정 바꾸기', request: { type: 'object', required: ['patch'], properties: { patch: { type: 'object' } } }, result: success({ control }, ['control']) },
  doctor: {
    summary: '연결·서비스·제어·버전 진단',
    request: { type: 'object', properties: {} },
    result: success({ healthy: { type: 'boolean' }, checks: { type: 'array', items: { type: 'object', required: ['id', 'label', 'state', 'detail'],
      properties: { id: { type: 'string' }, label: { type: 'string' }, state: { enum: ['ok', 'warn', 'fail', 'info'] }, detail: { type: 'string' }, data: {} } } } }, ['healthy', 'checks'])
  },
  'api.schema': { summary: '스키마 조회', request: { type: 'object', properties: { op: { type: 'string' } } }, result: success({ schema: { type: 'object' } }, ['schema']) },
  executions: { summary: '실행 목록(PTY·채팅·독립 작업·파이프라인)', request: { type: 'object', properties: {} }, result: success({ executions: { type: 'array', items: execution } }, ['executions']) },
  inspect: { summary: '실행 한 건', request: { type: 'object', required: ['id'], properties: { id } }, result: success({ execution }, ['execution']) },
  output: {
    summary: '출력(오프셋부터)', request: { type: 'object', required: ['id'], properties: { id, after: { type: 'integer', minimum: 0 } } },
    result: success({ id, from: { type: 'integer' }, to: { type: 'integer' }, text: { type: 'string' }, gap: { type: ['object', 'null'] }, done: { type: 'boolean' } }, ['id', 'text'])
  },
  result: { summary: '결과·종료 코드·산출물', request: { type: 'object', required: ['id'], properties: { id } }, result: success({ id, state: { type: 'string' }, exitCode: { type: ['integer', 'null'] }, artifacts: { type: 'array' } }, ['id', 'state']) },
  wait: { summary: '상태 대기', request: { type: 'object', required: ['id'], properties: { id, until: { type: 'array', items: { type: 'string' } }, timeoutMs: { type: 'integer', minimum: 0 } } }, result: success({ id, state: { type: 'string' }, timedOut: { type: 'boolean' } }, ['id', 'state']) },
  input: { summary: '입력 보내기', request: { type: 'object', required: ['id', 'text'], properties: { id, text: { type: 'string', maxLength: 65536 }, submit: { type: 'boolean' } } }, result: success({ id, bytes: { type: 'integer' } }, ['id']) },
  start: {
    summary: '실행 시작(실행 서비스가 띄우면 execution, 창에 맡기면 execution:null + pending:true)',
    request: { type: 'object', required: ['kind', 'cwd'], properties: { kind: { enum: ['shell', 'claude', 'codex', 'agy'] }, cwd: { type: 'string' } } },
    result: success({ execution: { oneOf: [execution, { type: 'null' }] }, pending: { type: 'boolean' } }, ['execution'])
  },
  cancel: { summary: '실행 끝내기', request: { type: 'object', required: ['id'], properties: { id } }, result: success({ id, state: { type: 'string' } }, ['id']) },
  events: { summary: '실시간 사건(공통 형식)', request: { type: 'object', properties: { kinds: { type: 'array', items: { type: 'string' } }, after: { type: 'integer', minimum: 0 } } }, result: event },
  focus: { summary: '창에서 대상 보이기', request: { type: 'object', required: ['target'], properties: { target: { type: 'string' }, open: { type: 'boolean' } } }, result: success({ target: { type: 'string' } }) },
  'pipeline.control': {
    summary: '파이프라인 제어(E단계 전에는 창 필요)', request: { type: 'object', required: ['id', 'action'], properties: { id, action: { enum: ['start', 'pause', 'resume', 'cancel', 'approve'] } } },
    result: success({ id, state: { type: 'string' } }, ['id'])
  }
});

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}
function matchesType(value, type) {
  const actual = typeOf(value);
  return (Array.isArray(type) ? type : [type]).some(t => t === actual || (t === 'number' && actual === 'integer'));
}
// 어긋난 곳을 '경로: 이유' 목록으로 돌려준다. 빈 목록이면 통과.
function validate(schema, value, where = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const problems = [];
  if (schema.oneOf) {
    const passing = schema.oneOf.filter(option => validate(option, value, where).length === 0).length;
    if (passing !== 1) problems.push(where + ': oneOf ' + passing + '개 일치');
    return problems;
  }
  if ('const' in schema && value !== schema.const) problems.push(where + ': ' + JSON.stringify(schema.const) + '이어야 함');
  if (schema.enum && !schema.enum.includes(value)) problems.push(where + ': 허용값 아님(' + JSON.stringify(value) + ')');
  if (schema.type && !matchesType(value, schema.type)) { problems.push(where + ': ' + schema.type + '이어야 함(' + typeOf(value) + ')'); return problems; }
  if (typeof value === 'string') {
    if (schema.maxLength != null && value.length > schema.maxLength) problems.push(where + ': 너무 김');
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(where + ': 형식 아님');
  }
  if (typeof value === 'number' && schema.minimum != null && value < schema.minimum) problems.push(where + ': ' + schema.minimum + ' 이상');
  if (Array.isArray(value) && schema.items) value.forEach((item, i) => problems.push(...validate(schema.items, item, where + '[' + i + ']')));
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(where + '.' + key + ': 없음');
    for (const [key, sub] of Object.entries(schema.properties ?? {})) if (key in value) problems.push(...validate(sub, value[key], where + '.' + key));
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in (schema.properties ?? {}))) problems.push(where + '.' + key + ': 정의 안 된 키');
  }
  return problems;
}
// 응답 검사: 실패 응답은 공통 실패 모양, 성공은 그 명령의 결과 스키마.
function checkResult(op, value) {
  if (value && value.ok === false) return validate(failure, value);
  const spec = ops[op];
  if (!spec) return ['모르는 명령: ' + op];
  return validate(spec.result, value);
}
function makeEvent({ kind, id = null, seq = 0, type, data = null, at = Date.now(), origin }) {
  return { kind, id, seq, type, data, at, origin };
}

module.exports = { ops, event, failure, errorObject, validate, checkResult, makeEvent, controlItems };
