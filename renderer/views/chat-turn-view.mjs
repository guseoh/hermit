// 채팅 턴 하나를 그린다: 내 요청, 도구 작업 묶음, 답(Markdown), 아래 동작 단추. chat-tab.mjs의 openAgentChatTab에서 떼어 냈다.
// view: 탭의 상태를 읽는 창구. 값이 도중에 바뀌므로(예: 리드 상태) 복사하지 않고 부를 때마다 읽는다.
import { answerFileTarget, computeBlockPatch } from '../core/chat-markdown.mjs';
import { blockElement, parseBlocks } from '../core/markdown.mjs';
import { createWebActivator } from '../core/terminal-config.mjs';
import { classifyToolStep, formatWorkBlockSummary, tailLines, deliveryStatusLabel, resolveToolHierarchy } from '../core/chat-workblock.mjs';
import { formatShortTokens } from '../core/composer-rules.mjs';
import { renderSystemTurn } from './plan-card.mjs';
import { durationText } from '../core/time-format.mjs';
import { NO_ANSWER } from '../core/talk-model.mjs';
import { liveTime, stillTime } from '../ui/live-time.mjs';

function editPreview(input) {
  if (typeof input !== 'string' || input.length > 64000) return null;
  try {
    const edit = JSON.parse(input);
    const file = edit.file_path ?? edit.path ?? edit.TargetFile;
    const before = edit.old_string ?? edit.Target;
    const after = edit.new_string ?? edit.Replacement;
    if (!file || ![file,before,after].every(s => typeof s === 'string') || before === after) return null;
    const lines = (s, prefix) => s ? s.split(/\r?\n/).map(line => prefix + line) : [];
    const removed = lines(before, '- ');
    const added = lines(after, '+ ');
    return {file, code:[...removed, ...added].join('\n'), added:added.length, removed:removed.length};
  } catch { return null; }
}

function paintCode(code, block) {
  if (!/^(diff|patch)$/i.test(block.lang) || block.text.length > 80000) {
    code.textContent = block.text;
    return;
  }
  const lines = block.text.split('\n');
  const fragment = document.createDocumentFragment();
  lines.forEach((line,index) => {
    const row = document.createElement('span');
    const sign = line.match(/^(?:[+−-]?\d+  )?([+-])(?!\1\1 )/)?.[1];
    if (sign) row.className = sign === '+' ? 'line-add' : 'line-del';
    const ln = document.createElement('em');
    ln.className = 'code-ln';
    ln.textContent = String(index + 1);
    row.append(ln, document.createTextNode(line + (index < lines.length - 1 ? '\n' : '')));
    fragment.append(row);
  });
  code.replaceChildren(fragment);
}

const CHAT_CLASS = { heading: 'chat-md-heading', list: 'chat-md-list', quote: 'chat-md-quote', paragraph: 'chat-md-para' };
const codeLang = block => block.lang || 'text';

export function createMarkdownBlockNode(block) {
  if (block.type === 'code') {
    const wrap = document.createElement('div');
    wrap.className = 'chat-code-block';
    wrap.dataset.lang = codeLang(block);
    const head = document.createElement('div');
    head.className = 'chat-code-head';
    const lang = document.createElement('span');
    lang.textContent = codeLang(block);
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'chat-code-copy';
    copyBtn.textContent = '복사';
    wrap._codeText = block.text;
    copyBtn.onclick = async () => {
      try {
        await api.copy(wrap._codeText ?? '');
        copyBtn.textContent = '복사됨 ✓';
        setTimeout(() => { copyBtn.textContent = '복사'; }, 1200);
      } catch (error) { report(error); }
    };
    head.append(lang, copyBtn);
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    paintCode(code, block);
    pre.append(code);
    wrap.append(head, pre);
    wrap._codeEl = code;
    return wrap;
  }
  // 제목은 화면의 제목과 겹치지 않게 한 단계 내린다. 그림은 자리 글자만 남기고 불러오지 않는다.
  const node = blockElement(block.type === 'heading' ? { ...block, level: Math.min(4, block.level + 1) } : block, { local: true });
  if (CHAT_CLASS[block.type]) node.classList.add(CHAT_CLASS[block.type]);
  return node;
}

