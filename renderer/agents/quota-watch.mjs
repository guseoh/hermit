// 한도 소진(Usage Limit) 감지 · 인라인 전환 배너 · 자동 폴백 · 구조화 핸드오프 프롬프트 빌더.
// 순수 함수(detectQuotaLimit, pickFallbackProvider, formatHandoffPrompt, normalizePrefs)는 DOM 없이 단위 테스트 가능.
import { parseContract, hasContract, contractRequest } from './handoff-contract.mjs';
import { isAdminCommand, stripAdminScreens } from '../core/admin-screens.mjs';
export const handoffPrefsKey = 'hermit-handoff-prefs-v1';
export const PROVIDERS = ['claude', 'codex', 'agy'];
export const DEFAULT_PREFS = {
  autoSwitch: false,
  delaySec: 8,
  fallbackOrder: ['claude', 'codex', 'agy']
};

const PROVIDER_LABELS = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const CLAUDE_QUOTA_RE = /(?:Usage limit reached|5-hour limit reached|weekly limit reached|out of extra usage|You've hit your limit)/i;
const CLAUDE_RESET_RE = /(?:limit resets|resets at|continue automatically at)\s+([0-9]{1,2}:[0-9]{2}\s*(?:am|pm)?(?:\s*\([^)]+\))?)/i;
const CODEX_QUOTA_RE = /(?:You've hit your usage limit|usage limit reached|rate limit reached|quota exceeded|too many requests)/i;
const AGY_QUOTA_RE = /(?:Individual quota reached|exhausted your quota|RESOURCE_EXHAUSTED|quota exceeded|quota_exceeded)/i;
const CODE_NOISE_RE = /(?:^\s*(?:const|let|var|export|return|\/\/|\*|\+|-)\b.*\/.*\/|detect(?:AgyQuotaExhausted|QuotaLimit)\s*\(|assert\.)/;

export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_RE, '');
}

export function normalizePrefs(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const autoSwitch = src.autoSwitch === true;
  const rawDelay = Number(src.delaySec);
  const delaySec = Number.isFinite(rawDelay) ? Math.max(3, Math.min(60, Math.round(rawDelay))) : DEFAULT_PREFS.delaySec;
  const order = Array.isArray(src.fallbackOrder)
    ? src.fallbackOrder.filter(p => PROVIDERS.includes(p))
    : [];
  const dedup = [...new Set([...order, ...PROVIDERS])];
  return { autoSwitch, delaySec, fallbackOrder: dedup };
}

export function detectQuotaLimit(provider, text) {
  if (!PROVIDERS.includes(provider) || typeof text !== 'string' || !text) return null;
  const clean = stripAnsi(text);
  const lines = clean.split(/\r?\n/).filter(line => line.trim() && !CODE_NOISE_RE.test(line));
  if (!lines.length) return null;
  const filtered = lines.join('\n');
  if (provider === 'claude') {
    const m = filtered.match(CLAUDE_QUOTA_RE);
    if (!m) return null;
    const reset = filtered.match(CLAUDE_RESET_RE)?.[1]?.trim() ?? '';
    return { provider, matched: m[0], resetText: reset };
  }
  if (provider === 'codex') {
    const m = filtered.match(CODEX_QUOTA_RE);
    if (!m) return null;
    const reset = filtered.match(CLAUDE_RESET_RE)?.[1]?.trim() ?? '';
    return { provider, matched: m[0], resetText: reset };
  }
  if (provider === 'agy') {
    const m = filtered.match(AGY_QUOTA_RE);
    if (!m) return null;
    return { provider, matched: m[0], resetText: '' };
  }
  return null;
}

export function providerRemainingPercent(provider, usageData, agyExhausted) {
  if (provider === 'agy' && agyExhausted?.at && Date.now() - agyExhausted.at < 30 * 60 * 1000) {
    return 0;
  }
  const entry = usageData?.[provider];
  if (!entry) return null;
  const windows = [entry.session, entry.weekly].filter(w => w && Number.isFinite(w.usedPercent));
  if (!windows.length) return null;
  const maxUsed = Math.max(...windows.map(w => w.usedPercent));
  return Math.max(0, Math.round(100 - maxUsed));
}

