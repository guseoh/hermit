// 다른 에이전트로 이어받기. (6/10)
// ── 결과 비교: renderer/views/compare.mjs로 옮겼다(Phase 4 대형 모듈 분리). openCompare는 window에 있다. ──
// ── 이어받기: 지금 작업(또는 일반 에이전트 터미널 탭)의 맥락(세션 JSONL·Git 변경·터미널 최근 출력·플래너 메모·대기열)을 다른 에이전트의 새 작업 세션에 넘긴다 ─────
// 이어받는 작업의 이름: 왼쪽 목록과 탭에 보이던 그대로다. 요청 첫 줄로 부르므로 그 글을 물려준다.
function handoffName(task, pane) {
  if (task?.named) return task.name;
  const shown = pane ? window.hermitSidePanel?.title(paneItem(pane)) : '';
  return shown && shown !== agentShortName(task?.provider ?? pane?.launcher) ? shown : task?.name;
}
function resolveHandoffSource(source, explicitPane) {
  const isAgent = value => hermitAgents.isAgent(value);
  const paneProvider = pane => {
    const running = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane?.launcher;
    return isAgent(running) ? running : null;
  };
  // 채팅은 이미 풀어 둔 모양으로 넘어온다(chat-tab-link.mjs handoffSource).
  if (source?.chat) return { ...source };
  if (source && typeof source === 'object' && 'terminal' in source) {
    const task = source.tab?.task ?? null;
    const provider = task?.provider ?? paneProvider(source) ?? 'shell';
    return {
      task,
      pane: source,
      provider,
      cwd: task?.cwd ?? source.promptDirectory ?? source.cwd,
      name: handoffName(task, source) || source.tab?.name || source.cwd?.split(/[\\/]/).filter(Boolean).at(-1) || '작업',
      area: source.tab?.workArea ?? workAreaFor()
    };
  }
  const task = source && typeof source === 'object' && 'id' in source ? source : null;
  if (task) {
    const pane = explicitPane ?? (runtime(task).pane && panes.has(runtime(task).pane.id) ? runtime(task).pane : null);
    return {
      task,
      pane,
      provider: task.provider || paneProvider(pane) || 'codex',
      cwd: task.cwd,
      name: handoffName(task, pane),
      area: pane?.tab?.workArea ?? sessionTabs.get(task.id)?.workArea ?? workAreaFor()
    };
  }
  const focusedTab = focusedPanel?.workArea?.current ?? lastFocusedPanel?.workArea?.current;
  if (focusedTab?.task) return resolveHandoffSource(focusedTab.task, explicitPane);
  if (focusedTab?.activePane && paneProvider(focusedTab.activePane)) return resolveHandoffSource(focusedTab.activePane);
  const fallbackTask = actionTask();
  if (fallbackTask) return resolveHandoffSource(fallbackTask, explicitPane);
  return null;
}

