// U4-D: 오른쪽 결과 탭 카드 렌더러(window.hermitResultCard).
// 머리(☐ [stateIconSvg 14] 명령 …… 종료 코드 · 시간) · 본문(#111111 3~6줄, 실패면 끝부분)
// · 바닥(복사 · 고정 · (실패면) <에이전트>에 보내기 …… 시각).
// 보내기는 반드시 pasteToActiveTerminal(..., { submit: false })로 붙여넣기만 한다.
import { outputLocations, candidates } from '../core/review-links.mjs';
import { buildResultSendText, extractCardPreviewLines } from '../core/review-rules.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const normDir = p => String(p ?? '').replace(/[\\/]+$/, '').toLowerCase();

  function findAgentTargetsForCwd(cwd) {
    if (typeof panes === 'undefined') return [];
    const targetDir = normDir(cwd);
    const items = [];
    for (const p of panes.values()) {
      if (!p?.running || p.exited) continue;
      const agent = window.hermitTerminalConfig?.runningAgent?.(p) || (['claude', 'codex', 'agy'].includes(p.launcher) ? p.launcher : null);
      if (!agent) continue;
      const pDir = normDir(p.promptDirectory || p.cwd);
      if (targetDir && pDir && pDir !== targetDir) continue;
      const label = window.hermitAgents?.short?.(agent) || agent;
      const name = p.tab?.task?.name || p.tab?.name || label;
      items.push({ pane: p, agent, label, name, lastFocusAt: p._lastFocusAt ?? 0 });
    }
    items.sort((a, b) => b.lastFocusAt - a.lastFocusAt);
    return items;
  }

  // 마지막 포커스 시각 기록(같은 cwd의 에이전트 패인 중 마지막 포커스한 대상 선택용)
  document.addEventListener('focusin', () => {
    const p = typeof currentPane === 'function' ? currentPane() : null;
    if (p) p._lastFocusAt = Date.now();
  });

  function create(pane, record, helpers) {
    const {
      resultPins,
      toggleResultPin,
      resultCopyText,
      resultCopyItems,
      refreshRecordChip,
      updateExportButtons,
      formatDuration,
      deleteRecord
    } = helpers;

    const row = document.createElement('div');
    row.className = 'result-row result-card';
    row.resultRecord = record;
    row.tabIndex = 0;
    const isFailed = record.ok === false;
    const isOk = record.ok === true;
    row.dataset.status = isFailed ? 'failed' : isOk ? 'ok' : 'unknown';
    row.dataset.selected = String(!!record.selected);
    const next = window.hermitUi?.isNext();
    row.dataset.open = String(!next || !!record.open);

    // ── 머리: ☐ [stateIconSvg 14] 명령(고정폭, 말줄임) …… 종료 코드 · 시간 ──
    const head = document.createElement('div');
    head.className = 'result-row-head';

    const label = document.createElement('label');
    label.className = 'command';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!record.selected;
    checkbox.tabIndex = -1;
    checkbox.onchange = () => {
      record.selected = checkbox.checked;
      row.dataset.selected = String(record.selected);
      refreshRecordChip(record);
      updateExportButtons();
    };

    const glyphHost = document.createElement('span');
    glyphHost.className = 'result-card-glyph';
    glyphHost.dataset.state = isFailed ? 'failed' : isOk ? 'done' : 'idle';
    if (window.hermitGlyphs?.stateIconSvg) {
      glyphHost.append(window.hermitGlyphs.stateIconSvg(isFailed ? 'failed' : isOk ? 'done' : 'idle', { size: 14 }));
    }

    const body = document.createElement('span');
    body.className = 'command-body';

    const line = document.createElement('span');
    line.className = 'command-line';
    line.textContent = record.label || record.command || '';
    line.title = record.command ?? record.label ?? '';

    const code = Number.isFinite(record.exitCode) ? record.exitCode : (isOk ? 0 : null);
    const metaRight = document.createElement('span');
    metaRight.className = 'result-card-head-meta';
    const exit = document.createElement('span');
    exit.className = 'command-exit';
    // 성공을 '성공 exit 0'으로 거듭 쓰지 않는다. 새 화면은 실패만 말로 적고 나머지는 상세에 둔다(U15).
    const detail = [];
    if (next && code !== null) detail.push(`종료 코드 ${code}`);
    exit.textContent = next ? '' : code !== null ? `exit ${code}` : (isFailed ? '실패' : '');
    const durMs = Number.isFinite(record.duration) ? record.duration : (Number.isFinite(record.durationMs) ? record.durationMs : 0);
    const took = document.createElement('span');
    took.className = 'command-duration';
    took.textContent = durMs >= 1000 ? formatDuration(durMs) : (durMs > 0 ? `${Math.round(durMs)}ms` : '');
    const clock = record.at ? new Date(record.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    if (next && took.textContent) detail.push(took.textContent);
    if (next) metaRight.textContent = clock;
    else metaRight.append(exit, took);

    const stateLabel = document.createElement('span');
    stateLabel.className = 'result-verdict';
    stateLabel.textContent = isFailed ? '실패' : isOk ? (next ? '' : '성공') : next ? '결과 모름' : '결과';
    body.append(glyphHost, stateLabel, metaRight, line);
    label.append(checkbox, body);
    head.append(label);
    if (next) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'nx-btn result-open';
      open.textContent = isFailed ? '실패 보기' : '자세히';
      open.setAttribute('aria-expanded', String(!!record.open));
      head.append(open);
    }
    row.append(head);

    // ── 본문: 출력 3–6줄(#111111 고정폭 11px, 실패면 끝부분) + 전체 펼치기 ──
    const rawOutput = String(record.output ?? '').replace(/\s+$/, '');
    const hasOutput = Boolean(rawOutput.trim());
    if (hasOutput) {
      const snippet = extractCardPreviewLines(rawOutput, { failed: isFailed, maxLines: 6 });
      const outBox = document.createElement('pre');
      outBox.className = 'result-card-output';
      outBox.textContent = snippet;
      row.append(outBox);

      if (isFailed && record.sourceCwd) {
        const cwd = record.sourceCwd;
        for (const [label, location] of outputLocations(rawOutput)) {
          if (!candidates(cwd, location.path).length) continue;
          const link = document.createElement('button');
          link.type = 'button';
          link.className = 'result-location';
          link.textContent = label;
          link.onclick = async () => {
            try {
              const snapshot = await projectFiles(cwd);
              const paths = candidates(cwd, location.path, snapshot);
              const open = async path => {
                if (link.isConnected) await window.openSourceTab(cwd, path, location.line, workAreaFor(), undefined, { strict:true });
              };
              if (!link.isConnected) return;
              if (!paths.length) throw new Error('작업 폴더 밖의 위치입니다.');
              if (paths.length === 1) return await open(paths[0]);
              const rect = link.getBoundingClientRect();
              showContextMenu(paths.map(path => [path, () => open(path).catch(report)]),rect.left,rect.top,'파일 선택');
            } catch (error) { report(error); }
          };
          row.append(link);
        }
      }
      const totalLines = rawOutput.split('\n').length;
      if (totalLines > 6 || (isFailed && record.sourceCwd)) {
        const preview = document.createElement('details');
        preview.className = 'command-preview';
        const summary = document.createElement('summary');
        summary.textContent = `전체 출력 (${totalLines}줄)`;
        preview.append(summary);
        let populated = false;
        preview.addEventListener('toggle', () => {
          if (!preview.open || populated) return;
          populated = true;
          const shown = rawOutput.split('\n');
          const full = document.createElement('pre');
          full.textContent = shown.slice(0, 200).join('\n') + (shown.length > 200 ? '\n… ' + (shown.length - 200) + '줄 더 있음 (복사하면 모두 포함)' : '');
          preview.append(full);
        });
        row.append(preview);
      }
    }

    // ── 바닥: 복사 · 고정 · (실패면) <에이전트>에 보내기 …… 시각 ──
    const quick = document.createElement('div');
    quick.className = 'result-quick-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'result-quick-btn';
    copyBtn.dataset.quickCopy = 'output';
    copyBtn.textContent = '복사';
    copyBtn.disabled = !hasOutput && !record.command && !record.label;
    copyBtn.title = hasOutput ? 'ANSI 제어 문자를 제거한 출력 복사' : '명령 복사';
    copyBtn.onclick = async () => {
      try {
        await window.workbench.copy(resultCopyText(record, hasOutput ? 'output' : 'command'));
        const fb = document.getElementById('results-feedback');
        if (fb) fb.textContent = '출력을 복사했습니다.';
        copyBtn.dataset.copied = 'true';
        copyBtn.textContent = '복사됨 ✓';
        setTimeout(() => { delete copyBtn.dataset.copied; copyBtn.textContent = '복사'; }, 1100);
        window.toast?.('출력을 복사했습니다.', { kind: 'info', timeout: 1800 });
      } catch (error) { window.report?.(error); }
    };

    const copyMenuBtn = document.createElement('button');
    copyMenuBtn.type = 'button';
    copyMenuBtn.className = 'result-quick-btn result-copy';
    copyMenuBtn.textContent = '▾';
    copyMenuBtn.title = '복사 옵션 (명령·출력·전체)';
    copyMenuBtn.setAttribute('aria-label', '복사 옵션');
    copyMenuBtn.onclick = () => {
      if (typeof resultCopyItems !== 'function' || typeof window.showContextMenu !== 'function') return;
      const rect = copyMenuBtn.getBoundingClientRect();
      window.showContextMenu(resultCopyItems(record), rect.right - 200, rect.bottom + 2, '결과 복사');
    };

    const pinned = resultPins.some(pin => pin.id === record.id) || record.pinned === true;
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'result-quick-btn';
    pinBtn.textContent = pinned ? '보관됨' : '보관';
    pinBtn.title = '결과 보관: 기록을 정리해도 남습니다';
    pinBtn.setAttribute('aria-pressed', String(pinned));
    pinBtn.onclick = () => toggleResultPin(pane, record);

    quick.append(copyBtn, copyMenuBtn, pinBtn);
    const owner = typeof panes !== 'undefined' && [...panes.values()].find(p => p.records?.includes(record));
    if (owner && canRerun(owner)) {
      const prepare = document.createElement('button');
      prepare.type = 'button';
      if (next) prepare.className = 'result-quick-btn';
      prepare.textContent = '다시 실행…';
      prepare.onclick = () => prepareCommand(owner,record).catch(report);
      quick.append(prepare);
    }

    // 실패 카드에만 '<에이전트>에 보내기' 버튼(붙여넣기만, Enter 절대 금지!)
    if (isFailed) {
      const cwd = record.sourceCwd || record.cwd || pane?.cwd || '';
      const targets = findAgentTargetsForCwd(cwd);
      const primary = targets[0] ?? null;
      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'result-quick-btn error-copy';
      sendBtn.dataset.sendToAgent = 'true';
      sendBtn.textContent = primary ? `${primary.label}에 보내기` : '에이전트에 보내기';
      sendBtn.title = '명령·종료 코드·cwd·출력 끝 40줄을 에이전트 터미널에 붙여넣기만 합니다(Enter 미전송)';
      sendBtn.onclick = async () => {
        const currentTargets = findAgentTargetsForCwd(cwd);
        const text = buildResultSendText(record, 40);
        const pasteTo = async target => {
          if (!window.ptyBridge?.pasteToActiveTerminal) return;
          await window.ptyBridge.pasteToActiveTerminal(text, {
            pane: target.pane,
            submit: false,
            focus: true,
            label: `${record.label || '실패 명령'} → ${target.label}`
          });
        };
        if (!currentTargets.length) {
          // 같은 cwd의 에이전트가 없으면 활성 터미널에 붙여넣기만 시도
          if (window.ptyBridge?.pasteToActiveTerminal) {
            await window.ptyBridge.pasteToActiveTerminal(text, { submit: false, label: record.label || '실패 명령' });
          } else {
            window.toast?.('같은 폴더에서 실행 중인 에이전트 패인이 없습니다.', { kind: 'info', timeout: 2200 });
          }
          return;
        }
        if (currentTargets.length === 1) {
          await pasteTo(currentTargets[0]);
          return;
        }
        // 둘 이상이면 고르게 한다.
        const rect = sendBtn.getBoundingClientRect();
        window.showContextMenu?.(
          currentTargets.map(t => [`${t.label} · ${t.name}`, () => pasteTo(t)]),
          rect.left,
          Math.max(12, rect.top - currentTargets.length * 30 - 16),
          '보낼 에이전트 고르기'
        );
      };
      quick.append(sendBtn);
    }

    const when = document.createElement('span');
    when.className = 'command-time result-card-time';
    when.textContent = next ? detail.join(' · ') : clock;

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'result-quick-btn result-delete';
    del.textContent = '×';
    del.title = del.ariaLabel = '이 결과 지우기';
    del.onclick = () => deleteRecord();

    quick.append(when, del);
    row.append(quick);
    return row;
  }

  window.hermitResultCard = { create, findAgentTargetsForCwd };
}