// 답 안의 링크: 파일은 파일 보기로, 웹 주소는 터미널 링크와 같은 확인을 거쳐 기본 브라우저로 연다.
const openWeb = createWebActivator({
  modifier: () => false, toast: (...args) => toast(...args), report: error => report(error), open: url => api.openLink(url.href),
  copy: text => api.copy(text), confirm: options => window.confirmAction?.(options), preview: () => null
});
export function bindAnswerLinks(timeline, { root, area }) {
  timeline.addEventListener('click', event => {
    const link = event.target instanceof Element ? event.target.closest('a.md-link') : null;
    if (!(link instanceof HTMLAnchorElement)) return;
    event.preventDefault();
    if (!link.classList.contains('md-local-link')) { openWeb(null, event, link.href, link.textContent.trim()); return; }
    const target = answerFileTarget(root(), link.dataset.path);
    if (!target) { toast('작업 폴더 밖의 링크는 열지 않습니다 · ' + link.dataset.path, { kind: 'info', timeout: 3000 }); return; }
    openFileTab(root(), target.path, { ...(target.line ? { line: target.line } : {}), area: area() }).catch(report);
  });
}

// U3-D: 앞선 확정 블록 DOM은 그대로 재사용하고 마지막·변경된 블록만 갱신한다.
export function renderMarkdownInto(container, text, cache) {
  const blocks = parseBlocks(text);
  const state = cache || { keys: [], nodes: [], placeholder: false };
  if (state.placeholder) {
    container.replaceChildren();
    state.keys = [];
    state.nodes = [];
    state.placeholder = false;
  }
  const { keepPrefix, nextKeys } = computeBlockPatch(state.keys, blocks);
  // 잉여 뒤쪽 노드 제거
  while (state.nodes.length > blocks.length) {
    const removed = state.nodes.pop();
    removed?.remove();
  }
  for (let i = keepPrefix; i < blocks.length; i++) {
    const block = blocks[i];
    const existing = state.nodes[i];
    // 같은 언어의 코드 블록이 커지는 중이면 <code> 텍스트만 제자리 갱신한다.
    if (existing && block.type === 'code' && existing.classList?.contains('chat-code-block') && existing.dataset.lang === codeLang(block) && existing._codeEl) {
      paintCode(existing._codeEl,block);
      existing._codeText = block.text;
      continue;
    }
    const nextNode = createMarkdownBlockNode(block);
    if (existing) {
      existing.replaceWith(nextNode);
      state.nodes[i] = nextNode;
    } else {
      container.append(nextNode);
      state.nodes.push(nextNode);
    }
  }
  state.keys = nextKeys;
  return state;
}

