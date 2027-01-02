// 채팅 탭의 연결: 턴을 보내고 사건을 받아 상태를 바꾸고, 대화를 저장하고 되살리고, 바깥(작업 상태·전달 기록·세션 추적)에 알린다.
// 요소를 직접 만들거나 찾지 않는다. 화면은 chat.view(chat-tab-view.mjs)와 chat.input(chat-tab-input.mjs)에 시킨다.
import { ownTitle } from '../core/chat-title.mjs';
import { composePayload } from '../core/composer-queue.mjs';
import { appendDelta, mergeMessageText } from '../core/chat-turn-text.mjs';
import { pendingReportBlock, composeLeadPrompt, normalizeLead, wantsAutoFollowUp } from '../core/lead-chat.mjs';
import { leadInstructions } from '../core/plan-fence.mjs';
import { confirmFirstSend, providersReady } from './provider-ui.mjs';
import { hasLiveTalk, modelLock } from './talk-link.mjs';
import { terminalOf } from './area-view.mjs';
import { enterWorktree, needsWorktree } from './chat-worktree.mjs';
import { waitName } from '../core/state-names.mjs';
import { toolOf } from '../core/side-model.mjs';
import { savedRun } from '../core/talk-run.mjs';
import { suggestionsOn } from './prompt-suggestion.mjs';
import { detectQuotaLimit } from '../agents/quota-watch.mjs';

