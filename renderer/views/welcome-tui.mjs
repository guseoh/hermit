// Phase 2 + Ricing v2: TUI 스타일 ASCII 아트 시작 화면(프리셋 3종 + 커스텀 배너 + 단일 키 런처 + fastfetch 2열 요약).
import { rowTitle } from '../core/side-model.mjs';
import { distinctTitles, markDuplicateRowNames } from '../core/sidebar-model.mjs';
import { resolveScheme } from '../core/terminal-schemes.mjs';

export const WIDE_WELCOME_COLS = 92;

export const asciiBanners = {
  crab: [
    '    ▄▄▄▄▄▄▄▄',
    '  ▄█  >_    █▄     H E R M I T',
    '  █  ░░░░░   █▄▄   terminal-native agent multiplexer',
    '   ▀▄▄▄▄▄▄▄█▀● ●█',
    '          ▀█▄▀▄▀'
  ].join('\n'),
  'hermit-block': [
    '█ █ █▀▀ █▀█ █▀▄▀█ █ ▀█▀',
    '█▀█ ██▄ █▀▄ █ ▀ █ █  █   [agent multiplexer]'
  ].join('\n'),
  minimal: '>_ hermit  ·  terminal-native agent workspace'
};

export function resolveBanner(preset, customText = '') {
  if (preset === 'custom' && String(customText || '').trim()) return String(customText);
  return asciiBanners[preset] ?? asciiBanners.crab;
}

export function isWideWelcomeCols(cols) {
  return Number.isFinite(cols) && cols >= WIDE_WELCOME_COLS;
}

export function buildWelcomeSummary({
  host = 'Windows',
  shell = 'PowerShell',
  themeName = 'Auto',
  projects = 0,
  worktrees = 0,
  dirtyCount = null,
  agents = [],
  todaySessions = null,
  usageLabel = '',
  paletteColors = []
} = {}) {
  const rows = [
    { key: 'Host / Shell', value: [host, shell, themeName].filter(Boolean).join(' · ') },
    { key: 'Worktrees', value: `프로젝트 ${projects} · 워크트리 ${worktrees}` + (Number.isFinite(dirtyCount) ? ` · 변경 ${dirtyCount}` : '') },
    { key: 'Agents', value: agents.length ? agents.map(a => `${a.name}${a.detail ? ' ' + a.detail : ''}`).join(' · ') : '확인 중…' }
  ];
  const todayParts = [];
  if (Number.isFinite(todaySessions)) todayParts.push(`세션 ${todaySessions}`);
  if (usageLabel) todayParts.push(usageLabel);
  rows.push({ key: 'Today', value: todayParts.length ? todayParts.join(' · ') : '집계 대기' });
  const swatches = paletteColors.slice(0, 8);
  return { rows, swatches };
}