function syncTurnTools(view, turn, restored = false) {
  if (!turn.tools.length) {
    if (turn.toolsDetails) {
      turn.toolsDetails.remove();
      turn.toolsDetails = null;
      turn.toolsSummary = null;
      turn.toolsList = null;
      turn.toolNodes = null;
    }
    return;
  }
  const isRunning = turn.status === 'streaming';
  const hasError = turn.tools.some(t => t.isError);
  // U3-D + U4-C: 같은 <details> 요소를 재사용해 펼침 상태를 유지한다.
  if (!turn.toolsDetails) {
    const det = document.createElement('details');
    det.className = 'chat-tools-details chat-work-block';
    det.dataset.turnId = turn.id;
    const mode = turn.toolsHost.closest('.hermit-tui')?.dataset.tools;
    det.open = hasError || (mode ? mode !== 'summary' : isRunning);
    const sum = document.createElement('summary');
    sum.className = 'chat-work-summary';
    const iconSlot = document.createElement('span');
    iconSlot.className = 'chat-work-state-ico';
    const textSlot = document.createElement('span');
    textSlot.className = 'chat-work-summary-text';
    const toggleHint = document.createElement('span');
    toggleHint.className = 'chat-work-toggle-hint';
    sum.append(iconSlot, textSlot, toggleHint);
    const listEl = document.createElement('div');
    listEl.className = 'chat-work-steps';
    det.append(sum, listEl);
    det.addEventListener('toggle', () => {
      toggleHint.textContent = det.open ? '접기' : '펼치기';
      turn._userToggledWork = true;
      if (det.open && turn.toolsDetails === det && !turn.toolNodes.size) syncTurnTools(view, turn);
    });
    turn.toolsHost.replaceChildren(det);
    turn.toolsDetails = det;
    turn.toolsSummary = sum;
    turn.toolsIconSlot = iconSlot;
    turn.toolsTextSlot = textSlot;
    turn.toolsToggleHint = toggleHint;
    turn.toolsList = listEl;
    turn.toolNodes = new Map();
  }

  // 턴이 끝나면(오류가 없고 사용자가 직접 연 적 없으면) 요약 1줄로 자동 접는다.
  if (!isRunning && !turn._autoCollapsed && !hasError && !turn._userToggledWork && !turn.toolsHost.closest('.hermit-tui')) {
    turn.toolsDetails.open = false;
    turn._autoCollapsed = true;
  }
  if (hasError && !turn._autoExpandedError) {
    turn.toolsDetails.open = true;
    turn._autoExpandedError = true;
  }

  // 중단·오류로 끝난 턴의 작업은 끝까지 됐는지 모른다. 초록 체크를 붙이지 않는다.
  const workState = isRunning ? 'working' : hasError ? 'failed' : ['aborted', 'error'].includes(turn.status) ? 'idle' : 'done';
  if (turn._lastWorkState !== workState) {
    turn._lastWorkState = workState;
    turn.toolsDetails.dataset.state = workState;
    if (window.hermitGlyphs?.stateIconSvg) {
      turn.toolsIconSlot.replaceChildren(window.hermitGlyphs.stateIconSvg(workState, { size: 14 }));
    }
  }
  if (isRunning) liveTime(turn.toolsTextSlot, turn.startedAt, { before: formatWorkBlockSummary(turn.tools, { running: true }) + (turn.startedAt ? ' · ' : '') });
  else stillTime(turn.toolsTextSlot, formatWorkBlockSummary(turn.tools, { durationMs: turn.durationMs ?? 0 }));
  turn.toolsToggleHint.textContent = turn.toolsDetails.open ? '접기' : '펼치기';
  // 과거 기록을 훑을 때 닫힌 도구의 출력·미리보기·버튼은 열어 볼 때 만든다.
  if (restored && !turn.toolsDetails.open && workState === 'done') return;

  const seen = new Set();
  const hierarchy = resolveToolHierarchy(turn.tools);
  for (let i = 0; i < turn.tools.length; i++) {
    const t = turn.tools[i];
    const meta = hierarchy[i];
    const key = meta.key;
    seen.add(key);
    const step = classifyToolStep(t);
    let entry = turn.toolNodes.get(key);
    if (!entry) {
      const item = document.createElement('div');
      item.className = 'chat-work-step chat-tool-item';
      item.dataset.kind = step.kind;

      const row = document.createElement('div');
      row.className = 'chat-work-step-row';

      const icoHost = document.createElement('span');
      icoHost.className = 'chat-work-step-ico';
      if (window.hermitGlyphs?.toolIcon) icoHost.append(window.hermitGlyphs.toolIcon(step.icon, { size: 13 }));

      const verb = document.createElement('span');
      verb.className = 'chat-work-step-verb';
      const target = document.createElement('span');
      target.className = 'chat-work-step-target';
      const meta = document.createElement('span');
      meta.className = 'chat-work-step-meta';

      row.append(icoHost, verb, target, meta);
      item.append(row);

      const resultDet = document.createElement('details');
      resultDet.className = 'chat-step-result';
      resultDet.hidden = true;
      const resultSum = document.createElement('summary');
      resultSum.className = 'chat-step-result-sum';
      resultSum.textContent = '결과 보기';
      const preOut = document.createElement('pre');
      preOut.className = 'chat-tool-out';
      const resFoot = document.createElement('div');
      resFoot.className = 'chat-step-result-actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'chat-foot-btn';
      copyBtn.textContent = '복사';
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'chat-foot-btn';
      pinBtn.textContent = '결과 패널에 고정';
      resFoot.append(copyBtn, pinBtn);
      resultDet.append(resultSum, preOut, resFoot);
      item.append(resultDet);

      entry = { item, row, verb, target, meta, resultDet, resultSum, preOut, copyBtn, pinBtn, diffBtn: null, autoOpenedErr: false };
      turn.toolNodes.set(key, entry);
      turn.toolsList.append(item);
    }

    if (meta.depth > 0) {
      entry.item.dataset.depth = String(Math.min(meta.depth, 3));
      entry.item.style.setProperty('--tool-depth', String(Math.min(meta.depth, 3)));
    } else {
      delete entry.item.dataset.depth;
      entry.item.style.removeProperty('--tool-depth');
    }
    if (t.isError) entry.item.dataset.error = 'true';
    else delete entry.item.dataset.error;

    entry.verb.textContent = step.verb;
    entry.target.textContent = step.target;
    entry.target.title = t.input || step.target;

    entry.meta.replaceChildren();
    if (step.kind === 'edit') {
      if (step.diffStats) {
        const addSpan = document.createElement('span');
        addSpan.className = 'chat-diff-add';
        addSpan.textContent = '+' + step.diffStats.add;
        const delSpan = document.createElement('span');
        delSpan.className = 'chat-diff-del';
        delSpan.textContent = '−' + step.diffStats.del;
        entry.meta.append(addSpan, delSpan);
      }
      const diffBtn = document.createElement('button');
      diffBtn.type = 'button';
      diffBtn.className = 'chat-step-link';
      diffBtn.textContent = '변경 보기';
      diffBtn.onclick = () => {
        if (typeof openReview === 'function') openReview('changes');
        if (typeof refreshGit === 'function') refreshGit(true);
      };
      entry.meta.append(diffBtn);
    }
    if (t.done || t.startedAt) {
      const stState = t.done ? (t.isError ? 'failed' : 'done') : isRunning ? 'working' : 'idle'; // 요청이 끝났는데 결과가 오지 않은 도구는 도는 것이 아니다
      if (window.hermitGlyphs?.stateIconSvg) {
        entry.meta.append(window.hermitGlyphs.stateIconSvg(stState, { size: 12 }));
      }
      if (t.endedAt && t.startedAt) {
        const ms = Math.max(0, t.endedAt - t.startedAt);
        const dur = document.createElement('span');
        dur.className = 'chat-step-dur';
        dur.textContent = durationText(ms, { precise: true });
        entry.meta.append(dur);
      } else if (isRunning && t.startedAt) {
        const dur = document.createElement('span');
        dur.className = 'chat-step-dur';
        entry.meta.append(liveTime(dur, t.startedAt));
      }
    }

    if (step.kind === 'edit' && t.done && !t.isError && !entry.preview) {
      const change = editPreview(t.input);
      if (change) {
        const preview = createMarkdownBlockNode({type:'code',lang:'diff',text:change.code});
        const head = preview.querySelector('.chat-code-head');
        const labelEl = head?.querySelector('span');
        if (labelEl) {
          labelEl.textContent = change.file;
          labelEl.title = change.file;
        }
        if (head) {
          const fileIcon = window.hermitGlyphs?.toolIcon?.('files', { size: 14 });
          if (fileIcon) head.prepend(fileIcon);
          if (change.added || change.removed) {
            const stat = document.createElement('span');
            stat.className = 'chat-code-stat';
            if (change.added) {
              const a = document.createElement('b');
              a.textContent = '+' + change.added;
              stat.append(a);
            }
            if (change.removed) {
              const r = document.createElement('i');
              r.textContent = '−' + change.removed;
              stat.append(r);
            }
            head.querySelector('.chat-code-copy')?.before(stat);
          }
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'chat-code-open';
          openBtn.title = '변경 패널에서 보기';
          openBtn.setAttribute('aria-label', '변경 패널에서 보기');
          openBtn.textContent = '↗';
          openBtn.onclick = () => {
            if (typeof openReview === 'function') openReview('changes');
            if (typeof refreshGit === 'function') refreshGit(true);
          };
          head.querySelector('.chat-code-copy')?.before(openBtn);
        }
        turn.toolsHost.append(preview);
        entry.preview = preview;
      }
    }
    if (t.output) {
      entry.resultDet.hidden = false;
      const displayOut = t.isError ? tailLines(t.output, 8) : t.output.slice(0, 2000);
      if (entry.preOut.textContent !== displayOut) entry.preOut.textContent = displayOut;
      entry.resultSum.textContent = t.isError ? '오류 출력 (끝 8줄)' : '결과 보기';
      entry.copyBtn.onclick = async () => {
        await api.copy(t.output).catch(report);
        toast('출력을 복사했습니다.', { kind: 'info', timeout: 1600 });
      };
      entry.pinBtn.onclick = () => view.pinToolOutputToResults(step, t);
      if (t.isError && !entry.autoOpenedErr) {
        entry.resultDet.open = true;
        entry.autoOpenedErr = true;
      }
    } else {
      entry.resultDet.hidden = true;
    }
  }
  for (const [key, entry] of turn.toolNodes.entries()) {
    if (!seen.has(key)) {
      entry.preview?.remove();
      entry.item.remove();
      turn.toolNodes.delete(key);
    }
  }
}

const dayLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', year: 'numeric' });
const timeLabel = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit' });

// 이전 답은 원문과 위치를 먼저 남긴다. 읽을 곳에 가까워지면 같은 자리에 도구와 서식을 채운다.
function deferAnswer(view, turn, wrap) {
  if (!view.historyObserver) {
    view.historyRows = new Map();
    view.historyObserver = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        const item = view.historyRows.get(target);
        if (isIntersecting && item?.el === target) drawTurn(view, item);
      }
    }, { root: view.timeline, rootMargin: '1600px 0px' });
  }
  const user = document.createElement('div');
  user.className = 'chat-user-text';
  user.textContent = turn.userText;
  const body = document.createElement('div');
  body.className = 'chat-md-host';
  body.textContent = turn.assistantText;
  wrap.dataset.pending = 'true';
  wrap.append(user, body);
  view.historyRows.set(wrap, turn);
  view.historyObserver.observe(wrap);
}

/**
 * 턴 여럿을 그린다. 끝을 보고 있었는지는 한 번만 읽고 스크롤도 한 번만 맞춘다.
 * 줄마다 읽으면 그때마다 대화 전체를 다시 배치해, 500턴을 여는 데 몇 분이 걸린다.
 */
export function renderTurns(view, list, { forceScroll = false, fromStream = false } = {}) {
  if (!list.length) return;
  const hasSelection = (() => {
    const sel = window.getSelection?.();
    return Boolean(sel && !sel.isCollapsed && view.timeline.contains(sel.anchorNode));
  })();
  const stickToBottom = forceScroll || (!hasSelection && view.reading.following());
  const history = list === view.turns && list.length > 40 && typeof IntersectionObserver === 'function';
  for (const [i, turn] of list.entries()) {
    const defer = history && i < list.length - 12 && turn.status === 'done' && !turn.talk && !view.leadState;
    drawTurn(view, turn, defer);
  }
  if (stickToBottom) {
    view.timeline.scrollTop = view.timeline.scrollHeight;
    view.reading.sync();
  } else if (fromStream || list.some(turn => turn.role !== 'system' && turn.status === 'streaming')) {
    view.reading.news();
  }
}

