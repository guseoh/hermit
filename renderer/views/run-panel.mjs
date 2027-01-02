// 새 오른쪽 패널의 실행·결과 본문(설계 H-4): 요청 · 한 일 · 답 · 바뀐 파일 · 병합까지.
// 값은 실행 기록(liveRuns)과 작업에 남은 검증·PR에서만 읽는다. 검사·리뷰·병합 여부는 독립적으로 표시한다.
import { el, icon, morphChildren } from '../ui/morph.mjs';
import { spanText, toolText } from '../core/side-model.mjs';
import * as resultModel from '../core/result-model.mjs';
import { verificationLine } from './review-header.mjs';
import { handleInstructionAct } from './instruction-box.mjs';
import { concernBox, handleConcernAct } from './concern-box.mjs';
import { commentLine, conflictPrompt, mergeBlocker, mergeMethodNames, pullStep } from '../core/pull-model.mjs';

const ago = at => (Number.isFinite(at) ? spanText(Date.now() - at, { ago: true }) : '');
export const box = (id, title, extra, ...body) => el('section', { class: 'rp-box', data: { key: id } }, el('h3', {}, title, extra ? el('small', {}, extra) : null), ...body);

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
export function mergeBox(item, run) {
  const task = item?.task;
  if (!task) return null;
  const check = task.verification;
  const pr = runtime(task).pullRequest;
  const line = (state, text, button) => el('div', { class: 'rp-line' }, el('span', { class: 'rp-mark', data: { state } }, window.hermitGlyphs?.stateIconSvg(state, { size: 12 }) ?? ''), el('span', { title: text }, text), button ?? null);
  const verdict = window.hermitReviewHeader?.checkOf(task) ?? { state: 'none', label: '검사 없음' };
  const checkState = { passed: 'done', failed: 'failed', running: 'working' }[verdict.state] ?? 'idle';
  const [agent, review, merge] = resultModel.reviewFacts(run, pr, runtime(task).mergedPull);
  const rows = [
    ...(run ? [line('idle', '에이전트 보고 · ' + agent)] : []),
    line(checkState, '실행한 검사 · ' + (check ? verificationLine(check, Date.now(), verdict).replace(/^검증 · /, '') : verdict.label), el('button', { class: 'nx-btn', data: { act: 'verify' } }, check ? '다시' : '실행'))];
  if (verdict.state === 'changed') rows.reverse();
  const concerns = concernBox(task, verdict);
  if (concerns) rows.push(concerns);
  if (pr || runtime(task).mergedPull) rows.push(line('idle', '리뷰 · ' + review), line('idle', '병합 조건 · ' + merge));
  if (pr) {
    const sent = (task.feedbackHistory ?? []).some(entry => entry.number === pr.number && entry.repository === pr.repository && entry.head === pr.head);
    const step = pullStep(pr, { sent });
    rows.push(line(step.state, step.text, el('span', { class: 'rp-acts' }, step.act === 'pr' ? null : el('button', { class: 'nx-icon', data: { act: 'pr' }, title: 'PR 열기', 'aria-label': 'PR 열기' }, icon('pull-request')), el('button', { class: 'nx-btn', data: { act: step.act } }, step.label))));
    const news = runtime(task).prFeedback?.items;
    const opinions = news ? news.reviews.length + news.reviewComments.length + news.comments.length : 0;
    if (opinions && step.act !== 'pr-fix') rows.push(line('waiting', `아직 보내지 않은 리뷰 의견 ${opinions}개`, el('button', { class: 'nx-btn', data: { act: 'pr-fix' } }, '붙여넣기')));
    const talk = pr.lookupFailed ? '' : commentLine(pr);
    if (talk) rows.push(line('idle', talk, pr.comments.unknown && step.act !== 'pr-check' ? el('button', { class: 'nx-btn', data: { act: 'pr-check' } }, '다시 확인') : null));
  } else if (runtime(task).mergedPull) rows.push(line('done', `PR #${runtime(task).mergedPull} 병합함`));
  // GitHub 저장소가 아니거나 gh가 없으면 PR 이야기를 꺼내지 않는다.
  // 아직 묻지 않은 것을 'PR 없음'이라고 하지 않는다.
  else if (runtime(task).github !== false && !runtime(task).pullChecked) rows.push(line('idle', 'PR 아직 확인 안 함', el('button', { class: 'nx-btn', data: { act: 'pr-check' } }, '확인')));
  else rows.push(runtime(task).github === false ? line('idle', '변경을 살펴보고 커밋', el('button', { class: 'nx-btn', data: { act: 'commit' } }, '변경 보기')) : line('idle', 'PR 없음', el('button', { class: 'nx-btn', data: { act: 'commit' } }, '커밋하고 PR')));
  const notes = window.hermitReviewHeader?.facts?.(item) ?? [];
  return box('merge', pr || runtime(task).mergedPull ? '병합까지' : '검사와 변경', null, rows, notes.length ? el('div', { class: 'rp-facts' }, notes) : null);
}

