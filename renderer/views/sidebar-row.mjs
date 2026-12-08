// U2-3: 왼쪽 패널 2줄 터미널 줄(높이 44px).
// 1줄: [agentTile 18] 이름 …… [스파크라인] [stateIconSvg 14] [시간] (+ 미확인 5px 점)
// 2줄(11.5px): 에이전트는 [모델·컨텍스트 미니막대(U3 session 있을 때)]·상태 문장·메타, 셸은 마지막 명령·종료 코드·소요 시간·메타.

function formatDurationShort(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return Math.round(ms) + 'ms';
  const sec = ms / 1000;
  if (sec < 60) return sec.toFixed(sec < 10 ? 1 : 0) + 's';
  return Math.floor(sec / 60) + 'm' + Math.round(sec % 60) + 's';
}

function formatRowModel(provider, model) {
  const s = String(model ?? '').trim();
  if (!s) return '';
  if (typeof window !== 'undefined' && typeof window.hermitAgents?.displayModel === 'function') {
    const resolved = window.hermitSessions?.resolveAlias?.(provider, s) ?? null;
    return window.hermitAgents.displayModel(provider, s, { resolved });
  }
  return s.length > 24 ? s.slice(0, 24) : s;
}

export function buildContextMiniBar(doc, session) {
  if (!session || !Number.isFinite(session.contextTokens) || !Number.isFinite(session.contextWindow) || session.contextWindow <= 0) {
    return null;
  }
  const pct = Math.max(0, Math.min(100, Math.round((session.contextTokens / session.contextWindow) * 100)));
  const wrap = doc.createElement('span');
  wrap.className = 'terminal-ctx-mini';
  wrap.dataset.level = pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : 'ok';
  wrap.title = `컨텍스트 ${pct}% (${session.contextTokens.toLocaleString()} / ${session.contextWindow.toLocaleString()})`;

  const track = doc.createElement('span');
  track.className = 'terminal-ctx-track';
  const fill = doc.createElement('span');
  fill.className = 'terminal-ctx-fill';
  fill.style.width = pct + '%';
  track.append(fill);

  const label = doc.createElement('span');
  label.className = 'terminal-ctx-pct';
  label.textContent = pct + '%';

  wrap.append(track, label);
  return wrap;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  function renderTerminalRow(item, deps) {
    const {
      model, glyphs, terminalGlyphs, singleProjectView, isCurrent, leavesCount,
      gitHeadFor, onSelect, onClose, onMore, onContextMenu, onOpenPort
    } = deps;

    const row = document.createElement('div');
    row.className = 'terminal-row terminal-row-2l';
    row.setAttribute('role', 'listitem');
    row.dataset.terminalRow = item.id;
    row.dataset.state = item.state;
    if (isCurrent) row.dataset.current = 'true';
    if (item.unseen) row.dataset.unread = 'true';

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'terminal-row-main';
    main.onclick = onSelect;

    const rawFields = model.listPrefs.get().fields;
    const showLocation = rawFields.includes('location');
    const paneMatch = /^패널 (\d+)$/.exec(item.location ?? '');
    const paneBadgeText = showLocation && paneMatch && leavesCount > 1 ? '#' + paneMatch[1] : '';
    const suffixIsLocation = item.suffix && item.suffix === item.location;

    // 1줄: [agentTile 18] 이름 …… [스파크라인] [stateIconSvg 14] [시간]
    const tile = glyphs ? glyphs.agentTile(item.agent, { size: 18 }) : document.createElement('span');
    const displayState = glyphs ? glyphs.glyphState(item) : item.state;

    const agent = document.createElement('span');
    agent.className = 'terminal-agent';
    agent.textContent = model.agentLabel(item.agent) + (item.suffix && !suffixIsLocation ? ' · ' + item.suffix : '');

    const sparkSlot = item.pane && window.hermitSidebarSparkline?.render
      ? window.hermitSidebarSparkline.render(item.pane.id, item.state)
      : null;

    const glyph = document.createElement('span');
    glyph.className = 'terminal-glyph';
    glyph.dataset.state = displayState;
    glyph.setAttribute('aria-hidden', 'true');
    glyph.title = model.stateLabels[item.state] ?? '';
    const glyphText = document.createElement('span');
    glyphText.className = 'terminal-glyph-sr';
    glyphText.textContent = terminalGlyphs[item.state] ?? '·';
    if (glyphs) glyph.append(glyphs.stateIconSvg(displayState, { size: 14 }));
    glyph.append(glyphText);

    const age = document.createElement('span');
    age.className = 'terminal-age';
    age.textContent = model.shortAge(item.since);
    age.title = item.since ? (item.timeKind === 'elapsed' ? '시작 ' : '마지막 활동 ') + new Date(item.since).toLocaleTimeString('ko-KR') : '';

    const line = document.createElement('span');
    line.className = 'terminal-row-line';
    line.append(tile, agent);
    if (paneBadgeText) {
      const badge = document.createElement('span');
      badge.className = 'terminal-pane-badge';
      badge.textContent = paneBadgeText;
      badge.title = item.location;
      line.append(badge);
    }
    if (sparkSlot) line.append(sparkSlot);
    line.append(glyph, age);
    if (item.unseen) {
      const unreadDot = document.createElement('span');
      unreadDot.className = 'terminal-unread-dot';
      unreadDot.setAttribute('aria-hidden', 'true');
      line.append(unreadDot);
    }

    // 2줄(11.5px)
    const metaLine = document.createElement('span');
    metaLine.className = 'terminal-row-sub';

    const isAgent = item.agent !== 'shell';
    const session = item.session ?? null;
    if (isAgent && session?.model) {
      const mEl = document.createElement('span');
      mEl.className = 'terminal-session-model';
      mEl.textContent = formatRowModel(item.agent, session.model);
      mEl.title = session.model + (session.modelSource === 'screen' ? ' · 화면 기준' : '');
      metaLine.append(mEl);
    }
    if (isAgent && session) {
      const mini = buildContextMiniBar(document, session);
      if (mini) metaLine.append(mini);
    }

    // 상태 문장(waiting·failed·done 색 구분)
    const status = document.createElement('span');
    status.className = 'terminal-status';
    status.dataset.state = item.state;
    status.textContent = item.text;
    metaLine.append(status);

    // 셸 줄: 마지막 명령 · 종료 코드 · 소요 시간 + 설정 메타(fields)
    let fields = singleProjectView ? rawFields.filter(f => f !== 'project') : [...rawFields];
    if (singleProjectView && item.projectFolder) {
      const spaceHeadBranch = gitHeadFor(item.projectFolder)?.branch;
      if (spaceHeadBranch && item.branch === spaceHeadBranch) fields = fields.filter(f => f !== 'branch');
    }
    if (paneBadgeText) fields = fields.filter(f => f !== 'location');
    const baseMeta = model.secondLine(item, fields);

    let shellSummary = '';
    if (!isAgent) {
      if (item.commandRunning?.text) {
        shellSummary = item.commandRunning.text.slice(0, 24);
      } else if (item.lastResult?.command) {
        const parts = [item.lastResult.command.slice(0, 22)];
        if (Number.isInteger(item.lastResult.exitCode)) parts.push('종료 ' + item.lastResult.exitCode);
        else if (item.lastResult.ok === false) parts.push('실패');
        const dur = formatDurationShort(item.lastResult.duration);
        if (dur) parts.push(dur);
        shellSummary = parts.join(' · ');
      }
    }

    const metaText = [shellSummary, baseMeta].filter(Boolean).join(' · ');
    const meta = document.createElement('span');
    meta.className = 'terminal-row-meta';
    meta.textContent = metaText;
    if (metaText) metaLine.append(meta);

    const ports = item.pane ? (window.hermitPortBanner?.listForPane?.(item.pane) ?? []) : [];
    if (ports.length) {
      const latestPort = ports.at(-1);
      const portMatch = /:(\d+)/.exec(latestPort.url);
      const portChip = document.createElement('button');
      portChip.type = 'button';
      portChip.className = 'terminal-port-chip';
      portChip.textContent = portMatch ? ':' + portMatch[1] : 'web';
      portChip.title = latestPort.url + '\n클릭해 웹 미리보기로 열기';
      portChip.onclick = event => { event.stopPropagation(); onOpenPort(item.pane, latestPort); };
      metaLine.append(portChip);
    }

    main.append(line, metaLine);
    main.title = [item.name, item.cwd, item.task?.worktree ? 'worktree · ' + item.task.worktree.branch : ''].filter(Boolean).join('\n');
    main.setAttribute('aria-label', [model.stateLabels[item.state], model.agentLabel(item.agent), item.text, model.secondLine(item)].filter(Boolean).join(', '));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button terminal-row-close';
    closeBtn.title = closeBtn.ariaLabel = '터미널 닫기';
    closeBtn.onclick = onClose;
    window.setPanelIconSvg?.(closeBtn, 'close');

    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'icon-button terminal-row-more';
    more.title = more.ariaLabel = '더 보기';
    more.onclick = () => onMore(more, agent);
    window.setPanelIcon?.(more, 'more');

    row.oncontextmenu = event => { event.preventDefault(); onContextMenu(event, agent); };
    row.append(main, closeBtn, more);
    if (item.tab?.workArea) window.registerSidebarTerminalDrag?.(row, item.tab);
    return row;
  }

  window.hermitSidebarRow = { renderTerminalRow, buildContextMiniBar };
}