export function normalizeIssueState(raw) {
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

export function createChatLink(chat) {
  const { chatId, provider, providerLabel, external, createdAt, turns, queue } = chat;
  let saveTimer = null;

  function snapshotConversation() {
    const latest = turns.findLast(turn => turn.role !== 'system'); // 실행 탭은 마지막 요청만 보인다
    return {
      version: 1,
      id: chatId,
      title: chat.conversationTitle(),
      provider,
      ...(chat.hermitTui ? { tui: true } : {}),
      model: chat.selectedModel,
      effort: chat.selectedEffort,
      permission: chat.permissionMode,
      cwd: chat.workCwd,
      worktree: chat.useWorktree,
      ...(chat.worktreeRoot ? { worktreeRoot: chat.worktreeRoot } : {}),
      sessionId: chat.currentSessionId,
      ...(chat.forkedFrom ? { forkedFrom: chat.forkedFrom, ...(chat.forkedAt ? { forkedAt: chat.forkedAt } : {}) } : {}),
      ...(chat.verification ? { verification: chat.verification } : {}),
      ...(chat.compare ? { compare: chat.compare } : {}),
      createdAt,
      updatedAt: Date.now(),
      ...(chat.leadState ? { lead: chat.leadState } : {}),
      ...(chat.issueState ? { issue: chat.issueState } : {}),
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
        firstMs: Number.isFinite(t.firstMs) ? t.firstMs : null,
        ...(t.answerId ? { answerId: t.answerId } : {}),
        status: t.status,
        ...(t.errorMessage ? { errorMessage: t.errorMessage } : {}),
        ...(t.role === 'system' ? { role: 'system', report: t.report ?? '', forwarded: Boolean(t.forwarded), receiptRef: t.receiptRef ?? null } : {}),
        ...(t.plan ? { plan: t.plan } : {}),
        ...(t === latest ? { run: t.talk ? savedRun(t.talk.state, t.talk.n) : t.run } : {})
      }))
    };
  }

  function saveConversationNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!api.conversationSave) return;
    if (!turns.length && !chat.currentSessionId && !chat.issueState && !chat.forkedFrom) return;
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
      sessionId: chat.currentSessionId,
      cwd: chat.workCwd,
      startedAt: createdAt,
      active: chat.streaming
    });
  }

  // 작업 저장소에도 같은 사건을 보낸다(1C 관찰). 채팅에는 셸 시작 구간이 없어 시작 시각을 과거로 둔다.
  const workId = 'chat:' + chatId;
  const workSignal = event => window.hermitWork?.signal(workId, { source: 'hook', ...event });
  function start() {
    workSignal({ kind: 'process-start', provider, at: 1 });
    workSignal({ kind: 'turn-idle', settled: true });
  }

  function setStreaming(on) {
    chat.streaming = on;
    if (on) window.hermitLimitResume?.forget('chat:' + chatId);
    if (on) workSignal({ kind: 'turn-start', at: turns.filter(t => t.role !== 'system').at(-1)?.startedAt });
    else if (!unseenResult) workSignal({ kind: 'turn-idle', settled: true });
    chat.view.setBusy(on);
    chat.input.composerBar.sync();
    chat.input.renderQueueBar(); // 지금 보낼 수 있는지가 바뀐다
    notifyChatState();
  }

  // B10: 채팅도 터미널과 같은 상태(작업 중·승인 대기·완료·실패)로 사이드바·탭 기호·현황판·응답 필요에 보인다.
  // 완료·실패는 그 탭을 보고 있지 않을 때만 '확인 안 함'으로 남기고, 탭을 열면(onShow) 지운다.
  let unseenResult = null;
  let resultAt = 0;
  function chatStatus() {
    const last = turns.filter(t => t.role !== 'system').at(-1), waits = chat.talk?.waiting();
    if (waits) return waits;
    if (chat.streaming) {
      // 기다린 시간은 요청을 보낸 때가 아니라 승인을 물은 때부터 센다.
      const asked = chat.view.waitingApproval();
      if (asked) return { state: 'waiting', waitKind: 'approval', since: Number(asked.dataset.askedAt) || last?.startedAt || null };
      return { state: 'working', since: last?.startedAt ?? null };
    }
    const backgroundTasks = chat.talk?.backgroundCount();
    if (unseenResult) return { state: unseenResult, since: resultAt || null, unseen: true, backgroundTasks };
    return { state: 'idle', since: resultAt || last?.startedAt || null, backgroundTasks };
  }
  /** 답을 기다리는 요청 하나 { id, kind, text, allow, deny }. 외부 공급자의 도구 승인은 내용을 다 본 자리에서만 허락한다. */
  function openAsk() {
    if (chat.talk) return chat.talk.openAsk();
    const card = chat.streaming ? chat.view.waitingApproval() : null;
    return card ? { id: card.dataset.requestId, kind: 'approval', text: card.querySelector('pre').textContent || card.querySelector('strong').textContent, code: true, allow: false, deny: true, ends: false } : null;
  }
  /** 카드의 단추와 같은 함수로 답한다. 번호가 다르거나 이미 답했으면 보내지 않고 false. */
  function replyAsk(id, role) {
    const open = openAsk();
    if (open?.id !== id || !open[role]) return false;
    if (chat.talk) return chat.view.talk.press(id, role);
    chat.view.waitingApproval().querySelector('button.primary').click(); // 거절
    return true;
  }
  /** 지금 하는 일(도는 도구). 도구를 쓰지 않으면 null. */
  const doing = () => !chat.streaming ? null : chat.talk ? chat.talk.doing() : toolOf(turns.at(-1)?.tools?.findLast(tool => !tool.done));
  function notifyChatState() {
    window.scheduleTerminalList?.();
    if (typeof window.refreshTabGlyphs === 'function') requestAnimationFrame(() => window.refreshTabGlyphs());
  }
  function markResult(kind) {
    window.hermitDeliveries?.chatTurn(chatId, kind);
    resultAt = Date.now();
    const visible = !document.hidden && chat.tab.workArea?.current === chat.tab;
    unseenResult = visible ? null : kind;
    if (unseenResult) workSignal({ kind: kind === 'failed' ? 'turn-fail' : 'turn-done' });
    notifyChatState();
  }

  /** 이 대화를 터미널이 쓰는 중이면 알리고 true. CLI의 대화 하나에 주인은 하나다. */
  function heldByTerminal() {
    const pane = terminalOf(provider, chat.currentSessionId);
    if (!pane) return false;
    toast('이 대화는 지금 터미널에서 쓰고 있어 보내지 않았습니다. 터미널을 닫으면 여기서 이어 갈 수 있습니다.', { kind: 'warn', timeout: 6000, eventKey: 'chat-held:' + chatId,
      action: { label: '터미널 보기', run: () => { selectTab(pane.tab, false); selectPane(pane, true); } } });
    return true;
  }

  let preparing = null; // 보내기 전에 worktree를 만드는 중
  /** 아직 보내지 않은 요청이면 멈추고 true. 만들던 것은 끝까지 만든다. */
  function stopPreparing() { if (preparing) preparing.stopped = true; return Boolean(preparing); }

  async function dispatchTurn(rawText, turnAttachments) {
    const payload = composePayload(rawText, turnAttachments);
    if (!payload || heldByTerminal()) return;
    const fresh = needsWorktree(chat), firstTurn = !chat.currentSessionId && !turns.some(t => t.role !== 'system');
    const mark = () => chat.workCwd && api.checkpointCreate ? api.checkpointCreate(chat.workCwd, chatId, rawText.slice(0, 60)).catch(() => null) : null;
    const checkpoint = fresh ? null : await mark();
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
    if (chat.tab.workArea) renderWorkArea(chat.tab.workArea); // 첫 요청이면 탭 이름이 바뀐다.
    // 앞 턴의 "변경 보기 · 인계"는 마지막 답에만 두므로 앞 턴 하단 바를 다시 그린다.
    if (previousTurn) chat.view.renderTurnDom(previousTurn);
    chat.currentTurn = turn;
    chat.input.suggestion.set('');
    setStreaming(true);
    window.hermitDeliveries?.chatTurn(chatId, 'accepted');
    chat.view.flushTurnRender(turn, { forceScroll: true });
    let forwardedTurns = [];
    try {
      // 요청 줄을 먼저 세워 두 번 보내지지 않게 하고, 만드는 사이에 멈추면 보내지 않는다.
      if (fresh) {
        preparing = { stopped: false };
        await enterWorktree(chat, rawText);
        turn.checkpoint = await mark();
        if (preparing.stopped || !chat.isOpen()) throw Object.assign(new Error('보내기 전에 취소했습니다.'), { code: 'CANCELLED' });
        chat.view.scheduleTurnRender(turn);
        preparing = null;
      }
      // U5-E 리드: 첫 턴이면 리드 지시를, 모델에 아직 넘기지 않은 스레드 결과가 있으면 그 블록을 앞에 붙인다.
      let prompt = payload;
      if (chat.leadState) {
        const pending = pendingReportBlock(turns);
        prompt = composeLeadPrompt({ payload, firstTurn, instructions: firstTurn ? leadInstructions(chat.view.planContext()) : '', reportBlock: pending.block });
        forwardedTurns = pending.turns;
      }
      chat.sentModel = chat.selectedModel || '';
      if (chat.talk) { await chat.talk.send(prompt); scheduleConversationSave(); return true; }
      const request = {
        chatId,
        provider,
        cwd: chat.workCwd,
        prompt,
        sessionId: chat.currentSessionId,
        permissionMode: chat.permissionMode,
        ...(modelLock(provider, false) ? { model: null, effort: null } : { model: chat.selectedModel, effort: chat.selectedEffort }),
        executable: localStorage.getItem('agent-exe-' + provider) || undefined,
        ...(provider === 'claude' && suggestionsOn() ? { suggest: true } : {}),
        ...(chat.leadState ? { lead: { cliControl: chat.leadState.cliControl === true } } : {})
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
      for (const sent of forwardedTurns) { sent.forwarded = true; chat.view.renderTurnDom(sent); }
      syncSessionWatch();
      scheduleConversationSave();
      return true;
    } catch (error) {
      preparing = null;
      turn.status = error?.code === 'CANCELLED' ? 'aborted' : 'error';
      turn.errorMessage = String(error?.message ?? error);
      setStreaming(false);
      chat.currentTurn = null;
      chat.view.flushTurnRender(turn);
      saveConversationNow();
      return false;
    }
  }

  function onEvent(ev) {
    if (ev.type === 'resume') {
      const last = turns.at(-1);
      if (!last || last.status !== 'streaming' || chat.currentTurn) return;
      last.assistantText = ev.trimmed ? '— 앞부분 출력 누락 —\n\n' : '';
      last.tools = [];
      last.sawDelta = last.freshText = false;
      chat.currentTurn = last;
      setStreaming(true);
      chat.view.scheduleTurnRender(last);
      return;
    }
    if (ev.type === 'session' && ev.sessionId) {
      chat.currentSessionId = ev.sessionId; chat.sessionFolder = chat.workCwd;
      chat.view.syncSessionPill();
      syncSessionWatch();
      scheduleConversationSave();
      return;
    }
    if (ev.type === 'approval') {
      const askedAt = Date.now();
      const follow = chat.view.addApproval(ev, askedAt, allowed => { const sent = api.chatApprove(chatId, ev.requestId, allowed); workSignal({ kind: 'request-resolved', requestId: ev.requestId, resumeWorking: true }); queueMicrotask(notifyChatState); return sent; });
      workSignal({ kind: 'turn-wait', waitKind: 'approval', requestId: ev.requestId, at: askedAt });
      notifyChatState();
      if (follow) chat.view.scrollToEnd();
      return;
    }
    if (ev.type === 'approval-expired') {
      chat.view.expireApproval(ev.requestId);
      workSignal({ kind: 'request-resolved', requestId: ev.requestId, resumeWorking: true });
      notifyChatState();
      return;
    }
    if (ev.type === 'suggestion') {
      // 그 사이 다음 요청을 보냈거나 설정을 껐으면 버린다. 쓰던 글은 건드리지 않는다(안내 글 자리에만 보인다).
      if (!chat.streaming && turns.at(-1)?.status === 'done' && suggestionsOn()) chat.input.suggestion.set(ev.text);
      return;
    }
    const turn = chat.currentTurn;
    if (!turn) return;
    if (ev.type === 'delta') {
      const joined = appendDelta(turn.assistantText, ev.text, turn.freshText);
      turn.assistantText = joined.text;
      turn.freshText = joined.fresh;
      turn.sawDelta = true;
      chat.view.scheduleTurnRender(turn);
    } else if (ev.type === 'message-text') {
      // 방금 흘려 받은 메시지가 끝났다. 하위 에이전트의 완성 메시지는 지금 흐르는 글과 다르므로 문단을 끊지 않는다.
      if (turn.sawDelta && ev.text.trim() && turn.assistantText.trimEnd().endsWith(ev.text.trim())) turn.freshText = true;
      turn.assistantText = mergeMessageText(turn.assistantText, ev.text, turn.sawDelta);
      chat.view.scheduleTurnRender(turn);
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
        if (!parentId) turn.freshText = true;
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
      chat.view.scheduleTurnRender(turn);
    } else if (ev.type === 'tool-result') {
      const existing = turn.tools.find(t => t.id === ev.id) ?? turn.tools.at(-1);
      if (existing) {
        existing.output = ev.output || '';
        existing.isError = Boolean(ev.isError);
        existing.done = true;
        existing.endedAt = Date.now();
      }
      chat.view.scheduleTurnRender(turn);
    } else if (ev.type === 'done') {
      if (ev.sessionId) { chat.currentSessionId = ev.sessionId; chat.sessionFolder = chat.workCwd; chat.view.syncSessionPill(); }
      if (!turn.assistantText && ev.resultText) turn.assistantText = ev.resultText;
      turn.durationMs = ev.durationMs ?? (Date.now() - turn.startedAt);
      settle(turn, 'done');
    } else if (ev.type === 'error') {
      settle(turn, 'error', ev.message || '실행 오류');
    } else if (ev.type === 'aborted') {
      settle(turn, 'aborted');
    }
  }

  /** 요청이 끝났다. status: done · error · aborted. */
  function settle(turn, status, message = '') {
    turn.status = status;
    if (message) turn.errorMessage = message;
    if (status !== 'aborted') markResult(status === 'done' ? 'done' : 'failed');
    setStreaming(false);
    chat.currentTurn = null;
    if (status === 'error') { queue.nextReady(chatId, 'failed'); chat.input.renderQueueBar(); }
    chat.view.flushTurnRender(turn);
    if (status === 'done' && chat.leadState) chat.view.refreshPlanCards();
    syncSessionWatch();
    saveConversationNow();
    if (status === 'done' && !chat.talk?.canQueue()) chat.input.drainChatQueue(); // 에이전트가 스스로 이어 일하는 중이면 그 뒤에 보낸다
  }

  // 대화 연결(talk-link.mjs)이 부르는 것.
  let asked = null, talkSig = '';
  const talkHooks = {
    settle,
    limited(text) { if (external) return; document.dispatchEvent(new CustomEvent('hermit-quota-hit', { detail: { chatId, hit: detectQuotaLimit(provider, text) ?? { provider, matched: 'limit', resetText: '' } } })); },
    begin(turn) { chat.currentTurn = turn; setStreaming(true); chat.view.flushTurnRender(turn); },
    session(id) {
      if (!id || (id === chat.currentSessionId && chat.sessionFolder === chat.workCwd)) return;
      chat.currentSessionId = id;
      chat.sessionFolder = chat.workCwd;
      chat.view.syncSessionPill();
      syncSessionWatch();
      scheduleConversationSave();
    },
    waiting(ask, text) {
      if (asked) workSignal({ kind: 'request-resolved', requestId: asked, resumeWorking: chat.streaming });
      asked = ask?.id ?? null;
      chat.view.setBusy(chat.streaming);
      if (!ask) { if (!chat.streaming) seen(); notifyChatState(); return; }
      const waitKind = ask.kind === 'approval' ? 'approval' : 'question';
      workSignal({ kind: 'turn-wait', waitKind, requestId: ask.id, at: ask.at || Date.now() });
      notifyChatState();
      window.notifyEvent?.({
        title: (chat.conversationTitle() + ' · ' + waitName(waitKind)).slice(0, 200), body: text, kind: 'warn', target: { chatId }, eventKey: `talk:${chatId}:${ask.id}`,
        enabled: typeof appPreferences === 'undefined' || appPreferences.notifications, looking: !document.hidden && document.hasFocus() && chat.tab?.workArea?.current === chat.tab
      })?.catch(() => {});
    },
    // 입력칸과 목록에 보이는 것이 바뀐 때만 다시 그린다(답은 초당 수십 번 온다).
    changed() {
      const { talk } = chat, sig = [talk?.canSteer(), talk?.canQueue(), talk?.stopping(), talk?.waiting()?.state, String(talk?.backgroundCount()), chat.streaming, chat.conversationTitle()].join();
      if (sig === talkSig) return;
      talkSig = sig;
      chat.input.composerBar.sync();
      chat.input.renderQueueBar();
      notifyChatState();
    }
  };

  // 이어받기 창(renderer/workspace/handoff.js)에 넘길 원본. 재료는 창이 열린 뒤에 모은다.
  function handoffSource() {
    return {
      chat: { id: chatId, tab: chat.tab, inputs: handoffInputs }, task: null, pane: null, provider, cwd: chat.workCwd,
      name: chat.conversationTitle(), area: chat.tab.workArea ?? workAreaFor()
    };
  }
  async function handoffInputs() {
    const userTurns = turns.filter(t => t.role !== 'system');
    const recent = userTurns.slice(-3).map(t => `User: ${t.userText}\nAssistant: ${(t.assistantText || '').slice(0, 800)}`).join('\n\n');
    let baseline = null;
    const firstCp = userTurns[0]?.checkpoint;
    if (firstCp?.ref && chat.workCwd && api.checkpointPreview) {
      const preview = await api.checkpointPreview(chat.workCwd, chatId, firstCp.ref).catch(() => null);
      if (preview) baseline = { sha: firstCp.commit || preview.tree || '', ref: firstCp.ref, files: [...new Set([...(preview.remove ?? []), ...(preview.added ?? []), ...(preview.restore ?? [])])].sort() };
    }
    const gitSnapshot = !baseline && chat.workCwd && api.gitStatus ? await api.gitStatus(chat.workCwd).catch(() => null) : null;
    const rawModel = window.hermitSessions?.get?.(chatId)?.model || '';
    return {
      fromChat: true,
      fromModel: rawModel && window.hermitAgents?.displayModel ? window.hermitAgents.displayModel(provider, rawModel, { resolved: window.hermitSessions?.resolveAlias?.(provider, rawModel) ?? null }) : '',
      context: {
        initialGoal: userTurns[0]?.userText ?? '',
        recentUserMessages: userTurns.slice(1).map(t => t.userText).filter(Boolean),
        lastAssistantSummary: [...userTurns].reverse().find(t => t.assistantText?.trim())?.assistantText ?? ''
      },
      baseline, gitSnapshot, recentTerminal: recent, terminalTitle: '최근 대화'
    };
  }

  function addSystemTurn(turn, run) {
    if (turns.some(t => t.id === turn.id)) return;
    const previousTurn = turns.at(-1);
    turns.push(turn);
    if (previousTurn) chat.view.renderTurnDom(previousTurn);
    chat.view.renderTurnDom(turn);
    chat.view.refreshPlanCards();
    scheduleConversationSave();
    if (!wantsAutoFollowUp(chat.leadState, run)) return;
    chat.leadState.autoSent = [...chat.leadState.autoSent, run.id].slice(-50);
    const text = '스레드 결과를 보고 다음에 할 일을 판단해 주세요. 계획을 바꿔야 하면 hermit-plan 펜스 전체를 다시 내 주세요.';
    if (chat.streaming) { queue.enqueue(chatId, { text, attachments: [] }); chat.input.renderQueueBar(); }
    else dispatchTurn(text, []).catch(report);
  }

  // 저장된 대화를 다시 열었을 때 그 내용을 되살린다.
  function restore(conversationId) {
    if (!api.conversationLoad) return;
    api.conversationLoad(conversationId).then(async saved => {
      if (external) await providersReady; // 어떤 공급자인지 알아야 대화 연결로 돌지 정한다
      // 서비스가 이미 이 대화를 들고 있으면 설정과 상관없이 거기 붙는다. 같은 대화를 두 길로 잇지 않는다.
      // 아직 복사하지 못한 복사본도 그렇다. 앞의 방식은 복사할 줄 몰라 빈 대화를 시작한다.
      const copying = Boolean(saved?.forkedFrom && !saved.sessionId);
      if (!chat.talk && chat.talkFits && (external || copying || await hasLiveTalk(chatId)) && chat.isOpen()) chat.useTalk();
      if (!chat.isOpen()) return;
      if (!saved) { chat.talk?.start(); return; }
      chat.forkedFrom = saved.forkedFrom ?? null;
      chat.forkedAt = saved.forkedAt ?? null;
      if (copying) chat.view.syncSessionPill();
      if (saved.sessionId) { chat.sessionFolder = saved.provider === provider ? saved.cwd : null; chat.currentSessionId = saved.sessionId; chat.view.syncSessionPill(); }
      if (saved.permission) { chat.permissionMode = saved.permission; chat.input.permNote?.sync(); }
      if (saved.lead) { chat.leadState = normalizeLead(saved.lead); chat.view.syncLeadUi(); }
      if (saved.issue) { chat.issueState = normalizeIssueState(saved.issue); }
      if (saved.model) chat.selectedModel = saved.model;
      if (saved.effort) chat.selectedEffort = saved.effort;
      // v0.1.153까지는 worktree를 골라도 원래 폴더에서 일했다. 그렇게 답까지 받은 대화는 사실대로 로컬이다.
      const ranLocal = !saved.worktreeRoot && saved.turns?.some(t => t.role !== 'system' && t.status === 'done');
      if (saved.worktree !== undefined) chat.useWorktree = Boolean(saved.worktree) && !ranLocal;
      if (saved.worktreeRoot) { chat.worktreeRoot = saved.worktreeRoot; chat.worktreeCreated = true; } // 이미 만든 worktree다. 다시 만들지 않는다
      if (saved.compare) chat.compare = saved.compare;
      if (saved.verification) chat.verification = saved.verification; // 지금 코드와 같은지는 볼 때 다시 대조한다
      if (saved.cwd) { chat.workCwd = saved.cwd; chat.tab.cwd = chat.workCwd; chat.view.syncFolder(); }
      chat.ownName = ownTitle(saved.title, { label: providerLabel, turns: Array.isArray(saved.turns) ? saved.turns : [], copied: Boolean(saved.forkedFrom) }) || chat.ownName;
      chat.input.composerBar.sync();
      if (Array.isArray(saved.turns) && saved.turns.length && !turns.length) {
        for (const t of saved.turns) {
          const restoredTurn = {
            ...t,
            attachments: Array.isArray(t.attachments) ? t.attachments : [],
            tools: Array.isArray(t.tools) ? t.tools : [],
            startedAt: t.at ?? Date.now()
          };
          turns.push(restoredTurn);
        }
        chat.view.renderAll(turns);
        chat.view.reading.restore();
        if (chat.leadState) chat.view.refreshPlanCards();
      }
      if (chat.tab.workArea) renderWorkArea(chat.tab.workArea);
      notifyChatState();
      syncSessionWatch();
      if (chat.talk) chat.talk.start(); else resumeLiveTurn();
    }).catch(error => { console.warn('[chat] restore', error); chat.talk?.start(); });
  }

  // T22: 실행 서비스에서 이 대화의 턴이 아직 돌거나 창이 꺼진 사이 끝났으면 그 턴을 처음부터 다시 받는다.
  // 서비스가 꺼져 있거나 기록이 없으면 아무것도 하지 않는다(지금처럼 저장된 내용만 보인다).
  // 재생은 맨 앞의 resume 사건(onEvent)에서 턴을 비우고 시작한다. 기록이 없으면 사건이 오지 않는다.
  function resumeLiveTurn() {
    const last = turns.at(-1);
    if (!last || last.status !== 'streaming' || !api.chatReplay) return;
    api.chatReplay(chatId).catch(() => {});
  }

  // 탭을 열어 결과를 봤다.
  function seen() {
    if (unseenResult) { unseenResult = null; workSignal({ kind: 'turn-idle', settled: true }); notifyChatState(); }
  }

  function close() {
    if (chat.talk) chat.talk.close();
    else if (chat.streaming) api.chatAbort?.(chatId).catch(() => {});
    saveConversationNow();
    window.hermitSessions?.unwatch?.(chatId);
    if (chat.leadState) api.capForget?.(chatId).catch(() => {});
    chat.forget();
    window.hermitWork?.remove(workId);
    notifyChatState();
  }

  return { start, restore, seen, close, dispatchTurn, stopPreparing, heldByTerminal, onEvent, talkHooks, addSystemTurn, chatStatus, openAsk, replyAsk, doing, handoffSource, saveConversationNow, scheduleConversationSave };
}
