// U2-3·B1–B6: 왼쪽 패널 2줄 터미널 줄(높이 44px).
// 1줄: [상태 16px(유휴 빈칸)] [에이전트 마크 14px] 이름 …… [위치 글리프 12×12] [시간] (+ 미확인 5px 점)
// 2줄(11.5px): 이유 줄(질문·승인·작업·실패·셸 명령) + 중복 구분 메타 …… [모델·컨텍스트 미니막대·스파크라인(작업 중)]
import {
  computeLocationGlyph,
  resolveRowName,
  formatReasonText,
  formatRowAge,
  formatRowAriaLabel
} from '../core/sidebar-model.mjs';
import { durationText } from '../core/time-format.mjs';

function formatDurationShort(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return Math.round(ms) + 'ms';
  const sec = ms / 1000;
  if (sec < 60) return sec.toFixed(sec < 10 ? 1 : 0) + 's';
  return Math.floor(sec / 60) + 'm' + Math.round(sec % 60) + 's';
}

function formatRowModel(provider, model, { chip = false } = {}) {
  const s = String(model ?? '').trim();
  if (!s) return '';
  if (typeof window !== 'undefined' && typeof window.hermitAgents?.displayModel === 'function') {
    const resolved = window.hermitSessions?.resolveAlias?.(provider, s) ?? null;
    return window.hermitAgents.displayModel(provider, s, { resolved, chip });
  }
  const limit = chip ? 8 : 24;
  return s.length > limit ? s.slice(0, limit) : s;
}