// 이어받기 맥락 재료: 세션 기록·Git(세션 기준점 우선)·검증·메모·연결한 노트·최근 출력·대기열. 고르기(07.5+E5)는 이 값을 걸러 만든다.
// excerpt: { label, text } — 명령 블록 하나만 옮길 때(C3 '인계에 이 블록만'). 최근 출력 대신 그 블록을 넣고 기본으로 켠다.
async function collectHandoffInputs(resolved, { reason = 'manual', resetText = '', toProvider = '', excerpt = null } = {}) {
  const { task, pane, provider, cwd, name } = resolved;
  if (resolved.chat) {
    return { taskName: name, fromProvider: provider, toProvider, isWorktree: false, cwd, reason, resetText, comparePrompt: '', planner: '', verification: null,
      queuedPrompts: [], notes: [], notesError: '', ...await resolved.chat.inputs() };
  }
  const recent = excerpt ? String(excerpt.text ?? '') : pane && panes.has(pane.id) ? recentContext(pane).text : '';
  const queuedPrompts = task ? (window.hermitAgentTurns?.getQueue?.(task.id) ?? []) : [];
  let notesError = '';
  const notes = (await Promise.all((task?.noteRefs ?? []).slice(0, 5).map(ref => api.noteRead(ref.file)
    .then(note => ({ name: note.name, text: note.text }))
    .catch(() => { notesError = '연결한 노트를 읽지 못했습니다(옮겼거나 지웠을 수 있습니다)'; return null; })))).filter(Boolean);

  // E5: 세션 기준점이 있으면 기준점 이후 변경 파일만 추출한다(다른 작업·untracked 문서 배제).
  let baselineRef = null;
  if (task?.id) {
    const turns = window.hermitAgentTurns?.getTurns?.(task.id) ?? [];
    if (turns[0]?.ref) baselineRef = { taskId: task.id, ref: turns[0].ref, commit: turns[0].commit ?? '' };
  }
  if (!baselineRef && pane?.baselineCheckpoint?.ref && pane.baselineCheckpoint.taskId) {
    baselineRef = pane.baselineCheckpoint;
  }

  const [context, snapshot, baselinePreview] = await Promise.all([
    api.handoffContext?.({
      cwd,
      provider,
      sessionId: task?.sessionId ?? '',
      threadId: task?.threadId ?? '',
      baseBranch: task?.worktree?.base ?? ''
    }).catch(() => null),
    api.gitStatus(cwd).catch(() => null),
    baselineRef && cwd && api.checkpointPreview
      ? api.checkpointPreview(cwd, baselineRef.taskId, baselineRef.ref).catch(() => null)
      : Promise.resolve(null)
  ]);

  let baseline = null;
  if (baselineRef && baselinePreview) {
    const files = [...new Set([
      ...(baselinePreview.remove ?? []),
      ...(baselinePreview.added ?? []),
      ...(baselinePreview.restore ?? [])
    ])].sort();
    baseline = {
      sha: baselineRef.commit || baselinePreview.tree || '',
      ref: baselineRef.ref,
      files
    };
  }

  // A5: 보낸 에이전트의 현재 표시 모델 이름(알려져 있을 때만).
  const sessionInfo = pane?.id ? window.hermitSessions?.get?.(pane.id) : null;
  const rawModel = sessionInfo?.model || '';
  const resolvedAlias = rawModel ? (window.hermitSessions?.resolveAlias?.(provider, rawModel) ?? null) : null;
  const fromModel = rawModel && window.hermitAgents?.displayModel
    ? window.hermitAgents.displayModel(provider, rawModel, { resolved: resolvedAlias })
    : '';

  return {
    taskName: name,
    fromProvider: provider,
    fromModel,
    toProvider,
    isWorktree: Boolean(task?.worktree),
    cwd,
    reason,
    resetText,
    context,
    baseline,
    comparePrompt: task?.comparePrompt ?? '',
    planner: legacyPlanner(task),
    verification: task?.verification ?? null,
    gitSnapshot: snapshot,
    recentTerminal: recent,
    ...(excerpt ? { terminalExcerpt: true, terminalTitle: '명령 블록 · ' + String(excerpt.label ?? '').slice(0, 80) } : {}),
    queuedPrompts,
    notes,
    notesError
  };
}

async function buildHandoffPromptForSource(resolved, { reason = 'manual', resetText = '', toProvider = '' } = {}) {
  const inputs = await collectHandoffInputs(resolved, { reason, resetText, toProvider });
  const quota = window.hermitQuotaWatch;
  if (quota?.formatHandoffPrompt) {
    const result = window.hermitHandoffFormat.prepareContext(inputs, quota.defaultSelectedHandoffItems(inputs), toProvider, quota);
    resolved.manifest = result.manifest;
    return result.text;
  }
  const { task, cwd, name } = resolved;
  const { gitSnapshot: snapshot, recentTerminal: recent } = inputs;
  return [
    `같은 작업 폴더에서 "${name}" 작업을 이어서 진행하세요. 현재 변경 사항을 검토한 뒤 남은 작업을 수행하세요.`,
    `작업 폴더: ${cwd}`,
    snapshot?.branch && `브랜치: ${snapshot.branch}`,
    task?.comparePrompt && `원래 요청:\n${task.comparePrompt.slice(0, 4000)}`,
    snapshot?.files?.length && '현재 변경 파일:\n' + [...new Set(snapshot.files.map(file => file.name))].slice(0, 80).map(name => '- ' + name).join('\n'),
    task?.verification && `기록된 검증: ${task.verification.profile ?? ''} ${task.verification.result ?? ''}`,
    legacyPlanner(task) && `작업 메모 및 남은 일:\n${legacyPlanner(task).slice(0, 3000)}`,
    recent && `이전 에이전트 터미널의 최근 출력:\n${recent.slice(-6000)}`
  ].filter(Boolean).join('\n\n');
}

