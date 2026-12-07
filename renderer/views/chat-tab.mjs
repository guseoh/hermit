// M3: Orca 스타일 네이티브 채팅 UI 탭(Claude stream-json / Codex exec --json) + [채팅 | 터미널] 무손실 전환
// + 턴별 자동 Git 체크포인트 1클릭 복구 + 크로스 에이전트 인계 + 공용 @멘션·/프리셋·대기열.
import { parseMarkdownBlocks, summarizeToolCalls, renderInlineNodes } from '../core/chat-markdown.mjs';
import { defaultSlashPresets, detectTrigger, composePayload, createPromptQueue } from '../core/composer-queue.mjs';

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
      openBtn.textContent = `${item.title || '새 대화'} · ${item.provider === 'codex' ? 'Codex' : 'Claude'}`;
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

  function renderMarkdownInto(container, text) {
    container.replaceChildren();
    const blocks = parseMarkdownBlocks(text);
    for (const block of blocks) {
      if (block.type === 'code') {
        const wrap = document.createElement('div');
        wrap.className = 'chat-code-block';
        const head = document.createElement('div');
        head.className = 'chat-code-head';
        const lang = document.createElement('span');
        lang.textContent = block.lang;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'chat-code-copy';
        copyBtn.textContent = '복사';
        copyBtn.onclick = async () => {
          try {
            await api.copy(block.code);
            copyBtn.textContent = '복사됨 ✓';
            setTimeout(() => { copyBtn.textContent = '복사'; }, 1200);
          } catch (error) { report(error); }
        };
        head.append(lang, copyBtn);
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = block.code;
        pre.append(code);
        wrap.append(head, pre);
        container.append(wrap);
      } else if (block.type === 'heading') {
        const h = document.createElement('h' + Math.min(4, block.level + 1));
        h.className = 'chat-md-heading';
        h.append(renderInlineNodes(document, block.text));
        container.append(h);
      } else if (block.type === 'list') {
        const ul = document.createElement('ul');
        ul.className = 'chat-md-list';
        for (const item of block.items) {
          const li = document.createElement('li');
          li.append(renderInlineNodes(document, item));
          ul.append(li);
        }
        container.append(ul);
      } else if (block.type === 'quote') {
        const bq = document.createElement('blockquote');
        bq.className = 'chat-md-quote';
        bq.append(renderInlineNodes(document, block.text));
        container.append(bq);
      } else {
        const p = document.createElement('p');
        p.className = 'chat-md-para';
        p.append(renderInlineNodes(document, block.text));
        container.append(p);
      }
    }
  }

  function openAgentChatTab({ conversationId = null, provider = 'claude', cwd, sessionId = null, name, area = workAreaFor(), initialPrompt = '' } = {}) {
    if (!['claude', 'codex'].includes(provider)) {
      toast('네이티브 채팅 UI는 Claude Code와 Codex를 지원합니다. (agy 등은 터미널 + 스마트 컴포저를 사용하세요)', { kind: 'info', timeout: 3000 });
      return null;
    }
    // 이미 같은 대화가 열려 있으면 그 탭으로 이동한다.
    if (conversationId && activeChats.has(conversationId)) {
      const existing = activeChats.get(conversationId);
      if (existing.tab?.workArea) activateWorkAreaTab(existing.tab);
      return existing;
    }
    let workCwd = cwd || currentPane()?.promptDirectory || currentPane()?.cwd || '';
    const chatId = conversationId || crypto.randomUUID();
    const createdAt = Date.now();
    const providerLabel = provider === 'claude' ? 'Claude Code' : 'Codex';
    const spaceName = workCwd ? workCwd.split(/[\\/]/).filter(Boolean).at(-1) : '';
    let tabTitle = name || `${providerLabel} 채팅` + (spaceName ? ` · ${spaceName}` : '');

    let currentSessionId = sessionId;
    let permissionMode = 'default'; // 'default' | 'plan' | 'auto'
    let selectedModel = null;
    let selectedEffort = null;
    let useWorktree = false;
    let streaming = false;
    let currentTurn = null;
    let saveTimer = null;
    const turns = []; // { id, userText, attachments, checkpoint, assistantText, tools: [], status, startedAt, durationMs }
    const attachments = [];
    const queue = createPromptQueue();
    let queueSendFailed = false;
    let activeTrigger = null;
    let suggestItems = [];
    let suggestIndex = 0;

    function snapshotConversation() {
      const firstTitle = turns[0]?.userText ? turns[0].userText.split(/\r?\n/, 1)[0].trim().slice(0, 60) : '';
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
          ...(t.errorMessage ? { errorMessage: t.errorMessage } : {})
        }))
      };
    }

    function saveConversationNow() {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (!api.conversationSave) return;
      if (!turns.length && !currentSessionId) return;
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

    const permSelect = document.createElement('select');
    permSelect.className = 'chat-perm-select';
    permSelect.setAttribute('aria-label', '권한 모드');
    for (const [val, label] of [['default', '표준'], ['plan', '계획(Plan)'], ['auto', '자동 승인']]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      permSelect.append(opt);
    }
    permSelect.onchange = () => { permissionMode = permSelect.value; };

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'chat-hdr-btn';
    switchBtn.textContent = '터미널로 전환';
    switchBtn.title = '같은 세션 ID를 유지한 채 터미널(TUI) 모드로 전환';
    switchBtn.onclick = async () => {
      if (streaming) await api.chatAbort?.(chatId).catch(() => {});
      const targetArea = tab.workArea ?? workAreaFor();
      try {
        const resumeSpec = currentSessionId ? { id: currentSessionId } : undefined;
        await openWorkspace(workCwd || undefined, provider, resumeSpec, undefined, targetArea);
        removeWorkAreaTab(tab);
        activeChats.delete(chatId);
        toast(`${providerLabel} 터미널(TUI) 모드로 전환했습니다.`, { kind: 'info', timeout: 2200 });
      } catch (error) { report(error); }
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
    recentBtn.onclick = async () => {
      const rect = recentBtn.getBoundingClientRect();
      const list = await api.conversationList?.().catch(() => []) ?? [];
      const entries = list.slice(0, 10).map(it => [
        `${it.title || '새 대화'} (${it.provider === 'codex' ? 'Codex' : 'Claude'})`,
        () => openAgentChatTab({ conversationId: it.id, provider: it.provider, cwd: it.cwd, name: it.title })
      ]);
      if (!entries.length) {
        toast('저장된 최근 채팅이 없습니다.', { kind: 'info', timeout: 2000 });
        return;
      }
      showContextMenu(entries, rect.left, rect.bottom + 4, '최근 채팅');
    };

    headerActions.append(permSelect, recentBtn, switchBtn, handoffBtn);
    header.append(titleGroup, headerActions);

    // ── 타임라인 ────────────────────────────────────────────────────────
    const timeline = document.createElement('div');
    timeline.className = 'chat-timeline';
    const emptyState = document.createElement('div');
    emptyState.className = 'chat-empty';
    emptyState.innerHTML = '';
    const emptyTitle = document.createElement('strong');
    emptyTitle.textContent = `${providerLabel} 네이티브 채팅`;
    const emptySub = document.createElement('p');
    emptySub.textContent = '매 턴 시작 전 자동으로 Git 체크포인트를 남겨 1클릭으로 되돌릴 수 있습니다. 상단에서 언제든 터미널(TUI)로 전환할 수 있습니다.';
    emptyState.append(emptyTitle, emptySub);
    timeline.append(emptyState);

    // ── 하단 입력(스마트 컴포저 공용 로직) ───────────────────────────────
    const footer = document.createElement('div');
    footer.className = 'chat-composer';

    const suggestPop = document.createElement('div');
    suggestPop.className = 'composer-suggest';
    suggestPop.hidden = true;

    const queueBar = document.createElement('div');
    queueBar.className = 'composer-queue-bar';
    queueBar.hidden = true;

    const attachBar = document.createElement('div');
    attachBar.className = 'composer-attach-bar';
    attachBar.hidden = true;

    const inputRow = document.createElement('div');
    inputRow.className = 'composer-input-row';
    const textarea = document.createElement('textarea');
    textarea.className = 'composer-textarea chat-textarea';
    textarea.rows = 2;
    textarea.placeholder = `${providerLabel}에게 메시지 보내기 (Enter 전송 · Shift+Enter 줄바꿈 · @파일/diff/error · /프리셋 · Ctrl+V 스크린샷)`;
    textarea.setAttribute('aria-label', `${providerLabel} 채팅 입력`);

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'composer-btn primary';
    sendBtn.textContent = '전송 ↵';

    const abortBtn = document.createElement('button');
    abortBtn.type = 'button';
    abortBtn.className = 'composer-btn';
    abortBtn.textContent = '중단';
    abortBtn.hidden = true;
    abortBtn.onclick = () => api.chatAbort?.(chatId).catch(report);

    inputRow.append(textarea, abortBtn, sendBtn);
    footer.append(suggestPop, queueBar, attachBar, inputRow);
    host.append(header, timeline, footer);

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

    function renderTurnDom(turn) {
      if (!turn.el) {
        emptyState.hidden = true;
        const wrap = document.createElement('article');
        wrap.className = 'chat-turn';
        wrap.dataset.turnId = turn.id;

        const userMsg = document.createElement('div');
        userMsg.className = 'chat-bubble user';
        const userBody = document.createElement('div');
        userBody.className = 'chat-bubble-body';
        userBody.textContent = turn.userText;
        userMsg.append(userBody);
        if (turn.attachments.length) {
          const attRow = document.createElement('div');
          attRow.className = 'chat-turn-atts';
          for (const att of turn.attachments) {
            const pill = document.createElement('span');
            pill.className = 'composer-chip';
            pill.textContent = (att.kind === 'image' ? '🖼 ' : '📎 ') + att.name;
            attRow.append(pill);
          }
          userMsg.append(attRow);
        }

        const asstMsg = document.createElement('div');
        asstMsg.className = 'chat-bubble assistant';
        const toolsHost = document.createElement('div');
        toolsHost.className = 'chat-tools-host';
        const mdHost = document.createElement('div');
        mdHost.className = 'chat-md-host';
        const foot = document.createElement('div');
        foot.className = 'chat-turn-foot';
        asstMsg.append(toolsHost, mdHost, foot);

        wrap.append(userMsg, asstMsg);
        timeline.append(wrap);
        turn.el = wrap;
        turn.toolsHost = toolsHost;
        turn.mdHost = mdHost;
        turn.foot = foot;
      }

      // 도구 호출 접이식 요약
      if (turn.tools.length) {
        const det = document.createElement('details');
        det.className = 'chat-tools-details';
        const sum = document.createElement('summary');
        sum.textContent = summarizeToolCalls(turn.tools);
        det.append(sum);
        for (const t of turn.tools) {
          const item = document.createElement('div');
          item.className = 'chat-tool-item';
          if (t.isError) item.dataset.error = 'true';
          const title = document.createElement('strong');
          title.textContent = t.name + (t.done ? (t.isError ? ' ✗' : ' ✓') : ' …');
          item.append(title);
          if (t.input) {
            const preIn = document.createElement('pre');
            preIn.textContent = t.input.slice(0, 600);
            item.append(preIn);
          }
          if (t.output) {
            const preOut = document.createElement('pre');
            preOut.className = 'chat-tool-out';
            preOut.textContent = t.output.slice(0, 800);
            item.append(preOut);
          }
          det.append(item);
        }
        turn.toolsHost.replaceChildren(det);
      } else {
        turn.toolsHost.replaceChildren();
      }

      if (turn.assistantText) {
        renderMarkdownInto(turn.mdHost, turn.assistantText);
      } else if (turn.status === 'streaming') {
        turn.mdHost.textContent = '응답 생성 중…';
      } else if (turn.status === 'error') {
        turn.mdHost.textContent = turn.errorMessage || '오류가 발생했습니다.';
      } else if (turn.status === 'aborted') {
        turn.mdHost.textContent = '(사용자가 응답 생성을 중단했습니다.)';
      }

      turn.foot.replaceChildren();
      const statusSpan = document.createElement('span');
      statusSpan.className = 'chat-turn-status';
      if (turn.status === 'streaming') statusSpan.textContent = '생성 중…';
      else if (turn.status === 'error') statusSpan.textContent = '오류';
      else if (turn.status === 'aborted') statusSpan.textContent = '중단됨';
      else {
        const secs = turn.durationMs ? (turn.durationMs / 1000).toFixed(1) + 's' : '';
        statusSpan.textContent = ['완료', secs].filter(Boolean).join(' · ');
      }
      turn.foot.append(statusSpan);

      if (turn.assistantText) {
        const copyResp = document.createElement('button');
        copyResp.type = 'button';
        copyResp.className = 'chat-foot-btn';
        copyResp.textContent = '답변 복사';
        copyResp.onclick = async () => {
          await api.copy(turn.assistantText).catch(report);
          toast('답변을 복사했습니다.', { kind: 'info', timeout: 1800 });
        };
        turn.foot.append(copyResp);
      }

      if (turn.checkpoint?.ref && turn.status !== 'streaming') {
        const undoBtn = document.createElement('button');
        undoBtn.type = 'button';
        undoBtn.className = 'chat-foot-btn undo';
        undoBtn.textContent = '이 턴 전으로 복구';
        undoBtn.title = '이 프롬프트를 보내기 직전의 Git 워킹트리 스냅샷으로 안전 복구';
        undoBtn.onclick = () => restoreTurnCheckpoint(turn, undoBtn);
        turn.foot.append(undoBtn);
      }

      timeline.scrollTop = timeline.scrollHeight;
    }

    function renderAttachBar() {
      if (!attachments.length) { attachBar.hidden = true; attachBar.replaceChildren(); return; }
      attachBar.hidden = false;
      attachBar.replaceChildren(...attachments.map((att, idx) => {
        const chip = document.createElement('span');
        chip.className = 'composer-chip';
        chip.textContent = (att.kind === 'image' ? '🖼 ' : '📎 ') + att.name;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'composer-chip-rm';
        rm.textContent = '×';
        rm.onclick = () => { attachments.splice(idx, 1); renderAttachBar(); };
        chip.append(rm);
        return chip;
      }));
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
      abortBtn.hidden = !on;
      sendBtn.textContent = on ? '대기열 추가 ↵' : '전송 ↵';
    }

    async function dispatchTurn(rawText, turnAttachments) {
      const payload = composePayload(rawText, turnAttachments);
      if (!payload) return;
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
      turns.push(turn);
      currentTurn = turn;
      setStreaming(true);
      renderTurnDom(turn);
      try {
        await api.chatSend({
          chatId,
          provider,
          cwd: workCwd,
          prompt: payload,
          sessionId: currentSessionId,
          permissionMode,
          model: selectedModel,
          effort: selectedEffort,
          executable: localStorage.getItem('agent-exe-' + provider) || undefined
        });
        syncSessionWatch();
        scheduleConversationSave();
        return true;
      } catch (error) {
        turn.status = 'error';
        turn.errorMessage = String(error?.message ?? error);
        setStreaming(false);
        currentTurn = null;
        renderTurnDom(turn);
        saveConversationNow();
        return false;
      }
    }

    function submitInput() {
      const raw = textarea.value.trim();
      if (!raw && !attachments.length) return;
      if (streaming) {
        queue.enqueue(chatId, { text: raw, attachments: [...attachments] });
        textarea.value = '';
        attachments.length = 0;
        renderAttachBar();
        renderQueueBar();
        suggestPop.hidden = true;
        return;
      }
      const atts = [...attachments];
      textarea.value = '';
      attachments.length = 0;
      renderAttachBar();
      suggestPop.hidden = true;
      dispatchTurn(raw, atts);
    }

    function onEvent(ev) {
      if (ev.type === 'session' && ev.sessionId) {
        currentSessionId = ev.sessionId;
        syncSessionPill();
        syncSessionWatch();
        scheduleConversationSave();
        return;
      }
      const turn = currentTurn;
      if (!turn) return;
      if (ev.type === 'delta') {
        turn.assistantText += ev.text;
        renderTurnDom(turn);
      } else if (ev.type === 'message-text') {
        if (!turn.assistantText) turn.assistantText = ev.text;
        renderTurnDom(turn);
      } else if (ev.type === 'tool-start') {
        const existing = turn.tools.find(t => t.id === ev.id);
        if (existing) {
          if (ev.input) existing.input = ev.input;
        } else {
          turn.tools.push({ id: ev.id, name: ev.name, input: ev.input || '', output: '', done: false, isError: false });
        }
        renderTurnDom(turn);
      } else if (ev.type === 'tool-result') {
        const existing = turn.tools.find(t => t.id === ev.id) ?? turn.tools.at(-1);
        if (existing) {
          existing.output = ev.output || '';
          existing.isError = Boolean(ev.isError);
          existing.done = true;
        }
        renderTurnDom(turn);
      } else if (ev.type === 'done') {
        if (ev.sessionId) { currentSessionId = ev.sessionId; syncSessionPill(); }
        if (!turn.assistantText && ev.resultText) turn.assistantText = ev.resultText;
        turn.status = 'done';
        turn.durationMs = ev.durationMs ?? (Date.now() - turn.startedAt);
        setStreaming(false);
        currentTurn = null;
        renderTurnDom(turn);
        syncSessionWatch();
        saveConversationNow();
        drainChatQueue();
      } else if (ev.type === 'error') {
        turn.status = 'error';
        turn.errorMessage = ev.message || '실행 오류';
        setStreaming(false);
        currentTurn = null;
        queue.nextReady(chatId, 'failed');
        renderQueueBar();
        renderTurnDom(turn);
        syncSessionWatch();
        saveConversationNow();
      } else if (ev.type === 'aborted') {
        turn.status = 'aborted';
        setStreaming(false);
        currentTurn = null;
        renderTurnDom(turn);
        syncSessionWatch();
        saveConversationNow();
      }
    }

    async function handoffTo(targetProvider) {
      const recent = turns.slice(-3).map(t => `User: ${t.userText}\nAssistant: ${(t.assistantText || '').slice(0, 800)}`).join('\n\n');
      const summary = `[Hermit 인계 · ${providerLabel} → ${targetProvider}]\n작업 폴더: ${workCwd}\n\n최근 대화 요약:\n${recent || '(대화 없음)'}\n\n이어서 작업을 계속 진행해 줘.`;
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

    // 슬래시 프리셋 자동완성 (채팅창 공용)
    function updateSuggest() {
      const trig = detectTrigger(textarea.value, textarea.selectionStart);
      if (!trig || trig.kind !== 'slash') { suggestPop.hidden = true; activeTrigger = null; return; }
      activeTrigger = trig;
      const q = trig.query.toLowerCase();
      suggestItems = defaultSlashPresets
        .filter(p => !q || p.command.toLowerCase().includes(q) || p.label.toLowerCase().includes(q))
        .map(p => ({ title: p.command, desc: p.label, insert: p.prompt }));
      if (!suggestItems.length) { suggestPop.hidden = true; return; }
      suggestIndex = 0;
      suggestPop.hidden = false;
      suggestPop.replaceChildren(...suggestItems.map((it, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'composer-suggest-item';
        b.setAttribute('aria-selected', String(idx === suggestIndex));
        const st = document.createElement('strong');
        st.textContent = it.title;
        const sp = document.createElement('span');
        sp.textContent = it.desc;
        b.append(st, sp);
        b.onmousedown = e => {
          e.preventDefault();
          textarea.value = it.insert;
          suggestPop.hidden = true;
          textarea.focus();
        };
        return b;
      }));
    }

    textarea.addEventListener('input', updateSuggest);
    textarea.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!suggestPop.hidden && suggestItems.length) {
        if (event.key === 'ArrowDown') { event.preventDefault(); suggestIndex = (suggestIndex + 1) % suggestItems.length; updateSuggest(); return; }
        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
          event.preventDefault();
          textarea.value = suggestItems[suggestIndex].insert;
          suggestPop.hidden = true;
          return;
        }
        if (event.key === 'Escape') { event.preventDefault(); suggestPop.hidden = true; return; }
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        submitInput();
      }
    });
    textarea.addEventListener('paste', async event => {
      const items = [...(event.clipboardData?.items ?? [])];
      const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
      if (!imgItem || !api.saveAttachment) return;
      event.preventDefault();
      try {
        const blob = imgItem.getAsFile();
        if (!blob) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const saved = await api.saveAttachment(bytes, blob.type || 'image/png');
        const filePath = typeof saved === 'string' ? saved : saved?.path;
        if (filePath) {
          attachments.push({ name: filePath.split(/[\\/]/).at(-1) || 'image.png', path: filePath, kind: 'image' });
          renderAttachBar();
        }
      } catch (error) { report(error); }
    });
    sendBtn.onclick = submitInput;

    if (initialPrompt) textarea.value = initialPrompt;

    const tab = {
      id: 'chat-' + chatId,
      name: tabTitle,
      icon: provider === 'claude' ? 'claude-logo' : 'openai-logo',
      cwd: workCwd,
      host,
      isAgentChat: true,
      chatId,
      conversationId: chatId,
      provider,
      focusEditor: () => textarea.focus(),
      onClose: () => {
        if (streaming) api.chatAbort?.(chatId).catch(() => {});
        saveConversationNow();
        window.hermitSessions?.unwatch?.(chatId);
        activeChats.delete(chatId);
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
        if (saved.sessionId) { currentSessionId = saved.sessionId; syncSessionPill(); }
        if (saved.permission) { permissionMode = saved.permission; permSelect.value = permissionMode; }
        if (saved.model) selectedModel = saved.model;
        if (saved.effort) selectedEffort = saved.effort;
        if (saved.cwd) { workCwd = saved.cwd; tab.cwd = workCwd; metaEl.textContent = workCwd.split(/[\\/]/).filter(Boolean).at(-1) || workCwd; metaEl.title = workCwd; }
        if (saved.title) { tabTitle = saved.title; tab.name = saved.title; if (tab.workArea) renderWorkArea(tab.workArea); }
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
        }
        syncSessionWatch();
      }).catch(() => {});
    }

    const controller = {
      chatId, conversationId: chatId, tab, onEvent, turns, dispatchTurn, renderTurnDom,
      getState: () => ({ provider, cwd: workCwd, sessionId: currentSessionId, permissionMode, model: selectedModel, effort: selectedEffort, worktree: useWorktree }),
      setConfig: patch => {
        if (patch.model !== undefined) selectedModel = patch.model;
        if (patch.effort !== undefined) selectedEffort = patch.effort;
        if (patch.permissionMode !== undefined) { permissionMode = patch.permissionMode; permSelect.value = permissionMode; }
        if (patch.cwd !== undefined) { workCwd = patch.cwd; tab.cwd = workCwd; }
        if (patch.worktree !== undefined) useWorktree = Boolean(patch.worktree);
        scheduleConversationSave();
      }
    };
    activeChats.set(chatId, controller);
    attachWorkAreaTab(tab, area, true);
    requestAnimationFrame(() => textarea.focus());
    return controller;
  }

  window.openAgentChatTab = openAgentChatTab;
  window.hermitAgentChat = { open: openAgentChatTab, activeChats, showRecentDialog: showRecentChatsDialog };
}
