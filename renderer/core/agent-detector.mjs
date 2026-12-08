// M2: 하이브리드 에이전트 상태 감지기 (OSC 9;4 진행률 + 선언적 Detection Manifest).
// 1순위 명시적 훅(agent-hook.ps1)이 없는 CLI(agy·opencode·aider·커스텀 TUI)에서
// xterm 마지막 15줄 패턴으로 입력 대기(권한 승인)·작업 중·실패를 자동 감지한다.
// 순수 함수(parseOscProgress, detectScreenState, normalizeManifests)는 node --test로 검증한다.

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const OSC_PROGRESS_RE = /\x1b\]9;4;([0-4])(?:;(\d{1,3}))?(?:\x07|\x1b\\)/g;

const oscStateMap = Object.freeze({
  '0': 'none',
  '1': 'normal',
  '2': 'error',
  '3': 'indeterminate',
  '4': 'paused'
});

export function parseOscProgress(chunk) {
  if (!chunk || typeof chunk !== 'string' || !chunk.includes(']9;4;')) return null;
  let last = null;
  OSC_PROGRESS_RE.lastIndex = 0;
  let m;
  while ((m = OSC_PROGRESS_RE.exec(chunk)) !== null) {
    const state = oscStateMap[m[1]] ?? 'none';
    const rawPct = m[2] !== undefined ? Number(m[2]) : null;
    const percent = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : null;
    last = { state, percent };
  }
  return last;
}

export const defaultManifests = Object.freeze([
  {
    id: 'builtin-permissions',
    agents: ['claude', 'codex', 'agy', 'custom'],
    waiting: [
      '(?:do you want to (?:proceed|continue|run|allow)|allow (?:once|always)|approve this|press enter to confirm|confirm\\?|\\([yY]/[nN]\\)|\\[[yY]/[nN]\\])',
      '(?:권한.{0,12}(?:허용|승인|요청)|계속하시겠습니까|실행하시겠습니까|승인하시겠습니까)'
    ],
    working: [
      '[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]',
      '(?:^|\\s)(?:Thinking|Working|Generating|Running|Searching|Analyzing|Planning|Baking)\\.{2,3}(?:\\s|$)',
      '(?:생각 중|작업 중|생성 중|분석 중)…?'
    ],
    failed: [
      '(?:individual quota reached|rate limit exceeded|authentication failed|invalid api key|token expired)'
    ]
  }
]);

export function normalizeManifests(raw) {
  if (!Array.isArray(raw)) return defaultManifests.map(m => ({ ...m }));
  const compileList = list => (Array.isArray(list) ? list : [])
    .map(p => String(p ?? '').trim().slice(0, 240))
    .filter(p => { if (!p) return false; try { new RegExp(p, 'i'); return true; } catch { return false; } });
  return raw
    .filter(item => item && typeof item === 'object')
    .slice(0, 12)
    .map((item, idx) => ({
      id: String(item.id || 'custom-' + idx).slice(0, 40),
      agents: Array.isArray(item.agents) ? item.agents.map(a => String(a).toLowerCase()) : ['claude', 'codex', 'agy', 'custom'],
      waiting: compileList(item.waiting),
      working: compileList(item.working),
      failed: compileList(item.failed)
    }));
}