// 폭(글자 수)에 들어가는 배너: 고른 것 → hermit-block → minimal → 한 줄. 사용자가 만든 배너는 바꾸지 않는다.
export function fitBanner(preset, customText, cols) {
  if (preset === 'custom') return resolveBanner(preset, customText);
  const width = text => Math.max(...text.split('\n').map(line => line.length));
  const order = [preset, 'hermit-block', 'minimal'];
  return order.slice(order.lastIndexOf(preset)).map(name => resolveBanner(name)).find(text => width(text) <= cols) ?? '>_ hermit';
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const ANSI_8_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

  function readWelcomeContext(status = null) {
    const root = document.documentElement;
    const appTheme = root.dataset.theme === 'light' ? 'light' : 'dark';
    const termCfg = window.hermitTerminalConfig?.get?.();
    const scheme = resolveScheme(termCfg?.scheme ?? 'auto', appTheme);
    const paletteColors = ANSI_8_KEYS.map(k => scheme.colors?.[k]).filter(Boolean);
    const projectCount = typeof countProjects === 'function' ? countProjects() : 0;
    const worktreeCount = typeof tasks !== 'undefined' && Array.isArray(tasks)
      ? tasks.filter(t => t?.worktree).length
      : 0;
    const agentItems = [];
    if (status) {
      agentItems.push({ name: 'claude', ok: status.claude.installed && status.claude.loggedIn !== false, detail: status.claude.installed ? (status.claude.loggedIn === false ? '로그인 필요' : '준비') : '미설치' });
      agentItems.push({ name: 'codex', ok: status.codex.installed, detail: status.codex.installed ? '준비' : '미설치' });
      if (status.agy) agentItems.push({ name: 'agy', ok: status.agy.installed, detail: status.agy.installed ? '준비' : '미설치' });
      agentItems.push({ name: 'gh', ok: status.github.installed && status.github.loggedIn, detail: status.github.installed ? (status.github.loggedIn ? (status.github.user || '연결') : '로그인 필요') : '미설치' });
    }
    const usageParts = [];
    for (const p of ['claude', 'codex', 'agy']) {
      const snap = window.hermitAgentUsage?.getQuotaSnapshot?.(p);
      if (!snap) continue;
      const tight = Math.max(snap.fiveHourPct ?? -1, snap.weeklyPct ?? -1);
      if (tight >= 0) {
        const rem = Math.max(0, Math.round(100 - tight));
        const gauge = window.hermitSessionFormat?.formatMiniGauge?.(rem, 5) || '';
        usageParts.push(`${p} ${gauge} ${rem}%`.trim());
      }
    }
    const todayCount = typeof panes !== 'undefined' && panes?.size != null ? panes.size : null;
    return buildWelcomeSummary({
      host: navigator.platform?.includes('Win') ? 'Windows' : (navigator.platform || 'Desktop'),
      shell: 'PowerShell',
      themeName: scheme.name || scheme.id,
      projects: projectCount,
      worktrees: worktreeCount,
      agents: agentItems,
      todaySessions: todayCount,
      usageLabel: usageParts.join(' · '),
      paletteColors
    });
  }

  function renderSummaryBox(box, summary) {
    const title = document.createElement('div');
    title.className = 'welcome-ff-title';
    title.textContent = 'HERMIT // SYSTEM SUMMARY';
    const dl = document.createElement('dl');
    dl.className = 'welcome-ff-grid';
    for (const row of summary.rows) {
      const dt = document.createElement('dt');
      dt.textContent = row.key;
      const dd = document.createElement('dd');
      dd.textContent = row.value;
      dl.append(dt, dd);
    }
    const palDt = document.createElement('dt');
    palDt.textContent = 'Palette';
    const palDd = document.createElement('dd');
    palDd.className = 'welcome-ff-palette';
    for (const color of summary.swatches) {
      const block = document.createElement('span');
      block.className = 'welcome-ff-swatch';
      block.style.backgroundColor = color;
      block.title = color;
      palDd.append(block);
    }
    dl.append(palDt, palDd);
    box.replaceChildren(title, dl);
  }

  const bannerSizes = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const card = target.querySelector('.welcome-tui');
      const pre = target.querySelector('.welcome-ascii');
      if (!pre || !contentRect.width) continue;
      const style = getComputedStyle(pre);
      const context = document.createElement('canvas').getContext('2d');
      context.font = style.font;
      const cw = context.measureText('M').width || 8;
      const lh = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.2) || 16;
      const cols = Math.floor(contentRect.width / cw);
      const rows = Math.floor(contentRect.height / lh);
      if (card) card.dataset.layout = isWideWelcomeCols(cols) ? 'fastfetch' : 'compact';
      const { bannerPreset, customBanner } = window.hermitRicing.get();
      const preset = bannerPreset === 'custom' && customBanner.trim() ? 'custom'
        : cols < 64 || rows < 16 ? 'minimal'
        : bannerPreset === 'crab' && (cols < 100 || rows < 24) ? 'hermit-block' : bannerPreset;
      // 두 열이면 그림이 들어갈 폭은 왼쪽 열뿐이다. 잰 폭에 안 들어가는 그림은 더 작은 것으로 바꾼다(직접 만든 배너는 그대로 가로로 넘긴다).
      const artCols = Math.floor((pre.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / cw);
      const text = fitBanner(preset, customBanner, artCols);
      const art = pre.querySelector('.welcome-ascii-art') ?? pre;
      if (art.textContent !== text) art.textContent = text;
    }
  });

  function renderWelcomeTui(area, { refresh = false } = {}) {
    if (!area?.empty || area.tabs.size) return;
    const ricing = window.hermitRicing?.get?.() ?? { bannerPreset: 'crab', customBanner: '' };
    const card = document.createElement('section');
    card.className = 'welcome-tui';
    card.dataset.layout = 'compact';

    const leftCol = document.createElement('div');
    leftCol.className = 'welcome-tui-main';

    const pre = document.createElement('pre');
    pre.className = 'welcome-ascii';
    // 글자에만 색 세트 그라데이션을 칠하려고 안쪽 span에 넣는다(상자 바탕은 pre에 남는다).
    const art = document.createElement('span');
    art.className = 'welcome-ascii-art';
    art.textContent = resolveBanner(ricing.bannerPreset, ricing.customBanner);
    pre.append(art);

    const sub = document.createElement('p');
    sub.className = 'welcome-tui-sub';
    sub.textContent = '바로 시작 · 단축키 또는 클릭';

    const keys = document.createElement('div');
    keys.className = 'welcome-key-list';
    const secondary = document.createElement('div');
    secondary.className = 'welcome-key-list';
    const launchAgent = async provider => {
      const cwd = workFolder() ?? await api.home();
      return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
    };
    const newTabKey = window.hermitKeybindings?.keysFor?.('tab.newTerminal') ?? 'Ctrl+T';
    const items = [
      ['s', 'PowerShell 열기', newTabKey, () => newShellTab(undefined, area)],
      ['c', 'Claude Code', '', () => launchAgent('claude')],
      ['x', 'Codex CLI', '', () => launchAgent('codex')],
      ['a', 'Antigravity', '', () => launchAgent('agy')],
      ['t', '터미널 상세 열기…', 'worktree', () => openLaunchDialog(area)],
      ['o', '프로젝트 폴더 추가', '폴더', () => window.addProjectFolder?.()]
    ];
    for (const [key, label, hint, run] of items) {
      const btn = button('', run);
      btn.className = 'welcome-key-btn';
      btn.dataset.welcomeKey = key;
      const cap = document.createElement('span');
      cap.className = 'welcome-key-cap';
      cap.textContent = key;
      const txt = document.createElement('span');
      txt.textContent = label;
      const h = document.createElement('span');
      h.className = 'welcome-key-hint';
      h.textContent = hint;
      const provider = { s: 'shell', c: 'claude', x: 'codex', a: 'agy' }[key];
      const tile = provider && window.hermitGlyphs?.agentTile?.(provider, { size: 16, tile: false });
      if (tile) btn.append(tile);
      btn.append(txt);
      if (hint || key === 's') btn.append(h);
      btn.append(cap);
      btn.setAttribute('aria-keyshortcuts', key);
      (key === 't' || key === 'o' ? secondary : keys).append(btn);
    }

    const cliLine = document.createElement('div');
    cliLine.className = 'welcome-cli-line';
    cliLine.textContent = 'CLI 환경 확인 중…';
    const quick = document.createElement('div');
    quick.className = 'scratch-quick';
    for (const [label, action] of [['새 스크래치 메모', () => newNote('scratch')], ['Markdown 열기', () => showMarkdownNotes('scratch')], ['새 스크래치 셸', () => newDockTerminal()]]) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = label;
      item.onclick = action;
      quick.append(item);
    }
    const recent = renderRecentWork(area);
    const tools = document.createElement('details');
    tools.className = 'welcome-more';
    const label = document.createElement('summary');
    label.textContent = '터미널 상세 · 폴더 추가 · 메모와 셸';
    tools.append(label, secondary, quick);
    leftCol.append(pre, ...(recent ? [recent] : []), sub, keys, tools);

    const summaryBox = document.createElement('aside');
    summaryBox.className = 'welcome-ff-box';
    summaryBox.setAttribute('aria-label', '시스템 요약');
    renderSummaryBox(summaryBox, readWelcomeContext(null));

    const environment = document.createElement('details');
    environment.className = 'welcome-more welcome-environment';
    const heading = document.createElement('summary');
    heading.textContent = '시스템 요약과 CLI 상태';
    environment.append(heading, summaryBox, cliLine);
    card.append(leftCol, environment);
    area.empty.replaceChildren(card);
    bannerSizes.unobserve(area.empty);
    bannerSizes.observe(area.empty);

    let loaded = false;
    environment.ontoggle = () => {
      if (!card.isConnected) return;
      // 바깥 폭이 그대로여도 요약을 열고 닫으면 그림 열의 폭이 바뀐다.
      bannerSizes.unobserve(area.empty);
      bannerSizes.observe(area.empty);
      if (!environment.open || loaded) return;
      loaded = true;
      api.onboardingStatus(refresh).then(status => {
      if (!card.isConnected) return;
      renderSummaryBox(summaryBox, readWelcomeContext(status));
      // v2 C3: CLI 상태 칩. 글자 기호(✓/!) 대신 Lucide 아이콘, 설치된 판은 버전을 흐리게 붙인다.
      const chip = (name, ok, detail, version) => {
        const span = document.createElement('span');
        span.className = 'welcome-cli-item';
        span.dataset.state = ok ? 'ok' : 'todo';
        const icon = document.createElement('span');
        icon.className = 'welcome-cli-ico';
        window.setPanelIcon?.(icon, ok ? 'check' : 'alert');
        const label = document.createElement('span');
        label.textContent = name + (detail ? ' ' + detail : '');
        span.append(icon, label);
        const shortVersion = String(version ?? '').match(/\d+(?:\.\d+){1,2}/)?.[0];
        if (ok && shortVersion) {
          const ver = document.createElement('span');
          ver.className = 'welcome-cli-ver';
          ver.textContent = shortVersion;
          span.append(ver);
        }
        span.title = name + ' · ' + (ok ? '사용 가능' : (detail || '확인 필요'));
        return span;
      };
      cliLine.replaceChildren(
        chip('claude', status.claude.installed && status.claude.loggedIn !== false, status.claude.installed ? (status.claude.loggedIn === false ? '로그인 필요' : '') : '미설치', status.claude.version),
        chip('codex', status.codex.installed, status.codex.installed ? '' : '미설치', status.codex.version),
        ...(status.agy ? [chip('agy', status.agy.installed, status.agy.installed ? '' : '미설치', status.agy.version)] : []),
        chip('gh', status.github.installed && status.github.loggedIn, status.github.installed ? (status.github.loggedIn ? status.github.user || '' : '로그인 필요') : '미설치')
      );
      }, () => { loaded = false; cliLine.textContent = 'CLI 상태를 읽지 못했습니다. 닫고 다시 열어 주세요.'; });
    };
  }

  // v2 C3: 최근 작업 카드(열려 있지 않은 작업 중 최근 활동 순 4개). 누르면 그 패널에서 작업 세션을 연다.
  function renderRecentWork(area) {
    if (typeof tasks === 'undefined' || !Array.isArray(tasks) || typeof openTaskSession !== 'function') return null;
    const open = typeof sessionTabs !== 'undefined' ? sessionTabs : new Map();
    const recent = tasks.filter(task => !open.has(task.id))
      .sort((a, b) => (b.activeAt ?? b.createdAt ?? 0) - (a.activeAt ?? a.createdAt ?? 0)).slice(0, 4);
    if (!recent.length) return null;
    const section = document.createElement('section');
    section.className = 'welcome-recent';
    const head = document.createElement('div');
    head.className = 'welcome-recent-head';
    head.textContent = '최근 작업';
    const grid = document.createElement('div');
    grid.className = 'welcome-recent-grid';
    const label = provider => ({ codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity', shell: '셸' })[provider] ?? provider ?? '셸';
    const rows = markDuplicateRowNames(recent.map(task => ({ task, id: task.id, name: task.name, agent: task.provider, cwd: task.cwd })), label);
    const titles = distinctTitles(rows, row => rowTitle(row, { firstPrompt: row.task.firstPrompt }, label));
    for (const task of recent) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'welcome-recent-card';
      card.title = task.cwd;
      const tile = window.hermitGlyphs?.agentTile?.(task.provider, { size: 18 });
      const text = document.createElement('span');
      text.className = 'welcome-recent-text';
      const name = document.createElement('strong');
      name.textContent = titles.get(task.id);
      const where = document.createElement('span');
      where.className = 'welcome-recent-where';
      const folder = task.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? task.cwd;
      const age = typeof timeAgo === 'function' ? timeAgo(task.activeAt ?? task.createdAt) : '';
      const title = name.textContent.split(' · ')[0];
      const details = [label(task.provider), task.worktree?.branch ?? folder, age].filter(value => value && value !== title);
      where.textContent = [...new Set(details)].join(' · ');
      card.setAttribute('aria-label', [name.textContent, where.textContent].filter(Boolean).join(', '));
      text.append(name, where);
      if (tile) card.append(tile);
      card.append(text);
      card.onclick = () => openTaskSession(task, { area });
      grid.append(card);
    }
    section.append(head, grid);
    return section;
  }

  document.addEventListener('hermit-keybindings-change', () => {
    for (const hint of document.querySelectorAll('[data-welcome-key="s"] .welcome-key-hint')) {
      hint.textContent = window.hermitKeybindings.keysFor('tab.newTerminal');
    }
  });
  // 빈 화면 단일 키 런처
  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (document.querySelector('dialog[open], [popover]:popover-open')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    const area = typeof workAreaFor === 'function' ? workAreaFor() : null;
    if (!area || area.tabs.size) return;
    const btn = area.empty?.querySelector('.welcome-key-btn[data-welcome-key="' + CSS.escape(event.key.toLowerCase()) + '"]');
    if (!btn) return;
    event.preventDefault();
    btn.click();
  });

  window.hermitWelcomeTui = { asciiBanners, resolveBanner, fitBanner, isWideWelcomeCols, buildWelcomeSummary, render: renderWelcomeTui };
}
