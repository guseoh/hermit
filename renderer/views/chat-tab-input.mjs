// 채팅 탭의 입력: 공용 컴포저 바, 권한 안내 줄, 대기열(저장과 복원). chat은 chat-tab.mjs가 만든 탭 하나의 상태다.
import { createComposerBar } from './composer-bar.mjs';
import { permissionNote, rememberPermission } from './chat-permission.mjs';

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

export function createChatInput(chat) {
  const { chatId, provider, providerLabel, external, queue } = chat;
  let queueSendFailed = false;

  // ── 하단 입력(U4-A 공용 컴포저 바) ──────────────────────────────────
  const footer = document.createElement('div');
  footer.className = 'chat-composer';

  const composerBar = createComposerBar({
    mode: 'chat',
    placeholder: '메시지 보내기 · / 프리셋 · @ 첨부',
    getContext: () => ({
      provider,
      cwd: chat.workCwd,
      branch: chat.selectedBranch,
      worktree: chat.useWorktree,
      model: chat.selectedModel,
      effort: chat.selectedEffort,
      permission: chat.permissionMode,
      session: window.hermitSessions?.get?.(chatId) ?? null,
      streaming: chat.streaming,
      busy: chat.streaming,
      disabled: false,
      pane: null
    }),
    onSubmit: ({ text, attachments: atts }) => {
      if (chat.streaming) {
        queue.enqueue(chatId, { text, attachments: [...atts] });
        renderQueueBar();
        return true;
      }
      chat.link.dispatchTurn(text, atts);
      return true;
    },
    onAbort: () => api.chatAbort?.(chatId).catch(report),
    onConfigChange: patch => {
      if (patch.model !== undefined) chat.selectedModel = patch.model;
      if (patch.effort !== undefined) chat.selectedEffort = patch.effort;
      if (patch.permission !== undefined) {
        chat.permissionMode = patch.permission;
        if (!chat.leadState && !external) rememberPermission(provider, chat.permissionMode);
      }
      if (patch.cwd !== undefined) {
        chat.workCwd = patch.cwd;
        chat.tab.cwd = chat.workCwd;
        window.hermitWorkspaceContext?.sync(chat.tab.workArea);
        chat.view.syncFolder();
        chat.selectedBranch = '';
      }
      if (patch.branch !== undefined) chat.selectedBranch = patch.branch;
      if (patch.worktree !== undefined) chat.useWorktree = Boolean(patch.worktree);
      chat.link.scheduleConversationSave();
      composerBar.sync();
    },
    onOpenSession: anchor => {
      const session = window.hermitSessions?.get?.(chatId) ?? null;
      window.hermitSessionPopover?.open?.({
        anchor,
        mode: 'chat',
        provider,
        session,
        sessionId: chat.currentSessionId || session?.sessionId || null
      });
    }
  });
  const textarea = composerBar.textarea;
  textarea.placeholder = providerLabel + '에게 메시지 보내기 · / 프리셋 · @ 첨부';
  const queueBar = composerBar.queueBar;
  const modelMark = window.hermitGlyphs?.agentTile(provider,{size:16,tile:false});
  if (modelMark) composerBar.el.querySelector('.run-model')?.prepend(modelMark);
  // 리드는 계획만 내고, 외부 공급자는 권한을 쓰지 않는다.
  const permNote = chat.leadState || external ? null : permissionNote({ provider, get: () => chat.permissionMode, onPick: value => { chat.permissionMode = value; chat.link.scheduleConversationSave(); composerBar.sync(); } });
  footer.append(...[chat.view.checklist, permNote?.el, composerBar.el].filter(Boolean));
  permNote?.sync();
  composerBar.textarea.addEventListener('input', chat.view.syncDraftPreview);
  const onSessionUpdate = event => {
    if (event.detail?.key === chatId) composerBar.sync();
  };
  document.addEventListener('hermit-session-update', onSessionUpdate);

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
      if (paused && !chat.streaming) drainChatQueue();
    };
    queueBar.replaceChildren(head, chips, pauseBtn);
  }

  async function drainChatQueue() {
    if (chat.streaming) return;
    const next = queue.nextReady(chatId, 'done');
    if (next.action !== 'dispatch' || !next.item) {
      renderQueueBar();
      return;
    }
    const ok = await chat.link.dispatchTurn(next.item.text, next.item.attachments);
    if (ok) {
      queueSendFailed = false;
      queue.ack(chatId, next.item.id);
    } else {
      queueSendFailed = true;
      queue.fail(chatId, next.item.id, { pause: true });
    }
    renderQueueBar();
  }

  // 저장된 대기열이 있으면 일시정지 상태로 복원한다(자동 전송 금지).
  function restoreQueue() {
    const restoredQueue = loadPersistedChatQueues()[chatId];
    if (Array.isArray(restoredQueue) && restoredQueue.length) {
      for (const item of restoredQueue) queue.enqueue(chatId, item);
      queue.setPaused(chatId, true);
      renderQueueBar();
    }
  }

  function close() {
    document.removeEventListener('hermit-session-update', onSessionUpdate);
    permNote?.stop();
    composerBar.destroy();
  }

  return { footer, textarea, composerBar, permNote, renderQueueBar, drainChatQueue, restoreQueue, close };
}