// 인계 첫 요청: 에이전트가 준비되지 않은 채 이 시간이 지나면 '지금 보내기' 대기 배너로 바꾼다. 시험에서 줄일 수 있게 밖에 둔다.
const handoffWait = window.hermitHandoffWait = { bannerMs: 30000 };
// target: { model, effort, from } — 이어받을 때 고른 값. 새 작업에 남아 다음 시작에도 같은 값으로 연다.
function executeHandoff(resolved, provider, promptText, { migrateQueue = true, target = null } = {}) {
  const { task, cwd, name, area } = resolved;
  promptText = window.hermitHandoffFormat.protectHandoff(promptText);
  const hadGroup = Boolean(task?.handoffGroup);
  const groupId = task ? (task.handoffGroup ??= task.id) : crypto.randomUUID();
  const handoffId = crypto.randomUUID();
  const next = {
    id: handoffId,
    // 이어받아도 목표는 같다(설계 4.1).
    workId: task ? window.hermitWorkIds.idsOf(task).workId : handoffId,
    // 이름은 원래 작업 그대로다. 누가 이어받았는지는 표식과 전달 기록이 말한다(F9).
    name, ...(task?.named || (!task && resolved.pane?.tab?.customName) ? { named: true } : {}),
    provider,
    cwd,
    createdAt: Date.now(),
    handoffFrom: task?.id,
    handoffGroup: groupId,
    handoffContext: {
      manifest: resolved.manifest,
      version: 2, id: handoffId, source: resolved.pane?.runId ?? null,
      turnId: liveRuns.get(resolved.pane?.runId)?.turnId ?? null,
      from: task?.id ?? null, to: provider,
      sourceKind: task?.provider ?? (resolved.chat ? 'chat' : resolved.pane ? paneAgent(resolved.pane) : 'shell'),
      createdAt: Date.now(), characters: promptText.length,
      estimatedTokens: window.hermitHandoffFormat?.estimateTokens(promptText),
      migrateQueue
    },
    handoffRoot: task?.worktree?.root ?? task?.handoffRoot ?? cwd,
    ...window.hermitHandoffTarget.taskTarget(target),
    ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {})
  };
  tasks.push(next);
  persist();
  const turns = window.hermitAgentTurns;
  // T04: 인계 기록은 탭을 열기 전(준비 단계)에 만든다. 같은 ID가 준비·붙여넣기·제출·수락·완료를 모두 잇는다.
  next.pendingDelivery = window.hermitDeliveries?.record({ id: next.id, preparing: true, kind: 'handoff', label: agentShortName(provider), task: next, from: task })?.id;
  const restore = error => {
    if (next.pendingDelivery) window.hermitDeliveries?.update(next.pendingDelivery, 'failed', undefined, 'open-failed');
    delete next.pendingDelivery;
    turns?.finishTransfer(next.id, false);
    const index = tasks.indexOf(next);
    if (index >= 0) tasks.splice(index, 1);
    if (task && !hadGroup) delete task.handoffGroup;
    openTasks.delete(next.id);
    saveOpenTasks();
    persist();
    tasksSidebar();
    toast('이어받기를 열지 못해 원래 실행과 대기열을 그대로 두었습니다' + (error ? ' · ' + ipcMessage(error) : '.'), { kind: 'warn', timeout: 8000 });
    return null;
  };
  if (migrateQueue && task && turns && !turns.reserveTransfer(task.id, next.id)) {
    return restore(new Error('대기열 전송 또는 모델 변경이 진행 중입니다.'));
  }
  return openTaskSession(next, { area, prompt: promptText, submit: window.hermitInitialPrompt.get() === 'submit' }).then(tab => {
    if (!tab) return restore();
    // 전달 확인(renderer/agents/deliveries.mjs): 새 에이전트가 그 뒤 턴을 시작하면 확인됨, 끝나면 실행됨.
    if (next.pendingDelivery) window.hermitDeliveries?.attach(next.pendingDelivery, tab.activePane);
    window.attachPreviousHistory?.(tab.activePane, resolved);
    return tab;
  }, restore);
}