export function detectScreenState(lines, { agent = 'custom', manifests = defaultManifests } = {}) {
  const cleanLines = (Array.isArray(lines) ? lines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(Boolean)
    .slice(-15);
  if (!cleanLines.length) return { state: null, summary: '' };

  const agentKey = String(agent || 'custom').toLowerCase();
  const applicable = manifests.filter(m => !m.agents?.length || m.agents.includes(agentKey) || m.agents.includes('*'));
  const tailText = cleanLines.join('\n');

  const matchGroup = kind => {
    for (const manifest of applicable) {
      for (const pat of manifest[kind] ?? []) {
        let re;
        try { re = new RegExp(pat, 'i'); } catch { continue; }
        for (let i = cleanLines.length - 1; i >= 0; i--) {
          if (re.test(cleanLines[i])) return cleanLines[i].slice(0, 96);
        }
        if (re.test(tailText)) return cleanLines.at(-1).slice(0, 96);
      }
    }
    return null;
  };

  // 우선순위: 입력 대기(권한 요청) > 실패 > 작업 중
  const waitHit = matchGroup('waiting');
  if (waitHit) return { state: 'waiting', summary: waitHit };
  const failHit = matchGroup('failed');
  if (failHit) return { state: 'failed', summary: failHit };
  const workHit = matchGroup('working');
  if (workHit) return { state: 'working', summary: workHit };
  return { state: null, summary: '' };
}

const EFFORT_NORMALIZE = Object.freeze({
  low: 'low',
  medium: 'medium',
  high: 'high',
  'very high': 'xhigh',
  'extra high': 'xhigh',
  xhigh: 'xhigh',
  max: 'max',
  minimal: 'low',
  낮음: 'low',
  중간: 'medium',
  높음: 'high',
  '매우 높음': 'xhigh',
  최대: 'max'
});

const AGY_BANNER_RE = /^([A-Za-z][A-Za-z0-9 ._/-]{1,48}?)\s*\((Low|Medium|High|Very High|Extra High|xhigh|Max|Minimal|낮음|중간|높음|매우 높음|최대)\)$/;
const AGY_BOTTOM_RE = /^[^·•|]{1,32}\s*[·•]\s*([A-Za-z][A-Za-z0-9 ._/-]{1,48}?)\s*[·•]\s*(Low|Medium|High|Very High|Extra High|xhigh|Max|Minimal|낮음|중간|높음|매우 높음|최대)$/i;
const CLAUDE_SET_MODEL_RE = /\bSet model to\s+([A-Za-z0-9._\-\[\] ]{2,48}?)(?=\s*\(|\s*,\s*|…|\.(?:\s|$)|\r|\n|$)/i;

export function normalizeEffortName(raw) {
  const key = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return EFFORT_NORMALIZE[key] ?? null;
}

// A5: agy는 세션 기록이 없으므로 시작 배너와 하단 줄(마지막 12줄 영역 제한)에서 모델·추론을 읽는다.
export function detectAgyScreenModel(lines, { bannerLines = null } = {}) {
  const tail12 = (Array.isArray(lines) ? lines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(Boolean)
    .slice(-12);

  for (let i = tail12.length - 1; i >= 0; i--) {
    const m = AGY_BOTTOM_RE.exec(tail12[i]);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'bottom' };
    }
  }
  for (let i = tail12.length - 1; i >= 0; i--) {
    const m = AGY_BANNER_RE.exec(tail12[i]);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'banner' };
    }
  }
  const head = (Array.isArray(bannerLines) ? bannerLines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(Boolean)
    .slice(0, 24);
  for (const line of head) {
    const m = AGY_BANNER_RE.exec(line);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'banner' };
    }
  }
  return null;
}