export function pickFallbackProvider(currentProvider, {
  fallbackOrder = DEFAULT_PREFS.fallbackOrder,
  usageData = null,
  agyExhausted = null
} = {}) {
  const order = [...new Set([...(Array.isArray(fallbackOrder) ? fallbackOrder : PROVIDERS), ...PROVIDERS])]
    .filter(p => PROVIDERS.includes(p) && p !== currentProvider);

  const candidates = order.map(id => {
    const remaining = providerRemainingPercent(id, usageData, agyExhausted);
    const exhausted = remaining !== null && remaining <= 0;
    return { id, label: PROVIDER_LABELS[id] ?? id, remaining, exhausted };
  });

  // 잔여 한도가 남은 후보를 앞으로 정렬한다(원래 우선순위는 유지).
  const available = candidates.filter(c => !c.exhausted);
  const unavailable = candidates.filter(c => c.exhausted);
  const sorted = [...available, ...unavailable];
  const recommended = available[0]?.id ?? sorted[0]?.id ?? null;

  return { recommended, hasAvailable: available.length > 0, candidates: sorted };
}

export function formatHandoffPrompt({
  taskName = '',
  fromProvider = '',
  cwd = '',
  reason = 'manual',
  resetText = '',
  context = null,
  comparePrompt = '',
  planner = '',
  verification = null,
  gitSnapshot = null,
  recentTerminal = '',
  queuedPrompts = [],
  notes = []
} = {}) {
  const fromLabel = PROVIDER_LABELS[fromProvider] ?? fromProvider ?? '이전 에이전트';
  const titlePart = taskName ? `"${taskName}" ` : '';
  const intro = reason === 'quota'
    ? `이전 에이전트(${fromLabel})가 사용량 한도에 도달해 중단되었습니다${resetText ? ` (초기화: ${resetText})` : ''}. 같은 작업 폴더에서 ${titlePart}작업을 이어서 진행하세요. 현재 코드 변경 사항과 아래 진행 내역을 먼저 확인한 뒤 남은 작업을 수행하세요.`
    : `같은 작업 폴더에서 ${titlePart}작업을 이어서 진행하세요. 현재 변경 사항과 아래 맥락을 검토한 뒤 남은 작업을 수행하세요.`;

  const branch = context?.git?.branch || gitSnapshot?.branch || '';
  const rawGoal = (comparePrompt || context?.initialGoal || '').trim();
  const initialGoal = (isAdminCommand(rawGoal) ? '' : rawGoal).slice(0, 1500);
  const recentUsers = Array.isArray(context?.recentUserMessages)
    ? context.recentUserMessages.filter(m => Boolean(m) && !isAdminCommand(m))
    : [];
  const lastSummary = (context?.lastAssistantSummary || '').trim().slice(0, 3500);
  const commits = Array.isArray(context?.git?.commits) ? context.git.commits.slice(0, 12) : [];
  const statusFiles = gitSnapshot?.files?.length
    ? gitSnapshot.files.slice(0, 60).map(f => '- ' + f.name)
    : (Array.isArray(context?.git?.statusFiles) ? context.git.statusFiles.slice(0, 60).map(f => '- ' + f) : []);
  const editedFiles = Array.isArray(context?.editedFiles) ? context.editedFiles.slice(0, 30) : [];
  const shortstat = context?.git?.shortstat || '';
  const tailBudget = lastSummary ? 2200 : 5000;
  const trimmedRecent = stripAdminScreens(recentTerminal).slice(-tailBudget);

  // 구조화 인계 계약(handoff-contract.mjs) 순서: 목표 · 바꾼 파일 · 검증 결과 · 남은 일 · 주의. 그 뒤에 참고 자료.
  // 이전 에이전트가 답 끝에 인계 칸을 남겼으면 그 칸을 쓰고, 없으면 진행 요약 전체를 '남은 일'에 둔다.
  const left = parseContract(lastSummary);
  const structured = hasContract(left);
  const changed = statusFiles.length ? statusFiles.join('\n')
    : editedFiles.length ? editedFiles.map(f => '- ' + f).join('\n') : (left.changed ?? '');
  const verified = verification ? `${verification.profile ?? ''} ${verification.result ?? ''}`.trim() : (left.verification ?? '');
  const goalText = [initialGoal, recentUsers.length && `최근 사용자 지시:\n${recentUsers.map((m, i) => `${i + 1}. ${m}`).join('\n')}`]
    .filter(Boolean).join('\n\n') || (left.goal ?? '');

  const sections = [
    intro,
    cwd && `작업 폴더: ${cwd}`,
    branch && `브랜치: ${branch}${shortstat ? ` (${shortstat})` : ''}`,
    goalText && `## 목표\n${goalText}`,
    changed && `## 바꾼 파일\n${changed}`,
    verified && `## 검증 결과\n${verified}`,
    structured ? left.remaining && `## 남은 일\n${left.remaining}` : lastSummary && `## 남은 일\n(이전 에이전트의 마지막 진행 요약)\n${lastSummary}`,
    structured && left.cautions && `## 주의\n${left.cautions}`,
    commits.length && `## 최근 커밋\n${commits.map(c => '- ' + c).join('\n')}`,
    planner && `## 작업 메모(플래너)\n${String(planner).slice(0, 2500)}`,
    ...(Array.isArray(notes) ? notes : []).filter(note => note?.text?.trim()).slice(0, 5)
      .map(note => `## 노트 · ${note.name}\n${String(note.text).trim().slice(0, 3000)}`),
    Array.isArray(queuedPrompts) && queuedPrompts.length && `## 대기 중이던 후속 요청\n${queuedPrompts.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    trimmedRecent && `## 이전 에이전트 터미널 최근 출력\n${trimmedRecent}`,
    contractRequest()
  ];

  return sections.filter(Boolean).join('\n\n');
}