// 채팅으로 받기: 오른쪽에 새 채팅을 열고 본문을 입력칸에 넣는다. 보내는 것은 사용자다.
function handoffToChat(resolved, provider, promptText, target) {
  const leaf = document.createElement('section');
  const area = workArea(leaf);
  placeWorkspacePanel(leaf, resolved.area.panel, 'right');
  const chat = window.openAgentChatTab({ provider, cwd: resolved.cwd, area, name: resolved.name, model: target.model, effort: target.effort,
    initialPrompt: window.hermitHandoffFormat.protectHandoff(promptText) });
  if (!chat) { detachWorkspacePanel(leaf); return null; }
  window.hermitDeliveries?.record({ id: chat.chatId, preparing: true, kind: 'handoff', label: agentShortName(provider), task: { id: chat.chatId, provider } });
  window.hermitDeliveries?.update(chat.chatId, 'pasted');
  return chat;
}

// T06 인계 복구 동작의 단일 경로: 토스트·상단 메뉴·세션 현황 카드가 모두 이 세 함수를 부른다.
// 원본 대기열은 실패한 인계에서 이미 원본으로 돌아와 있다(T03 finishTransfer(false)). 다시 인계하면 새 보류가 그 항목을 다시 잡는다.
window.hermitHandoff = {
  sourceOf: task => (task?.handoffFrom ? tasks.find(item => item.id === task.handoffFrom) ?? null : null),
  // 원본으로 돌아가기: 원본 작업을 열고, 인계 실패로 멈춘 원본 대기열이 있으면 재개를 묻는다.
  returnToSource(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못했습니다(닫혔거나 지워짐).'); return null; }
    const turns = window.hermitAgentTurns;
    const queued = turns?.getQueue(source.id).length ?? 0;
    const opened = chooseTask(source);
    if (queued && turns.isPaused(source.id)) {
      toast(source.name + ' · 대기열 ' + queued + '건이 일시정지 상태입니다.', { kind: 'info', eventKey: 'source-paused:' + source.id, target: { taskId: source.id },
        action: { label: '대기열 재개', run: () => turns.setPaused(source.id, false) } });
    }
    return opened;
  },
  // 같은 에이전트와 같은 모델로 다시 인계(원본 대기열 그대로 다시 보류).
  retry(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못해 다시 인계할 수 없습니다.'); return null; }
    return handoffToProvider(source, task.provider, { reason: 'manual', migrateQueue: true, target: window.hermitHandoffTarget.targetOf(task) });
  },
  // 대상 바꾸기: 원본에서 인계 창을 다시 연다(에이전트를 고른다).
  retarget(task) {
    const source = this.sourceOf(task);
    if (!source) { status('원본 작업을 찾지 못해 대상을 바꿀 수 없습니다.'); return null; }
    return openHandoff(source, { reason: 'manual' });
  },
  // 받은 인계가 실패·확인 필요일 때 보일 동작([라벨, 함수]).
  actions(task) {
    const status = window.hermitHandoffStatus;
    const delivery = task && status ? status.latestReceived(window.hermitDeliveries?.list() ?? [], task.id) : null;
    const view = delivery ? status.handoffView(delivery, runtime(task).pane?.failure ?? null) : null;
    if (!view || !['failed', 'uncertain'].includes(view.state) || !this.sourceOf(task)) return [];
    return [['원본으로 돌아가기', () => this.returnToSource(task)], ['같은 에이전트로 다시 인계', () => this.retry(task)], ['다른 에이전트로 다시 인계…', () => this.retarget(task)]];
  }
};
document.addEventListener('hermit-deliveries-change', () => scheduleSidebarRuns());

