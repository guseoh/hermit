// M3: Orca 스타일 네이티브 채팅 UI 탭(Claude stream-json / Codex exec --json) + [채팅 | 터미널] 무손실 전환
// + 턴별 자동 Git 체크포인트 1클릭 복구 + 크로스 에이전트 인계 + 공용 @멘션·/프리셋·대기열.
// 이 파일은 탭 하나의 상태(chat)를 만들고 세 부분을 잇는다: 연결 chat-tab-link.mjs, 그리기 chat-tab-view.mjs, 입력 chat-tab-input.mjs.
import { NEW_CHAT, ownTitle, requestTitle } from '../core/chat-title.mjs';
import { createPromptQueue } from '../core/composer-queue.mjs';
import { firstPermission } from './chat-permission.mjs';
import { branchEntries } from './chat-branch.mjs';
import { setPlace } from './chat-worktree.mjs';
import { chatProviderKind, describeProvider } from './provider-ui.mjs';
import { makeSystemTurn, normalizeLead } from '../core/lead-chat.mjs';
import { chatProviderName, createChatView } from './chat-tab-view.mjs';
import { createChatLink, normalizeIssueState } from './chat-tab-link.mjs';
import { createChatInput } from './chat-tab-input.mjs';
import { createTalk, talkEnabled, talkFits } from './talk-link.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const activeChats = new Map(); // chatId -> controller

  async function showRecentChatsDialog() {
    const content = window.toolDialog?.('최근 채팅 열기');
    if (!content) return;
    const list = await api.conversationList?.().catch(() => []) ?? [];
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'tool-muted';
      p.textContent = '저장된 채팅 대화가 아직 없습니다.';
      content.append(p);
      return;
    }
    for (const item of list.slice(0, 10)) {
      const row = document.createElement('div');
      row.className = 'tool-row tool-list-row';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'ghost';
      openBtn.textContent = `${item.title || '새 대화'} · ${chatProviderName(item.provider)}`;
      openBtn.title = item.cwd || '';
      openBtn.onclick = () => {
        window.toolsDialog?.close();
        openAgentChatTab({ conversationId: item.id, provider: item.provider, cwd: item.cwd, name: item.title, tui: item.tui });
      };
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ghost';
      delBtn.textContent = '삭제';
      delBtn.onclick = async () => {
        await api.conversationDelete?.(item.id).catch(() => {});
        showRecentChatsDialog();
      };
      row.append(openBtn, delBtn);
      content.append(row);
    }
  }

  api.onChatEvent?.(event => {
    if (!event?.chatId) return;
    activeChats.get(event.chatId)?.onEvent(event);
  });

  function openAgentChatTab({ conversationId = null, provider = 'claude', cwd, sessionId = null, name, area = workAreaFor(), initialPrompt = '', lead = null, issue = null, tui = false, model = null, effort = null, forkOf = null, forkAt = null, permission = null, worktreeRoot = null, compare = null } = {}) {
    const providerKind = chatProviderKind(provider);
    if (!providerKind) {
      toast('지원하지 않는 채팅 공급자입니다.', { kind: 'info', timeout: 3500 });
      return null;
    }
    const external = providerKind === 'external';
    // 이미 같은 대화가 열려 있으면 그 탭으로 이동한다.
    if (conversationId && activeChats.has(conversationId)) {
      const existing = activeChats.get(conversationId);
      if (existing.tab?.workArea) activateWorkAreaTab(existing.tab);
      return existing;
    }
    const workCwd = cwd || currentPane()?.promptDirectory || currentPane()?.cwd || '';
    const chatId = conversationId || crypto.randomUUID();
    const createdAt = Date.now();
    const providerLabel = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : provider === 'agy' ? 'Antigravity' : (describeProvider(provider)?.label ?? provider);
    const spaceName = workCwd ? workCwd.split(/[\\/]/).filter(Boolean).at(-1) : '';
    // U5-E 리드: 계획만 내는 채팅. 권한 기본값은 plan(읽기 전용), 결과는 시스템 턴으로 돌아온다.
    const leadState = lead ? normalizeLead(lead === true ? {} : lead) : null;

    // 탭 하나의 상태. 세 부분이 함께 읽고 쓰며, 아래 묶음은 도중에 바뀌므로 꺼내 두지 않고 부를 때마다 chat에서 읽는다.
    const chat = {
      chatId, provider, providerLabel, external, createdAt, spaceName,
      turns: [], // { id, userText, attachments, checkpoint, assistantText, tools: [], status, startedAt, durationMs }
      queue: createPromptQueue(),
      openAgentChatTab, showRecentChatsDialog,
      isOpen: () => activeChats.has(chatId),
      forget: () => activeChats.delete(chatId),
      conversationTitle: () => chat.ownName || requestTitle(chat.turns, Boolean(chat.forkedFrom)) || leadName() || NEW_CHAT,

      workCwd, leadState,
      issueState: normalizeIssueState(issue),
      ownName: ownTitle(name, { label: providerLabel }),
      hermitTui: !external && !lead && (tui || provider === 'agy'),
      currentSessionId: sessionId,
      sessionFolder: sessionId ? workCwd : null,
      forkedFrom: forkOf, // 복사해 온 원래 대화의 번호. currentSessionId가 없으면 아직 복사하지 못한 것이다
      forkedAt: forkAt, // 이 번호의 답까지만 복사한다. 없으면 전부
      permissionMode: leadState ? 'plan' : external ? 'default' : permission ?? firstPermission(provider),
      selectedModel: model,
      selectedEffort: effort,
      selectedBranch: '',
      useWorktree: Boolean(worktreeRoot),
      worktreeCreated: Boolean(worktreeRoot),
      worktreeRoot,
      compare, // 갈라서 견주는 묶음 { group, base, path, root, branch? }
      setCompare(value) { chat.compare = value; link.saveConversationNow(); },
      verification: null,
      streaming: false,
      currentTurn: null,
      tab: null, link: null, view: null, input: null,
      talk: null, // 대화 연결로 도는 채팅이면 그 연결(talk-link.mjs)
      get talkFits() { return talkFits(chat); },
      useTalk() { view.openTalk(); chat.talk = createTalk(chat, link.talkHooks); input.useTalk(); }
    };
    const leadName = () => (chat.leadState ? (chat.issueState ? `리드 · #${chat.issueState.number}` : `리드 · ${spaceName || providerLabel}`) : '');

    const link = chat.link = createChatLink(chat);
    const view = chat.view = createChatView(chat);
    const input = chat.input = createChatInput(chat);
    const { composerBar } = input;
    let composing = false, pendingView = null;
    input.textarea.addEventListener('compositionstart', () => { composing = true; });
    input.textarea.addEventListener('compositionend', () => {
      composing = false;
      if (pendingView !== null) tab.setTui?.(pendingView);
      pendingView = null;
    });
    view.host.append(view.header, view.timelineWrap, input.footer);
    if (chat.talkFits && (talkEnabled(provider) || forkOf)) chat.useTalk();
    view.syncTui();
    link.start();
    if (initialPrompt) { composerBar.setValue(initialPrompt); view.syncDraftPreview(); }

    const tab = chat.tab = {
      id: 'chat-' + chatId,
      // 이름은 지금 대화에서 읽는다. 값을 넣으면 사용자가 붙인 이름이 되어 첫 요청이 와도 바뀌지 않는다.
      get name() { return chat.ownName || leadName() || requestTitle(chat.turns, Boolean(chat.forkedFrom)) || NEW_CHAT; },
      set name(value) { chat.ownName = String(value ?? '').trim(); link.scheduleConversationSave(); },
      icon: provider === 'claude' ? 'claude-logo' : provider === 'codex' ? 'openai-logo' : 'sparkles',
      cwd: workCwd,
      host: view.host,
      isAgentChat: true,
      get hermitTui() { return chat.hermitTui; },
      ...(external || lead || provider === 'agy' ? {} : { setTui(on) {
        if (composing) { pendingView = Boolean(on); return; }
        if (chat.hermitTui === Boolean(on)) return;
        chat.hermitTui = Boolean(on);
        view.syncTui();
        link.scheduleConversationSave();
        if (tab.workArea) renderWorkArea(tab.workArea);
        onWorkspaceLayoutChanged?.();
      } }),
      branchEntries: () => branchEntries(chat),
      openTerminal: () => view.switchBtn.click(),
      chatId,
      conversationId: chatId,
      provider,
      focusEditor: () => composerBar.focus(),
      onShow: link.seen,
      onClose: () => { input.close(); view.close(); link.close(); }
    };

    input.restoreQueue();
    if (conversationId) link.restore(conversationId);
    else if (sessionId || forkOf) { chat.talk?.start(); if (forkOf) link.saveConversationNow(); }

    const controller = {
      chatId, conversationId: chatId, tab, onEvent: link.onEvent, turns: chat.turns, dispatchTurn: link.dispatchTurn, renderTurnDom: view.renderTurnDom, composerBar,
      stop: () => input.stop(),
      // 머리줄·목록의 '답하기'. id를 주면 그 요청의 카드로 간다.
      answer: (id = null) => { if (!view.talk?.focusAsk(id) && !view.focusApproval()) composerBar.focus(); },
      ask: link.openAsk, replyAsk: link.replyAsk, doing: link.doing,
      isLead: () => Boolean(chat.leadState),
      lead: () => chat.leadState,
      issue: () => chat.issueState,
      get talk() { return chat.talk; },
      branch: chat, // 갈라서 견주기(chat-branch.mjs)가 읽는다
      // 검사할 대상. 작업(tasks)과 같은 모양이라 검사 규칙(review-header.mjs)을 그대로 쓴다. 결과는 대화와 함께 저장한다.
      check: {
        id: 'chat:' + chatId,
        get verification() { return chat.verification; }, set verification(record) { chat.verification = record; link.scheduleConversationSave(); view.overview.refresh(); },
        get name() { return tab.name; }, get cwd() { return chat.workCwd; }, get worktree() { return chat.worktreeRoot ? { root: chat.worktreeRoot } : null; },
        take(text) { // 실패한 검사를 입력칸에 넣는다. 보내는 것은 사용자다
          activateWorkAreaTab(tab);
          composerBar.setValue([composerBar.getValue().trimEnd(), text].filter(Boolean).join('\n\n'));
          view.syncDraftPreview();
          composerBar.focus();
        }
      },
      addSystemTurn: link.addSystemTurn,
      refreshPlanCards: view.refreshPlanCards,
      status: link.chatStatus,
      getState: () => ({ provider, cwd: chat.workCwd, branch: chat.selectedBranch, sessionId: chat.currentSessionId, permissionMode: chat.permissionMode, model: chat.selectedModel, effort: chat.selectedEffort, worktree: chat.useWorktree, issue: chat.issueState }),
      setConfig: patch => {
        if (patch.model !== undefined) chat.selectedModel = patch.model;
        if (patch.effort !== undefined) chat.selectedEffort = patch.effort;
        if (patch.permissionMode !== undefined) chat.permissionMode = patch.permissionMode;
        if (patch.permission !== undefined) chat.permissionMode = patch.permission;
        setPlace(chat, patch);
        link.scheduleConversationSave();
        composerBar.sync();
      }
    };
    activeChats.set(chatId, controller);
    if (chat.issueState && !conversationId) link.saveConversationNow();
    view.syncLeadUi();
    attachWorkAreaTab(tab, area, true);
    composerBar.sync();
    requestAnimationFrame(() => composerBar.focus());
    return controller;
  }

  window.openAgentChatTab = openAgentChatTab;

  // U5-E·U7-B: 리드 열기(D6: 고른 CLI를 기억한다. Issue 프롬프트는 입력창에 채우기만 하고 보내지 않는다).
  const LEAD_PROVIDER_KEY = 'hermit-lead-provider';
  function openLead({ cwd, provider, area, initialPrompt = '', issue = null, autoFollowUp = 'off', name } = {}) {
    const chosen = ['claude', 'codex'].includes(provider) ? provider : (localStorage.getItem(LEAD_PROVIDER_KEY) === 'codex' ? 'codex' : 'claude');
    localStorage.setItem(LEAD_PROVIDER_KEY, chosen);
    const lead = autoFollowUp === 'run-end' ? { autoFollowUp: 'run-end' } : true;
    return openAgentChatTab({ provider: chosen, cwd, area: area ?? workAreaFor(), name, initialPrompt, lead, issue });
  }
  function chooseLead({ cwd, x, y } = {}) {
    const last = localStorage.getItem(LEAD_PROVIDER_KEY) === 'codex' ? 'codex' : 'claude';
    const entry = provider => [(provider === 'claude' ? 'Claude Code' : 'Codex') + ' 리드' + (provider === last ? ' (지난번)' : ''), () => openLead({ cwd, provider })];
    showContextMenu([entry(last), entry(last === 'claude' ? 'codex' : 'claude')], x ?? 200, y ?? 120, '리드로 시작');
  }

  // U5-E: 노드 결과를 그 리드 대화에 시스템 턴으로 남긴다. 대화가 닫혀 있으면 저장 파일에 더한다.
  const offlineWrites = new Map();
  function appendOffline(conversationId, turn) {
    if (!api.conversationLoad || !api.conversationSave) return;
    const prev = offlineWrites.get(conversationId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const open = activeChats.get(conversationId);
      if (open?.addSystemTurn) { open.addSystemTurn(turn, null); return; }
      const saved = await api.conversationLoad(conversationId);
      if (!saved?.lead || saved.turns.some(t => t.id === turn.id)) return;
      saved.turns.push(turn);
      saved.updatedAt = Date.now();
      await api.conversationSave(saved);
    });
    offlineWrites.set(conversationId, next);
    next.catch(() => {}).finally(() => { if (offlineWrites.get(conversationId) === next) offlineWrites.delete(conversationId); });
  }
  document.addEventListener('hermit-dag-report', event => {
    const { run, node, receipt, pr } = event.detail ?? {};
    if (!run?.parentConversationId) return;
    const turn = makeSystemTurn({ run, node, receipt, pr, summaryLine: node ? (node.summaryLine || window.hermitDag?.summaryLine?.(node) || node.status) : '' });
    const open = activeChats.get(run.parentConversationId);
    if (open?.isLead?.()) open.addSystemTurn(turn, run);
    else if (!open) appendOffline(run.parentConversationId, turn);
  });
  document.addEventListener('hermit-dag-change', () => {
    for (const chat of activeChats.values()) if (chat.isLead?.()) chat.refreshPlanCards();
  });
  // 대화를 복사해서 채팅으로 여는 것은 대화 연결만 할 줄 안다. 터미널에서 옮겨 오는 길은 아직 Codex만 있다.
  const canCopy = provider => provider === 'codex' && talkEnabled(provider);
  window.hermitAgentChat = { canCopy, open: openAgentChatTab, openLead, chooseLead, activeChats };
}