export function handleRunAct(event, item, redraw) {
  const button = event.target.closest('[data-act]');
  if (!button || !item) return;
  const act = button.dataset.act;
  if (handleInstructionAct(act, item, redraw) || handleConcernAct(button, item.task, redraw)) return;
  if (act === 'restart') { button.disabled = true; Promise.resolve(window.hermitSidePanel.restart(item)).catch(window.report).finally(redraw); }
  else if (act === 'verify') window.hermitReviewHeader.verify(item.task, button);
  else if (act === 'pr') window.hermitReviewHeader.goPullRequest(item.task);
  else if (act === 'commit') setReview('changes');
  else if (act === 'pr-fix') { button.disabled = true; fixPullRequest(item.task).catch(window.report).finally(redraw); }
  else if (act === 'pr-conflict') window.ptyBridge.pasteToActiveTerminal(conflictPrompt(runtime(item.task).pullRequest), { pane: item.pane, label: '충돌 풀기' }).catch(window.report);
  else if (act === 'pr-check') { button.disabled = true; window.refreshPullRequest(item.task).catch(window.report).finally(() => { button.disabled = false; redraw(); }); }
  else if (act === 'pr-merge') mergePull(item.task, button, redraw).catch(window.report);
}

// 병합은 되돌리기 어려운 바깥 일이라 방식을 고른 뒤 늘 한 번 더 묻는다.
async function mergePull(task, button, redraw) {
  const reviewed = runtime(task).pullRequest?.head;
  button.disabled = true;
  let methods, pr;
  try {
    pr = await window.refreshPullRequest(task);
    const blocker = pr ? mergeBlocker(pr, reviewed) : '이 브랜치에 열린 PR이 없습니다.';
    if (blocker) { redraw(); window.toast?.('병합하지 않았습니다. ' + blocker, { kind: 'warn', timeout: 8000 }); return; }
    methods = await window.workbench.githubMergeMethods(task.cwd);
  } finally { button.disabled = false; }
  const run = async method => {
    if (!await window.confirmAction({ title: '이 PR을 병합할까요?', target: `${pr.repository} #${pr.number}\n${pr.title}`, result: `${pr.base || '기준 브랜치'}에 ${mergeMethodNames[method]}합니다.`, note: '되돌리려면 되돌리는 PR을 새로 만들어야 합니다. 브랜치와 worktree는 지우지 않습니다.', confirmLabel: '병합' })) return;
    await window.workbench.githubPrMerge(task.cwd, { number: pr.number, method, head: pr.head });
    Object.assign(runtime(task), { mergedPull: pr.number, pullRequest: null, prFeedback: null, prSig: '' });
    window.toast?.(`PR #${pr.number} 병합을 마쳤습니다.`, { kind: 'info', timeout: 6000 });
    window.scheduleTerminalList?.();
    redraw();
  };
  if (methods.length === 1) return run(methods[0]);
  const rect = button.getBoundingClientRect();
  showContextMenu(methods.map(method => [mergeMethodNames[method], () => run(method).catch(window.report)]), rect.right - 200, rect.bottom + 2, '병합 방식');
}

// 읽음 표시는 이 창의 요청에만 붙는다. 검사·승인·완료 상태는 건드리지 않는다.
const returnViews = new WeakMap();
function returnSnapshot(item, run) {
  const task = item.task, verification = task?.verification;
  const check = task ? window.hermitReviewHeader?.checkOf(task, { ask: false }) : null;
  const evidence = resultModel.returnCheck(run, check, verification, run?.cwd || item.cwd || task?.cwd);
  const facts = resultModel.returnFacts(run, evidence, item);
  const rows = [
    JSON.stringify([facts[0], run?.files]),
    JSON.stringify([facts[1], verification?.runId, verification?.at]),
    JSON.stringify([facts[2], run?.waitSeq ?? item.waitSeq])
  ];
  return { facts, evidence, rows, reply: run?.reply?.at ?? run?.reply?.text ?? null };
}
function returnBox(item, run, view) {
  const { facts, evidence, rows, reply } = returnSnapshot(item, run);
  const updated = rows.map((value, i) => Boolean(view.read && view.rows[i] !== value));
  const report = (index, label, action) => el('button', { class: 'rp-return-row', data: { act: action, changed: updated[index] },
    'aria-expanded': action === 'summary-log' ? String(Boolean(view.log)) : null },
    el('strong', {}, label), el('span', {}, (updated[index] ? '바뀜 · ' : '') + facts[index]));
  const changes = ['파일', '검사', '판단'].filter((_, i) => updated[i]);
  if (view.read && reply !== null && reply !== view.reply) changes.push('새 답변');
  if (view.read && !changes.length && !view.explicit) view.open = view.log = false;
  const label = view.read ? [new Date(view.read).toLocaleTimeString('ko-KR'), changes.length ? '확인 뒤 달라짐 · ' + changes.join(', ') : '확인함'].join(' · ') : '현재 작업 요약';
  return el('section', { class: 'rp-return', data: { key: 'return' } },
    el('button', { class: 'rp-return-toggle', 'aria-expanded': String(view.open), data: { act: 'summary' } }, icon(view.open ? 'chevron-down' : 'chevron'), label),
    view.open ? [
      report(0, '변경', 'commit'), report(1, '검사', 'summary-log'), report(2, '판단', 'summary-wait'),
      view.log ? el('pre', { class: 'rp-return-log' }, [view.read ? '확인 기준 · ' + new Date(view.read).toLocaleString('ko-KR') : '', evidence.log].filter(Boolean).join('\n')) : null,
      view.reason ? el('small', { role: 'status' }, view.reason) : null,
      el('button', { class: 'nx-btn quiet', data: { act: 'summary-read' } }, '여기까지 읽음')
    ] : null);
}