export function detectModelSwitchOutput(text) {
  const clean = String(text ?? '').replace(ANSI_RE, '');
  const m = CLAUDE_SET_MODEL_RE.exec(clean);
  if (!m) return null;
  return m[1].trim();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const storageKey = 'hermit-agent-manifests-v1';
  let customManifests = [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) customManifests = normalizeManifests(JSON.parse(raw));
  } catch {}
  const allManifests = () => [...defaultManifests, ...customManifests];

  const scanTimers = new Map();

  function renderOscBar(pane, progress) {
    if (!pane?.section) return;
    let bar = pane.section.querySelector(':scope > .pane-osc-progress');
    if (!progress || progress.state === 'none') {
      if (bar) bar.hidden = true;
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'pane-osc-progress';
      const fill = document.createElement('span');
      fill.className = 'pane-osc-progress-fill';
      bar.append(fill);
      pane.section.prepend(bar);
    }
    bar.hidden = false;
    bar.dataset.state = progress.state;
    const fill = bar.firstElementChild;
    if (fill) {
      fill.style.width = progress.state === 'indeterminate' ? '35%' : ((progress.percent ?? 100) + '%');
    }
  }

  function readLastBufferLines(pane, count = 15) {
    const buffer = pane?.terminal?.buffer?.active;
    if (!buffer) return [];
    const end = buffer.baseY + buffer.cursorY;
    const start = Math.max(0, end - count + 1);
    const out = [];
    for (let i = start; i <= end; i++) {
      const line = buffer.getLine(i);
      if (line) out.push(line.translateToString(true));
    }
    return out;
  }

  function readHeadBufferLines(pane, count = 24) {
    const buffer = pane?.terminal?.buffer?.active;
    if (!buffer) return [];
    const limit = Math.min(buffer.length, count);
    const out = [];
    for (let i = 0; i < limit; i++) {
      const line = buffer.getLine(i);
      if (line) out.push(line.translateToString(true));
    }
    return out;
  }

  function scanPane(pane) {
    if (!pane || !pane.running || pane.exited) return;
    // 에이전트 CLI가 실행 중이 아닌 순수 PowerShell 프롬프트는 스캔하지 않는다.
    const isAgent = window.hermitTerminalConfig?.isAgentTerminal?.(pane) ?? (pane.launcher && pane.launcher !== 'shell' && pane.launcher !== 'pwsh');
    if (!isAgent) {
      if (pane.detectedState) {
        pane.detectedState = undefined;
        pane.detectedSummary = '';
        window.scheduleTerminalList?.();
      }
      return;
    }
    const agent = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher ?? 'custom';
    const lines = readLastBufferLines(pane, 15);
    const { state, summary } = detectScreenState(lines, { agent, manifests: allManifests() });
    const changed = pane.detectedState !== (state ?? undefined) || pane.detectedSummary !== summary;
    pane.detectedState = state ?? undefined;
    pane.detectedSummary = summary;

    if (agent === 'agy') {
      const agyModel = detectAgyScreenModel(lines.slice(-12), { bannerLines: readHeadBufferLines(pane, 24) });
      if (agyModel && (pane.screenModel?.model !== agyModel.model || pane.screenModel?.effort !== agyModel.effort)) {
        pane.screenModel = agyModel;
        window.hermitSessions?.setScreenModel?.(pane.id, 'agy', agyModel);
      }
    }

    if (changed) {
      window.scheduleTerminalList?.();
      window.hermitApprovalDock?.sync?.();
      window.hermitComposerDock?.onStateChange?.(pane);
    }
  }

  function feed(pane, chunk) {
    if (!pane || !chunk) return;
    const osc = parseOscProgress(chunk);
    if (osc) {
      pane.oscProgress = osc;
      renderOscBar(pane, osc);
    }
    // Claude /model 결과("Set model to Opus 5.5…")를 보면 즉시 모델 표시를 갱신한다.
    const switched = detectModelSwitchOutput(chunk);
    if (switched) {
      const agent = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher;
      if (agent === 'claude') {
        window.hermitSessions?.recordLiveModel?.(pane.id, 'claude', switched, pane.tab?.task?.model ?? pane.nextModel ?? null);
      }
    }
    if (scanTimers.has(pane.id)) clearTimeout(scanTimers.get(pane.id));
    scanTimers.set(pane.id, setTimeout(() => {
      scanTimers.delete(pane.id);
      scanPane(pane);
    }, 350));
  }

  function clear(pane) {
    if (!pane) return;
    if (scanTimers.has(pane.id)) { clearTimeout(scanTimers.get(pane.id)); scanTimers.delete(pane.id); }
    pane.detectedState = undefined;
    pane.detectedSummary = '';
    pane.screenModel = null;
    pane.oscProgress = null;
    renderOscBar(pane, null);
  }

  window.hermitAgentDetector = {
    feed,
    clear,
    scanPane,
    parseOscProgress,
    detectScreenState,
    detectAgyScreenModel,
    detectModelSwitchOutput,
    defaultManifests
  };
}