// 이어받기 화면에서 고를 맥락 항목(계획 07.5). 없는 항목은 이유와 함께 끈다.
export const handoffItemDefs = [
  ['goal', '원래 요청'], ['session', '진행 요약'], ['planner', '작업 메모'], ['notes', '노트'],
  ['verification', '최근 검증'], ['git', 'Git 변경 요약'], ['terminal', '최근 출력'], ['queue', '대기열']
];

export function handoffItems(inputs = {}) {
  const context = inputs.context ?? null;
  const users = (context?.recentUserMessages ?? []).filter(m => Boolean(m) && !isAdminCommand(m));
  const lastSummary = (context?.lastAssistantSummary ?? '').trim();
  const hasSummaryOrContract = Boolean(lastSummary) || hasContract(parseContract(lastSummary));
  const files = inputs.gitSnapshot?.files?.length ?? context?.git?.statusFiles?.length ?? 0;
  const commits = context?.git?.commits?.length ?? 0;
  const notes = (inputs.notes ?? []).filter(note => note?.text?.trim());
  const queue = inputs.queuedPrompts?.length ?? 0;
  const rawTerminal = String(inputs.recentTerminal ?? '').trim();
  const cleanTerminal = stripAdminScreens(rawTerminal);
  const goalCandidate = (inputs.comparePrompt || context?.initialGoal || '').trim();
  const reasons = {
    goal: goalCandidate && !isAdminCommand(goalCandidate) ? '' : '세션 기록에서 원래 요청을 찾지 못했습니다',
    session: users.length || lastSummary ? '' : !context || context.source === 'none' ? '세션 기록을 찾지 못했습니다' : '진행 요약이 없습니다',
    planner: String(inputs.planner ?? '').trim() ? '' : '작업 메모가 없습니다',
    notes: notes.length ? '' : inputs.notesError || '연결한 노트가 없습니다',
    verification: inputs.verification ? '' : '검증 기록이 없습니다',
    git: files || commits ? '' : inputs.gitSnapshot?.root || context?.git?.branch ? '변경·커밋이 없습니다' : 'Git 저장소가 아니거나 읽지 못했습니다',
    terminal: cleanTerminal ? '' : rawTerminal ? '관리 화면 외 출력이 없습니다' : '열린 터미널의 출력이 없습니다',
    queue: queue ? '' : '대기 중인 요청이 없습니다'
  };
  const details = {
    session: users.length ? '지시 ' + users.length + '개' : '',
    notes: notes.length + '개',
    verification: inputs.verification ? [inputs.verification.profile, inputs.verification.result].filter(Boolean).join(' · ') : '',
    git: [files ? '파일 ' + files + '개' : '', commits ? '커밋 ' + commits + '개' : ''].filter(Boolean).join(' · '),
    terminal: hasSummaryOrContract ? '진행 요약이 있어 기본 끔' : '',
    queue: queue + '건'
  };
  return handoffItemDefs.map(([id, label]) => {
    const available = !reasons[id];
    const defaultChecked = id === 'terminal' ? (available && !hasSummaryOrContract) : available;
    return { id, label, available, defaultChecked, reason: reasons[id], detail: reasons[id] ? '' : details[id] ?? '' };
  });
}

