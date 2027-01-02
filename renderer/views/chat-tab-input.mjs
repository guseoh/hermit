// 채팅 탭의 입력: 공용 컴포저 바, 권한 안내 줄, 대기열(저장과 복원). chat은 chat-tab.mjs가 만든 탭 하나의 상태다.
import { createComposerBar } from './composer-bar.mjs';
import { permissionNote, rememberPermission } from './chat-permission.mjs';
import { suggestionBox } from './prompt-suggestion.mjs';
import { modelLock } from './talk-link.mjs';
import { setPlace } from './chat-worktree.mjs';
import { composePayload } from '../core/composer-queue.mjs';
import { talkPermission, talkPermissions } from '../core/talk-model.mjs';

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
  const askText = providerLabel + '에게 메시지 보내기 · / 프리셋 · @ 첨부';
  let queueSendFailed = false;
  let sendingDraft = false;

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
      worktreeMade: chat.worktreeCreated,
      model: chat.selectedModel,
      effort: chat.selectedEffort,
      permission: chat.permissionMode,
      modelLocked: modelLock(provider, Boolean(chat.talk)),
      session: window.hermitSessions?.get?.(chatId) ?? null,
      tui: chat.hermitTui,
      sentModel: chat.streaming ? chat.sentModel : undefined,
      streaming: chat.streaming,
      busy: chat.streaming,
      disabled: false,
      pane: null,
      // 대화 연결: 일하는 중에 끼워 넣을 수 있고, 권한의 이름이 다르다.
      ...(chat.talk ? { permission: talkPermission(provider, chat.permissionMode).value, permissionOptions: talkPermissions(provider), steer: chat.talk.canSteer(), queueLabel: '다음 차례로', waiting: Boolean(chat.talk.waiting()),
        ...(chat.hermitTui ? {} : { placeholder: chat.talk.canSteer() ? '일하는 중에도 방향을 바꿀 수 있습니다 · / 프리셋 · @ 첨부' : askText }) } : {})
    }),
    onSubmit: ({ text, attachments: atts }) => {
      if (chat.talk?.canSteer()) { steer(text, [...atts]); return true; }
      if (chat.streaming) { addToQueue(text, atts); return true; }
      if (sendingDraft || chat.link.heldByTerminal()) return false; // 글을 입력칸에 남긴다
      sendDraft(text, atts);
      return true;
    },
    onQueue: ({ text, attachments: atts }) => {
      if (chat.streaming) { addToQueue(text, atts); return true; }
      if (sendingDraft || chat.link.heldByTerminal()) return false;
      sendDraft(text, atts); // 누르는 사이 끝났으면 바로 보낸다
      return true;
    },
    onAbort: stop,
    onConfigChange: patch => {
      if (patch.model !== undefined) chat.selectedModel = patch.model;
      if (patch.effort !== undefined) chat.selectedEffort = patch.effort;
      if (patch.permission !== undefined) {
        chat.permissionMode = patch.permission;
        if (!chat.leadState && !external) rememberPermission(provider, chat.permissionMode);
      }
      setPlace(chat, patch);
      chat.link.scheduleConversationSave();
      composerBar.sync();
    },
    onOpenSession: anchor => {
      const session = window.hermitSessions?.get?.(chatId) ?? null;
      window.hermitSessionPopover?.open?.({
        anchor,
        mode: 'chat',
        display: chat.hermitTui ? 'TUI' : 'GUI',
        connection: chat.talk ? '앱 대화 연결' : 'CLI 대화',
        steer: chat.talk ? chat.talk.steerSupport() : external ? null : false,
        steerReady: chat.talk?.canSteer() ?? false,
        switchDisplay: chat.tab?.setTui ? () => {
          if (!chat.tab.host.isConnected || chat.tab.workArea?.current !== chat.tab) return;
          chat.tab.setTui(!chat.hermitTui);
          composerBar.focus();
        } : null,
        provider,
        session,
        sessionId: chat.currentSessionId || session?.sessionId || null
      });
    }
  });
  const textarea = composerBar.textarea;
  textarea.placeholder = askText;
  const suggestion = suggestionBox(textarea);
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

  function stop() { if (chat.link.stopPreparing()) return; (chat.talk ? chat.talk.abort() : api.chatAbort?.(chatId))?.catch(report); }
  function addToQueue(text, attachments = []) {
    queue.enqueue(chatId, { text, attachments: [...attachments] });
    renderQueueBar();
  }
  // 하던 일에 끼워 넣는다. 들어갔는지는 대화에 보인다. 보내지 못했으면 글을 돌려놓고, 그 사이 새 글을 쓰고 있으면 다음 차례에 둔다.
  function recoverDraft(text, attachments) {
    if (!chat.isOpen()) return false;
    if (!composerBar.getValue() && !composerBar.getAttachments().length) {
      composerBar.setValue(text);
      for (const attachment of attachments) composerBar.addAttachment(attachment);
      composerBar.textarea.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    queue.enqueue(chatId, { text, attachments: [...attachments] });
    queue.setPaused(chatId, true);
    renderQueueBar();
    return false;
  }
  async function sendDraft(text, attachments) {
    sendingDraft = true;
    try {
      if (await chat.link.dispatchTurn(text, attachments)) return;
    } catch (error) { report(error); }
    finally { sendingDraft = false; }
    if (!chat.isOpen()) return;
    const restored = recoverDraft(text, attachments);
    toast(restored ? '보내지 못한 초안과 첨부를 복원했습니다.' : '보내지 못한 내용을 대기열에 보관했습니다. 전송은 일시정지됐습니다.', { kind: 'warn' });
  }
  async function steer(text, attachments) {
    try { await chat.talk.steer(composePayload(text, attachments)); }
    catch (error) {
      const free = recoverDraft(text, attachments);
      toast(`끼워 넣지 못했습니다. ${free ? '글을 입력칸에 돌려놓았습니다.' : '일시정지한 대기열에 두었습니다.'} ${error.message}`, { kind: 'warn', timeout: 5000 });
    }
  }
  /** 대화 연결로 도는 채팅의 입력칸으로 바꾼다. */
  function useTalk() {
    permNote?.stop();
    permNote?.el.remove();
    textarea.addEventListener('keydown', event => {
      if (event.altKey && event.key === 'ArrowUp' && chat.view.talk.focusAsk()) event.preventDefault();
    });
    composerBar.sync();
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
    const name = chat.talk ? '다음 차례' : '대기열';
    head.textContent = queueSendFailed
      ? `${name} ${items.length} · 보내지 못함`
      : paused ? `${name} ${items.length} (일시정지)` : `${name} ${items.length}`;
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
    if (chat.streaming || sendingDraft) return;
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

  return { footer, textarea, composerBar, suggestion, permNote, renderQueueBar, drainChatQueue, addToQueue, useTalk, stop, restoreQueue, close };
}
