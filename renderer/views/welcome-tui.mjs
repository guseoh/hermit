// Phase 2: TUI 스타일 ASCII 아트 시작 화면(프리셋 3종 + 커스텀 배너 + 단일 키 런처).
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

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const bannerSizes = new ResizeObserver(entries => {
    for (const {target, contentRect} of entries) {
      const pre = target.querySelector('.welcome-ascii');
      if (!pre || !contentRect.width) continue;
      const style = getComputedStyle(pre);
      const context = document.createElement('canvas').getContext('2d');
      context.font = style.font;
      const cw = context.measureText('M').width || 8;
      const lh = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.2) || 16;
      const cols = Math.floor(contentRect.width / cw);
      const rows = Math.floor(contentRect.height / lh);
      const {bannerPreset,customBanner} = window.hermitRicing.get();
      const preset = bannerPreset === 'custom' && customBanner.trim() ? 'custom'
        : cols < 64 || rows < 16 ? 'minimal'
        : bannerPreset === 'crab' && (cols < 100 || rows < 24) ? 'hermit-block' : bannerPreset;
      const text = preset === 'minimal' && cols < 48 ? '>_ hermit' : resolveBanner(preset, customBanner);
      const art = pre.querySelector('.welcome-ascii-art') ?? pre;
      if (art.textContent !== text) art.textContent = text;
    }
  });
  function renderWelcomeTui(area, { refresh = false } = {}) {
    if (!area?.empty || area.tabs.size) return;
    const ricing = window.hermitRicing?.get?.() ?? { bannerPreset: 'crab', customBanner: '' };
    const card = document.createElement('section');
    card.className = 'welcome-tui';

    const pre = document.createElement('pre');
    pre.className = 'welcome-ascii';
    // 글자에만 색 세트 그라데이션을 칠하려고 안쪽 span에 넣는다(상자 바탕은 pre에 남는다).
    const art = document.createElement('span');
    art.className = 'welcome-ascii-art';
    art.textContent = resolveBanner(ricing.bannerPreset, ricing.customBanner);
    pre.append(art);

    const sub = document.createElement('p');
    sub.className = 'welcome-tui-sub';
    sub.textContent = '빈 화면에서 아래 키를 누르거나 클릭해 바로 시작하세요.';

    const keys = document.createElement('div');
    keys.className = 'welcome-key-list';
    const launchAgent = async provider => {
      const cwd = actionTask()?.cwd ?? currentPane()?.cwd ?? await api.home();
      return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
    };
    const newTabKey = window.hermitKeybindings?.keysFor?.('tab.newTerminal') || 'Ctrl+T';
    const items = [
      ['s', 'PowerShell 열기', newTabKey, () => newShellTab(undefined, area)],
      ['c', 'Claude Code', 'agent', () => launchAgent('claude')],
      ['x', 'Codex CLI', 'agent', () => launchAgent('codex')],
      ['a', 'Antigravity', 'agent', () => launchAgent('agy')],
      ['t', '터미널 상세 열기…', 'worktree', () => openLaunchDialog(area)],
      ['o', '프로젝트 폴더 추가', 'space', () => window.addProjectFolder?.()]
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
      btn.append(cap, txt, h);
      keys.append(btn);
    }

    const cliLine = document.createElement('div');
    cliLine.className = 'welcome-cli-line';
    cliLine.textContent = 'CLI 환경 확인 중…';
    const quick = document.createElement('div');
    quick.className = 'scratch-quick';
    for (const [label,action] of [['새 스크래치 메모',()=>newNote('scratch')],['Markdown 열기',()=>showMarkdownNotes('scratch')],['새 스크래치 셸',()=>newDockTerminal()]]) {
      const item = document.createElement('button');
      item.type='button'; item.textContent=label; item.onclick=action;
      quick.append(item);
    }
    const recent = renderRecentWork(area);
    card.append(pre, sub, keys, ...(recent ? [recent] : []), quick, cliLine);
    area.empty.replaceChildren(card);
    bannerSizes.unobserve(area.empty);
    bannerSizes.observe(area.empty);

    const epoch = renderWelcomeTui.epoch = (renderWelcomeTui.epoch ?? 0) + 1;
    api.onboardingStatus(refresh).then(status => {
      if (epoch !== renderWelcomeTui.epoch || !card.isConnected) return;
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
    }, () => { if (epoch === renderWelcomeTui.epoch) cliLine.textContent = ''; });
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
    for (const task of recent) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'welcome-recent-card';
      card.title = task.cwd;
      const tile = window.hermitGlyphs?.agentTile?.(task.provider, { size: 18 });
      const text = document.createElement('span');
      text.className = 'welcome-recent-text';
      const name = document.createElement('strong');
      name.textContent = task.name;
      const where = document.createElement('span');
      where.className = 'welcome-recent-where';
      const folder = task.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? task.cwd;
      const age = typeof timeAgo === 'function' ? timeAgo(task.activeAt ?? task.createdAt) : '';
      where.textContent = [task.worktree?.branch ?? folder, age].filter(Boolean).join(' · ');
      text.append(name, where);
      if (tile) card.append(tile);
      card.append(text);
      card.onclick = () => openTaskSession(task, { area });
      grid.append(card);
    }
    section.append(head, grid);
    return section;
  }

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

  window.hermitWelcomeTui = { asciiBanners, resolveBanner, render: renderWelcomeTui };
}
