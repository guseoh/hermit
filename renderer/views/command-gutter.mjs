// v2 C2: 명령 블록 왼쪽 여백 선 + 마우스 올림 도구(복사 · 다시 실행 · 채팅으로 보내기).
// xterm 꾸밈(registerDecoration)은 시작 줄이 화면 위로 나가면 사라지므로, 블록 범위를 스크롤 위치로 계산해
// 패인 위 덧씌움 층에 직접 그린다. 스크롤·렌더마다 한 프레임에 한 번만 계산하고, 바뀐 값만 DOM에 쓴다.
// 색은 상태에만: 실패 = --state-failed, 실행 중 = --state-working, 그 밖은 흐린 회색.

/** 보이는 범위에 걸친 블록을 화면 행 기준 [top, rows]로 자른다. end가 null이면 실행 중(커서 줄까지). */
export function visibleSpans(blocks, { viewportY, rows, cursorLine }) {
  const out = [];
  const ordered = blocks.filter(block => block.start >= 0).sort((a, b) => a.start - b.start);
  for (let index = 0; index < ordered.length; index++) {
    const block = ordered[index];
    const start = block.start;
    let end = block.end == null ? cursorLine : block.end;
    // 끝 표시는 다음 프롬프트 줄에 놓이므로, 다음 블록 시작 바로 앞에서 끊는다(선이 겹치지 않게).
    const next = ordered[index + 1]?.start;
    if (next != null && end >= next) end = next - 1;
    if (!(end >= start)) end = start;
    const top = Math.max(start, viewportY);
    const bottom = Math.min(end, viewportY + rows - 1);
    if (bottom < top) continue;
    out.push({ block, row: top - viewportY, rows: bottom - top + 1, clippedTop: start < viewportY });
  }
  return out;
}

export function blockStatus(block) {
  const record = block.record;
  if (!record) return 'running';
  return record.ok === false ? 'failed' : record.ok ? 'ok' : 'unknown';
}

