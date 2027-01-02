// 채팅 탭의 그리기: 머리, 빈 화면, 대화 줄, 승인 카드, 계획 카드. chat-tab.mjs가 만든 chat(탭 하나의 상태)을 읽어 그린다.
// 턴을 보내고 받는 일은 chat-tab-link.mjs, 입력칸과 대기열은 chat-tab-input.mjs가 맡는다. 둘은 이 파일보다 나중에 만들어지므로 부를 때 chat에서 찾는다.
import { distinctTitles } from '../core/sidebar-model.mjs';
import { isNearBottom } from '../core/chat-markdown.mjs';
import { createDrawPace } from '../core/draw-pace.mjs';
import { toolText } from '../core/side-model.mjs';
import { createReading } from './chat-reading.mjs';
import { parseBlocks } from '../core/markdown.mjs';
import { UUID_RE } from '../core/agent-actions.mjs';
import { chatBlock, copyQuestion, moveWay } from '../core/move-rules.mjs';
import { planCardModel, latestPlanTurnId, formatPlanChecklist } from '../core/lead-chat.mjs';
import { waitName } from '../core/state-names.mjs';
import { mountHermitTui } from './hermit-tui.mjs';
import { branchChat, canBranch, canBranchAt } from './chat-branch.mjs';
import { describeProvider, isAgent, unsupportedNotes, approvalCard, expire } from './provider-ui.mjs';
import { renderPlanCard } from './plan-card.mjs';
import { renderTurns, createMarkdownBlockNode, bindAnswerLinks } from './chat-turn-view.mjs';
import { createTalkView } from './talk-view.mjs';
import { createOverview } from './chat-overview.mjs';
import { bindFind } from './chat-find.mjs';
import { needsWorktree } from './chat-worktree.mjs';

export const chatProviderName = name => name === 'codex' ? 'Codex' : name === 'claude' || !name ? 'Claude' : (describeProvider(name)?.label ?? name);

