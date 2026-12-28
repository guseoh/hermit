// 대화 연결로 도는 요청 하나를 '실행' 탭의 칸으로 바꾼다(명세 6절 B-5): 할 일 · 이 요청이 바꾼 파일 · 확인된 사실 · 컨텍스트.
// 에이전트의 말, 에이전트가 돌린 시험, Hermit이 돌린 검사, 리뷰는 서로 다른 사실이라 줄을 나눈다. 모르는 것은 모른다고 적는다. DOM도 IPC도 없다.
import { countText, isTestCommand, parseTestCounts } from './check-report.mjs';
import { formatShortTokens } from './composer-rules.mjs';
import { conversationState, endText, fold, turnFiles } from './conversation-events.mjs';
import { formatStripContext } from './session-format.mjs';
import { STATE_NAMES } from './state-names.mjs';
import { CHANGED, diffRows, turnOf, unwrap } from './talk-model.mjs';

/**
 * @typedef {import('./conversation-events.mjs').Conversation} Conversation
 * @typedef {{ key: string, name: string, about: string, state: string, text: string, detail: string }} Fact  state: 표식(glyphs.mjs)의 이름. 'idle'은 좋다 나쁘다를 말하지 않는다
 */

/** 에이전트가 적은 할 일. 이 요청에서 적은 것만 보인다. 앞 요청의 목록은 이 요청의 진행이 아니다. @param {Conversation} state */
export function runTodo(state, n) {
  const { plan } = state;
  if (!plan?.entries.length || plan.turn !== n) return null;
  const over = Boolean(turnOf(state, n)?.end);
  const items = plan.entries.map((entry, i) => {
    const left = entry.status === 'in_progress' && over; // 요청이 끝났는데 끝냈다는 표시가 없다. 도는 중도 완료도 아니다
    return { key: 't' + i, text: entry.text, state: entry.status === 'completed' ? 'done' : entry.status === 'in_progress' && !over ? 'working' : 'idle', note: left ? '끝냈다는 표시 없음' : '' };
  });
  return { done: items.filter(item => item.state === 'done').length, total: items.length, items };
}

/** 이 요청이 바꾼 파일. 줄 수는 고칠 때마다 더한 값이고, 내용이 오지 않은 변경이 섞이면 적지 않는다. @param {Conversation} state */
export function runFiles(state, n) {
  const { files, mayMiss } = turnFiles(state, n);
  return { mayMiss, items: files.map(file => {
    const read = file.diffs.map(diffRows), sum = name => read.reduce((total, one) => total + one[name], 0), known = !read.some(one => one.unknown || one.truncated);
    return { key: file.path.replace(/\\/g, '/').toLowerCase(), path: file.path, name: file.path.split(/[\\/]/).at(-1) ?? file.path, verb: CHANGED[file.change] ?? '바꿈', times: file.diffs.length,
      added: known ? sum('added') : null, removed: known ? sum('removed') : null };
  }) };
}

/** @returns {Fact} */
const fact = (key, name, state, text, { about = '', detail = '' } = {}) => ({ key, name, about, state, text, detail });

// 에이전트가 한 말. '끝났다고 함'은 확인된 완료가 아니라서 완료 표식을 달지 않는다.
function reportFact(state, n) {
  const turn = turnOf(state, n), end = turn?.end, make = (mark, text, detail = '') => fact('report', '에이전트 보고', mark, text, { detail });
  if (!turn) return make('starting', '아직 · ' + STATE_NAMES.starting); // 보냈고 CLI가 아직 받지 않았다
  if (!end) {
    const now = conversationState(state).state;
    return now === 'approval' || now === 'input' ? make('waiting', '아직 · ' + STATE_NAMES[now]) : make('working', '아직');
  }
  if (end.reason === 'end' || end.reason === 'rest') return make('idle', '끝났다고 함', '에이전트가 한 말입니다. 맞는지는 아래 검사로 봅니다.');
  if (end.reason === 'past') return make('idle', '모름', '지난 대화라 어떻게 끝났는지 알 수 없습니다.');
  if (end.reason === 'cancelled') return make('idle', '끝나기 전에 멈춤');
  if (end.reason === 'lost') return make('failed', STATE_NAMES.disconnected, endText(end));
  if (end.reason === 'replaced' || end.reason === 'unknown') return make('idle', STATE_NAMES.unconfirmed, '끝났다는 말을 듣지 못했습니다.');
  return make('failed', '끝내지 못함', endText(end));
}