// 지난번 인계 대상이 사라졌으면 원래 작업을 유지하고 다시 고르게 한다.
async function lastHandoffTarget(provider) {
  const last = window.hermitQuotaWatch?.getPrefs?.().targets?.[provider];
  if (!last) return null;
  const catalog = last.model ? await Promise.resolve(api.modelCatalog(provider, false)).catch(() => null) : null;
  const checked = window.hermitHandoffTarget.checkTarget({ provider, ...last, catalog });
  if (checked.note || (last.model && !catalog)) {
    toast(agentShortName(provider) + ' · 선택한 모델이나 추론 수준의 지원을 확인할 수 없어 인계를 멈췄습니다.', {
      kind: 'warn', timeout: 10000, action: { label: 'CLI 확인', run: () => { openAppSettings(); window.hermitSettingsHub.selectPage('tools'); } }
    });
    return false;
  }
  return { model: checked.model, effort: checked.effort, from: 'last' };
}

// target: 넘길 값을 이미 아는 경우(다시 인계). 없으면 지난번 값을 쓴다.
async function handoffToProvider(source, provider, { reason = 'quota', resetText = '', migrateQueue = true, pane, target = null } = {}) {
  const resolved = resolveHandoffSource(source, pane);
  if (!resolved) { status('이어받을 에이전트 세션을 찾지 못했습니다.'); return null; }
  try {
    toast(`${agentShortName(provider)}로 이어받기 맥락을 준비하는 중…`, { kind: 'info', timeout: 2500 });
    const [prompt, chosen] = await Promise.all([buildHandoffPromptForSource(resolved, { reason, resetText, toProvider: provider }), target ?? lastHandoffTarget(provider)]);
    if (chosen === false) return null;
    return await executeHandoff(resolved, provider, prompt, { migrateQueue, target: chosen });
  } catch (error) {
    report(error);
    return null;
  }
}

