// U2-1: 왼쪽 패널 4열 상태 칩 타일(작업 중 · 입력 대기 · 실패 · 완료).
import { stateChipDefs, stateChipCounts } from '../core/sidebar-model.mjs';
import { stateIconSvg } from '../core/glyphs.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  function render({ host, items, activeFilter, onSelect }) {
    if (!host) return;
    const counts = stateChipCounts(items);
    if (!host.dataset.u2Chips) {
      host.dataset.u2Chips = 'true';
      host.replaceChildren();
      for (const def of stateChipDefs) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'state-chip state-chip-tile';
        chip.dataset.filter = def.id;
        chip.setAttribute('aria-pressed', 'false');

        const top = document.createElement('span');
        top.className = 'state-chip-top';
        const iconWrap = document.createElement('span');
        iconWrap.className = 'state-chip-icon';
        iconWrap.append(stateIconSvg(def.icon, { size: 14 }));
        const countEl = document.createElement('span');
        countEl.className = 'state-chip-count';
        countEl.textContent = '0';
        top.append(iconWrap, countEl);

        const labelEl = document.createElement('span');
        labelEl.className = 'state-chip-label';
        labelEl.textContent = def.label;

        chip.append(top, labelEl);
        chip.onclick = () => {
          const current = host.dataset.activeFilter || 'all';
          onSelect(current === def.id ? 'all' : def.id);
        };
        host.append(chip);
      }
    }
    // 출력 중 자주 불리므로 바뀐 값만 쓴다.
    const setAttr = (node, name, value) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
    const setText = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
    setAttr(host, 'data-active-filter', activeFilter || 'all');
    let visibleCount = 0;
    for (const def of stateChipDefs) {
      const chip = host.querySelector(`.state-chip[data-filter="${def.id}"]`);
      if (!chip) continue;
      const n = counts[def.id] ?? 0;
      const pressed = activeFilter === def.id;
      const show = n > 0 || pressed;
      if (chip.hidden !== !show) chip.hidden = !show;
      if (show) visibleCount++;
      setAttr(chip, 'aria-pressed', String(pressed));
      setAttr(chip, 'data-empty', String(n === 0));
      setText(chip.querySelector('.state-chip-count'), String(n));
      const label = def.label;
      setText(chip.querySelector('.state-chip-label'), label);
      const title = `${label} ${n}개${pressed ? ' (다시 누르면 전체)' : ''}`;
      setAttr(chip, 'title', title);
      setAttr(chip, 'aria-label', title);
    }
    setAttr(host, 'data-single', String(visibleCount === 1));
    // Stage 2 평탄화: 기본(전체 보기)에서는 중복 상태 칩 줄을 숨기고, 명시적 상태 필터를 걸었을 때만 해제용 칩을 보인다.
    const filterActive = Boolean(activeFilter && activeFilter !== 'all');
    const shouldHideHost = !filterActive || visibleCount === 0;
    if (host.hidden !== shouldHideHost) host.hidden = shouldHideHost;
    let attention = document.getElementById('session-attention-filter');
    if (!attention) {
      attention = document.createElement('button');
      attention.id = 'session-attention-filter';
      attention.type = 'button';
      host.before(attention);
    }
    const total = counts.waiting + counts.failed + counts.done;
    const active = activeFilter === 'attention';
    if (attention.hidden !== !active) attention.hidden = !active;
    setText(attention, active ? '전체로 돌아가기 · 확인 대상 ' + total : '확인할 항목 ' + total + '개 모아보기');
    setAttr(attention, 'aria-pressed', String(active));
    setAttr(attention, 'title', '입력 대기 ' + counts.waiting + ' · 실패 ' + counts.failed + ' · 완료 ' + counts.done);
    attention.onclick = () => onSelect(active ? 'all' : 'attention');

    // Stage 2: 통합 Needs-you 배너(#sidebar-attention-box)가 주의 요소를 일원화하므로, 확인함 토글은 열려 있을 때('트리로 돌아가기')만 표시한다.
    let inboxBtn = document.getElementById('session-inbox-toggle');
    if (!inboxBtn) {
      inboxBtn = document.createElement('button');
      inboxBtn.id = 'session-inbox-toggle';
      inboxBtn.type = 'button';
      inboxBtn.className = 'ghost sidebar-inbox-toggle';
      attention.after(inboxBtn);
    }
    window.hermitInbox?.syncFromItems?.(items);
    const inboxCounts = window.hermitInbox?.counts?.() ?? { badgeEvents: total };
    const inboxOpen = Boolean(window.hermitInbox?.isOpen?.());
    if (inboxBtn.hidden !== !inboxOpen) inboxBtn.hidden = !inboxOpen;
    const inboxLabel = inboxOpen ? '트리로 돌아가기' : `확인함 ${inboxCounts.badgeEvents}`;
    if (inboxBtn.dataset.label !== inboxLabel) {
      inboxBtn.dataset.label = inboxLabel;
      const ico = document.createElement('span');
      ico.className = 'sidebar-inbox-ico';
      ico.setAttribute('aria-hidden', 'true');
      window.setPanelIconSvg?.(ico, inboxOpen ? 'chevron' : 'bell');
      const txt = document.createElement('span');
      txt.textContent = inboxLabel;
      inboxBtn.replaceChildren(ico, txt);
    }
    setAttr(inboxBtn, 'aria-pressed', String(inboxOpen));
    setAttr(inboxBtn, 'title', `미해결·미확인 사건 ${inboxCounts.badgeEvents}건 (필터 세션 ${total}개)`);
    inboxBtn.onclick = () => window.hermitInbox?.toggle?.();
  }

  window.hermitSidebarChips = { render };
}
