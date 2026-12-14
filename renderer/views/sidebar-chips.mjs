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
    host.dataset.activeFilter = activeFilter || 'all';
    let visibleCount = 0;
    for (const def of stateChipDefs) {
      const chip = host.querySelector(`.state-chip[data-filter="${def.id}"]`);
      if (!chip) continue;
      const n = counts[def.id] ?? 0;
      const pressed = activeFilter === def.id;
      const show = n > 0 || pressed;
      chip.hidden = !show;
      if (show) visibleCount++;
      chip.setAttribute('aria-pressed', String(pressed));
      chip.dataset.empty = String(n === 0);
      chip.querySelector('.state-chip-count').textContent = String(n);
      const label = def.label;
      chip.querySelector('.state-chip-label').textContent = label;
      const title = `${label} ${n}개${pressed ? ' (다시 누르면 전체)' : ''}`;
      chip.title = title;
      chip.setAttribute('aria-label', title);
    }
    host.dataset.single = String(visibleCount === 1);
    host.hidden = visibleCount === 0;
    let attention = document.getElementById('session-attention-filter');
    if (!attention) {
      attention = document.createElement('button');
      attention.id = 'session-attention-filter';
      attention.type = 'button';
      host.before(attention);
    }
    const total = counts.waiting + counts.failed + counts.done;
    const active = activeFilter === 'attention';
    attention.hidden = !active && total === 0;
    attention.textContent = active ? '전체로 돌아가기 · 확인 대상 ' + total : '확인할 항목 ' + total + '개 모아보기';
    attention.setAttribute('aria-pressed', String(active));
    attention.title = '입력 대기 ' + counts.waiting + ' · 실패 ' + counts.failed + ' · 완료 ' + counts.done;
    attention.onclick = () => onSelect(active ? 'all' : 'attention');

    // Phase 7B: 확인함(Inbox) 인라인 진입 버튼(배지는 미해결/미확인 사건 수, 필터는 세션 수로 구분).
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
    inboxBtn.hidden = !inboxOpen && inboxCounts.badgeEvents === 0;
    inboxBtn.textContent = inboxOpen ? '트리로 돌아가기' : `확인함 (${inboxCounts.badgeEvents})`;
    inboxBtn.setAttribute('aria-pressed', String(inboxOpen));
    inboxBtn.title = `미해결·미확인 사건 ${inboxCounts.badgeEvents}건 (필터 세션 ${total}개)`;
    inboxBtn.onclick = () => window.hermitInbox?.toggle?.();
  }

  window.hermitSidebarChips = { render };
}