// 결과 탭 맨 위: 에이전트면 마지막 답·검증·실패 원인. 상태·모델·시각을 늘어놓던 카드를 대신한다.
export function renderAgentResult(pane, list) {
  const old = list.querySelector(':scope > .rp-result');
  const session = pane && document.getElementById('results-scope').value === 'session' && !document.getElementById('results-search').value.trim();
  const item = session && typeof paneItem === 'function' ? paneItem(pane) : null;
  if (!item || item.agent === 'shell') { old?.remove(); return false; }
  const run = pane.runId ? liveRuns.get(pane.runId) ?? null : null;
  const boxes = [failureBox(item), answerBox(run), mergeBox(item, run)].filter(Boolean);
  if (!boxes.length) boxes.push(el('p', { class: 'rp-empty', data: { key: 'empty' } }, resultModel.emptyResultText({ agent: true, prompted: Boolean(run?.prompt), working: ['working', 'waiting', 'starting'].includes(item.state) }), el('button', { class: 'nx-btn', data: { act: 'records' } }, '기록 열기')));
  const host = old ?? el('div', { class: 'rp-result' });
  const key = pane.runId ?? item.task?.id;
  if (!returnViews.has(pane) || returnViews.get(pane).key !== key) returnViews.set(pane, { key, open: false });
  const view = returnViews.get(pane);
  boxes.unshift(returnBox(item, run, view));
  host.onclick = event => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (!action) return;
    if ((window.hermitReviewPin?.getPane?.() ?? currentPane()) !== pane || window.hermitReviewPin?.hasClosedPin?.() ||
        (pane.runId ?? item.task?.id) !== key) { renderResults(); return; }
    const redraw = () => renderAgentResult(pane, list);
    if (action === 'records') return window.hermitRecords.open();
    view.reason = '';
    if (action === 'summary') view.explicit = view.open = !view.open;
    else if (action === 'commit' && event.target.closest('.rp-return')) {
      view.focus = 'commit';
      setReview('changes');
      return;
    }
    else if (action === 'summary-log') { view.log = !view.log; view.focus = action; }
    else if (action === 'summary-wait') {
      const current = paneItem(pane);
      view.focus = action;
      if (current?.state !== 'waiting') {
        view.reason = (view.read ? new Date(view.read).toLocaleString('ko-KR') + ' 기준 · ' : '') + '지금 답할 요청이 없습니다.';
        redraw();
      } else if (!window.hermitApprovals?.detailFor(current)) setReview('execution');
      else {
        const dialog = document.querySelector('dialog[open]');
        dialog?.addEventListener('close', () => { if (view.focus === action && host.isConnected) redraw(); }, { once: true });
      }
      return;
    }
    else if (action === 'summary-read') {
      const snapshot = returnSnapshot(item, run);
      view.rows = snapshot.rows;
      view.reply = snapshot.reply;
      view.read = Date.now();
      view.explicit = view.open = view.log = false;
      view.focus = 'summary';
    } else { handleRunAct(event, item, redraw); return; }
    redraw();
  };
  morphChildren(host, boxes);
  if (!old) list.prepend(host);
  if (view.focus && document.getElementById('results-panel')?.dataset.review === 'results' && !document.querySelector('dialog[open]')) {
    const origin = view.focus;
    requestAnimationFrame(() => {
      if (!host.isConnected || view.focus !== origin || document.getElementById('results-panel')?.dataset.review !== 'results') return;
      view.focus = '';
      (host.querySelector('.rp-return [data-act="' + origin + '"]') ?? host.querySelector('.rp-return-toggle'))?.focus();
    });
  }
  return true;
}
if (typeof window !== 'undefined') window.hermitResultModel = resultModel;
if (typeof window !== 'undefined') {
  window.hermitRunPanel = { renderAgentResult };
  window.scheduleResults?.(); // 이 파일보다 먼저 온 그리기 요청을 여기서 처리한다
}