export function buildLocationGlyphEl(doc, glyphData) {
  if (!glyphData || !Array.isArray(glyphData.cells) || !glyphData.cells.length) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const wrap = doc.createElement('span');
  wrap.className = 'terminal-loc-glyph';
  wrap.dataset.visible = String(glyphData.cells.some(c => c.target && c.visible));
  wrap.title = glyphData.tooltip || '';
  wrap.setAttribute('aria-hidden', 'true');

  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${glyphData.size} ${glyphData.size}`);
  svg.setAttribute('width', String(glyphData.size));
  svg.setAttribute('height', String(glyphData.size));
  svg.classList.add('loc-glyph-svg');

  for (const cell of glyphData.cells) {
    const rect = doc.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(cell.x));
    rect.setAttribute('y', String(cell.y));
    rect.setAttribute('width', String(cell.width));
    rect.setAttribute('height', String(cell.height));
    rect.setAttribute('rx', '1');
    const cls = ['loc-cell'];
    if (cell.target) {
      cls.push('loc-cell-target', cell.visible ? 'loc-cell-visible' : 'loc-cell-hidden');
    }
    rect.setAttribute('class', cls.join(' '));
    svg.append(rect);
  }
  wrap.append(svg);
  return wrap;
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

// 줄 아이콘 색(꾸미기 분석 PR 3): 셸 프로필의 탭 색이 있으면 그것, 없으면 그 폴더(또는 위 폴더) Space의 색.
// 둘 다 없으면 빈 문자열이고 아이콘은 지금처럼 회색이다.
export function rowTint(item, { profiles = [], spaceColorFor = () => '' } = {}) {
  const profileId = item?.tab?.profileId;
  const accent = profileId ? profiles.find(profile => profile.id === profileId)?.accent : '';
  if (accent) return accent;
  let folder = String(item?.cwd ?? '').replace(/\//g, '\\').replace(/\\+$/, '');
  for (let depth = 0; folder && depth < 8; depth++) {
    const color = spaceColorFor(folder.toLowerCase());
    if (color) return color;
    const cut = folder.lastIndexOf('\\');
    if (cut <= 2) break;
    folder = folder.slice(0, cut);
  }
  return '';
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  function renderTerminalRow(item, deps) {
    const {
      model, glyphs, terminalGlyphs, singleProjectView, isCurrent, leavesCount,
      panelRects = [], panelIndex = -1, tabVisible = true,
      gitHeadFor, onSelect, onClose, onMore, onContextMenu, onOpenPort, onPeek
    } = deps;

    const now = Date.now();
    const displayState = glyphs ? glyphs.glyphState(item) : item.state;

    const row = document.createElement('div');
    row.className = 'terminal-row terminal-row-2l';
    row.setAttribute('role', 'listitem');
    row.dataset.terminalRow = item.id;
    row.dataset.state = item.state;
    row.dataset.displayState = displayState;
    if (Number.isFinite(item.since) && item.since > 0) row.dataset.since = String(item.since);
    if (isCurrent) { row.dataset.current = 'true'; row.setAttribute('aria-current','true'); }
    if (item.unseen) row.dataset.unread = 'true';

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'terminal-row-main';
    main.onclick = onSelect;

    const rawFields = model.listPrefs.get().fields;
    const showLocation = rawFields.includes('location');
    const locGlyph = showLocation && leavesCount > 1 && panelRects.length > 1 && panelIndex >= 0
      ? computeLocationGlyph(panelRects, panelIndex, { visible: tabVisible, size: 12 })
      : null;

    // 1줄: [상태 슬롯 16px] [에이전트 마크 14px] 이름 …… [위치 글리프 12×12] [시간]
    const glyph = document.createElement('span');
    glyph.className = 'terminal-glyph';
    glyph.dataset.state = displayState;
    glyph.setAttribute('aria-hidden', 'true');
    const stateLabel = glyphs?.stateDisplayLabel ? glyphs.stateDisplayLabel(displayState) : (model.stateLabels[item.state] ?? '');
    if (displayState !== 'idle') {
      glyph.title = stateLabel;
      if (glyphs) glyph.append(glyphs.stateIconSvg(displayState, { size: 14 }));
      const glyphText = document.createElement('span');
      glyphText.className = 'terminal-glyph-sr';
      glyphText.textContent = terminalGlyphs[item.state] ?? '·';
      glyph.append(glyphText);
    }

    const tile = glyphs ? glyphs.agentTile(item.agent, { size: 34 }) : document.createElement('span');
    const tint = rowTint(item, {
      profiles: window.hermitProfiles?.list?.() ?? [],
      spaceColorFor: key => window.hermitSpaceMeta?.get?.(key)?.color ?? ''
    });
    if (tint) { tile.dataset.tinted = 'true'; tile.style.setProperty('--row-tint', tint); }

    const resolvedName = item.tab && typeof tabLabel === 'function'
      ? tabLabel(item.tab) : item.resolvedName || resolveRowName(item, model.agentLabel);
    const agent = document.createElement('span');
    agent.className = 'terminal-agent';
    agent.textContent = resolvedName === item.agent ? window.hermitAgents?.name(item.agent) || resolvedName : resolvedName;

    const paneNum = panelIndex >= 0 ? panelIndex + 1 : (window.hermitReviewPin?.paneIndexOf?.(item.pane) || 0);
    const numEl = paneNum > 0 ? document.createElement('span') : null;
    if (numEl) {
      numEl.className = 'terminal-pane-num';
      numEl.textContent = '#' + paneNum;
    }

    const age = document.createElement('span');
    age.className = 'terminal-age';
    age.textContent = formatRowAge(item.since, now, { waiting: item.state === 'waiting' });
    age.title = item.since ? (item.timeKind === 'elapsed' ? '시작 ' : '마지막 활동 ') + new Date(item.since).toLocaleTimeString('ko-KR') : '';

    const line = document.createElement('span');
    line.className = 'terminal-row-line';
    line.append(glyph, tile, agent);
    if (numEl) line.append(numEl);
    if (locGlyph) {
      const locEl = buildLocationGlyphEl(document, locGlyph);
      if (locEl) line.append(locEl);
    }
    line.append(age);
    if (item.unseen) {
      const unreadDot = document.createElement('span');
      unreadDot.className = 'terminal-unread-dot';
      unreadDot.setAttribute('aria-hidden', 'true');
      line.append(unreadDot);
    }

    // 2줄(11.5px): 이유 줄 + 메타 …… [모델·컨텍스트·스파크라인(작업 중)]
    const metaLine = document.createElement('span');
    metaLine.className = 'terminal-row-sub';

    const isAgent = item.agent !== 'shell';
    const session = item.session ?? null;

    // 이유 줄(질문·승인·작업·실패·셸)
    let shellSummary = '';
    if (!isAgent) {
      if (item.commandRunning?.text) {
        shellSummary = item.commandRunning.text.slice(0, 32);
      } else if (item.lastResult?.command) {
        const parts = [item.lastResult.command.slice(0, 22)];
        if (Number.isInteger(item.lastResult.exitCode)) parts.push('종료 ' + item.lastResult.exitCode);
        else if (item.lastResult.ok === false) parts.push('실패');
        const dur = formatDurationShort(item.lastResult.duration);
        if (dur) parts.push(dur);
        shellSummary = parts.join(' · ');
      }
    }

    const baseReason = formatReasonText(item, { displayState, now });
    // L03.1: 셸에서 직전 종료 1과 현재 입력 가능이 동시에 관찰되면 둘 다 함께 표시한다.
    let reasonText = (!isAgent && item.state === 'idle' && shellSummary) ? shellSummary : baseReason;
    if (!isAgent && model.shellReadiness) {
      const sr = model.shellReadiness(item);
      if (sr.inputReady && sr.lastFailed) {
        reasonText = `입력 가능 · 직전 종료 ${sr.lastExitCode ?? 1}`;
      } else if (sr.starting) {
        reasonText = sr.delayed ? '첫 프롬프트 대기 ' + durationText(sr.elapsedMs) : '시작 중';
      } else if (sr.inputReady && item.state === 'idle' && !shellSummary) {
        reasonText = '입력 가능';
      }
    }
    const status = document.createElement('span');
    status.className = 'terminal-status';
    status.dataset.state = item.state;
    status.dataset.displayState = displayState;
    if (item.signal) status.dataset.signal = item.signal;
    status.textContent = reasonText;
    const provider = document.createElement('span');
    provider.className = 'terminal-provider';
    provider.textContent = isAgent ? (window.hermitAgents?.name(item.agent) || model.agentLabel(item.agent)) : paneTitle(item.pane?.launcher || 'shell');
    if (!resolvedName.startsWith(provider.textContent)) metaLine.append(provider);
    metaLine.append(status);

    // 중복 이름 구분 메타(브랜치·위치): 기본 설정에서 켠 항목은 중복 이름일 때 유지한다.
    let fields = singleProjectView ? rawFields.filter(f => f !== 'project') : [...rawFields];
    if (singleProjectView && item.projectFolder) {
      const spaceHeadBranch = gitHeadFor(item.projectFolder)?.branch;
      if (spaceHeadBranch && item.branch === spaceHeadBranch) fields = fields.filter(f => f !== 'branch');
    }
    if ((locGlyph && !item.duplicateName) || leavesCount === 1) fields = fields.filter(f => f !== 'location');
    const baseMeta = model.secondLine(item, fields);

    const trailingShell = (!isAgent && shellSummary && reasonText !== shellSummary && !reasonText.includes(shellSummary))
      ? shellSummary : '';
    const metaText = [trailingShell, baseMeta].filter(Boolean).join(' · ');
    const meta = document.createElement('span');
    meta.className = 'terminal-row-meta';
    meta.textContent = metaText;
    if (metaText) metaLine.append(meta);

    // 2줄 오른쪽 끝: 대기(질문·승인)는 이유 줄 전체 폭을 쓰고, 작업 중 등은 짧은 고정 모델 칩(Opus, 5.3c, 5.4, Neon) + 컨텍스트 미니막대 + 스파크라인
    const rightSlot = document.createElement('span');
    rightSlot.className = 'terminal-row-sub-right';
    const fullModelLabel = isAgent && session?.model ? formatRowModel(item.agent, session.model, { chip: false }) : '';
    if (isAgent && item.state !== 'waiting' && session?.model) {
      const mEl = document.createElement('span');
      mEl.className = 'terminal-session-model';
      mEl.textContent = formatRowModel(item.agent, session.model, { chip: true });
      mEl.dataset.fullModel = fullModelLabel || session.model;
      mEl.title = [fullModelLabel || session.model, session.model !== fullModelLabel ? `(${session.model})` : '', session.modelSource === 'screen' ? '화면 기준' : ''].filter(Boolean).join(' ');
      rightSlot.append(mEl);
    }
    if (isAgent && item.state !== 'waiting' && session) {
      const mini = buildContextMiniBar(document, session);
      if (mini) rightSlot.append(mini);
    }
    if ((item.state === 'working' || item.state === 'running') && item.pane && window.hermitSidebarSparkline?.render) {
      const sparkSlot = window.hermitSidebarSparkline.render(item.pane.id, item.state);
      if (sparkSlot) rightSlot.append(sparkSlot);
    }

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
      rightSlot.append(portChip);
    }
    if (rightSlot.childElementCount > 0) metaLine.append(rightSlot);

    main.append(line, metaLine);
    const locationLabel = locGlyph?.label || item.location || '';
    const fullBranch = item.task?.worktree?.branch || item.branch || '';
    // 2번째 줄은 반드시 폴더 경로(item.cwd)로 유지하고, 그 아래에 전체 브랜치·전체 모델명을 호버 툴팁으로 제공한다.
    main.title = [
      resolvedName,
      item.cwd,
      fullBranch ? (item.task?.worktree ? 'worktree · ' + fullBranch : '브랜치 · ' + fullBranch) : '',
      fullModelLabel ? '모델 · ' + fullModelLabel : '',
      locGlyph?.tooltip
    ].filter(Boolean).join('\n');
    main.setAttribute('aria-label', formatRowAriaLabel({
      stateLabel,
      reasonText,
      agentLabel: model.agentLabel(item.agent),
      locationLabel
    }));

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
    // C2 Peek: 눈 아이콘이나 행에서 Space로 지금 화면을 카드로 본다(Enter는 예전처럼 그 터미널로 이동).
    let peek = null;
    if (item.pane && onPeek) {
      peek = document.createElement('button');
      peek.type = 'button';
      peek.className = 'icon-button terminal-row-peek';
      peek.title = peek.ariaLabel = '미리보기 (Space)';
      peek.onclick = event => { event.stopPropagation(); onPeek(main); };
      window.setPanelIcon?.(peek, 'eye');
      main.setAttribute('aria-keyshortcuts', 'Space');
      main.addEventListener('keydown', event => {
        if (event.key !== ' ' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) onPeek(main);
      });
      main.addEventListener('keyup', event => { if (event.key === ' ') event.preventDefault(); });
    }
    row.append(main, ...(peek ? [peek] : []), closeBtn, more);
    if (item.tab?.workArea) window.registerSidebarTerminalDrag?.(row, item.tab);
    return row;
  }

  window.hermitSidebarRow = { renderTerminalRow, buildContextMiniBar, buildLocationGlyphEl };
}