export function createChatView(chat) {
  const { chatId, provider, providerLabel, external, spaceName, turns, queue } = chat;
  const host = document.createElement('section');
  host.className = 'work-document agent-chat-tab';
  host.dataset.chatId = chatId;
  host.dataset.provider = provider;
  if (external) host.classList.add('chat-external');

  // ── 헤더: 에이전트 배지 · 권한 모드 · [터미널로 전환] · [인계] ─────────
  const header = document.createElement('header');
  header.className = 'chat-tab-header';
  const titleGroup = document.createElement('div');
  titleGroup.className = 'chat-tab-title-group';
  const brand = window.hermitGlyphs?.agentTile
    ? window.hermitGlyphs.agentTile(provider, { size: 18, tile: true, chat: true })
    : (typeof window.agentMark === 'function' ? window.agentMark(provider) : document.createElement('span'));
  const titleEl = document.createElement('strong');
  titleEl.textContent = providerLabel;
  const metaEl = document.createElement('span');
  metaEl.className = 'chat-tab-meta';
  metaEl.textContent = spaceName || '작업 폴더 미지정';
  metaEl.title = chat.workCwd;
  const sessionPill = document.createElement('span');
  sessionPill.className = 'chat-session-pill';
  const syncSessionPill = () => {
    const id = chat.currentSessionId, source = chat.forkedFrom;
    sessionPill.textContent = id ? (source ? '복사본 ' : '세션 ') + id.slice(0, 8) : source ? '복사 전' : '새 대화';
    sessionPill.title = [id, source ? '복사한 대화 ' + source : id ? '' : '첫 메시지를 보내면 세션 ID가 연결됩니다'].filter(Boolean).join('\n');
    if (chat.view) chat.view.syncBranch();
  };
  syncSessionPill();
  titleGroup.append(brand, titleEl, metaEl, sessionPill);
  let syncBriefing, placeVersion = 0;
  function syncFolder() {
    metaEl.textContent = chat.workCwd.split(/[\\/]/).filter(Boolean).at(-1) || chat.workCwd;
    metaEl.title = chat.workCwd;
    syncBriefing?.();
  }

  const headerActions = document.createElement('div');
  headerActions.className = 'chat-tab-actions';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'chat-hdr-btn';
  switchBtn.textContent = '터미널로 전환';
  switchBtn.title = '쉬는 중이면 같은 대화를 터미널에서 이어 열고, 일하는 중이면 복사해서 엽니다';
  // 무엇을 할지는 core/move-rules.mjs가 정한다.
  function moveFacts() {
    const id = chat.currentSessionId, known = chat.workCwd && chat.sessionFolder === chat.workCwd && UUID_RE.test(id ?? '') && ['claude', 'codex'].includes(provider);
    return { id: known ? id : null, canCopy: window.hermitAgents.canFork(provider),
      block: chatBlock({ waiting: Boolean(chat.talk?.waiting()), streaming: chat.streaming, background: Boolean(chat.talk?.background()), queued: queue.list(chatId).length }) };
  }
  const drafted = () => Boolean(chat.input.composerBar.getValue() || chat.input.composerBar.getAttachments().length);
  const refuseMove = why => toast('터미널로 열지 않았습니다 · ' + why, { kind: 'info', timeout: 4000, eventKey: 'chat-switch' });
  switchBtn.onclick = async () => {
    const facts = moveFacts(), way = moveWay(facts), moving = way.how === 'move', copying = way.how === 'copy';
    if (way.how === 'stop') { refuseMove(way.why); return; }
    const targetArea = chat.tab.workArea ?? workAreaFor();
    const folder = chat.workCwd;
    const { id } = facts, keep = !moving || drafted(), target = providerLabel + ' · ' + (folder || '기본 폴더');
    switchBtn.disabled = true;
    try {
      const accepted = await confirmAction(copying ? { ...copyQuestion('터미널로', '채팅은', way.why), target } : {
        title:moving ? '세션을 터미널로 이어서 열까요?' : '새 터미널을 열까요?', target,
        result:keep ? '채팅과 미전송 초안을 유지합니다. 입력은 전달하지 않습니다.' + (moving ? ' 터미널을 닫기 전에는 이 채팅에서 보낼 수 없습니다.' : '') : '현재 채팅 탭을 터미널로 전환합니다.',
        confirmLabel:moving ? '이어서 열기' : '새로 열기'
      });
      if (!accepted || !chat.isOpen()) return;
      const now = moveFacts(); // 묻는 사이에 바뀌었으면 처음 답을 쓰지 않는다. 복사는 그 사이 끝났어도 그대로 한다
      if (now.id !== id || chat.workCwd !== folder || (!copying && now.block)) { refuseMove(now.block || '묻는 사이에 대화가 바뀌었습니다'); return; }
      if (moving) await chat.talk?.release(); // CLI의 대화 하나에 주인은 하나다
      const pane = await openWorkspace(folder || undefined, provider, id ? { id, ...(copying ? { fork: true } : {}) } : undefined, localStorage.getItem('agent-exe-' + provider) || undefined, targetArea);
      if (!pane || pane.exited || keep || drafted()) return; // 터미널이 뜨지 못했으면 까닭은 그 탭에 있고, 채팅은 그대로 둔다
      await closeTab(chat.tab, { confirm: false }); // 저장하고, 듣던 것과 목록의 줄까지 거둔다
      toast(`${providerLabel} 터미널(TUI) 모드로 전환했습니다.`, { kind: 'info', timeout: 2200 });
    } catch (error) { report(error); }
    finally { switchBtn.disabled = false; }
  };

  const handoffBtn = document.createElement('button');
  handoffBtn.type = 'button';
  handoffBtn.className = 'chat-hdr-btn';
  handoffBtn.textContent = '다른 에이전트로 이어받기';
  handoffBtn.title = '에이전트와 모델을 고르고, 대화 요약과 변경 사항을 넘깁니다';
  handoffBtn.onclick = () => window.openHandoff(chat.link.handoffSource(), { reason: 'chat' });

  // 대화를 복사할 줄 아는 에이전트에만 보인다.
  const branchBtn = document.createElement('button');
  branchBtn.type = 'button';
  branchBtn.className = 'chat-hdr-btn chat-branch';
  branchBtn.textContent = '나눠서 견주기';
  branchBtn.title = '지금까지의 대화를 복사해 새 worktree에서 이어 가고, 두 쪽의 변경을 나란히 봅니다';
  branchBtn.hidden = true;
  branchBtn.onclick = () => branchChat(chat);
  let forksAt = false;
  const syncBranch = () => {
    branchBtn.hidden = !canBranch(chat);
    const now = chat.talk?.canForkAt() === true;
    if (now === forksAt) return;
    forksAt = now; // 이미 그린 답에도 '여기서 갈라내기'를 더하거나 뺀다
    for (const turn of turns) if (turn.answerId) chat.view?.scheduleTurnRender(turn);
  };

  const recentBtn = document.createElement('button');
  recentBtn.type = 'button';
  recentBtn.className = 'chat-hdr-btn';
  recentBtn.textContent = '최근 채팅';
  recentBtn.title = '최근 저장된 채팅 대화 10개 열기';
  recentBtn.onclick = async event => {
    const rect = event.currentTarget.getBoundingClientRect();
    const list = await api.conversationList?.().catch(() => []) ?? [];
    const entries = list.slice(0, 10).map(it => [
      `${it.title || '새 대화'} (${chatProviderName(it.provider)})`,
      () => chat.openAgentChatTab({ conversationId: it.id, provider: it.provider, cwd: it.cwd, name: it.title, tui: it.tui })
    ]);
    if (!entries.length) {
      toast('저장된 최근 채팅이 없습니다.', { kind: 'info', timeout: 2000 });
      return;
    }
    showContextMenu(entries, rect.left, rect.bottom + 4, '최근 채팅');
  };

  // U5-E: 실행이 끝나거나 막히면 리드에 한 번 자동으로 보고(D3, 기본 끔).
  const followBtn = document.createElement('button');
  followBtn.type = 'button';
  followBtn.className = 'chat-hdr-btn lead-follow-toggle';
  followBtn.onclick = () => {
    if (!chat.leadState) return;
    chat.leadState.autoFollowUp = chat.leadState.autoFollowUp === 'run-end' ? 'off' : 'run-end';
    syncLeadUi();
    chat.link.scheduleConversationSave();
  };
  // U6-C(D4): 리드 CLI가 hermit 명령(-Parent·prompt·tail·wait)으로 이 리드의 스레드만 다룸. 기본 끔.
  const capBtn = document.createElement('button');
  capBtn.type = 'button';
  capBtn.className = 'chat-hdr-btn lead-cap-toggle';
  capBtn.onclick = () => {
    if (!chat.leadState) return;
    chat.leadState.cliControl = !chat.leadState.cliControl;
    syncLeadUi();
    chat.link.scheduleConversationSave();
    toast(chat.leadState.cliControl ? '다음 턴부터 리드 CLI가 이 리드의 스레드만 hermit 명령으로 다룰 수 있습니다.' : '다음 턴부터 리드 CLI의 스레드 조작 권한을 거둡니다.', { kind: 'info', timeout: 4000 });
  };
  function syncLeadUi() {
    followBtn.hidden = !chat.leadState;
    capBtn.hidden = !chat.leadState;
    host.classList.toggle('lead-chat', Boolean(chat.leadState));
    if (chat.leadState) header.hidden = false;
    if (!chat.leadState) return;
    followBtn.textContent = chat.leadState.autoFollowUp === 'run-end' ? '끝나면 자동 보고: 켬' : '끝나면 자동 보고: 끔';
    followBtn.title = '켜면 DAG 실행이 끝나거나 막혔을 때 스레드 결과를 리드에 한 번 자동으로 보냅니다(사용량을 씁니다).';
    capBtn.textContent = chat.leadState.cliControl ? 'CLI 스레드 제어: 켬' : 'CLI 스레드 제어: 끔';
    capBtn.title = '켜면 리드 CLI에 이 리드의 스레드만 다룰 수 있는 토큰(HERMIT_CAP)을 줍니다. 다른 터미널·다른 리드의 스레드는 다루지 못합니다.';
  }
  headerActions.append(followBtn, capBtn, recentBtn, switchBtn, handoffBtn, branchBtn);
  // 외부 공급자: 터미널(TUI)이 없고 인계는 내장 에이전트로만 간다. 세션 칩 대신 '외부' 표시.
  if (external) { switchBtn.hidden = true; sessionPill.textContent = isAgent(provider) ? 'ACP 에이전트' : '외부 ' + (describeProvider(provider)?.kind === 'cli' ? 'CLI' : 'API'); }
  header.append(titleGroup, headerActions);
  header.hidden = !chat.leadState && !external;

  // ── 타임라인 ────────────────────────────────────────────────────────
  const timelineWrap = document.createElement('div');
  timelineWrap.className = 'chat-timeline-wrap';
  const timeline = document.createElement('div');
  timeline.className = 'chat-timeline';
  const emptyState = document.createElement('div');
  emptyState.className = 'chat-empty';
  emptyState.innerHTML = '';
  const emptyTitle = document.createElement('strong');
  emptyTitle.textContent = `${providerLabel} 네이티브 채팅`;
  const emptySub = document.createElement('p');
  emptySub.textContent = '매 턴 시작 전 자동으로 Git 체크포인트를 남겨 1클릭으로 되돌릴 수 있습니다. 상단에서 언제든 터미널(TUI)로 전환할 수 있습니다.';
  if (chat.leadState) {
    emptyTitle.textContent = `${providerLabel} 리드`;
    emptySub.textContent = '할 일을 적으면 리드가 저장소를 읽고 계획을 냅니다. 계획 카드에서 승인해야 노드별 터미널(스레드)이 시작되고, 결과는 이 대화에 돌아옵니다.';
  }
  if (external) emptySub.textContent = isAgent(provider) ? '설정에서 등록한 에이전트입니다. 에이전트가 승인을 물으면 이 대화에서 답합니다.' : '외부 공급자 채팅입니다. 처음 보낼 때 대상과 보낼 범위를 확인합니다. 도구 요청은 승인 카드로 묻고, 답이 없으면 거절합니다.';
  emptyState.append(emptyTitle, emptySub);
  if (external) {
    const notes = document.createElement('ul');
    notes.className = 'provider-notes';
    for (const text of unsupportedNotes(provider)) { const li = document.createElement('li'); li.textContent = text; notes.append(li); }
    emptyState.append(notes);
  }
  if (!chat.leadState) {
    // v2 C1: 2×2 시작 카드(제목 + 한 줄 설명) + 바로 이어 열 최근 대화 3개. 폴더·브랜치·변경 수는 제목 아래 한 줄에만 둔다.
    const starters = document.createElement('div');
    starters.className = 'chat-starters';
    const fillPrompt = prompt => {
      if (!chat.input.composerBar.getValue()) {
        chat.input.composerBar.setValue(prompt);
        chat.input.composerBar.textarea.dispatchEvent(new Event('input', {bubbles:true}));
      }
      chat.input.composerBar.focus();
    };
    const changedHint = document.createElement('span');
    for (const [label, hint, symbol, action] of [
      ['변경된 코드 리뷰', changedHint, 'changes', () => fillPrompt('현재 작업 폴더의 변경을 검토하고 파일과 줄 번호를 근거로 문제를 알려줘.')],
      ['실패한 테스트 분석', '원인과 재현 방법', 'results', () => fillPrompt('최근 실패의 원인과 재현 방법을 분석해 줘.\n')],
      ['프로젝트 구조 파악', '진입점과 주요 모듈', 'files', () => fillPrompt('프로젝트의 진입점과 주요 모듈의 관계를 설명해 줘.')],
      ['다른 에이전트로 이어받기', '인계할 대화와 대상 선택', 'pipeline', event => handoffBtn.onclick?.(event)]
    ]) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'chat-starter-card';
      card.title = symbol === 'pipeline' ? '인계 창 열기' : '전송하지 않고 입력칸에 예시 채우기';
      card.setAttribute('aria-label', label + ' · ' + card.title);
      const icon = window.hermitGlyphs?.toolIcon(symbol);
      if (icon) {
        const mark = document.createElement('span');
        mark.className = 'chat-starter-icon';
        mark.append(icon);
        card.append(mark);
      }
      const text = document.createElement('span');
      text.className = 'chat-starter-text';
      const title = document.createElement('strong');
      title.textContent = label;
      const sub = typeof hint === 'string' ? document.createElement('span') : hint;
      sub.className = 'chat-starter-sub';
      if (typeof hint === 'string') sub.textContent = hint;
      text.append(title, sub);
      card.append(text);
      card.onclick = action;
      starters.append(card);
    }
    const mark = document.createElement('div');
    mark.className = 'chat-start-brand';
    mark.append(brand.cloneNode(true));
    emptyTitle.textContent = providerLabel + '와 새 작업 시작';
    syncBriefing = () => {
      const version = ++placeVersion;
      if (turns.length) return;
      const cwd = chat.workCwd, planned = needsWorktree(chat);
      const folder = (cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '작업 폴더 미지정';
      const describe = (branch, changes) => {
        emptySub.textContent = [folder, chat.selectedBranch || branch, planned ? '새 Worktree' : changes].filter(Boolean).join(' · ');
      };
      emptySub.title = cwd || '작업 폴더 미지정';
      describe(cwd && typeof gitHeadFor === 'function' ? gitHeadFor(cwd)?.branch : '');
      changedHint.textContent = planned ? '새 Worktree에서 검토' : '작업 폴더의 변경';
      // 새 작업 트리에 원래 폴더의 미커밋 변경 수를 붙이지 않는다.
      if (!cwd || !api.gitStatus || (planned && chat.selectedBranch)) return;
      api.gitStatus(cwd).then(snapshot => {
        if (version !== placeVersion || !snapshot?.root || turns.length) return;
        const count = new Set((snapshot.files ?? []).map(file => file.name)).size;
        describe(snapshot.branch, count ? `변경 ${count}파일` : '변경 없음');
        if (!planned) changedHint.textContent = count ? `${count}개 파일 검토` : '변경 없음';
      }).catch(() => {
        if (version === placeVersion && !planned) changedHint.textContent = '변경 확인 실패';
      });
    };
    syncBriefing();
    emptyState.prepend(mark);
    const recent = document.createElement('section');
    recent.className = 'chat-recent';
    recent.hidden = true;
    const recentHead = document.createElement('div');
    recentHead.className = 'chat-recent-head';
    const recentTitle = document.createElement('span');
    recentTitle.textContent = '최근 대화';
    const recentAll = document.createElement('button');
    recentAll.type = 'button';
    recentAll.className = 'ghost chat-recent-all';
    recentAll.textContent = '모두 보기';
    recentAll.onclick = () => chat.showRecentChatsDialog();
    recentHead.append(recentTitle, recentAll);
    const recentList = document.createElement('div');
    recentList.className = 'chat-recent-list';
    recent.append(recentHead, recentList);
    (api.conversationList?.() ?? Promise.resolve([])).then(list => {
      const items = (Array.isArray(list) ? list : []).filter(it => it?.id && it.id !== chatId).slice(0, 3);
      if (!items.length) return;
      const titles = distinctTitles(items, it => it.title || '새 대화');
      recentList.replaceChildren(...items.map(it => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'chat-recent-row';
        const name = document.createElement('span');
        name.className = 'chat-recent-name';
        name.textContent = titles.get(it.id);
        const meta = document.createElement('span');
        meta.className = 'chat-recent-meta';
        const folder = (it.cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '';
        const age = it.updatedAt && typeof timeAgo === 'function' ? timeAgo(it.updatedAt) : '';
        meta.textContent = [chatProviderName(it.provider), folder, age].filter(Boolean).join(' · ');
        row.ariaLabel = name.textContent + ' · ' + meta.textContent;
        row.title = [name.textContent, it.cwd, age].filter(Boolean).join('\n');
        row.append(name, meta);
        row.onclick = () => chat.openAgentChatTab({ conversationId: it.id, provider: it.provider, cwd: it.cwd, name: it.title, tui: it.tui });
        return row;
      }));
      recent.hidden = false;
    }).catch(() => {});
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'chat-more ghost';
    more.textContent = '예시 더 보기';
    more.setAttribute('aria-expanded', 'false');
    more.onclick = () => {
      const open = starters.toggleAttribute('data-expanded');
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? '예시 접기' : '예시 더 보기';
    };
    emptyState.append(starters, more, recent);
  }
  timeline.append(emptyState);

  // U3-D: 바닥에서 40px 초과로 올라가 있을 때 새 내용이 오면 표시하는 점프 버튼
  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'chat-scroll-jump';
  jumpBtn.textContent = '아래로 ↓ 새 내용';
  jumpBtn.hidden = true;
  // 읽던 자리, 새 내용 선, 단추의 글(chat-reading.mjs)
  let lastNews = 0;
  const reading = createReading({ timeline, jumpBtn, id: chatId, nearEnd: () => isNearBottom(timeline, 40), facts: () => {
    const last = turns.findLast(turn => turn.role !== 'system'), tool = chat.streaming ? chat.link?.doing() : null;
    return { asking: Boolean(chat.link?.openAsk()), busy: Boolean(chat.streaming), doing: tool ? toolText(tool) : '', startedAt: last?.startedAt ?? 0, lastAt: lastNews,
      end: last && last.status !== 'streaming' ? { status: last.status, ms: last.durationMs ?? 0 } : null };
  } });
  timelineWrap.append(timeline, jumpBtn);
  const overview = createOverview({ chat, wrap: timelineWrap, timeline, following: () => reading.following() });
  const find = bindFind(host, { id: chatId, timelineWrap, timeline, focusEditor: () => chat.input.composerBar.focus() });

  // 계획 진행 한 줄. 입력칸 위에 놓인다(chat-tab-input.mjs).
  const checklist = document.createElement('div');
  checklist.className = 'chat-plan-checklist';
  checklist.hidden = true;
  // v2 D3: 한 줄 요약을 누르면 오른쪽 '실행' 탭(작업 흐름)을 연다.
  checklist.setAttribute('role', 'button');
  checklist.tabIndex = 0;
  const openFlow = () => { if (typeof openReview === 'function') openReview('execution'); };
  checklist.addEventListener('click', openFlow);
  checklist.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openFlow(); } });

  // Preview only the current editable draft. Never construct a conversation turn.
  const draft = document.createElement('section');
  draft.className = 'chat-draft-preview';
  draft.hidden = true;
  emptyState.after(draft);
  function syncDraftPreview() {
    const text = chat.input.composerBar.getValue();
    const blocks = !turns.length && !chat.leadState && !external && text.length <= 80000 && text.includes('```diff')
      ? parseBlocks(text) : [];
    const index = blocks.findLastIndex(b => b.type === 'code' && b.lang === 'diff');
    if (draft.hidden !== (index < 0)) draft.hidden = index < 0;
    if (!turns.length && !chat.leadState && !external) emptyState.hidden = !draft.hidden;
    if (draft.hidden) { if (draft.firstChild) draft.replaceChildren(); return; }
    const label = document.createElement('strong');
    label.textContent = '전송 전 변경 미리보기';
    const card = createMarkdownBlockNode(blocks[index]);
    const first = text.lastIndexOf('```diff');
    const file = text.slice(0,first).trimEnd().split('\n').at(-1);
    if (file && file.length < 240) card.querySelector('.chat-code-head span').textContent = file;
    draft.replaceChildren(label,card);
  }

  bindAnswerLinks(timeline, { root: () => chat.workCwd, area: () => chat.tab.workArea });

  let tuiView = null;
  const setBusy = on => {
    const waits = chat.talk?.waiting();
    tuiView?.setBusy(on, waits ? waitName(waits.waitKind) : '');
  };
  // D4: Hermit TUI는 채팅의 보기 방식이다. 대화·초안은 그대로 두고 모양만 바꾼다.
  function syncTui() {
    const { textarea, footer } = chat.input;
    const plain = textarea.dataset.plainPlaceholder ??= textarea.placeholder;
    const suggested = chat.input.suggestion.get();
    chat.input.suggestion.set('');
    if (chat.hermitTui && !tuiView) tuiView = mountHermitTui({ host, emptyState, footer, textarea, provider, providerLabel });
    else if (!chat.hermitTui && tuiView) { tuiView.destroy(); tuiView = null; textarea.placeholder = plain; }
    chat.input.suggestion.set(suggested);
    setBusy(chat.streaming);
  }

  async function restoreTurnCheckpoint(turn, btn) {
    if (!turn.checkpoint?.ref || !chat.workCwd) return;
    btn.disabled = true;
    try {
      const preview = await api.checkpointPreview(chat.workCwd, chatId, turn.checkpoint.ref);
      const restoredCount = (preview?.restore?.length ?? 0);
      const addedCount = (preview?.added?.length ?? 0);
      const msg = restoredCount + addedCount === 0
        ? '현재 작업 폴더가 체크포인트와 동일합니다.'
        : `복원할 파일 ${restoredCount}개, 삭제할 새 파일 ${addedCount}개를 이 턴 시작 전 상태로 되돌립니다.\n(되돌리기 전 상태도 자동 백업됩니다.)`;
      if (restoredCount + addedCount === 0) {
        toast(msg, { kind: 'info', timeout: 2200 });
        return;
      }
      if (!window.confirm(msg)) return;
      await api.checkpointRestore(chat.workCwd, chatId, turn.checkpoint.ref, preview.tree);
      toast('이 턴 시작 전 상태로 작업 폴더를 복구했습니다.', { kind: 'info', timeout: 2600 });
    } catch (error) {
      report(error);
    } finally {
      btn.disabled = false;
    }
  }

  // U3-D: 스트리밍 델타를 프레임당 1회로 모아 그린다. 글자를 치는 동안의 때는 core/draw-pace.mjs가 정한다.
  const pendingRenderTurns = new Set();
  const pace = createDrawPace(() => {
    const batch = [...pendingRenderTurns];
    pendingRenderTurns.clear();
    renderAll(batch, { fromStream: true });
  });
  host.addEventListener('beforeinput', pace.typed, true);

  function scheduleTurnRender(turn) {
    lastNews = Date.now();
    pendingRenderTurns.add(turn);
    pace.want();
  }

  function flushTurnRender(turn, opts = {}) {
    lastNews = Date.now();
    pace.stop();
    pendingRenderTurns.delete(turn);
    renderAll([...pendingRenderTurns], { fromStream: true });
    pendingRenderTurns.clear();
    renderTurnDom(turn, opts);
    overview.refresh();
  }

  function pinToolOutputToResults(step, tool) {
    const targetPane = typeof currentPane === 'function' ? currentPane() : null;
    if (!targetPane) {
      toast('결과를 고정할 터미널 패인이 없습니다.', { kind: 'info', timeout: 2200 });
      return;
    }
    targetPane.records = Array.isArray(targetPane.records) ? targetPane.records : [];
    const rec = {
      id: 'chat-tool-' + crypto.randomUUID(),
      label: step.target || tool.name || '채팅 도구 실행',
      command: step.target || tool.name || '',
      output: String(tool.output ?? ''),
      ok: !tool.isError,
      exitCode: tool.isError ? 1 : 0,
      durationMs: (tool.endedAt && tool.startedAt) ? Math.max(0, tool.endedAt - tool.startedAt) : 0,
      at: Date.now(),
      cwd: chat.workCwd || targetPane.cwd || '',
      pinned: true,
      source: 'chat'
    };
    targetPane.records.push(rec);
    if (typeof openReview === 'function') openReview('results');
    if (typeof renderResults === 'function') renderResults();
    toast('결과 패널에 고정했습니다.', { kind: 'info', timeout: 1800 });
  }

  // 대화 연결로 도는 채팅의 그리기(talk-view.mjs). 쓰는 탭에서만 만든다.
  let talk = null;
  function openTalk() { talk ??= createTalkView({ chat, timeline, reading, nearEnd: reading.following }); }

  // 턴 하나의 그리기는 chat-turn-view.mjs. 리드 상태는 도중에 바뀌므로 부를 때 읽는다.
  const turnView = {
    pinToolOutputToResults, timeline, emptyState, showReceiptNode, showReceiptReport, draft, provider, providerLabel,
    get leadState() { return chat.leadState; },
    get tail() { return talk?.tail ?? null; },
    drawTalk: turn => talk.draw(turn),
    canBranchAt: turn => canBranchAt(chat, turn), branchAt: turn => branchChat(chat, turn),
    syncPlanCard, turns, restoreTurnCheckpoint, handoffBtn, reading
  };
  const renderAll = (list, options) => renderTurns(turnView, list, options);
  function renderTurnDom(turn, options) { renderAll([turn], options); }

  // T25 도구 승인 카드(외부 공급자): 기본 거절, 시간이 지나면 거절. 바닥을 보고 있었으면 true를 돌려준다.
  function addApproval(ev, askedAt, answer) {
    const hasSelection = (() => {
      const sel = window.getSelection?.();
      return Boolean(sel && !sel.isCollapsed && timeline.contains(sel.anchorNode));
    })();
    const follow = !hasSelection && isNearBottom(timeline, 40);
    const card = approvalCard(ev, answer);
    card.dataset.askedAt = askedAt;
    timeline.append(card);
    return follow;
  }
  function expireApproval(requestId) {
    expire(timeline.querySelector(`.provider-approval[data-request-id="${CSS.escape(requestId)}"]`));
  }
  function focusApproval() {
    const card = waitingApproval();
    card?.scrollIntoView({ block: 'nearest' });
    card?.querySelector('button').focus();
    return Boolean(card);
  }
  const waitingApproval = () => timeline.querySelector('.provider-approval[data-state="waiting"]');
  const scrollToEnd = () => { timeline.scrollTop = timeline.scrollHeight; };

  // ── U5-E 리드: 계획 카드·시스템 턴 ─────────────────────────────────
  function runProfileNames(cwd) {
    try {
      /* global loadToolSettings, terminalFolderKey */
      const list = loadToolSettings('workbench-run-profiles-v1')[terminalFolderKey(cwd)] ?? [];
      return list.map(profile => profile?.name).filter(Boolean).slice(0, 20);
    } catch { return []; }
  }
  function planContext() {
    return {
      providers: ['claude', 'codex', 'agy'],
      profiles: runProfileNames(chat.workCwd),
      roles: window.hermitOrchestrator?.rolesFor?.() ?? []
    };
  }
  function runForPlan(turn, hash) {
    const dag = window.hermitDag;
    if (!dag) return null;
    if (turn.plan?.runId) return dag.getRun(turn.plan.runId);
    return dag.getRuns().find(run => run.planHash === hash && run.parentConversationId === chatId) ?? null;
  }
  function syncPlanCard(turn) {
    if (!turn.planHost) return;
    const hasFence = turn.status !== 'streaming' && /```hermit-plan\b/.test(turn.assistantText ?? '');
    if (!hasFence) {
      if (turn.planSig) { turn.planHost.replaceChildren(); turn.planSig = null; turn.el?.classList.remove('has-plan-card', 'show-plan-raw'); }
      return;
    }
    const model = planCardModel(turn.assistantText, planContext(), turn.planOverrides ?? {});
    const run = model.ok ? runForPlan(turn, model.hash) : null;
    const runInfo = run ? { id: run.id, status: run.status, progress: window.hermitDag.progress(run).text }
      : turn.plan ? { id: turn.plan.runId, status: '기록만 남은 실행', progress: '기록만 남은 실행' } : null;
    const latest = latestPlanTurnId(turns) === turn.id;
    if (latest) {
      const cl = formatPlanChecklist(run);
      if (cl.visible) {
        if (checklist.title !== cl.detail) {
          const names = document.createElement('span');
          names.className = 'chat-plan-steps';
          names.textContent = cl.steps;
          checklist.replaceChildren(cl.summary, names);
          checklist.title = cl.detail;
        }
        checklist.hidden = false;
      } else {
        if (checklist.title || checklist.childNodes.length) {
          checklist.replaceChildren();
          checklist.title = '';
        }
        checklist.hidden = true;
      }
    }
    const sig = JSON.stringify([latest, runInfo, turn.planOverrides ?? null, turn.repairLimit ?? 0, Boolean(turn.showPlanRaw), model.ok && model.hash, model.ok && model.valid, (turn.assistantText ?? '').length]);
    if (sig === turn.planSig) return;
    turn.planSig = sig;
    const card = renderPlanCard(model, { latest, run: runInfo, showRaw: Boolean(turn.showPlanRaw), repairLimit: turn.repairLimit ?? 0 }, {
      onRepairLimit: value => { turn.repairLimit = value; syncPlanCard(turn); },
      onApprove: () => approvePlan(turn, model),
      onRevise: () => { chat.input.composerBar.setValue('계획을 이렇게 바꿔 주세요: '); chat.input.composerBar.focus(); },
      onShowRun: () => showRun(runInfo?.id),
      onToggleRaw: () => { turn.showPlanRaw = !turn.showPlanRaw; syncPlanCard(turn); },
      onPick: (nodeId, patch) => {
        const current = { ...(turn.planOverrides?.[nodeId] ?? {}), ...patch };
        if (!current.provider) delete current.provider;
        turn.planOverrides = { ...(turn.planOverrides ?? {}), [nodeId]: current };
        syncPlanCard(turn);
      }
    });
    turn.planHost.replaceChildren(card);
    turn.el?.classList.add('has-plan-card');
    turn.el?.classList.toggle('show-plan-raw', Boolean(turn.showPlanRaw));
  }
  function refreshPlanCards() {
    if (!latestPlanTurnId(turns)) {
      checklist.replaceChildren();
      checklist.title = '';
      checklist.hidden = true;
    }
    for (const turn of turns) if (turn.role !== 'system' && turn.planHost) syncPlanCard(turn);
  }
  async function approvePlan(turn, model) {
    if (!window.hermitDag) { toast('DAG 실행기를 불러오지 못했습니다.', { kind: 'error' }); return; }
    if (!model.ok || !model.valid || turn.plan) return;
    if (!chat.workCwd) { toast('리드의 작업 폴더가 없어 시작할 수 없습니다.', { kind: 'warn' }); return; }
    try {
      const run = await window.hermitDag.startDagRun({ plan: model.plan, hash: model.hash, cwd: chat.workCwd, parentConversationId: chatId, area: chat.tab.workArea ?? workAreaFor(), repairLimit: turn.repairLimit ?? 0, ctx: planContext() });
      turn.plan = { runId: run.id, hash: model.hash };
      chat.leadState.runIds = [...chat.leadState.runIds.filter(id => id !== run.id), run.id].slice(-50);
      chat.link.saveConversationNow();
      refreshPlanCards();
      toast(`계획을 승인했습니다. 노드 ${run.nodes.length}개를 의존 순서대로 시작합니다.`, { kind: 'info', timeout: 4000 });
    } catch (error) { report(error); }
  }
  function showRun(runId) {
    const run = runId && window.hermitDag?.getRun(runId);
    if (!run) { toast('이 실행은 지금 앱에 없습니다(삭제했거나 저장을 읽지 못함).', { kind: 'info' }); return; }
    if (window.hermitDagView?.show) { window.hermitDagView.show(runId); return; }
    toast(`'${run.goal.split(/\r?\n/, 1)[0].slice(0, 40)}' ${window.hermitDag.progress(run).text}`, { kind: 'info', timeout: 5000 });
  }
  function showReceiptNode(turn) {
    const ref = turn.receiptRef;
    const run = ref?.runId && window.hermitDag?.getRun(ref.runId);
    const node = run?.nodes.find(item => item.id === ref.nodeId);
    const info = node?.taskId ? window.taskSessionInfo?.(node.taskId) : null;
    if (info?.tab) { activateWorkAreaTab(info.tab); return; }
    if (node?.taskId && window.resumeTaskSession) { window.resumeTaskSession(node.taskId); return; }
    toast('이 스레드의 터미널이 없습니다.', { kind: 'info' });
  }
  function showReceiptReport(turn) {
    const content = window.toolDialog?.(turn.assistantText.slice(0, 80));
    if (!content) return;
    const pre = document.createElement('pre');
    pre.className = 'chat-system-report';
    pre.textContent = turn.report || '(인계 내용 없음)';
    content.append(pre);
  }

  function close() {
    find.close({ focus: false });
    overview.stop();
    reading.close();
    placeVersion++;
    pace.stop();
    pendingRenderTurns.clear();
    turnView.historyObserver?.disconnect();
    if (turnView.historyVisible) timeline.removeEventListener('contentvisibilityautostatechange', turnView.historyVisible, true);
    turnView.historyRows?.clear();
    tuiView?.destroy();
  }

  return {
    syncBranch,
    host, header, timelineWrap, checklist, switchBtn, openTalk, overview,
    get talk() { return talk; },
    syncSessionPill, syncFolder, syncLeadUi, syncDraftPreview, syncTui, setBusy,
    renderTurnDom, renderAll, scheduleTurnRender, flushTurnRender,
    addApproval, expireApproval, waitingApproval, focusApproval, scrollToEnd, reading,
    planContext, refreshPlanCards, close
  };
}
