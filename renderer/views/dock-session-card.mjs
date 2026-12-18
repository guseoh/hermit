// 3차 분석 C5: 오른쪽 도크 맨 위 '지금 터미널' 카드. 어느 탭을 열어도 지금 고른 터미널의 정체(마크·이름·상태)와
// 폴더·프로그램·실행 시간·브랜치를 한 장에 보인다(oh-my-hermes 데스크톱 앱의 세션 정보 패널을 참고).
// 출력 때마다 다시 그리지 않는다: 선택이 바뀔 때와, 도크가 펼쳐져 보일 때 5초마다 바뀐 값만 쓴다.
import { formatReasonText } from '../core/sidebar-model.mjs';

export function formatRunning(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '방금 시작';
  if (minutes < 60) return minutes + '분째';
  const hours = Math.floor(minutes / 60);
  return hours + '시간 ' + (minutes % 60) + '분째';
}

export function shortFolder(path) {
  const clean = String(path ?? '').replace(/[\\/]+$/, '');
  if (!clean) return '';
  const parts = clean.split(/[\\/]/);
  return parts.at(-1) || clean;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const panel = document.getElementById('results-panel');
  const nav = panel?.querySelector('.review-tabs');
  if (panel && nav) {
    const card = document.createElement('section');
    card.id = 'dock-session-card';
    card.className = 'dock-session-card';
    card.setAttribute('aria-label', '지금 터미널');
    card.hidden = true;
    const avatar = document.createElement('span');
    avatar.className = 'dock-session-avatar';
    const text = document.createElement('div');
    text.className = 'dock-session-text';
    const head = document.createElement('div');
    head.className = 'dock-session-head';
    const name = document.createElement('strong');
    name.className = 'dock-session-name';
    const state = document.createElement('span');
    state.className = 'dock-session-state';
    head.append(name, state);
    const reason = document.createElement('div');
    reason.className = 'dock-session-reason';
    const meta = document.createElement('div');
    meta.className = 'dock-session-meta';
    text.append(head, reason, meta);
    card.append(avatar, text);
    nav.after(card);

    const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    const setAttr = (node, key, value) => { if (node.getAttribute(key) !== value) node.setAttribute(key, value); };
    let shownAgent = '';

    function sync() {
      // 문서 탭(세션 현황·메모 등)이 앞이어도 마지막으로 고른 터미널을 보인다(선택 모델의 currentTerminal).
      const lastId = window.hermitSelection?.get?.()?.currentTerminal;
      const pane = (typeof currentPane === 'function' ? currentPane() : null) ?? (lastId && typeof panes !== 'undefined' ? panes.get(lastId) : null);
      const item = pane && typeof paneItem === 'function' ? paneItem(pane) : null;
      const show = !!item && panel.dataset.collapsed !== 'true';
      if (card.hidden !== !show) card.hidden = !show;
      if (!show) return;
      const glyphs = window.hermitGlyphs;
      const displayState = glyphs ? glyphs.glyphState(item) : item.state;
      if (shownAgent !== item.agent) {
        shownAgent = item.agent;
        avatar.replaceChildren(glyphs ? glyphs.agentTile(item.agent, { size: 30 }) : document.createTextNode(''));
      }
      setAttr(card, 'data-state', item.state || 'idle');
      const label = typeof tabLabel === 'function' && item.tab ? tabLabel(item.tab) : (item.resolvedName || item.agent);
      setText(name, label);
      const stateText = glyphs?.stateDisplayLabel ? glyphs.stateDisplayLabel(displayState) : (item.state || '');
      setText(state, stateText);
      // 이유 줄이 상태 이름과 같으면(예: 유휴) 한 번만 보인다.
      const reasonText = formatReasonText(item, { displayState, now: Date.now() });
      const why = reasonText && reasonText !== stateText ? reasonText : '';
      setText(reason, why || '');
      if (reason.hidden !== !why) reason.hidden = !why;
      const program = item.agent === 'shell'
        ? (typeof paneTitle === 'function' ? paneTitle(pane.launcher || 'shell') : 'PowerShell')
        : (window.hermitAgents?.name?.(item.agent) || item.agent);
      const branch = item.branch || (typeof gitHeadFor === 'function' ? gitHeadFor(item.cwd)?.branch : '') || '';
      const parts = [shortFolder(item.cwd), program, formatRunning(Date.now() - (pane.openedAt ?? Date.now())), branch && '⎇ ' + branch].filter(Boolean);
      setText(meta, parts.join(' · '));
      setAttr(meta, 'title', [item.cwd, branch && '브랜치 ' + branch].filter(Boolean).join('\n'));
    }

    document.addEventListener('hermit-selection', sync);
    new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['data-collapsed'] });
    setInterval(() => { if (!document.hidden && panel.dataset.collapsed !== 'true') sync(); }, 5000);
    setTimeout(sync, 120);
    window.hermitDockSessionCard = { sync, element: card };
  }
}