// 에이전트가 이 요청에서 마지막으로 돌린 시험. Hermit의 검사와 달리 그때의 코드가 지금과 같은지는 모른다.
function testFact(state, n) {
  const tools = state.items.filter(item => item.type === 'tool' && item.turn === n);
  let pending = null;
  const at = tools.findLastIndex(tool => {
    if (tool.kind !== 'execute' || tool.status === 'denied' || !isTestCommand(tool.command || tool.title)) return false;
    const ask = state.asks.findLast(item => item.kind === 'approval' && item.turn === n && item.toolId === tool.id);
    if (!ask || tool.status !== 'running') return true;
    const allowed = ask.options.some(option => option.id === ask.choice?.optionId && option.allow);
    if (ask.status === 'answered' && allowed && tool.output) return true;
    if (ask.status === 'open' || allowed) pending ??= fact('tests', '검사 요청', allowed ? 'idle' : 'waiting',
      allowed ? '시작 미확인' : STATE_NAMES.approval, { about: tool.command || tool.title });
    return false;
  });
  if (at < 0) return pending;
  const tool = tools[at], about = unwrap(tool.command || tool.title).command;
  const later = tools.slice(at + 1).some(one => one.status === 'done' && one.diffs.length);
  const make = (mark, text) => fact('tests', '에이전트가 돌린 시험', mark, text + (later ? ' · 뒤에 또 고침' : ''), { about, detail: [about, countText(parseTestCounts(tool.output))].filter(Boolean).join('\n') });
  if (tool.status === 'running') return make('working', STATE_NAMES.running);
  if (tool.status === 'stopped') return make('idle', '끝나기 전에 멈춤');
  if (!Number.isFinite(tool.exitCode)) return make(tool.status === 'failed' ? 'failed' : 'idle', tool.status === 'failed' ? STATE_NAMES.failed : '결과 모름');
  return make(tool.exitCode ? 'failed' : 'idle', (tool.exitCode ? STATE_NAMES.failed + ' · ' : '') + '종료 코드 ' + tool.exitCode);
}

const CHECK_MARK = { passed: 'done', failed: 'failed', running: 'working' };
/** @typedef {{ check: { state: string, label: string, detail?: string }, verification?: any }} Seen  check: checkState()의 결과, verification: 그 검사의 기록(없으면 null) */
/** 서로 다른 사실을 한 줄씩. 앞의 둘은 연결이 알려 준 것이고 검사는 볼 때 다시 정한다. @param {{ report: Fact, tests: Fact | null }} record @param {Seen} seen @returns {Fact[]} */
export function recordFacts({ report, tests }, seen) {
  const { check, verification = null } = seen;
  const about = verification?.profile ?? '';
  return [report, tests,
    fact('check', '검사', CHECK_MARK[check.state] ?? 'idle', check.label, { about, detail: [verification?.command, check.detail, countText(verification?.counts)].filter(Boolean).join('\n') }),
    fact('review', '리뷰', 'idle', '기록 없음')].filter(one => one !== null);
}
/** @param {Conversation} state @param {number} n @param {Seen} seen */
export const runFacts = (state, n, seen) => recordFacts({ report: reportFact(state, n), tests: testFact(state, n) }, seen);

/** 대화가 차지한 컨텍스트. CLI가 알려 준 적이 없으면 null, 창의 크기를 모르면 비율 없이 토큰만. @param {Conversation} state */
export function runContext(state) {
  const { used, size } = state.usage ?? {}, read = formatStripContext({ contextTokens: used, contextWindow: size });
  if (!read) return null;
  return { percent: read.pct, level: read.level, text: read.pct === null ? `토큰 ${formatShortTokens(used)} · 창의 크기는 모름` : `토큰 ${formatShortTokens(used)} / ${formatShortTokens(size)}` };
}

/** 요청 하나에서 연결이 알려 준 것 모두. 실행 탭은 이 모양을 그린다. @param {Conversation} state @param {number} n */
export function runRecord(state, n) {
  return { over: Boolean(turnOf(state, n)?.end), todo: runTodo(state, n), files: runFiles(state, n), report: reportFact(state, n), tests: testFact(state, n), context: runContext(state) };
}
/**
 * 대화 저장본에 남길 기록(main/conversations.cjs가 같은 칸을 읽는다). CLI가 받지 않은 요청이면 null.
 * 도는 중에 저장한 것을 다시 읽는 때는 연결이 없을 때뿐이라, 끊긴 것으로 적는다. @param {Conversation} state @param {number} n
 */
export function savedRun(state, n) {
  const turn = turnOf(state, n);
  return turn && runRecord(turn.end ? state : fold(state, { type: 'link', status: 'lost', at: turn.startedAt }), n);
}