function drawTurn(view, turn, defer = false) {
  if (turn.role === 'system') {
    view.emptyState.hidden = true;
    const row = renderSystemTurn(turn, { onShow: () => view.showReceiptNode(turn), onContract: () => view.showReceiptReport(turn) });
    if (turn.el) turn.el.replaceWith(row);
    else view.timeline.insertBefore(row, view.tail);
    turn.el = row;
    return;
  }
  const pending = view.historyRows?.delete(turn.el);
  if (pending) {
    view.historyObserver.unobserve(turn.el);
    delete turn.el.dataset.pending;
    turn.el.replaceChildren();
  }
  if (!turn.el || pending) {
    view.emptyState.hidden = true;
    view.draft.hidden = true;
    // 대화 연결이 읽어 준 지난 글은 언제 것인지 모른다(0). 지금 시각을 지어내지 않는다.
    const undated = turn.startedAt === 0;
    const date = new Date(turn.startedAt || turn.at || Date.now());
    const day = dayLabel.format(date);
    if (!pending && !undated && view.timeline.dataset.day !== day) {
      const separator = document.createElement('div');
      separator.className = 'chat-day';
      separator.textContent = day;
      view.timeline.insertBefore(separator, view.tail);
      view.timeline.dataset.day = day;
    }
    const wrap = turn.el ?? document.createElement('article');
    wrap.className = 'chat-turn';
    wrap.dataset.turnId = turn.id;
    if (defer && !pending) {
      view.timeline.insertBefore(wrap, view.tail);
      turn.el = wrap;
      deferAnswer(view, turn, wrap);
      return;
    }

    // U4-C: 아바타·말풍선 없는 폭 전체 사용자 입력 띠(#2a2a2a, radius 8, 왼쪽 ›, 오른쪽 시각 · 전달 상태)
    const userBand = document.createElement('div');
    userBand.className = 'chat-user-band';
    const userContent = document.createElement('div');
    userContent.className = 'chat-user-content';
    const userBody = document.createElement('div');
    userBody.className = 'chat-user-text';
    userBody.textContent = turn.userText;
    userContent.append(userBody);
    if (turn.attachments.length) {
      const attRow = document.createElement('div');
      attRow.className = 'chat-turn-atts';
      for (const att of turn.attachments) {
        const pill = document.createElement('span');
        pill.className = 'composer-chip';
        pill.textContent = (att.kind === 'image' ? '🖼 ' : '📎 ') + att.name;
        attRow.append(pill);
      }
      userContent.append(attRow);
    }
    const userMeta = document.createElement('span');
    userMeta.className = 'chat-user-meta';
    userBand.append(userContent, userMeta);
    userBand.hidden = !turn.userText && !turn.attachments.length; // 에이전트가 스스로 연 턴

    const asstMsg = document.createElement('div');
    asstMsg.className = 'chat-assistant-body';
    const author = document.createElement('strong');
    author.className = 'chat-author';
    const logo = window.hermitGlyphs?.agentTile(view.provider,{size:21,tile:false});
    if (logo) author.append(logo);
    const stamp = document.createElement('time');
    stamp.textContent = timeLabel.format(date);
    author.append(view.providerLabel, ...(undated ? [] : [stamp]));
    const toolsHost = document.createElement('div');
    toolsHost.className = 'chat-tools-host';
    const mdHost = document.createElement('div');
    mdHost.className = 'chat-md-host';
    const foot = document.createElement('div');
    foot.className = 'chat-turn-foot';
    const planHost = document.createElement('div');
    planHost.className = 'chat-plan-host';
    asstMsg.append(author, toolsHost, mdHost, planHost, foot);

    wrap.append(userBand, asstMsg);
    if (!pending) view.timeline.insertBefore(wrap, view.tail);
    turn.el = wrap;
    turn.userMeta = userMeta;
    turn.toolsHost = toolsHost;
    turn.mdHost = mdHost;
    turn.foot = foot;
    turn.planHost = planHost;
    turn.mdCache = { keys: [], nodes: [], placeholder: false };
  }

  turn.el.dataset.status = turn.status;
  if (turn.userMeta) {
    const at = turn.startedAt ?? turn.at ?? Date.now();
    const timeStr = timeLabel.format(new Date(at));
    const deliv = turn.delivery || deliveryStatusLabel(turn);
    const metaText = at ? `${timeStr} · ${deliv}` : '';
    if (turn.userMeta.textContent !== metaText) turn.userMeta.textContent = metaText;
  }

  const talk = turn.talk ? view.drawTalk(turn) : null; // 대화 연결로 도는 턴은 talk-view.mjs가 그린다
  if (!talk) drawAnswer(view, turn, pending);

  if (view.leadState) view.syncPlanCard(turn);
  drawFoot(view, turn, talk);
}

