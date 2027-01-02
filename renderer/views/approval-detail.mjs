// 승인 상세 창(재설계 6.2): 전체 명령·폴더·범위를 보고 답한다. 원문을 다 읽지 못했으면 여기서 허용하지 않고 터미널로 보낸다.
// 무엇을 보일지는 core/approval-request.mjs가 정하고, 보내기는 approval-buttons.mjs가 맡는다(세대 확인·중복 방지).
import { el, icon } from '../ui/morph.mjs';
import { approvalRequest } from '../core/approval-request.mjs';
import { spanText } from '../core/side-model.mjs';
import { commandNodes, dangerLines } from './danger-text.mjs';

const runOf = pane => (pane?.runId ? liveRuns.get(pane.runId) ?? null : null);

export function requestOf(item) {
  const run = runOf(item?.pane);
  return approvalRequest({ tools: run?.tools ?? [], screen: item?.pane?.detectedCommand ?? '', detail: run?.waitDetail ?? item?.detectedSummary ?? '' });
}

let dialog = null;
let shown = null;

function build() {
  dialog = el('dialog', { id: 'approval-detail', class: 'approval-detail', 'aria-labelledby': 'approval-detail-title' });
  dialog.addEventListener('close', () => { shown = null; });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
}

const stillWaiting = view => {
  const run = runOf(view.item.pane);
  return Boolean(view.item.pane?.running && run?.status === 'waiting' && (run.waitSeq ?? 0) === view.waitSeq);
};

function draw() {
  const view = shown;
  if (!view) return;
  const { item } = view, live = stillWaiting(view);
  if (live) view.request = requestOf(item);
  const { request } = view;
  const row = (name, value) => (value ? [el('dt', {}, name), el('dd', {}, value)] : []);
  const answer = (allow, class_) => {
    const button = el('button', { type: 'button', class: class_, data: { decision: allow ? 'allow' : 'deny' } }, allow ? '허용' : '거절');
    button.disabled = !live || view.sending;
    button.onclick = async () => {
      // 읽는 사이에 요청이 바뀌었으면 새 내용을 다시 보이고, 보내지 않는다.
      if (allow && requestOf(item).key !== view.request.key) { view.changed = true; draw(); return; }
      view.sending = true;
      draw();
      const ok = await view.send(allow ? 'allow' : 'deny');
      view.sending = false;
      if (ok && shown === view) dialog.close(); else if (shown === view) draw();
    };
    return button;
  };
  const go = el('button', { type: 'button', class: 'nx-btn', data: { act: 'go' } }, '터미널에서 확인');
  go.onclick = () => { dialog.close(); goToTerminal(item); };
  const close = el('button', { type: 'button', class: 'nx-icon', title: '닫기 (Esc)', 'aria-label': '닫기' }, icon('close'));
  close.onclick = () => dialog.close();
  const note = !live ? '이미 끝났거나 바뀐 요청입니다.' : view.changed ? '보는 사이에 요청이 바뀌었습니다. 다시 확인하세요.' : request.problem;
  const focused = dialog.contains(document.activeElement) ? document.activeElement.dataset.decision ?? document.activeElement.dataset.act : null;
  dialog.replaceChildren(...[
    el('header', { class: 'ad-head' }, el('h2', { id: 'approval-detail-title' }, '실행 허가 요청'), close),
    el('dl', { class: 'ad-facts' },
      ...row('요청', [window.hermitSidePanel?.title(item) ?? item.name, request.tool].filter(Boolean).join(' · ')),
      ...row('폴더', item.cwd),
      ...row('범위', [item.branch ? '브랜치 ' + item.branch : '', item.task?.worktree ? '이 작업의 worktree' : ''].filter(Boolean).join(' · ')),
      ...row('기다림', Number.isFinite(item.waitingSince) ? spanText(Date.now() - item.waitingSince) : '')),
    request.text ? el('pre', { class: 'ad-command', tabindex: '0', 'aria-label': request.complete ? '요청 전체' : '요청 일부' }, commandNodes(request.text, request.marks)) : null,
    request.danger ? el('p', { class: 'ad-danger' }, icon('alert'), dangerLines(request.dangers)) : null,
    note ? el('p', { class: 'ad-note', role: 'status' }, note) : null,
    el('footer', { class: 'ad-acts' }, go, el('span', { class: 'ad-gap' }), answer(false, 'nx-btn'),
      request.complete ? answer(true, 'nx-btn' + (request.danger ? '' : ' primary')) : null)
  ].filter(Boolean));
  // 허용을 기본 선택으로 두지 않는다.
  (dialog.querySelector(focused ? `[data-decision=${focused}], [data-act=${focused}]` : '[data-decision=deny]:not(:disabled)') ?? go).focus();
}

export function openApprovalDetail(item, { waitSeq, send }) {
  if (!dialog) build();
  shown = { item, waitSeq, send, request: requestOf(item), changed: false, sending: false };
  if (!dialog.open) dialog.showModal();
  draw();
}

if (typeof document !== 'undefined') document.addEventListener('hermit-agent-hook', () => { if (shown && !shown.sending) draw(); });
