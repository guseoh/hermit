// 새 오른쪽 패널의 실행·결과 본문(설계 H-4): 요청 · 한 일 · 답 · 바뀐 파일 · 병합까지.
// 값은 실행 기록(liveRuns)과 작업에 남은 검증·PR에서만 읽는다. 모르는 것은 칸을 만들지 않는다.
import { el, morphChildren } from '../ui/morph.mjs';
import { spanText, toolText } from '../core/side-model.mjs';
import { verificationLine } from './review-header.mjs';

const ago = at => (Number.isFinite(at) ? spanText(Date.now() - at, { ago: true }) : '');
const box = (id, title, extra, ...body) => el('section', { class: 'rp-box', data: { key: id } }, el('h3', {}, title, extra ? el('small', {}, extra) : null), ...body);

export function requestBox(run) {
  const prompt = run?.prompt;
  if (!prompt) return null;
  return box('request', '요청', ago(prompt.at), el('p', { class: 'rp-request' }, prompt.hidden ? '비밀 값이 들어 있어 보이지 않습니다.' : prompt.text));
}

export function workBox(run, { working = false, max = 7 } = {}) {
  const tools = run?.tools ?? [];
  if (!tools.length) return null;
  const shown = tools.slice(-max);
  return box('work', '한 일', tools.length > shown.length ? `최근 ${shown.length}개` : null, el('ol', { class: 'rp-steps' }, shown.map((tool, index) => {
    const running = !tool.done && working;
    const state = running ? 'working' : tool.isError ? 'failed' : 'done';
    const mark = el('span', { class: 'rp-mark', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? '');
    const text = running ? toolText(tool) : toolText(tool, { done: true });
    return el('li', { data: { key: tool.id ?? index, state } }, mark, el('span', { title: text }, text), el('small', {}, running ? '' : ago(tool.endedAt ?? tool.startedAt)));
  })));
}

export function answerBox(run) {
  const reply = run?.reply;
  if (!reply) return null;
  return box('answer', '답', ago(reply.at), el('p', { class: 'rp-answer' }, reply.hidden ? '비밀 값이 들어 있어 보이지 않습니다.' : reply.text));
}

export function failureBox(item) {
  if (item?.state !== 'failed') return null;
  const reason = item.detectedSummary || item.text;
  return el('section', { class: 'rp-box', data: { key: 'failure', tone: 'failed' } }, el('h3', {}, '실패 원인'), el('p', {}, reason),
    window.hermitSidePanel?.canRestart(item) ? el('button', { class: 'nx-btn', data: { act: 'restart' } }, '같은 대화로 다시 시작') : null);
}

// 병합까지: 테스트 → PR 검사 → 다음 한 단계. 확인하지 않은 것은 "아직 안 함"이라고 쓴다.
export function mergeBox(item, { stale = false } = {}) {
  const task = item?.task;
  if (!task) return null;
  const check = task.verification;
  const pr = runtime(task).pullRequest;
  const line = (state, text, button) => el('div', { class: 'rp-line' }, el('span', { class: 'rp-mark', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? ''), el('span', { title: text }, text), button ?? null);
  const checkState = !check || stale ? 'idle' : check.result === '통과' ? 'done' : check.result === '실패' ? 'failed' : 'idle';
  const rows = [line(checkState, check ? verificationLine(check, Date.now(), stale) : '테스트 아직 안 함', el('button', { class: 'nx-btn', data: { act: 'verify' } }, check ? '다시' : '실행'))];
  if (pr) {
    const ci = String(pr.ciState ?? '').toUpperCase();
    const state = ci === 'SUCCESS' ? 'done' : ['FAILURE', 'ERROR'].includes(ci) ? 'failed' : ci === 'PENDING' ? 'working' : 'idle';
    rows.push(line(state, `PR #${pr.number} · ` + ({ done: '검사 통과', failed: '검사 실패', working: '검사 중' }[state] ?? '검사 정보 없음'), el('button', { class: 'nx-btn', data: { act: 'pr' } }, '열기')));
  } else rows.push(line('idle', 'PR 없음', el('button', { class: 'nx-btn', data: { act: 'commit' } }, '커밋하고 PR')));
  const notes = window.hermitReviewHeader?.facts?.(item) ?? [];
  return box('merge', '병합까지', null, rows, notes.length ? el('div', { class: 'rp-facts' }, notes) : null);
}

export function handleRunAct(event, item, redraw) {
  const button = event.target.closest('[data-act]');
  if (!button || !item) return;
  const act = button.dataset.act;
  if (act === 'restart') { button.disabled = true; Promise.resolve(window.hermitSidePanel.restart(item)).catch(window.report).finally(redraw); }
  else if (act === 'verify') window.hermitReviewHeader.verify(item.task, button);
  else if (act === 'pr') window.hermitReviewHeader.goPullRequest(item.task);
  else if (act === 'commit') setReview('changes');
}

// 결과 탭 맨 위: 에이전트면 마지막 답·검증·실패 원인. 상태·모델·시각을 늘어놓던 카드를 대신한다.
export function renderAgentResult(pane, list) {
  const old = list.querySelector(':scope > .rp-result');
  const session = pane && document.getElementById('results-scope').value === 'session' && !document.getElementById('results-search').value.trim();
  const item = session && typeof paneItem === 'function' ? paneItem(pane) : null;
  if (!item || item.agent === 'shell') { old?.remove(); return false; }
  const run = pane.runId ? liveRuns.get(pane.runId) ?? null : null;
  const boxes = [failureBox(item), answerBox(run), mergeBox(item, { stale: item.task ? window.hermitReviewHeader?.verificationStale(item.task) : false })].filter(Boolean);
  if (!boxes.length) boxes.push(el('p', { class: 'rp-empty', data: { key: 'empty' } }, run?.prompt ? '아직 답이 없습니다. 턴이 끝나면 답과 검증이 여기에 보입니다.' : '터미널에 요청을 보내면 답과 검증이 여기에 보입니다.'));
  const host = old ?? el('div', { class: 'rp-result' });
  host.onclick = event => handleRunAct(event, item, () => renderAgentResult(pane, list));
  morphChildren(host, boxes);
  if (!old) list.prepend(host);
  return true;
}
if (typeof window !== 'undefined') window.hermitRunPanel = { renderAgentResult };
