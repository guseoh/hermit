// 대화 연결로 도는 채팅의 '실행' 탭(명세 6절 B-5). 무엇을 어떻게 부를지는 core/talk-run.mjs가 정하고 여기서는 그리기만 한다.
import { emptyConversation } from '../core/conversation-events.mjs';
import { recordFacts, runRecord } from '../core/talk-run.mjs';
import { el } from '../ui/morph.mjs';
import { box } from './run-panel.mjs';
import { concernBox, handleConcernAct } from './concern-box.mjs';

// 상태색은 표식에만 준다. 줄에는 data-state 대신 data-tone을 단다(이 패널의 옛 규칙이 data-state를 단 줄의 글자를 모두 물들인다).
const mark = state => el('span', { class: 'rp-mark', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? '');

const NOT_YET = { state: emptyConversation(), n: 0 }; // 보냈지만 CLI가 아직 받지 않았다
/** 이 채팅의 지금 요청. 대화 연결로 보낸 요청이 아니면 null이고, 그때는 앞의 화면을 쓴다. source: 도는 연결의 상태, 또는 연결이 없을 때 저장해 둔 기록(n이 null). */
export function talkRun(chat) {
  const turn = chat?.turns.findLast(one => one.role !== 'system'), live = turn?.talk ?? (chat?.talk && turn?.status === 'streaming' ? NOT_YET : null);
  if (!live && !turn?.run) return null;
  return { source: live ? live.state : turn.run, n: live ? live.n : null, check: window.hermitReviewHeader.checkOf(chat.check), verification: chat.check.verification, target: chat.check };
}

function todoBox({ todo }) {
  return todo && box('todo', '할 일', `${todo.done}/${todo.total}`, el('ol', { class: 'rp-steps' }, todo.items.map(item =>
    el('li', { data: { key: item.key, tone: item.state } }, mark(item.state), el('span', { title: item.text }, item.text), el('small', {}, item.note)))));
}
function filesBox({ files: { items, mayMiss }, over }) {
  const row = file => el('button', { class: 'rp-file', data: { key: file.key, act: 'run-file', path: file.path }, title: file.path + (file.times > 1 ? `\n${file.times}번 고침 · 줄 수는 고칠 때마다 더한 값` : '') },
    el('span', {}, file.name), el('small', {}, file.verb), file.added === null ? el('small', {}, '줄 수 모름') : [el('b', {}, '+' + file.added), el('i', {}, '−' + file.removed)]);
  return box('run-files', '이 요청이 바꾼 파일', items.length ? items.length + '개' : over ? '없음' : '아직 없음', items.map(row),
    mayMiss ? el('p', { class: 'rp-note' }, '명령이 바꾼 파일은 여기에 없을 수 있습니다.') : null,
    el('button', { class: 'rp-link', data: { act: 'run-changes' } }, '작업 폴더의 변경 모두 보기 ›'));
}
function checkActs({ check, verification }) {
  if (check.state === 'running') return null;
  if (check.state === 'none') return el('button', { class: 'nx-btn', data: { act: 'run-check-add' }, title: '이 폴더의 검사 명령을 실행 프로필로 등록하기' }, '등록');
  return [check.state === 'failed' ? el('button', { class: 'nx-btn', data: { act: 'run-check-send' }, title: '실패한 검사를 입력칸에 넣기' }, '보내기') : null,
    el('button', { class: 'nx-btn', data: { act: 'run-check' }, title: '등록한 실행 프로필로 검사 돌리기' }, verification ? '다시' : '실행')];
}
const factsBox = (record, run) => box('facts', '확인된 사실', null, recordFacts(record, run).map(fact =>
  el('div', { class: 'rp-line rp-fact', data: { key: fact.key, tone: fact.state } }, mark(fact.state),
    el('span', { title: fact.detail || null }, fact.name, fact.about ? el('small', {}, fact.about) : null),
    el('span', { class: 'rp-acts' }, el('span', { title: fact.detail || null }, fact.text), fact.key === 'check' ? checkActs(run) : null))), concernBox(run.target, run.check));
function contextBox({ context }) {
  if (!context) return null;
  const { percent, level, text } = context;
  return box('context', '컨텍스트', percent === null ? null : percent + '%',
    percent === null ? null : el('div', { class: 'rp-meter', role: 'meter', 'aria-label': '컨텍스트', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent, data: { level } }, el('span', { style: `width:${percent}%` })),
    el('p', { class: 'rp-note' }, text));
}
export function talkRunBoxes(run) {
  const record = run.n === null ? run.source : runRecord(run.source, run.n);
  return [todoBox(record), filesBox(record), factsBox(record, run), contextBox(record)].filter(Boolean);
}

const same = (a, b) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
async function openFile(cwd, file) {
  const { root, files = [] } = await window.readWorkspaceChanges(cwd);
  const entry = root && files.find(one => same(root + '/' + one.name, file));
  if (entry) await window.openDiffTab(cwd, entry);
  else window.toast('작업 폴더의 변경에 없습니다. 이미 커밋했거나 되돌렸거나 이 폴더 밖의 파일입니다.', { kind: 'info' });
}
export function handleTalkRunAct(event, chat) {
  const button = event.target.closest('[data-act]'), act = button?.dataset.act;
  if (handleConcernAct(button, chat.check)) return;
  if (act === 'run-file') openFile(chat.check.cwd, button.dataset.path).catch(window.report);
  else if (act === 'run-changes') setReview('changes');
  else if (act === 'run-check-add') showRunProfiles(chat.check.worktree?.root ?? chat.check.cwd);
  else if (act === 'run-check') window.hermitReviewHeader.verify(chat.check, button);
  else if (act === 'run-check-send') window.hermitReviewHeader.sendVerificationFailure(chat.check).catch(window.report);
}
