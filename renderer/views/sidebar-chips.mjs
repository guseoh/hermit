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
      let label = def.label;
      if (def.id === 'working') {
        const cli = items.filter(i => i.state === 'running').length;
        if (cli) label = cli === n ? '실행 중' : '작업·실행';
        chip.querySelector('.state-chip-label').textContent = label;
        chip.dataset.breakdown = '작업 신호 ' + (n-cli) + ' · 실행 ' + cli;
      }
      const title = `${label} ${n}개${pressed ? ' (다시 누르면 전체)' : ''}`;
      chip.title = [title, n && chip.dataset.breakdown].filter(Boolean).join(' · ');
      chip.setAttribute('aria-label', chip.title);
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
  }

  window.hermitSidebarChips = { render };
}