function drawAnswer(view, turn, restored) {
  // 도구 호출 작업 블록 (펼침 상태 보존)
  syncTurnTools(view, turn, restored);

  if (turn.assistantText) {
    turn.mdCache = renderMarkdownInto(turn.mdHost, turn.assistantText, turn.mdCache);
  } else {
    let placeholderText = '';
    if (turn.status === 'error') placeholderText = turn.errorMessage || '오류가 발생했습니다.';
    else if (turn.status === 'aborted') placeholderText = '(사용자가 응답 생성을 중단했습니다.)';
    else if (turn.status === 'idle' && !turn.tools?.length) placeholderText = NO_ANSWER;
    if (placeholderText) {
      turn.mdHost.textContent = placeholderText;
      turn.mdCache = { keys: [], nodes: [], placeholder: true };
    } else if (turn.mdCache.placeholder) {
      turn.mdHost.replaceChildren();
      turn.mdCache = { keys: [], nodes: [], placeholder: false };
    }
  }

}

// U4-C 턴 바닥 줄(고정폭 11px): 입력 18.2k · 출력 1.1k · 이 턴 전으로 · 답 복사
function drawFoot(view, turn, talk) {
  const answered = talk ? talk.answered : Boolean(turn.assistantText);
  const inTok = turn.usage?.input ?? turn.usage?.input_tokens ?? null;
  const outTok = turn.usage?.output ?? turn.usage?.output_tokens ?? null;
  const took = turn.status === 'streaming' ? 0 : turn.durationMs ?? 0;
  const footSig = `${took}|${talk ? talk.progress : (turn.tools.findLast(tool => !tool.done)?.id || '') + '|' + turn.tools.length}|${turn.status}|${inTok ?? ''}|${outTok ?? ''}|${answered}|${Boolean(turn.checkpoint?.ref)}|${turn === view.turns.at(-1)}`;
  if (turn.footSig !== footSig) {
    turn.footSig = footSig;
    turn.foot.replaceChildren();
    const items = [];
    if (Number.isFinite(inTok) && inTok > 0) {
      const s = document.createElement('span');
      s.className = 'chat-foot-meta';
      s.textContent = `입력 ${formatShortTokens(inTok)}`;
      items.push(s);
    }
    if (Number.isFinite(outTok) && outTok > 0) {
      const s = document.createElement('span');
      s.className = 'chat-foot-meta';
      s.textContent = `출력 ${formatShortTokens(outTok)}`;
      items.push(s);
    }
    if (turn.status === 'streaming') {
      const s = document.createElement('span');
      s.className = 'chat-foot-meta';
      const current = talk ? null : turn.tools.findLast(tool => !tool.done);
      const step = current && classifyToolStep(current);
      s.classList.add('chat-progress-label');
      if (talk?.waiting) s.dataset.wait = 'true';
      s.textContent = talk?.progress || (step ? [step.target,step.verb,'진행 중'].filter(Boolean).join(' ') : '응답 생성 중…');
      items.unshift(s);
      // 도구가 없는 답에도 시간이 흐르는 것이 보여야 멈춘 것과 구별된다. 사용자를 기다리는 동안은 적지 않는다.
      if (!talk?.waiting && turn.startedAt) {
        const time = document.createElement('span');
        time.className = 'chat-foot-meta chat-foot-time';
        items.splice(1, 0, liveTime(time, turn.startedAt));
      }
    } else if (turn.status === 'error') {
      const s = document.createElement('span');
      s.className = 'chat-foot-meta error';
      s.textContent = '오류';
      if (turn.errorMessage) s.title = turn.errorMessage;
      items.push(s);
    } else if (turn.status === 'aborted') {
      const s = document.createElement('span');
      s.className = 'chat-foot-meta';
      s.textContent = '중단됨';
      items.push(s);
    }
    if (took >= 1000) {
      const time = document.createElement('span');
      time.className = 'chat-foot-meta chat-foot-time';
      time.textContent = durationText(took);
      time.title = '이 요청에 걸린 시간';
      items.unshift(time);
    }
    if (turn.checkpoint?.ref && turn.status !== 'streaming') {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'chat-foot-link undo';
      undoBtn.textContent = '이 턴 전으로';
      undoBtn.title = '이 프롬프트를 보내기 직전의 Git 워킹트리 스냅샷으로 안전 복구';
      undoBtn.onclick = () => view.restoreTurnCheckpoint(turn, undoBtn);
      items.push(undoBtn);
    }
    if (answered) {
      const copyResp = document.createElement('button');
      copyResp.type = 'button';
      copyResp.className = 'chat-foot-link';
      copyResp.textContent = '답 복사';
      copyResp.onclick = async () => {
        await api.copy(turn.assistantText).catch(report);
        toast('답변을 복사했습니다.', { kind: 'info', timeout: 1800 });
      };
      items.push(copyResp);
    }
    // v2 C1: 마지막 답에는 다음 할 일 두 개(변경 보기 · 인계)를 바로 둔다. 예전에는 머리줄 메뉴에만 있었다.
    if (turn === view.turns.at(-1) && turn.status === 'done' && !view.leadState) {
      if (turn.checkpoint?.ref && typeof openReview === 'function') {
        const diffBtn = document.createElement('button');
        diffBtn.type = 'button';
        diffBtn.className = 'chat-foot-link';
        diffBtn.textContent = '변경 보기';
        diffBtn.title = '오른쪽 패널의 변경 목록을 엽니다';
        diffBtn.onclick = () => openReview('changes');
        items.push(diffBtn);
      }
      if (!view.handoffBtn.hidden) {
        const passBtn = document.createElement('button');
        passBtn.type = 'button';
        passBtn.className = 'chat-foot-link';
        passBtn.textContent = '인계';
        passBtn.title = '이 대화를 다른 에이전트에게 이어 맡깁니다';
        passBtn.onclick = event => view.handoffBtn.onclick?.(event);
        items.push(passBtn);
      }
    }
    for (let i = 0; i < items.length; i++) {
      if (i > 0) {
        const sep = document.createElement('span');
        sep.className = 'chat-foot-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '·';
        turn.foot.append(sep);
      }
      turn.foot.append(items[i]);
    }
  }
}
