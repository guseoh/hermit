// M3: Orca 스타일 네이티브 채팅 UI 탭(Claude stream-json / Codex exec --json) + [채팅 | 터미널] 무손실 전환
// + 턴별 자동 Git 체크포인트 1클릭 복구 + 크로스 에이전트 인계 + 공용 @멘션·/프리셋·대기열.
import { parseMarkdownBlocks, renderInlineNodes, computeBlockPatch, isNearBottom } from '../core/chat-markdown.mjs';
import { classifyToolStep, formatWorkBlockSummary, tailLines, deliveryStatusLabel, resolveToolHierarchy } from '../core/chat-workblock.mjs';
import { formatShortTokens } from '../core/composer-rules.mjs';
import { composePayload, createPromptQueue } from '../core/composer-queue.mjs';
import { UUID_RE } from '../core/agent-actions.mjs';
import { mergeMessageText } from '../core/chat-turn-text.mjs';
import { createComposerBar } from './composer-bar.mjs';
import { chatProviderKind, describeProvider, unsupportedNotes, approvalCard, expire as expireApproval, confirmFirstSend } from './provider-ui.mjs';
const chatProviderName = name => name === 'codex' ? 'Codex' : name === 'claude' || !name ? 'Claude' : (describeProvider(name)?.label ?? name);
import { renderPlanCard, renderSystemTurn } from './plan-card.mjs';
import { planCardModel, latestPlanTurnId, formatPlanChecklist, makeSystemTurn, pendingReportBlock, composeLeadPrompt, normalizeLead, wantsAutoFollowUp } from '../core/lead-chat.mjs';
import { leadInstructions } from '../core/plan-fence.mjs';
import { formatHandoffV2 } from '../agents/handoff-format.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const activeChats = new Map(); // chatId -> controller
  const CHAT_QUEUE_KEY = 'hermit-chat-queue-v1';

  function loadPersistedChatQueues() {
    try {
      const raw = JSON.parse(localStorage.getItem(CHAT_QUEUE_KEY) ?? '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch { return {}; }
  }

  function savePersistedChatQueue(convId, items) {
    if (!convId) return;
    const all = loadPersistedChatQueues();
    const list = (Array.isArray(items) ? items : []).map(it => ({
      text: String(it?.text ?? ''),
      attachments: Array.isArray(it?.attachments) ? it.attachments : []
    })).filter(it => it.text || it.attachments.length);
    if (list.length) all[convId] = list.slice(0, 20);
    else delete all[convId];
    try { localStorage.setItem(CHAT_QUEUE_KEY, JSON.stringify(all)); } catch {}
  }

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
        openAgentChatTab({ conversationId: item.id, provider: item.provider, cwd: item.cwd, name: item.title });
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
    if (!/^(diff|patch)$/i.test(block.lang) || block.code.length > 80000) {
      code.textContent = block.code;
      return;
    }
    const lines = block.code.split('\n');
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

  function createMarkdownBlockNode(block) {
    if (block.type === 'code') {
      const wrap = document.createElement('div');
      wrap.className = 'chat-code-block';
      wrap.dataset.lang = block.lang;
      const head = document.createElement('div');
      head.className = 'chat-code-head';
      const lang = document.createElement('span');
      lang.textContent = block.lang;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'chat-code-copy';
      copyBtn.textContent = '복사';
      wrap._codeText = block.code;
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
    if (block.type === 'heading') {
      const h = document.createElement('h' + Math.min(4, block.level + 1));
      h.className = 'chat-md-heading';
      h.append(renderInlineNodes(document, block.text));
      return h;
    }
    if (block.type === 'list') {
      const ul = document.createElement('ul');
      ul.className = 'chat-md-list';
      for (const item of block.items) {
        const li = document.createElement('li');
        li.append(renderInlineNodes(document, item));
        ul.append(li);
      }
      return ul;
    }
    if (block.type === 'quote') {
      const bq = document.createElement('blockquote');
      bq.className = 'chat-md-quote';
      bq.append(renderInlineNodes(document, block.text));
      return bq;
    }
    const p = document.createElement('p');
    p.className = 'chat-md-para';
    p.append(renderInlineNodes(document, block.text));
    return p;
  }

  // U3-D: 앞선 확정 블록 DOM은 그대로 재사용하고 마지막·변경된 블록만 갱신한다.
  function renderMarkdownInto(container, text, cache) {
    const blocks = parseMarkdownBlocks(text);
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
      if (existing && block.type === 'code' && existing.classList?.contains('chat-code-block') && existing.dataset.lang === block.lang && existing._codeEl) {
        paintCode(existing._codeEl,block);
        existing._codeText = block.code;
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

  function normalizeIssueState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const repoRaw = typeof raw.repo === 'string' ? raw.repo.trim() : (typeof raw.repository === 'string' ? raw.repository.trim() : '');
    const number = Number(raw.number);
    const url = typeof raw.url === 'string' ? raw.url.trim() : '';
    const fetchedAt = Number(raw.fetchedAt);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repoRaw) || repoRaw.split('/').some(part => part === '.' || part === '..') ||
        !Number.isSafeInteger(number) || number < 1 || !Number.isFinite(fetchedAt)) return null;
    const repo = repoRaw.toLowerCase();
    if (url.toLowerCase() !== `https://github.com/${repo}/issues/${number}`) return null;
    return { repo, number, url, fetchedAt };
  }

  function openAgentChatTab({ conversationId = null, provider = 'claude', cwd, sessionId = null, name, area = workAreaFor(), initialPrompt = '', lead = null, issue = null } = {}) {
    // T25: 내장 claude·codex와 설정에서 등록한 외부 공급자. agy는 터미널 전용이라 이유를 보인다.
    const providerKind = chatProviderKind(provider);
    if (!providerKind) {
      toast(describeProvider('agy')?.reason ?? '네이티브 채팅 UI는 Claude Code·Codex와 등록한 외부 공급자를 지원합니다. (agy 등은 터미널 + 스마트 컴포저를 사용하세요)', { kind: 'info', timeout: 3500 });
      return null;
    }
    const external = providerKind === 'external';
    // 이미 같은 대화가 열려 있으면 그 탭으로 이동한다.
    if (conversationId && activeChats.has(conversationId)) {
      const existing = activeChats.get(conversationId);
      if (existing.tab?.workArea) activateWorkAreaTab(existing.tab);
      return existing;
    }
    let workCwd = cwd || currentPane()?.promptDirectory || currentPane()?.cwd || '';
    const chatId = conversationId || crypto.randomUUID();
    const createdAt = Date.now();
    const providerLabel = provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : (describeProvider(provider)?.label ?? provider);
    const spaceName = workCwd ? workCwd.split(/[\\/]/).filter(Boolean).at(-1) : '';
    // U5-E 리드: 계획만 내는 채팅. 권한 기본값은 plan(읽기 전용), 결과는 시스템 턴으로 돌아온다.
    let leadState = lead ? normalizeLead(lead === true ? {} : lead) : null;
    let issueState = normalizeIssueState(issue);
    let tabTitle = name || (leadState ? (issueState ? `리드 · #${issueState.number}` : `리드 · ${spaceName || providerLabel}`) : `${providerLabel} 채팅` + (spaceName ? ` · ${spaceName}` : ''));

    let currentSessionId = sessionId;
    let sessionFolder = sessionId ? workCwd : null;
    let permissionMode = leadState ? 'plan' : 'default'; // 'default' | 'plan' | 'acceptEdits' | 'claude-auto' | 'auto'
    let selectedModel = null;
    let selectedEffort = null;
    let selectedBranch = '';
    let useWorktree = false;
    let worktreeCreated = false;
    let streaming = false;
    let currentTurn = null;
    let saveTimer = null;
    const turns = []; // { id, userText, attachments, checkpoint, assistantText, tools: [], status, startedAt, durationMs }
    const queue = createPromptQueue();
    let queueSendFailed = false;

    function snapshotConversation() {
      const firstTitle = turns.find(t => t.role !== 'system')?.userText ? turns[0].userText.split(/\r?\n/, 1)[0].trim().slice(0, 60) : '';
      return {
        version: 1,
        id: chatId,
        title: name || firstTitle || tabTitle,
        provider,
        model: selectedModel,
        effort: selectedEffort,
        permission: permissionMode,
        cwd: workCwd,
        worktree: useWorktree,
        sessionId: currentSessionId,
        createdAt,
        updatedAt: Date.now(),
        ...(leadState ? { lead: leadState } : {}),
        ...(issueState ? { issue: issueState } : {}),
        turns: turns.map(t => ({
          id: t.id,
          userText: t.userText,
          attachments: t.attachments,
          at: t.startedAt ?? Date.now(),
          delivery: t.delivery ?? null,
          checkpoint: t.checkpoint,
          assistantText: t.assistantText,
          tools: t.tools,
          usage: t.usage ?? null,
          durationMs: t.durationMs ?? 0,
          status: t.status,
          ...(t.errorMessage ? { errorMessage: t.errorMessage } : {}),
          ...(t.role === 'system' ? { role: 'system', report: t.report ?? '', forwarded: Boolean(t.forwarded), receiptRef: t.receiptRef ?? null } : {}),
          ...(t.plan ? { plan: t.plan } : {})
        }))
      };
    }

    function saveConversationNow() {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (!api.conversationSave) return;
      if (!turns.length && !currentSessionId && !issueState) return;
      api.conversationSave(snapshotConversation()).catch(() => {});
    }

    function scheduleConversationSave() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveTimer = null; saveConversationNow(); }, 500);
    }

    function syncSessionWatch() {
      window.hermitSessions?.watch?.({
        chatId,
        provider,
        sessionId: currentSessionId,
        cwd: workCwd,
        startedAt: createdAt,
        active: streaming
      });
    }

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
    metaEl.title = workCwd;
    const sessionPill = document.createElement('span');
    sessionPill.className = 'chat-session-pill';
    const syncSessionPill = () => {
      sessionPill.textContent = currentSessionId ? '세션 ' + currentSessionId.slice(0, 8) : '새 대화';
      sessionPill.title = currentSessionId || '첫 메시지를 보내면 세션 ID가 연결됩니다';
    };
    syncSessionPill();
    titleGroup.append(brand, titleEl, metaEl, sessionPill);

    const headerActions = document.createElement('div');
    headerActions.className = 'chat-tab-actions';

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'chat-hdr-btn';
    switchBtn.textContent = '터미널로 전환';
    switchBtn.title = '같은 세션 ID를 유지한 채 터미널(TUI) 모드로 전환';
    switchBtn.onclick = async () => {
      if (streaming || queue.list(chatId).length) {
        toast('진행 중인 요청과 대기열을 먼저 확인하세요.', {kind:'info'});
        return;
      }
      const targetArea = tab.workArea ?? workAreaFor();
      const folder = workCwd;
      const id = currentSessionId;
      const resume = folder && sessionFolder === folder && UUID_RE.test(id ?? '') && ['claude','codex'].includes(provider);
      const keep = !resume || composerBar.getValue() || composerBar.getAttachments().length;
      switchBtn.disabled = true;
      try {
        const accepted = await confirmAction({
          title:resume ? '세션을 터미널로 이어서 열까요?' : '새 터미널을 열까요?',
          target:providerLabel + ' · ' + (folder || '기본 폴더'),
          result:keep ? '채팅과 미전송 초안을 유지합니다. 입력은 전달하지 않습니다.' : '현재 채팅 탭을 터미널로 전환합니다.',
          confirmLabel:resume ? '이어서 열기' : '새로 열기'
        });
        if (!accepted || streaming || currentSessionId !== id || workCwd !== folder || queue.list(chatId).length || !activeChats.has(chatId)) return;
        const resumeSpec = resume ? { id } : undefined;
        await openWorkspace(workCwd || undefined, provider, resumeSpec, undefined, targetArea);
        if (keep || composerBar.getValue() || composerBar.getAttachments().length) return;
        removeWorkAreaTab(tab);
        activeChats.delete(chatId);
        toast(`${providerLabel} 터미널(TUI) 모드로 전환했습니다.`, { kind: 'info', timeout: 2200 });
      } catch (error) { report(error); }
      finally { switchBtn.disabled = false; }
    };

    const handoffBtn = document.createElement('button');
    handoffBtn.type = 'button';
    handoffBtn.className = 'chat-hdr-btn';
    handoffBtn.textContent = '다른 에이전트로 인계';
    handoffBtn.title = '현재 대화 요약과 변경사항을 다른 에이전트에게 넘겨 오른쪽 분할로 열기';
    handoffBtn.onclick = () => {
      const rect = handoffBtn.getBoundingClientRect();
      const targets = ['claude', 'codex'].filter(p => p !== provider);
      showContextMenu([
        ...targets.map(other => [
          (other === 'claude' ? 'Claude Code' : 'Codex') + ' 채팅으로 인계 (오른쪽 분할)',
          () => handoffTo(other)
        ]),
        ['agy 터미널로 인계 (오른쪽 분할)', () => handoffTo('agy')]
      ], rect.left, rect.bottom + 4, '에이전트 인계');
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
        () => openAgentChatTab({ conversationId: it.id, provider: it.provider, cwd: it.cwd, name: it.title })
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
      if (!leadState) return;
      leadState.autoFollowUp = leadState.autoFollowUp === 'run-end' ? 'off' : 'run-end';
      syncLeadUi();
      scheduleConversationSave();
    };
    // U6-C(D4): 리드 CLI가 hermit 명령(-Parent·prompt·tail·wait)으로 이 리드의 스레드만 다룸. 기본 끔.
    const capBtn = document.createElement('button');
    capBtn.type = 'button';
    capBtn.className = 'chat-hdr-btn lead-cap-toggle';
    capBtn.onclick = () => {
      if (!leadState) return;
      leadState.cliControl = !leadState.cliControl;
      syncLeadUi();
      scheduleConversationSave();
      toast(leadState.cliControl ? '다음 턴부터 리드 CLI가 이 리드의 스레드만 hermit 명령으로 다룰 수 있습니다.' : '다음 턴부터 리드 CLI의 스레드 조작 권한을 거둡니다.', { kind: 'info', timeout: 4000 });
    };
    function syncLeadUi() {
      followBtn.hidden = !leadState;
      capBtn.hidden = !leadState;
      host.classList.toggle('lead-chat', Boolean(leadState));
      if (leadState) header.hidden = false;
      if (!leadState) return;
      followBtn.textContent = leadState.autoFollowUp === 'run-end' ? '끝나면 자동 보고: 켬' : '끝나면 자동 보고: 끔';
      followBtn.title = '켜면 DAG 실행이 끝나거나 막혔을 때 스레드 결과를 리드에 한 번 자동으로 보냅니다(사용량을 씁니다).';
      capBtn.textContent = leadState.cliControl ? 'CLI 스레드 제어: 켬' : 'CLI 스레드 제어: 끔';
      capBtn.title = '켜면 리드 CLI에 이 리드의 스레드만 다룰 수 있는 토큰(HERMIT_CAP)을 줍니다. 다른 터미널·다른 리드의 스레드는 다루지 못합니다.';
    }
    headerActions.append(followBtn, capBtn, recentBtn, switchBtn, handoffBtn);
    // 외부 공급자: 터미널(TUI)이 없고 인계는 내장 에이전트로만 간다. 세션 칩 대신 '외부' 표시.
    if (external) { switchBtn.hidden = true; sessionPill.textContent = '외부 ' + (describeProvider(provider)?.kind === 'cli' ? 'CLI' : 'API'); }
    header.append(titleGroup, headerActions);
    header.hidden = Boolean(window.hermitWorkspaceContext && !leadState && !external);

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
    if (leadState) {
      emptyTitle.textContent = `${providerLabel} 리드`;
      emptySub.textContent = '할 일을 적으면 리드가 저장소를 읽고 계획을 냅니다. 계획 카드에서 승인해야 노드별 터미널(스레드)이 시작되고, 결과는 이 대화에 돌아옵니다.';
    }
    if (external) emptySub.textContent = '외부 공급자 채팅입니다. 처음 보낼 때 대상과 보낼 범위를 확인합니다. 도구 요청은 승인 카드로 묻고, 답이 없으면 거절합니다.';
    emptyState.append(emptyTitle, emptySub);
    if (external) {
      const notes = document.createElement('ul');
      notes.className = 'provider-notes';
      for (const text of unsupportedNotes(provider)) { const li = document.createElement('li'); li.textContent = text; notes.append(li); }
      emptyState.append(notes);
    }
    if (!leadState) {
      // v2 C1: 2×2 시작 카드(제목 + 한 줄 설명) + 바로 이어 열 최근 대화 3개. 폴더·브랜치·변경 수는 제목 아래 한 줄에만 둔다.
      const starters = document.createElement('div');
      starters.className = 'chat-starters';
      const fillPrompt = prompt => {
        if (!composerBar.getValue()) {
          composerBar.setValue(prompt);
          composerBar.textarea.dispatchEvent(new Event('input', {bubbles:true}));
        }
        composerBar.focus();
      };
      const changedHint = document.createElement('span');
      for (const [label, hint, symbol, action] of [
        ['변경된 코드 리뷰', changedHint, 'changes', () => fillPrompt('현재 작업 폴더의 변경을 검토하고 파일과 줄 번호를 근거로 문제를 알려줘.')],
        ['실패한 테스트 분석', '원인과 재현 방법', 'results', () => fillPrompt('최근 실패의 원인과 재현 방법을 분석해 줘.\n')],
        ['프로젝트 구조 파악', '진입점과 주요 모듈', 'files', () => fillPrompt('프로젝트의 진입점과 주요 모듈의 관계를 설명해 줘.')],
        ['다른 에이전트로 인계', '대화를 이어 맡기기', 'activity', event => handoffBtn.onclick?.(event)]
      ]) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'chat-starter-card';
        const icon = window.hermitGlyphs?.toolIcon(symbol);
        if (icon) card.append(icon);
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
      changedHint.textContent = '작업 폴더의 변경';
      const mark = document.createElement('div');
      mark.className = 'chat-start-brand';
      mark.append(brand.cloneNode(true));
      emptyTitle.textContent = providerLabel + '와 새 작업 시작';
      const folderLabel = (workCwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '작업 폴더 미지정';
      const branchLabel = selectedBranch || (typeof gitHeadFor === 'function' ? gitHeadFor(workCwd)?.branch : '');
      const briefing = [folderLabel, branchLabel].filter(Boolean);
      emptySub.textContent = briefing.join(' · ');
      emptySub.title = workCwd || '작업 폴더 미지정';
      // 변경 파일 수는 git 상태를 한 번 읽어 채운다(실패하면 그대로 둔다).
      if (workCwd && api.gitStatus) {
        api.gitStatus(workCwd).then(snapshot => {
          const count = new Set((snapshot?.files ?? []).map(file => file.name)).size;
          if (!snapshot?.root) return;
          emptySub.textContent = [...briefing, count ? `변경 ${count}파일` : '변경 없음'].join(' · ');
          changedHint.textContent = count ? `${count}개 파일 검토` : '변경 없음';
        }).catch(() => {});
      }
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
      recentAll.onclick = () => showRecentChatsDialog();
      recentHead.append(recentTitle, recentAll);
      const recentList = document.createElement('div');
      recentList.className = 'chat-recent-list';
      recent.append(recentHead, recentList);
      (api.conversationList?.() ?? Promise.resolve([])).then(list => {
        const items = (Array.isArray(list) ? list : []).filter(it => it?.id && it.id !== chatId).slice(0, 3);
        if (!items.length) return;
        recentList.replaceChildren(...items.map(it => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'chat-recent-row';
          const name = document.createElement('span');
          name.className = 'chat-recent-name';
          name.textContent = it.title || '새 대화';
          const meta = document.createElement('span');
          meta.className = 'chat-recent-meta';
          const folder = (it.cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || '';
          meta.textContent = [chatProviderName(it.provider), folder].filter(Boolean).join(' · ');
          row.title = it.cwd || '';
          row.append(name, meta);
          row.onclick = () => openAgentChatTab({ conversationId: it.id, provider: it.provider, cwd: it.cwd, name: it.title });
          return row;
        }));
        recent.hidden = false;
      }).catch(() => {});
      emptyState.append(starters, recent);
    }
    timeline.append(emptyState);

    // U3-D: 바닥에서 40px 초과로 올라가 있을 때 새 내용이 오면 표시하는 점프 버튼
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'chat-scroll-jump';
    jumpBtn.textContent = '아래로 ↓ 새 내용';
    jumpBtn.hidden = true;
    jumpBtn.onclick = () => {
      timeline.scrollTop = timeline.scrollHeight;
      jumpBtn.hidden = true;
    };
    timeline.addEventListener('scroll', () => {
      if (isNearBottom(timeline, 40)) jumpBtn.hidden = true;
    }, { passive: true });
    timelineWrap.append(timeline, jumpBtn);

    // ── 하단 입력(U4-A 공용 컴포저 바) ──────────────────────────────────
    const footer = document.createElement('div');
    footer.className = 'chat-composer';

    const composerBar = createComposerBar({
      mode: 'chat',
      placeholder: '메시지 보내기 · / 프리셋 · @ 첨부',
      getContext: () => ({
        provider,
        cwd: workCwd,
        branch: selectedBranch,
        worktree: useWorktree,
        model: selectedModel,
        effort: selectedEffort,
        permission: permissionMode,
        session: window.hermitSessions?.get?.(chatId) ?? null,
        streaming,
        busy: streaming,
        disabled: false,
        pane: null
      }),
      onSubmit: ({ text, attachments: atts }) => {
        if (streaming) {
          queue.enqueue(chatId, { text, attachments: [...atts] });
          renderQueueBar();
          return true;
        }
        dispatchTurn(text, atts);
        return true;
      },
      onAbort: () => api.chatAbort?.(chatId).catch(report),
      onConfigChange: patch => {
        if (patch.model !== undefined) selectedModel = patch.model;
        if (patch.effort !== undefined) selectedEffort = patch.effort;
        if (patch.permission !== undefined) permissionMode = patch.permission;
        if (patch.cwd !== undefined) {
          workCwd = patch.cwd;
          tab.cwd = workCwd;
          window.hermitWorkspaceContext?.sync(tab.workArea);
          metaEl.textContent = workCwd.split(/[\\/]/).filter(Boolean).at(-1) || workCwd;
          metaEl.title = workCwd;
          selectedBranch = '';
        }
        if (patch.branch !== undefined) selectedBranch = patch.branch;
        if (patch.worktree !== undefined) useWorktree = Boolean(patch.worktree);
        scheduleConversationSave();
        composerBar.sync();
      },
      onOpenSession: anchor => {
        const session = window.hermitSessions?.get?.(chatId) ?? null;
        window.hermitSessionPopover?.open?.({
          anchor,
          mode: 'chat',
          provider,
          session,
          sessionId: currentSessionId || session?.sessionId || null
        });
      }
    });
    const textarea = composerBar.textarea;
    textarea.placeholder = providerLabel + '에게 메시지 보내기 · / 프리셋 · @ 첨부';
    const queueBar = composerBar.queueBar;
    const checklist = document.createElement('div');
    checklist.className = 'chat-plan-checklist';
    checklist.hidden = true;
    // v2 D3: 한 줄 요약을 누르면 오른쪽 '실행' 탭(작업 흐름)을 연다.
    checklist.setAttribute('role', 'button');
    checklist.tabIndex = 0;
    const openFlow = () => { if (typeof openReview === 'function') openReview('execution'); };
    checklist.addEventListener('click', openFlow);
    checklist.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openFlow(); } });
    const modelMark = window.hermitGlyphs?.agentTile(provider,{size:16,tile:false});
    if (modelMark) composerBar.el.querySelector('.run-model')?.prepend(modelMark);
    footer.append(checklist, composerBar.el);
    // Preview only the current editable draft. Never construct a conversation turn.
    const draft = document.createElement('section');
    draft.className = 'chat-draft-preview';
    draft.hidden = true;
    emptyState.after(draft);
    function syncDraftPreview() {
      const text = composerBar.getValue();
      const blocks = !turns.length && !leadState && !external && text.length <= 80000 && text.includes('```diff')
        ? parseMarkdownBlocks(text) : [];
      const index = blocks.findLastIndex(b => b.type === 'code' && b.lang === 'diff');
      draft.hidden = index < 0;
      if (!turns.length && !leadState && !external) emptyState.hidden = !draft.hidden;
      if (draft.hidden) { draft.replaceChildren(); return; }
      const label = document.createElement('strong');
      label.textContent = '전송 전 변경 미리보기';
      const card = createMarkdownBlockNode(blocks[index]);
      const first = text.lastIndexOf('```diff');
      const file = text.slice(0,first).trimEnd().split('\n').at(-1);
      if (file && file.length < 240) card.querySelector('.chat-code-head span').textContent = file;
      draft.replaceChildren(label,card);
    }
    composerBar.textarea.addEventListener('input',syncDraftPreview);
    host.append(header, timelineWrap, footer);

    async function restoreTurnCheckpoint(turn, btn) {
      if (!turn.checkpoint?.ref || !workCwd) return;
      btn.disabled = true;
      try {
        const preview = await api.checkpointPreview(workCwd, chatId, turn.checkpoint.ref);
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
        await api.checkpointRestore(workCwd, chatId, turn.checkpoint.ref, preview.tree);
        toast('이 턴 시작 전 상태로 작업 폴더를 복구했습니다.', { kind: 'info', timeout: 2600 });
      } catch (error) {
        report(error);
      } finally {
        btn.disabled = false;
      }
    }

    // U3-D: 스트리밍 델타를 프레임당 1회(requestAnimationFrame)로 모아 그린다.
    let renderRafId = null;
    const pendingRenderTurns = new Set();

    function scheduleTurnRender(turn) {
      pendingRenderTurns.add(turn);
      if (renderRafId !== null) return;
      renderRafId = requestAnimationFrame(() => {
        renderRafId = null;
        const batch = [...pendingRenderTurns];
        pendingRenderTurns.clear();
        for (const t of batch) renderTurnDom(t, { fromStream: true });
      });
    }

    function flushTurnRender(turn, opts = {}) {
      if (renderRafId !== null) {
        cancelAnimationFrame(renderRafId);
        renderRafId = null;
      }
      pendingRenderTurns.delete(turn);
      for (const other of pendingRenderTurns) renderTurnDom(other, { fromStream: true });
      pendingRenderTurns.clear();
      renderTurnDom(turn, opts);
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
        cwd: workCwd || targetPane.cwd || '',
        pinned: true,
        source: 'chat'
      };
      targetPane.records.push(rec);
      if (typeof openReview === 'function') openReview('results');
      if (typeof renderResults === 'function') renderResults();
      toast('결과 패널에 고정했습니다.', { kind: 'info', timeout: 1800 });
    }

    function syncTurnToolsDom(turn) {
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
        det.open = isRunning || hasError;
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
      if (!isRunning && !turn._autoCollapsed && !hasError && !turn._userToggledWork) {
        turn.toolsDetails.open = false;
        turn._autoCollapsed = true;
      }
      if (hasError && !turn._autoExpandedError) {
        turn.toolsDetails.open = true;
        turn._autoExpandedError = true;
      }

      const workState = isRunning ? 'working' : (hasError ? 'failed' : 'done');
      if (turn._lastWorkState !== workState) {
        turn._lastWorkState = workState;
        turn.toolsDetails.dataset.state = workState;
        if (window.hermitGlyphs?.stateIconSvg) {
          turn.toolsIconSlot.replaceChildren(window.hermitGlyphs.stateIconSvg(workState, { size: 14 }));
        }
      }
      const elapsed = isRunning ? Math.max(0, Date.now() - (turn.startedAt ?? Date.now())) : (turn.durationMs ?? 0);
      turn.toolsTextSlot.textContent = formatWorkBlockSummary(turn.tools, { running: isRunning, durationMs: elapsed });
      turn.toolsToggleHint.textContent = turn.toolsDetails.open ? '접기' : '펼치기';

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
          const stState = t.done ? (t.isError ? 'failed' : 'done') : 'working';
          if (window.hermitGlyphs?.stateIconSvg) {
            entry.meta.append(window.hermitGlyphs.stateIconSvg(stState, { size: 12 }));
          }
          if (t.endedAt && t.startedAt) {
            const ms = Math.max(0, t.endedAt - t.startedAt);
            const dur = document.createElement('span');
            dur.className = 'chat-step-dur';
            dur.textContent = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
            entry.meta.append(dur);
          }
        }

        if (step.kind === 'edit' && t.done && !t.isError && !entry.preview) {
          const change = editPreview(t.input);
          if (change) {
            const preview = createMarkdownBlockNode({type:'code',lang:'diff',code:change.code});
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
          entry.pinBtn.onclick = () => pinToolOutputToResults(step, t);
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

    function renderTurnDom(turn, { forceScroll = false, fromStream = false } = {}) {
      const hasSelection = (() => {
        const sel = window.getSelection?.();
        return Boolean(sel && !sel.isCollapsed && timeline.contains(sel.anchorNode));
      })();
      const stickToBottom = forceScroll || (!hasSelection && isNearBottom(timeline, 40));
      if (turn.role === 'system') {
        emptyState.hidden = true;
        const row = renderSystemTurn(turn, { onShow: () => showReceiptNode(turn), onContract: () => showReceiptReport(turn) });
        if (turn.el) turn.el.replaceWith(row);
        else timeline.append(row);
        turn.el = row;
        if (stickToBottom) timeline.scrollTop = timeline.scrollHeight;
        return;
      }
      if (!turn.el) {
        emptyState.hidden = true;
        draft.hidden = true;
        const date = new Date(turn.startedAt || turn.at || Date.now());
        const day = date.toLocaleDateString('ko-KR',{month:'long',day:'numeric',year:'numeric'});
        if (timeline.dataset.day !== day) {
          const separator = document.createElement('div');
          separator.className = 'chat-day';
          separator.textContent = day;
          timeline.append(separator);
          timeline.dataset.day = day;
        }
        const wrap = document.createElement('article');
        wrap.className = 'chat-turn';
        wrap.dataset.turnId = turn.id;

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

        const asstMsg = document.createElement('div');
        asstMsg.className = 'chat-assistant-body';
        const author = document.createElement('strong');
        author.className = 'chat-author';
        const logo = window.hermitGlyphs?.agentTile(provider,{size:21,tile:false});
        if (logo) author.append(logo);
        const stamp = document.createElement('time');
        stamp.textContent = date.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
        author.append(providerLabel,stamp);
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
        timeline.append(wrap);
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
        const timeStr = new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
        const deliv = turn.delivery || deliveryStatusLabel(turn);
        const metaText = `${timeStr} · ${deliv}`;
        if (turn.userMeta.textContent !== metaText) turn.userMeta.textContent = metaText;
      }

      // 도구 호출 작업 블록 (펼침 상태 보존)
      syncTurnToolsDom(turn);

      if (turn.assistantText) {
        turn.mdCache = renderMarkdownInto(turn.mdHost, turn.assistantText, turn.mdCache);
      } else {
        let placeholderText = '';
        if (turn.status === 'error') placeholderText = turn.errorMessage || '오류가 발생했습니다.';
        else if (turn.status === 'aborted') placeholderText = '(사용자가 응답 생성을 중단했습니다.)';
        if (placeholderText) {
          turn.mdHost.textContent = placeholderText;
          turn.mdCache = { keys: [], nodes: [], placeholder: true };
        } else if (turn.mdCache.placeholder) {
          turn.mdHost.replaceChildren();
          turn.mdCache = { keys: [], nodes: [], placeholder: false };
        }
      }

      if (leadState) syncPlanCard(turn);

      // U4-C 턴 바닥 줄(고정폭 11px): 입력 18.2k · 출력 1.1k · 이 턴 전으로 · 답 복사
      const inTok = turn.usage?.input ?? turn.usage?.input_tokens ?? null;
      const outTok = turn.usage?.output ?? turn.usage?.output_tokens ?? null;
      const footSig = `${turn.tools.findLast(tool => !tool.done)?.id || ''}|${turn.tools.length}|${turn.status}|${inTok ?? ''}|${outTok ?? ''}|${Boolean(turn.assistantText)}|${Boolean(turn.checkpoint?.ref)}|${turn === turns.at(-1)}`;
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
          const current = turn.tools.findLast(tool => !tool.done);
          const step = current && classifyToolStep(current);
          s.classList.add('chat-progress-label');
          s.textContent = step ? [step.target,step.verb,'진행 중'].filter(Boolean).join(' ') : '응답 생성 중…';
          items.unshift(s);
        } else if (turn.status === 'error') {
          const s = document.createElement('span');
          s.className = 'chat-foot-meta error';
          s.textContent = '오류';
          items.push(s);
        } else if (turn.status === 'aborted') {
          const s = document.createElement('span');
          s.className = 'chat-foot-meta';
          s.textContent = '중단됨';
          items.push(s);
        }
        if (turn.checkpoint?.ref && turn.status !== 'streaming') {
          const undoBtn = document.createElement('button');
          undoBtn.type = 'button';
          undoBtn.className = 'chat-foot-link undo';
          undoBtn.textContent = '이 턴 전으로';
          undoBtn.title = '이 프롬프트를 보내기 직전의 Git 워킹트리 스냅샷으로 안전 복구';
          undoBtn.onclick = () => restoreTurnCheckpoint(turn, undoBtn);
          items.push(undoBtn);
        }
        if (turn.assistantText) {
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
        if (turn === turns.at(-1) && turn.status === 'done' && !leadState) {
          if (turn.checkpoint?.ref && typeof openReview === 'function') {
            const diffBtn = document.createElement('button');
            diffBtn.type = 'button';
            diffBtn.className = 'chat-foot-link';
            diffBtn.textContent = '변경 보기';
            diffBtn.title = '오른쪽 패널의 변경 목록을 엽니다';
            diffBtn.onclick = () => openReview('changes');
            items.push(diffBtn);
          }
          if (!handoffBtn.hidden) {
            const passBtn = document.createElement('button');
            passBtn.type = 'button';
            passBtn.className = 'chat-foot-link';
            passBtn.textContent = '인계';
            passBtn.title = '이 대화를 다른 에이전트에게 이어 맡깁니다';
            passBtn.onclick = event => handoffBtn.onclick?.(event);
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

      if (stickToBottom) {
        timeline.scrollTop = timeline.scrollHeight;
        jumpBtn.hidden = true;
      } else if (fromStream || turn.status === 'streaming') {
        jumpBtn.hidden = false;
      }
    }

    function renderQueueBar() {
      const items = queue.list(chatId);
      savePersistedChatQueue(chatId, items);
      if (!items.length) {
        queueSendFailed = false;
        queueBar.hidden = true;
        queueBar.replaceChildren();
        queueBar.title = '';
        return;
      }
      queueBar.hidden = false;
      queueBar.title = '대화 ID 기준으로 저장되며 다시 열면 일시정지 상태로 복원됩니다';
      const paused = queue.isPaused(chatId);
      const head = document.createElement('span');
      head.className = 'composer-queue-head';
      head.textContent = queueSendFailed
        ? `대기열 ${items.length} · 보내지 못함`
        : paused ? `대기열 ${items.length} (일시정지)` : `대기열 ${items.length}`;
      const chips = document.createElement('div');
      chips.className = 'composer-queue-chips';
      for (const item of items) {
        const chip = document.createElement('span');
        chip.className = 'composer-chip queue';
        chip.textContent = item.text.split(/\r?\n/, 1)[0].slice(0, 32);
        chip.title = item.text;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'composer-chip-rm';
        rm.textContent = '×';
        rm.onclick = () => { queue.remove(chatId, item.id); renderQueueBar(); };
        chip.append(rm);
        chips.append(chip);
      }
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'composer-mini-btn';
      pauseBtn.textContent = paused ? '재개' : '일시정지';
      pauseBtn.onclick = () => {
        queueSendFailed = false;
        queue.setPaused(chatId, !paused);
        renderQueueBar();
        if (paused && !streaming) drainChatQueue();
      };
      queueBar.replaceChildren(head, chips, pauseBtn);
    }

    async function drainChatQueue() {
      if (streaming) return;
      const next = queue.nextReady(chatId, 'done');
      if (next.action !== 'dispatch' || !next.item) {
        renderQueueBar();
        return;
      }
      const ok = await dispatchTurn(next.item.text, next.item.attachments);
      if (ok) {
        queueSendFailed = false;
        queue.ack(chatId, next.item.id);
      } else {
        queueSendFailed = true;
        queue.fail(chatId, next.item.id, { pause: true });
      }
      renderQueueBar();
    }

    function setStreaming(on) {
      streaming = on;
      composerBar.sync();
      notifyChatState();
    }

    // B10: 채팅도 터미널과 같은 상태(작업 중·승인 대기·완료·실패)로 사이드바·탭 기호·현황판·응답 필요에 보인다.
    // 완료·실패는 그 탭을 보고 있지 않을 때만 '확인 안 함'으로 남기고, 탭을 열면(onShow) 지운다.
    let unseenResult = null;
    let resultAt = 0;
    function chatStatus() {
      const last = turns.filter(t => t.role !== 'system').at(-1);
      if (streaming) {
        if (timeline.querySelector('.provider-approval[data-state="waiting"]')) return { state: 'waiting', waitKind: 'approval', since: last?.startedAt ?? null };
        return { state: 'working', since: last?.startedAt ?? null };
      }
      if (unseenResult) return { state: unseenResult, since: resultAt || null, unseen: true };
      return { state: 'idle', since: resultAt || last?.startedAt || null };
    }
    function notifyChatState() {
      window.scheduleTerminalList?.();
      if (typeof window.refreshTabGlyphs === 'function') requestAnimationFrame(() => window.refreshTabGlyphs());
    }
    function markResult(kind) {
      resultAt = Date.now();
      const visible = !document.hidden && tab.workArea?.current === tab;
      unseenResult = visible ? null : kind;
      notifyChatState();
    }

    async function dispatchTurn(rawText, turnAttachments) {
      const payload = composePayload(rawText, turnAttachments);
      if (!payload) return;
      // worktree가 켜져 있고 아직 만들지 않았으면 다음 턴 전에 기존 worktree-setup 흐름으로 생성한다.
      if (useWorktree && !worktreeCreated && workCwd && api.taskWorktreeCreate) {
        try {
          const created = await api.taskWorktreeCreate(workCwd, rawText.slice(0, 36) || tabTitle, chatId, selectedBranch || undefined);
          if (created?.directory) {
            if (api.worktreeSetupApply) {
              await api.worktreeSetupApply(workCwd, created.directory, {}).catch(() => {});
            }
            workCwd = created.directory;
            selectedBranch = created.branch || selectedBranch;
            worktreeCreated = true;
            tab.cwd = workCwd;
          window.hermitWorkspaceContext?.sync(tab.workArea);
            metaEl.textContent = workCwd.split(/[\\/]/).filter(Boolean).at(-1) || workCwd;
            metaEl.title = workCwd;
            composerBar.sync();
          }
        } catch (err) {
          toast('worktree를 만들지 못해 현재 폴더에서 이어갑니다: ' + (err?.message || err), { kind: 'warn', timeout: 3000 });
        }
      }
      // U5-E 리드: 첫 턴이면 리드 지시를, 모델에 아직 넘기지 않은 스레드 결과가 있으면 그 블록을 앞에 붙인다.
      let prompt = payload;
      let forwardedTurns = [];
      if (leadState) {
        const firstTurn = !currentSessionId && !turns.some(t => t.role !== 'system');
        const pending = pendingReportBlock(turns);
        prompt = composeLeadPrompt({ payload, firstTurn, instructions: firstTurn ? leadInstructions(planContext()) : '', reportBlock: pending.block });
        forwardedTurns = pending.turns;
      }
      let checkpoint = null;
      if (workCwd && api.checkpointCreate) {
        try { checkpoint = await api.checkpointCreate(workCwd, chatId, rawText.slice(0, 60)); } catch {}
      }
      const turn = {
        id: 't-' + (turns.length + 1),
        userText: rawText,
        attachments: [...turnAttachments],
        checkpoint,
        assistantText: '',
        tools: [],
        status: 'streaming',
        startedAt: Date.now(),
        durationMs: 0
      };
      const previousTurn = turns.at(-1);
      turns.push(turn);
      // 앞 턴의 "변경 보기 · 인계"는 마지막 답에만 두므로 앞 턴 하단 바를 다시 그린다.
      if (previousTurn) renderTurnDom(previousTurn);
      currentTurn = turn;
      setStreaming(true);
      flushTurnRender(turn, { forceScroll: true });
      try {
        const request = {
          chatId,
          provider,
          cwd: workCwd,
          prompt,
          sessionId: currentSessionId,
          permissionMode,
          model: selectedModel,
          effort: selectedEffort,
          executable: localStorage.getItem('agent-exe-' + provider) || undefined,
          ...(leadState ? { lead: { cliControl: leadState.cliControl === true } } : {})
        };
        // T25 외부 공급자: 권한 모드·세션·모델은 쓰지 않고, 이 탭의 지난 대화를 기록으로 넘긴다(API는 Hermit이 기록을 보낸다).
        if (external) Object.assign(request, { permissionMode: 'default', sessionId: null, model: null, effort: null, executable: undefined,
          history: turns.filter(t => t !== turn && t.role !== 'system' && t.status === 'done').slice(-20)
            .flatMap(t => [{ role: 'user', content: t.userText }, { role: 'assistant', content: t.assistantText || '' }]) });
        let sent = await api.chatSend(request);
        if (sent?.needsConfirm) {
          const answer = await confirmFirstSend(sent.needsConfirm);
          if (!answer.ok) throw new Error('보내지 않았습니다(처음 전송 확인에서 취소).');
          await api.providerConfirm(provider, answer.skip);
          sent = await api.chatSend(request);
          if (sent?.needsConfirm) throw new Error('처음 전송 확인을 저장하지 못했습니다.');
        }
        for (const sent of forwardedTurns) { sent.forwarded = true; renderTurnDom(sent); }
        syncSessionWatch();
        scheduleConversationSave();
        return true;
      } catch (error) {
        turn.status = 'error';
        turn.errorMessage = String(error?.message ?? error);
        setStreaming(false);
        currentTurn = null;
        flushTurnRender(turn);
        saveConversationNow();
        return false;
      }
    }

    function onEvent(ev) {
      if (ev.type === 'resume') {
        const last = turns.at(-1);
        if (!last || last.status !== 'streaming' || currentTurn) return;
        last.assistantText = ev.trimmed ? '— 앞부분 출력 누락 —\n\n' : '';
        last.tools = [];
        last.sawDelta = false;
        currentTurn = last;
        setStreaming(true);
        scheduleTurnRender(last);
        return;
      }
      if (ev.type === 'session' && ev.sessionId) {
        currentSessionId = ev.sessionId; sessionFolder = workCwd;
        syncSessionPill();
        syncSessionWatch();
        scheduleConversationSave();
        return;
      }
      // T25 도구 승인 카드(외부 공급자): 기본 거절, 시간이 지나면 거절.
      if (ev.type === 'approval') {
        const hasSelection = (() => {
          const sel = window.getSelection?.();
          return Boolean(sel && !sel.isCollapsed && timeline.contains(sel.anchorNode));
        })();
        const follow = !hasSelection && isNearBottom(timeline, 40);
        timeline.append(approvalCard(ev, allowed => { const sent = api.chatApprove(chatId, ev.requestId, allowed); queueMicrotask(notifyChatState); return sent; }));
        notifyChatState();
        if (follow) timeline.scrollTop = timeline.scrollHeight;
        return;
      }
      if (ev.type === 'approval-expired') {
        expireApproval(timeline.querySelector(`.provider-approval[data-request-id="${CSS.escape(ev.requestId)}"]`));
        notifyChatState();
        return;
      }
      const turn = currentTurn;
      if (!turn) return;
      if (ev.type === 'delta') {
        turn.assistantText += ev.text;
        turn.sawDelta = true;
        scheduleTurnRender(turn);
      } else if (ev.type === 'message-text') {
        turn.assistantText = mergeMessageText(turn.assistantText, ev.text, turn.sawDelta);
        scheduleTurnRender(turn);
      } else if (ev.type === 'tool-start') {
        const existing = turn.tools.find(t => t.id === ev.id);
        const parentId = typeof ev.parentId === 'string' && ev.parentId.trim()
          ? ev.parentId.trim()
          : (typeof ev.parentToolUseId === 'string' && ev.parentToolUseId.trim() ? ev.parentToolUseId.trim() : null);
        if (existing) {
          if (ev.input) existing.input = ev.input;
          if (parentId) {
            if (!existing.parentId && !existing.parentIds) existing.parentId = parentId;
            else if (existing.parentId && existing.parentId !== parentId) {
              existing.parentIds = [...new Set([existing.parentId, ...(existing.parentIds ?? []), parentId])];
            }
          }
        } else {
          turn.tools.push({
            id: ev.id,
            name: ev.name,
            input: ev.input || '',
            output: '',
            done: false,
            isError: false,
            startedAt: Date.now(),
            endedAt: null,
            ...(parentId ? { parentId } : {})
          });
        }
        scheduleTurnRender(turn);
      } else if (ev.type === 'tool-result') {
        const existing = turn.tools.find(t => t.id === ev.id) ?? turn.tools.at(-1);
        if (existing) {
          existing.output = ev.output || '';
          existing.isError = Boolean(ev.isError);
          existing.done = true;
          existing.endedAt = Date.now();
        }
        scheduleTurnRender(turn);
      } else if (ev.type === 'done') {
        if (ev.sessionId) { currentSessionId = ev.sessionId; sessionFolder = workCwd; syncSessionPill(); }
        if (!turn.assistantText && ev.resultText) turn.assistantText = ev.resultText;
        turn.status = 'done';
        turn.durationMs = ev.durationMs ?? (Date.now() - turn.startedAt);
        markResult('done');
        setStreaming(false);
        currentTurn = null;
        flushTurnRender(turn);
        if (leadState) refreshPlanCards();
        syncSessionWatch();
        saveConversationNow();
        drainChatQueue();
      } else if (ev.type === 'error') {
        turn.status = 'error';
        turn.errorMessage = ev.message || '실행 오류';
        markResult('failed');
        setStreaming(false);
        currentTurn = null;
        queue.nextReady(chatId, 'failed');
        renderQueueBar();
        flushTurnRender(turn);
        syncSessionWatch();
        saveConversationNow();
      } else if (ev.type === 'aborted') {
        turn.status = 'aborted';
        setStreaming(false);
        currentTurn = null;
        flushTurnRender(turn);
        syncSessionWatch();
        saveConversationNow();
      }
    }

    async function handoffTo(targetProvider) {
      const userTurns = turns.filter(t => t.role !== 'system');
      const initialGoal = userTurns[0]?.userText ?? '';
      const recentUserMessages = userTurns.slice(1).map(t => t.userText).filter(Boolean);
      const lastAssistantSummary = [...userTurns].reverse().find(t => t.assistantText?.trim())?.assistantText ?? '';
      const recent = userTurns.slice(-3)
        .map(t => `User: ${t.userText}\nAssistant: ${(t.assistantText || '').slice(0, 800)}`)
        .join('\n\n');

      let baseline = null;
      const firstCp = userTurns[0]?.checkpoint;
      if (firstCp?.ref && workCwd && api.checkpointPreview) {
        try {
          const preview = await api.checkpointPreview(workCwd, chatId, firstCp.ref);
          if (preview) {
            baseline = {
              sha: firstCp.commit || preview.tree || '',
              ref: firstCp.ref,
              files: [...new Set([...(preview.remove ?? []), ...(preview.added ?? []), ...(preview.restore ?? [])])].sort()
            };
          }
        } catch {}
      }
      const gitSnapshot = !baseline && workCwd && api.gitStatus
        ? await api.gitStatus(workCwd).catch(() => null)
        : null;
      const chatSession = window.hermitSessions?.get?.(chatId) ?? null;
      const rawModel = chatSession?.model || '';
      const resolvedAlias = rawModel ? (window.hermitSessions?.resolveAlias?.(provider, rawModel) ?? null) : null;
      const fromModel = rawModel && window.hermitAgents?.displayModel
        ? window.hermitAgents.displayModel(provider, rawModel, { resolved: resolvedAlias })
        : '';

      const summary = formatHandoffV2({
        taskName: tab.name || providerLabel,
        fromProvider: provider,
        fromModel,
        toProvider: targetProvider,
        cwd: workCwd,
        reason: 'chat',
        context: { initialGoal, recentUserMessages, lastAssistantSummary },
        baseline,
        gitSnapshot,
        chatExcerpt: recent,
        includeContractRequest: false
      });
      if (targetProvider === 'agy') {
        const splitPane = await newSplitTerminal(tab.workArea?.panel ?? workAreaFor().panel, 'right', workCwd, 'agy');
        if (splitPane?.running) setTimeout(() => api.input(splitPane.id, '\x1b[200~' + summary + '\x1b[201~').catch(() => {}), 800);
        return;
      }
      const leaf = document.createElement('section');
      const newArea = workArea(leaf);
      placeWorkspacePanel(leaf, tab.workArea?.panel ?? workAreaFor().panel, 'right');
      openAgentChatTab({ provider: targetProvider, cwd: workCwd, area: newArea, initialPrompt: summary });
    }

    const onSessionUpdate = event => {
      if (event.detail?.key === chatId) composerBar.sync();
    };
    document.addEventListener('hermit-session-update', onSessionUpdate);

    if (initialPrompt) { composerBar.setValue(initialPrompt); syncDraftPreview(); }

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
        profiles: runProfileNames(workCwd),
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
      const sig = JSON.stringify([latest, runInfo, turn.planOverrides ?? null, Boolean(turn.showPlanRaw), model.ok && model.hash, model.ok && model.valid, (turn.assistantText ?? '').length]);
      if (sig === turn.planSig) return;
      turn.planSig = sig;
      const card = renderPlanCard(model, { latest, run: runInfo, showRaw: Boolean(turn.showPlanRaw) }, {
        onApprove: () => approvePlan(turn, model),
        onRevise: () => { composerBar.setValue('계획을 이렇게 바꿔 주세요: '); composerBar.focus(); },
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
      if (!workCwd) { toast('리드의 작업 폴더가 없어 시작할 수 없습니다.', { kind: 'warn' }); return; }
      try {
        const run = await window.hermitDag.startDagRun({ plan: model.plan, hash: model.hash, cwd: workCwd, parentConversationId: chatId, area: tab.workArea ?? workAreaFor(), ctx: planContext() });
        turn.plan = { runId: run.id, hash: model.hash };
        leadState.runIds = [...leadState.runIds.filter(id => id !== run.id), run.id].slice(-50);
        saveConversationNow();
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
    function addSystemTurn(turn, run) {
      if (turns.some(t => t.id === turn.id)) return;
      const previousTurn = turns.at(-1);
      turns.push(turn);
      if (previousTurn) renderTurnDom(previousTurn);
      renderTurnDom(turn);
      refreshPlanCards();
      scheduleConversationSave();
      if (!wantsAutoFollowUp(leadState, run)) return;
      leadState.autoSent = [...leadState.autoSent, run.id].slice(-50);
      const text = '스레드 결과를 보고 다음에 할 일을 판단해 주세요. 계획을 바꿔야 하면 hermit-plan 펜스 전체를 다시 내 주세요.';
      if (streaming) { queue.enqueue(chatId, { text, attachments: [] }); renderQueueBar(); }
      else dispatchTurn(text, []).catch(report);
    }

    const tab = {
      id: 'chat-' + chatId,
      name: tabTitle,
      icon: provider === 'claude' ? 'claude-logo' : provider === 'codex' ? 'openai-logo' : 'sparkles',
      cwd: workCwd,
      host,
      isAgentChat: true,
      openTerminal: () => switchBtn.click(),
      chatId,
      conversationId: chatId,
      provider,
      focusEditor: () => composerBar.focus(),
      onShow: () => { if (unseenResult) { unseenResult = null; notifyChatState(); } },
      onClose: () => {
        if (renderRafId !== null) { cancelAnimationFrame(renderRafId); renderRafId = null; }
        pendingRenderTurns.clear();
        document.removeEventListener('hermit-session-update', onSessionUpdate);
        composerBar.destroy();
        if (streaming) api.chatAbort?.(chatId).catch(() => {});
        saveConversationNow();
        window.hermitSessions?.unwatch?.(chatId);
        if (leadState) api.capForget?.(chatId).catch(() => {});
        activeChats.delete(chatId);
        notifyChatState();
      }
    };

    // 저장된 대기열이 있으면 일시정지 상태로 복원한다(자동 전송 금지).
    const restoredQueue = loadPersistedChatQueues()[chatId];
    if (Array.isArray(restoredQueue) && restoredQueue.length) {
      for (const item of restoredQueue) queue.enqueue(chatId, item);
      queue.setPaused(chatId, true);
      renderQueueBar();
    }

    // 기존 conversationId로 열었을 때 저장된 대화 복원
    if (conversationId && api.conversationLoad) {
      api.conversationLoad(conversationId).then(saved => {
        if (!saved || !activeChats.has(chatId)) return;
        if (saved.sessionId) { sessionFolder = saved.provider === provider ? saved.cwd : null; currentSessionId = saved.sessionId; syncSessionPill(); }
        if (saved.permission) { permissionMode = saved.permission; }
        if (saved.lead) { leadState = normalizeLead(saved.lead); syncLeadUi(); }
        if (saved.issue) { issueState = normalizeIssueState(saved.issue); }
        if (saved.model) selectedModel = saved.model;
        if (saved.effort) selectedEffort = saved.effort;
        if (saved.worktree !== undefined) useWorktree = Boolean(saved.worktree);
        if (saved.cwd) { workCwd = saved.cwd; tab.cwd = workCwd; metaEl.textContent = workCwd.split(/[\\/]/).filter(Boolean).at(-1) || workCwd; metaEl.title = workCwd; }
        if (saved.title) { tabTitle = saved.title; tab.name = saved.title; if (tab.workArea) renderWorkArea(tab.workArea); }
        composerBar.sync();
        if (Array.isArray(saved.turns) && saved.turns.length && !turns.length) {
          for (const t of saved.turns) {
            const restoredTurn = {
              ...t,
              attachments: Array.isArray(t.attachments) ? t.attachments : [],
              tools: Array.isArray(t.tools) ? t.tools : [],
              startedAt: t.at ?? Date.now()
            };
            turns.push(restoredTurn);
            renderTurnDom(restoredTurn);
          }
          if (leadState) refreshPlanCards();
        }
        syncSessionWatch();
        resumeLiveTurn();
      }).catch(() => {});
    }

    // T22: 실행 서비스에서 이 대화의 턴이 아직 돌거나 창이 꺼진 사이 끝났으면 그 턴을 처음부터 다시 받는다.
    // 서비스가 꺼져 있거나 기록이 없으면 아무것도 하지 않는다(지금처럼 저장된 내용만 보인다).
    // 재생은 맨 앞의 resume 사건(onEvent)에서 턴을 비우고 시작한다. 기록이 없으면 사건이 오지 않는다.
    function resumeLiveTurn() {
      const last = turns.at(-1);
      if (!last || last.status !== 'streaming' || !api.chatReplay) return;
      api.chatReplay(chatId).catch(() => {});
    }

    const controller = {
      chatId, conversationId: chatId, tab, onEvent, turns, dispatchTurn, renderTurnDom, composerBar,
      isLead: () => Boolean(leadState),
      lead: () => leadState,
      issue: () => issueState,
      addSystemTurn,
      refreshPlanCards,
      status: chatStatus,
      getState: () => ({ provider, cwd: workCwd, branch: selectedBranch, sessionId: currentSessionId, permissionMode, model: selectedModel, effort: selectedEffort, worktree: useWorktree, issue: issueState }),
      setConfig: patch => {
        if (patch.model !== undefined) selectedModel = patch.model;
        if (patch.effort !== undefined) selectedEffort = patch.effort;
        if (patch.permissionMode !== undefined) permissionMode = patch.permissionMode;
        if (patch.permission !== undefined) permissionMode = patch.permission;
        if (patch.cwd !== undefined) { workCwd = patch.cwd; tab.cwd = workCwd; }
        if (patch.worktree !== undefined) useWorktree = Boolean(patch.worktree);
        scheduleConversationSave();
        composerBar.sync();
      }
    };
    activeChats.set(chatId, controller);
    if (issueState && !conversationId) saveConversationNow();
    syncLeadUi();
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
  window.hermitAgentChat = { open: openAgentChatTab, openLead, chooseLead, activeChats, showRecentDialog: showRecentChatsDialog };
}