if (typeof document !== 'undefined') {
  const attached = new WeakSet();

  function attach(pane) {
    if (!pane?.terminal || !pane.host || attached.has(pane)) return;
    attached.add(pane);
    const layer = document.createElement('div');
    layer.className = 'command-gutter';
    layer.setAttribute('aria-hidden', 'true');
    const tools = document.createElement('div');
    tools.className = 'command-gutter-tools';
    tools.hidden = true;
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', '명령 블록 도구');
    pane.host.append(layer, tools);

    const bars = new Map(); // block key → element
    let hovered = null;
    let hideTimer = 0;
    let frame = 0;

    const keyOf = block => block.record ?? 'running';

    // 화면 위치는 크기가 바뀔 때만 다시 잰다. 출력마다 재면 그때마다 배치 계산이 강제된다.
    let metricsCache = null;
    let watched = null;
    const resized = new ResizeObserver(() => { metricsCache = null; schedule(); });
    resized.observe(pane.host);
    function cellMetrics() {
      const screen = pane.terminal.element?.querySelector('.xterm-screen');
      if (!screen) return null;
      if (screen !== watched) { if (watched) resized.unobserve(watched); watched = screen; resized.observe(screen); metricsCache = null; }
      if (metricsCache?.rows === pane.terminal.rows) return metricsCache;
      const box = screen.getBoundingClientRect();
      const host = pane.host.getBoundingClientRect();
      if (!box.height || !pane.terminal.rows) return null;
      return metricsCache = { rows: pane.terminal.rows, offset: box.top - host.top, cell: box.height / pane.terminal.rows, left: Math.max(0, box.left - host.left) };
    }

    function sync() {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      if (typeof panes !== 'undefined' && !panes.has(pane.id)) { resized.disconnect(); return; }
      const buffer = pane.terminal.buffer.active;
      const metrics = buffer.type === 'normal' ? cellMetrics() : null;
      const blocks = metrics && typeof commandBlocksFor === 'function' ? commandBlocksFor(pane) : [];
      const spans = metrics ? visibleSpans(blocks, { viewportY: buffer.viewportY, rows: pane.terminal.rows, cursorLine: buffer.baseY + buffer.cursorY }) : [];
      const seen = new Set();
      for (const span of spans) {
        const key = keyOf(span.block);
        seen.add(key);
        let bar = bars.get(key);
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'command-gutter-bar';
          bar.addEventListener('mouseenter', () => showTools(bar));
          bar.addEventListener('mouseleave', scheduleHide);
          bar.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
          bar.addEventListener('click', event => {
            event.stopPropagation();
            const line = bar.block?.start;
            if (line >= 0) pane.terminal.scrollToLine(Math.max(0, line));
          });
          layer.append(bar);
          bars.set(key, bar);
        }
        bar.block = span.block;
        const top = Math.round(metrics.offset + span.row * metrics.cell) + 'px';
        const height = Math.max(2, Math.round(span.rows * metrics.cell) - 2) + 'px';
        const status = blockStatus(span.block);
        if (bar.style.top !== top) bar.style.top = top;
        if (bar.style.height !== height) bar.style.height = height;
        if (bar.dataset.status !== status) bar.dataset.status = status;
        if (bar.hidden) bar.hidden = false;
      }
      for (const [key, bar] of bars) {
        if (seen.has(key)) continue;
        if (typeof key === 'object' && !pane.records.includes(key)) { bar.remove(); bars.delete(key); continue; }
        if (!bar.hidden) bar.hidden = true;
      }
      if (hovered && (hovered.hidden || !hovered.isConnected)) hideTools();
      else if (hovered) placeTools(hovered);
    }

    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };

    function toolButton(label, icon, title, action, disabled) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'command-gutter-tool';
      button.title = title;
      button.setAttribute('aria-label', label);
      if (typeof window.setPanelIcon === 'function') window.setPanelIcon(button, icon);
      if (!button.firstChild) button.textContent = label;
      button.disabled = Boolean(disabled);
      button.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      button.addEventListener('click', async event => {
        event.stopPropagation();
        hideTools();
        try { await action(); } catch (error) { window.report?.(error); }
      });
      return button;
    }

    function showTools(bar) {
      clearTimeout(hideTimer);
      const record = bar.block?.record;
      if (!record) return;
      if (hovered !== bar || tools.hidden) {
        hovered = bar;
        const rerunOk = typeof canRerun === 'function' && canRerun(pane);
        tools.replaceChildren(
          toolButton('복사', 'copy', '명령과 출력 복사', async () => {
            await window.workbench?.copy(record.text ?? record.label);
            if (typeof terminalMessage === 'function') terminalMessage(pane, '명령과 출력을 복사했습니다.');
          }),
          toolButton('다시 실행', 'refresh', rerunOk ? '이 명령을 입력란에 다시 넣기(직접 Enter)' : '빈 셸 프롬프트에서만 다시 실행할 수 있습니다', () => prepareCommand(pane, record), !rerunOk || typeof prepareCommand !== 'function'),
          toolButton('채팅으로 보내기', 'message-square', '이 블록을 채팅으로 보내기', () => window.hermitChat?.sendRecord(pane, record), !window.hermitChat?.sendRecord)
        );
        tools.dataset.status = blockStatus(bar.block);
      }
      tools.hidden = false;
      placeTools(bar);
    }

    // 도구는 블록 첫 줄 오른쪽, 상태 칩 바로 왼쪽에 둔다(왼쪽에 두면 프롬프트 글자를 가린다).
    function placeTools(bar) {
      const top = parseFloat(bar.style.top) || 0;
      const max = pane.host.clientHeight - tools.offsetHeight - 4;
      const value = Math.max(4, Math.min(top - 2, max)) + 'px';
      if (tools.style.top !== value) tools.style.top = value;
      const chip = bar.block?.record?.decoration?.element;
      const hostBox = pane.host.getBoundingClientRect();
      const chipBox = chip?.isConnected && chip.offsetParent ? chip.getBoundingClientRect() : null;
      const right = Math.max(16, Math.round(chipBox && chipBox.width ? hostBox.right - chipBox.left + 6 : 120)) + 'px';
      if (tools.style.right !== right) tools.style.right = right;
    }

    function scheduleHide() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideTools, 220);
    }
    function hideTools() {
      clearTimeout(hideTimer);
      hovered = null;
      if (!tools.hidden) tools.hidden = true;
    }
    tools.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tools.addEventListener('mouseleave', scheduleHide);

    // 블록 안 어디든 마우스를 올리면 그 블록의 도구를 보인다. 끌어서 고르는 중(buttons)에는 띄우지 않는다.
    let pointerY = null;
    let hoverFrame = 0;
    function hoverSync() {
      hoverFrame = 0;
      if (pointerY == null) return;
      const y = pointerY - pane.host.getBoundingClientRect().top;
      for (const bar of bars.values()) {
        if (bar.hidden || !bar.block?.record) continue;
        const top = parseFloat(bar.style.top) || 0;
        if (y >= top && y < top + (parseFloat(bar.style.height) || 0) + 2) { showTools(bar); return; }
      }
      if (hovered) scheduleHide();
    }
    pane.host.addEventListener('mousemove', event => {
      if (event.buttons || tools.contains(event.target)) return;
      pointerY = event.clientY;
      if (!hoverFrame) hoverFrame = requestAnimationFrame(hoverSync);
    }, { passive: true });
    pane.host.addEventListener('mouseleave', () => { pointerY = null; scheduleHide(); });

    pane.terminal.onScroll(schedule);
    // onRender는 xterm이 그리는 프레임 안에서 온다. 여기서 다시 프레임을 예약하면 갱신 한 번에 화면을 두 번 그리게 된다.
    pane.terminal.onRender(sync);
    pane.terminal.onResize(schedule);
    pane.terminal.buffer.onBufferChange(schedule);
    pane.syncGutter = () => { metricsCache = null; schedule(); };
    schedule();
  }

  window.hermitCommandGutter = { attach };
  // renderer.js가 먼저 연 패인(세션 복원 등)에도 붙인다.
  if (typeof panes !== 'undefined') for (const pane of panes.values()) attach(pane);
}