// provider: 처음 고를 에이전트(없으면 한도가 남은 다음 후보).
async function openHandoff(source, { reason = 'manual', resetText = '', pane, excerpt = null, provider: wanted = null } = {}) {
  const resolved = resolveHandoffSource(source, pane);
  if (!resolved) { status('이어받을 에이전트 세션이나 터미널을 먼저 선택하세요.'); return; }
  const dialog = byId('handoff-dialog');
  if (dialog.open) return;

  const usage = window.hermitAgentUsage?.state ?? {};
  const prefs = window.hermitQuotaWatch?.getPrefs?.() ?? {};
  const ranked = window.hermitQuotaWatch?.pickFallbackProvider?.(resolved.provider, {
    fallbackOrder: prefs.fallbackOrder,
    usageData: usage.data,
    agyExhausted: usage.agyExhausted
  });
  const candidates = ranked?.candidates?.length
    ? ranked.candidates
    : otherProviders(resolved.provider).map(id => ({ id, label: agentName({ provider: id }), remaining: null, exhausted: false }));

  const rows = candidates.map(cand => ({ id: cand.id, name: agentName({ provider: cand.id }) }));
  if (hermitAgents.isAgent(resolved.provider)) rows.push({ id: resolved.provider, name: agentName({ provider: resolved.provider }), detail: '같은 에이전트 · 새 대화로' });
  const prepare = byId('handoff-prepare');
  let onProvider = () => {};
  // 받는 곳은 채팅에서 열었을 때만 고른다. 고르기 전에는 채팅, 채팅이 읽기만 하는 에이전트면 터미널이다.
  const placeBox = byId('handoff-place');
  let place = null;
  const readOnlyChat = () => window.hermitChatPermission?.first(provider) === 'plan';
  const placeOf = () => (resolved.chat ? place ?? (readOnlyChat() ? 'terminal' : 'chat') : 'terminal');
  const syncPlace = () => {
    const destination = agentShortName(provider) + (placeOf() === 'chat' ? ' 채팅' : ' 터미널');
    byId('handoff-context').textContent = `${resolved.name} · ${agentName({ provider: resolved.provider })} → ${destination} · ${resolved.cwd}`;
    placeBox.hidden = !resolved.chat;
    for (const button of placeBox.querySelectorAll('[data-place]')) button.setAttribute('aria-pressed', String(button.dataset.place === placeOf()));
    byId('handoff-hint').textContent = placeOf() === 'chat'
      ? '오른쪽에 새 채팅을 열고 입력칸에 이 내용을 넣습니다. 확인한 뒤 직접 보내세요. 지금 채팅은 그대로 둡니다.' + (readOnlyChat() ? ' 이 채팅은 읽기만 하는 권한으로 시작합니다.' : '')
      : '새 터미널에서 에이전트가 준비되면 이 내용을 첫 요청으로 넣습니다. 권한은 CLI 기본으로 시작하고, 지금 탭은 그대로 둡니다.';
  };
  placeBox.onclick = event => {
    const button = event.target.closest('[data-place]');
    if (button) { place = button.dataset.place; syncPlace(); }
  };
  let provider = null;
  const picker = window.hermitHandoffPicker.mount(byId('handoff-provider'), {
    rows, usage, targets: prefs.targets, choice: wanted ?? ranked?.recommended ?? null,
    onChange: () => { if (picker.value().provider !== provider) syncProvider(); }
  });
  const syncProvider = () => {
    provider = picker.value().provider;
    prepare.textContent = `${agentShortName(provider)}로 이어받기`;
    syncPlace();
    onProvider();
  };
  syncProvider();

  const queueWrap = byId('handoff-queue-wrap');
  const queueCheck = byId('handoff-migrate-queue');
  const queueLabel = byId('handoff-queue-label');
  const queuedCount = resolved.task ? (window.hermitAgentTurns?.getQueue?.(resolved.task.id)?.length ?? 0) : 0;
  if (queueWrap && queueCheck && queueLabel) {
    queueWrap.hidden = queuedCount === 0;
    queueCheck.checked = queuedCount > 0;
    queueLabel.textContent = `대기 중인 후속 요청 ${queuedCount}건도 새 에이전트로 옮기기`;
  }

  const input = byId('handoff-text');
  const lengthBadge = byId('handoff-length');
  const syncLength = () => {
    if (!lengthBadge) return;
    lengthBadge.textContent = window.hermitHandoffFormat?.formatLengthBadge
      ? window.hermitHandoffFormat.formatLengthBadge(input.value)
      : `예상 길이 ${input.value.length.toLocaleString()}자`;
  };
  const ticket = crypto.randomUUID();
  dialog.dataset.request = ticket;
  prepare.disabled = true;
  input.readOnly = true;
  input.value = '세션 기록과 Git 변경 맥락을 수집하는 중…';
  if (lengthBadge) lengthBadge.textContent = '';
  // 옮길 맥락 고르기(07.5+E5): 항목을 켜고 끄면 내용을 다시 만든다. 직접 고친 뒤에는 덮어쓰지 않고 '다시 만들기'를 보인다.
  const itemsBox = byId('handoff-items');
  const rebuild = byId('handoff-rebuild');
  let inputs = null;
  let edited = false;
  const selected = () => new Set([...itemsBox.querySelectorAll('input[type=checkbox]:checked')].map(box => box.value));
  const compose = () => {
    if (!inputs) return;
    const quota = window.hermitQuotaWatch;
    const result = window.hermitHandoffFormat.prepareContext(inputs, selected(), provider, quota);
    resolved.manifest = result.manifest;
    input.value = result.text;
    edited = false;
    rebuild.hidden = true;
    syncLength();
  };
  onProvider = () => {
    if (!inputs) return;
    if (edited) rebuild.hidden = false;
    else compose();
  };
  input.oninput = () => { edited = true; syncLength(); };
  rebuild.onclick = compose;
  itemsBox.replaceChildren();
  itemsBox.hidden = true;
  rebuild.hidden = true;
  dialog.querySelector('form').onsubmit = event => {
    if (event.submitter?.value !== 'prepare') return;
    event.preventDefault();
    if (prepare.disabled || dialog.dataset.request !== ticket || !input.value.trim()) return;
    if (!picker.valid()) return;
    const target = picker.value();
    const migrateQueue = Boolean(queueCheck?.checked && queuedCount > 0);
    dialog.close();
    if (inputs) resolved.manifest = {...resolved.manifest,target:provider,edited};
    window.hermitQuotaWatch?.savePrefs?.({ targets: { ...window.hermitQuotaWatch.getPrefs().targets, [provider]: { model: target.model, effort: target.effort } } });
    if (placeOf() === 'chat') { try { handoffToChat(resolved, provider, input.value, target); } catch (error) { report(error); } }
    else executeHandoff(resolved, provider, input.value, { migrateQueue, target }).catch(report);
  };
  dialog.showModal();
  byId('handoff-provider').querySelector('[aria-checked=true]')?.focus();

  if (!window.hermitQuotaWatch?.handoffItems) {
    const prompt = await buildHandoffPromptForSource(resolved, { reason, resetText, toProvider: provider });
    if (dialog.open && dialog.dataset.request === ticket) { prepare.disabled = input.readOnly = false; input.value = prompt; syncLength(); }
    return;
  }
  inputs = await collectHandoffInputs(resolved, { reason, resetText, toProvider: provider, excerpt });
  if (!dialog.open || dialog.dataset.request !== ticket) return;
  prepare.disabled = input.readOnly = false;
  const legend = document.createElement('legend');
  legend.textContent = '옮길 맥락';
  const itemRow = item => {
    const row = document.createElement('label');
    row.className = 'handoff-item';
    row.dataset.item = item.id;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = item.id;
    box.checked = item.defaultChecked ?? item.available;
    box.disabled = !item.available;
    box.onchange = () => { if (edited) rebuild.hidden = false; else compose(); };
    const body = document.createElement('span');
    body.className = 'handoff-item-body';
    const head = document.createElement('span');
    head.className = 'handoff-item-head';
    const text = document.createElement('span');
    text.textContent = item.label;
    head.append(text);
    if (item.source) {
      const src = document.createElement('span');
      src.className = 'handoff-item-source';
      src.textContent = item.source;
      src.title = item.source;
      head.append(src);
    }
    const note = document.createElement('small');
    note.textContent = item.available ? item.detail : item.reason;
    note.title = note.textContent;
    body.append(head, note);
    row.append(box, body);
    return row;
  };
  const items = window.hermitQuotaWatch.handoffItems(inputs);
  const absent = items.filter(item => !item.available);
  itemsBox.replaceChildren(legend, ...items.filter(item => item.available).map(itemRow));
  // 없는 항목은 접어 둔다. 펼치면 왜 없는지 보인다.
  if (absent.length) {
    const fold = document.createElement('details');
    fold.className = 'handoff-absent';
    const summary = document.createElement('summary');
    summary.textContent = `없는 항목 ${absent.length}개`;
    fold.append(summary, ...absent.map(itemRow));
    itemsBox.append(fold);
  }
  itemsBox.hidden = false;
  compose();
}
window.openHandoff = openHandoff;
window.handoffToProvider = handoffToProvider;
window.findTaskById = id => tasks.find(item => item.id === id) ?? null;
// 파이프라인 단계 터미널(renderer/agents/orchestrator.mjs). worktree면 저장소에 agent/<이름> 브랜치와 worktree를 따로 만들고
// 같은 compareGroup으로 묶어 끝난 뒤 비교 화면에서 고른다(병렬 단계).
// U5 DAG: worktreeInfo(main/dag-git.cjs가 이미 만든 worktree)를 주면 새로 만들지 않고 그 폴더로 연다(taskId는 그 worktree의 ID).
// model·effort는 다음 시작 인수로 넘어간다(renderer.js spawn launchOptions).
window.createPipelineTaskSession = async ({ profileId = null, name, provider, cwd, handoffGroup, pipelineId, area, prompt, worktree = false, worktreeInfo = null, taskId = null, model = null, effort = null, permission = null, compareGroup, comparePrompt, activate = true, submit = true }) => {
  const id = typeof taskId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(taskId) && !tasks.some(item => item.id === taskId) ? taskId : crypto.randomUUID();
  const taskName = uniqueTaskName(name);
  let folder = cwd;
  let tree = null;
  let setup = null;
  if (worktreeInfo?.path) {
    tree = { root: worktreeInfo.root, path: worktreeInfo.path, branch: worktreeInfo.branch, base: worktreeInfo.base, head: worktreeInfo.head };
    folder = worktreeInfo.path;
    if (window.worktreeSetup) setup = await window.worktreeSetup.prepare(tree);
  } else if (worktree) {
    const created = await api.taskWorktreeCreate(cwd, taskName, id);
    tree = { root: created.root, path: created.path, branch: created.branch, base: created.base, head: created.head };
    folder = created.path;
    if (window.worktreeSetup) setup = await window.worktreeSetup.prepare(created);
  }
  const next = {
    id,
    name: taskName,
    provider,
    cwd: folder,
    createdAt: Date.now(),
    handoffGroup,
    handoffRoot: cwd,
    ...(pipelineId ? { pipelineId } : {}),
    ...(profileId ? { profileId } : {}),
    ...(tree ? { worktree: tree } : {}),
    ...(compareGroup ? { compareGroup, comparePrompt: comparePrompt ?? '' } : {}),
    ...(typeof model === 'string' && model ? { model } : {}),
    ...(typeof effort === 'string' && effort ? { effort } : {}),
    ...(['plan', 'acceptEdits', 'auto'].includes(permission) ? { permission } : {}),
    ...(provider === 'claude' ? { sessionId: crypto.randomUUID() } : {})
  };
  tasks.push(next);
  persist();
  // submit: 파이프라인 단계는 보낸다(기본). 위임(delegate.mjs)은 '첫 요청' 설정을 따른다.
  const tab = await openTaskSession(next, { area: area && panelTree.contains(area.panel) ? area : workAreaFor(), prompt, activate, submit });
  tasksSidebar();
  if (setup) window.worktreeSetup?.afterCreate([{ id, name: taskName, worktree: tree, setup }]).catch(report);
  return { task: next, tab };
};
// 파이프라인이 단계 터미널을 확인할 때: 열려 있는가, 에이전트가 살아 있는가, 지금 턴을 도는가(중복 실행 방지).
window.taskSessionInfo = taskId => {
  const task = tasks.find(item => item.id === taskId) ?? null;
  if (!task) return null;
  const tab = sessionTabs.get(taskId);
  const open = !!(tab?.workArea && !tab.placeholder && panelTree.contains(tab.workArea.panel));
  const pane = open ? tab.activePane ?? null : null;
  const run = pane?.runId ? liveRuns.get(pane.runId) : null;
  const alive = !!(pane && !pane.exited && run && run.status !== 'ended');
  return { task, tab: open ? tab : null, pane, open, alive, busy: alive && run.status === 'working' };
};
// 이미 있는 단계 터미널에 다시 지시를 보낸다(검증 실패 뒤 재시도). 닫혀 있으면 다시 연다(세션 이어서).
window.resumeTaskSession = async (taskId, { prompt, area, activate = true } = {}) => {
  const task = tasks.find(item => item.id === taskId);
  if (!task) return null;
  const tab = await openTaskSession(task, { area, prompt, activate });
  return { task, tab };
};
window.openCompareForTask = taskId => {
  const task = tasks.find(item => item.id === taskId);
  if (task?.compareGroup) openCompare(task).catch(report);
};