export function defaultSelectedHandoffItems(inputs = {}) {
  return new Set(handoffItems(inputs).filter(item => item.defaultChecked).map(item => item.id));
}

// 고르지 않은 항목을 비운 입력. 브랜치 이름은 기본 정보로 남긴다.
export function selectHandoffInputs(inputs = {}, selected = new Set(handoffItemDefs.map(([id]) => id))) {
  const on = id => selected.has(id);
  const context = inputs.context ? { ...inputs.context } : null;
  if (context) {
    if (!on('goal')) context.initialGoal = '';
    if (!on('session')) Object.assign(context, { recentUserMessages: [], lastAssistantSummary: '', editedFiles: [] });
    if (!on('git') && context.git) context.git = { branch: context.git.branch };
  }
  return {
    ...inputs,
    context,
    comparePrompt: on('goal') ? inputs.comparePrompt ?? '' : '',
    planner: on('planner') ? inputs.planner ?? '' : '',
    notes: on('notes') ? inputs.notes ?? [] : [],
    verification: on('verification') ? inputs.verification ?? null : null,
    gitSnapshot: on('git') ? inputs.gitSnapshot ?? null : (inputs.gitSnapshot?.branch ? { branch: inputs.gitSnapshot.branch } : null),
    recentTerminal: on('terminal') ? inputs.recentTerminal ?? '' : '',
    queuedPrompts: on('queue') ? inputs.queuedPrompts ?? [] : []
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const COOLDOWN_MS = 60 * 1000;
  const stateByPane = new WeakMap();

  function loadPrefs() {
    try {
      return normalizePrefs(JSON.parse(localStorage.getItem(handoffPrefsKey) ?? '{}'));
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  let prefs = loadPrefs();

  function savePrefs(next) {
    prefs = normalizePrefs({ ...prefs, ...(next ?? {}) });
    try { localStorage.setItem(handoffPrefsKey, JSON.stringify(prefs)); } catch {}
    return prefs;
  }

  function getState(pane) {
    let state = stateByPane.get(pane);
    if (!state) {
      state = { buffer: '', banner: null, timer: 0, lastHitAt: 0, autoSwitched: false, hit: null };
      stateByPane.set(pane, state);
    }
    return state;
  }

  function stopCountdown(state) {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = 0;
    }
  }

  function clear(pane) {
    const state = stateByPane.get(pane);
    if (!state) return;
    stopCountdown(state);
    if (state.banner) {
      state.banner.remove();
      state.banner = null;
      window.scheduleFit?.();
    }
    state.hit = null;
    state.autoSwitched = false;
  }

  function runningProvider(pane) {
    const detected = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane?.launcher;
    return PROVIDERS.includes(detected) ? detected : null;
  }

  function renderBanner(pane, hit) {
    const state = getState(pane);
    stopCountdown(state);
    const usage = window.hermitAgentUsage?.state ?? {};
    const { recommended, hasAvailable, candidates } = pickFallbackProvider(hit.provider, {
      fallbackOrder: prefs.fallbackOrder,
      usageData: usage.data,
      agyExhausted: usage.agyExhausted
    });

    let banner = state.banner;
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'pane-quota-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', '에이전트 사용량 한도 도달');
      pane.host.before(banner);
      state.banner = banner;
      window.scheduleFit?.();
    }
    banner.dataset.provider = hit.provider;
    banner.replaceChildren();

    const info = document.createElement('div');
    info.className = 'pane-quota-info';
    const text = document.createElement('span');
    text.className = 'pane-quota-text';
    const name = PROVIDER_LABELS[hit.provider] ?? hit.provider;
    text.textContent = `${name} 사용량 한도에 도달했습니다${hit.resetText ? ` (${hit.resetText} 초기화)` : ''}`;
    info.append(text);

    const countdownEl = document.createElement('span');
    countdownEl.className = 'pane-quota-countdown';
    countdownEl.hidden = true;
    info.append(countdownEl);

    const actions = document.createElement('div');
    actions.className = 'pane-quota-actions';

    const cancelAutoBtn = document.createElement('button');
    cancelAutoBtn.type = 'button';
    cancelAutoBtn.className = 'ghost';
    cancelAutoBtn.textContent = '자동 전환 취소';
    cancelAutoBtn.hidden = true;
    cancelAutoBtn.onclick = () => {
      stopCountdown(state);
      countdownEl.hidden = true;
      cancelAutoBtn.hidden = true;
    };
    actions.append(cancelAutoBtn);

    const source = pane.tab?.task ?? pane;

    for (const cand of candidates) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (cand.id === recommended && !cand.exhausted) btn.className = 'primary';
      const suffix = cand.exhausted ? ' (한도 소진)' : cand.remaining !== null ? ` (${cand.remaining}%)` : '';
      btn.textContent = `${cand.label}로 이어하기${suffix}`;
      btn.onclick = () => {
        stopCountdown(state);
        clear(pane);
        window.handoffToProvider?.(source, cand.id, {
          reason: 'quota',
          resetText: hit.resetText,
          migrateQueue: true,
          pane
        });
      };
      actions.append(btn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'ghost';
    editBtn.textContent = '편집…';
    editBtn.title = '전달할 내용을 편집한 뒤 넘기기';
    editBtn.onclick = () => {
      stopCountdown(state);
      countdownEl.hidden = true;
      cancelAutoBtn.hidden = true;
      window.openHandoff?.(source, { reason: 'quota', resetText: hit.resetText, pane });
    };
    actions.append(editBtn);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.title = '배너 닫기';
    closeBtn.setAttribute('aria-label', '배너 닫기');
    if (typeof window.setPanelIcon === 'function') window.setPanelIcon(closeBtn, 'close');
    else closeBtn.textContent = '×';
    closeBtn.onclick = () => clear(pane);
    actions.append(closeBtn);

    banner.append(info, actions);

    // 자동 전환 옵션이 켜져 있고 여유 있는 대체 에이전트가 있으면 카운트다운 후 자동 인계한다.
    if (prefs.autoSwitch && hasAvailable && recommended && !state.autoSwitched) {
      let left = prefs.delaySec;
      const targetLabel = PROVIDER_LABELS[recommended] ?? recommended;
      countdownEl.hidden = false;
      cancelAutoBtn.hidden = false;
      countdownEl.textContent = `· ${left}초 후 ${targetLabel}로 자동 전환`;
      state.timer = setInterval(() => {
        if (!pane.host?.isConnected || !state.banner?.isConnected) {
          stopCountdown(state);
          return;
        }
        left -= 1;
        if (left > 0) {
          countdownEl.textContent = `· ${left}초 후 ${targetLabel}로 자동 전환`;
          return;
        }
        stopCountdown(state);
        state.autoSwitched = true;
        clear(pane);
        window.handoffToProvider?.(source, recommended, {
          reason: 'quota',
          resetText: hit.resetText,
          migrateQueue: true,
          pane
        });
      }, 1000);
    }
  }

  function triggerQuotaHit(pane, hit) {
    const state = getState(pane);
    const now = Date.now();
    if (state.banner && state.hit?.provider === hit.provider) return;
    if (now - state.lastHitAt < COOLDOWN_MS && state.hit?.provider === hit.provider) return;
    state.lastHitAt = now;
    state.hit = hit;
    if (pane.tab?.task && window.hermitOrchestrator?.onQuotaHit?.(pane.tab.task, hit)) return;
    renderBanner(pane, hit);
  }

  function feed(pane, chunk) {
    if (!pane || typeof chunk !== 'string' || !chunk) return;
    const provider = runningProvider(pane);
    if (!provider) return;
    const state = getState(pane);
    state.buffer = (state.buffer + stripAnsi(chunk)).slice(-4096);
    const hit = detectQuotaLimit(provider, state.buffer);
    if (hit) triggerQuotaHit(pane, hit);
  }

  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state, event: hookEvent } = event.detail ?? {};
    if (!pane) return;
    if (hookEvent === 'agy-quota') {
      triggerQuotaHit(pane, { provider: 'agy', matched: 'agy-quota', resetText: '' });
      return;
    }
    if (state === 'working') {
      const s = stateByPane.get(pane);
      if (s?.banner) clear(pane);
    }
  });

  window.hermitQuotaWatch = {
    feed,
    clear,
    getPrefs: () => ({ ...prefs }),
    savePrefs,
    detectQuotaLimit,
    pickFallbackProvider,
    formatHandoffPrompt,
    handoffItems,
    defaultSelectedHandoffItems,
    selectHandoffInputs,
    triggerForTest: triggerQuotaHit
  };
}
