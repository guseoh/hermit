// M2: 터미널/채팅 공용 스마트 컴포저 바 (#composer-dock) + 프롬프트 대기열 + @멘션 + /프리셋 + Ctrl+V 이미지 첨부.
import { defaultSlashPresets, detectTrigger, composePayload, createPromptQueue, queueOwnerForPane } from '../core/composer-queue.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const mainEl = document.querySelector('main');
  const sysGroup = document.querySelector('#agent-usage .system-segments');
  if (mainEl) {
    const openKey = 'hermit-composer-open-v1';
    const queue = createPromptQueue();
    const attachments = []; // { name, path, kind }
    const fileCache = new Map(); // cwd -> { at, files }
    let suggestItems = [];
    let suggestIndex = 0;
    let activeTrigger = null;

    // 하단 상태바 토글 칩
    let toggleBtn = null;
    if (sysGroup) {
      toggleBtn = document.createElement('button');
      toggleBtn.id = 'composer-toggle-button';
      toggleBtn.type = 'button';
      toggleBtn.className = 'zoom-control-chip composer-toggle-chip';
      toggleBtn.textContent = '컴포저';
      toggleBtn.title = '스마트 컴포저 열기·닫기 (Ctrl+Shift+Space)';
      toggleBtn.setAttribute('aria-pressed', 'false');
      toggleBtn.onclick = () => toggle();
      sysGroup.prepend(toggleBtn);
    }

    const dock = document.createElement('section');
    dock.id = 'composer-dock';
    dock.className = 'composer-dock';
    dock.setAttribute('aria-label', '에이전트 스마트 컴포저');
    dock.hidden = true;

    const suggestPop = document.createElement('div');
    suggestPop.className = 'composer-suggest';
    suggestPop.hidden = true;
    suggestPop.setAttribute('role', 'listbox');

    const queueBar = document.createElement('div');
    queueBar.className = 'composer-queue-bar';
    queueBar.hidden = true;

    const attachBar = document.createElement('div');
    attachBar.className = 'composer-attach-bar';
    attachBar.hidden = true;

    const inputRow = document.createElement('div');
    inputRow.className = 'composer-input-row';

    const textarea = document.createElement('textarea');
    textarea.id = 'composer-input';
    textarea.className = 'composer-textarea';
    textarea.rows = 2;
    textarea.placeholder = '프롬프트 입력 (Enter 전송 · Shift+Enter 줄바꿈 · @파일/diff/error · /프리셋 · Ctrl+V 스크린샷)';
    textarea.setAttribute('aria-label', '에이전트 프롬프트 입력');

    const controls = document.createElement('div');
    controls.className = 'composer-controls';

    const targetBadge = document.createElement('span');
    targetBadge.className = 'composer-target';
    targetBadge.textContent = '대상 없음';

    const queueBtn = document.createElement('button');
    queueBtn.type = 'button';
    queueBtn.className = 'composer-btn';
    queueBtn.textContent = '대기열 +';
    queueBtn.title = '현재 작업이 끝난 뒤 자동 실행되도록 대기열에 추가';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'composer-btn primary';
    sendBtn.textContent = '전송 ↵';
    sendBtn.title = '활성 터미널에 안전하게 전송 (bracketed paste + Enter)';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'composer-btn close';
    closeBtn.textContent = '×';
    closeBtn.title = '컴포저 닫기 (Ctrl+Shift+Space)';
    closeBtn.setAttribute('aria-label', '컴포저 닫기');
    closeBtn.onclick = () => setOpen(false);

    controls.append(targetBadge, queueBtn, sendBtn, closeBtn);
    inputRow.append(textarea, controls);
    dock.append(suggestPop, queueBar, attachBar, inputRow);
    mainEl.append(dock);

    const activePane = () => (typeof currentPane === 'function' ? currentPane() : null);

    function paneStateOf(pane) {
      if (!pane) return 'idle';
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      return item?.state ?? 'idle';
    }

    function syncTarget() {
      const pane = activePane();
      if (!pane) {
        targetBadge.textContent = '열린 터미널 없음';
        sendBtn.disabled = true;
        queueBtn.disabled = true;
      } else {
        const item = typeof paneItem === 'function' ? paneItem(pane) : null;
        const model = window.hermitTerminalModel;
        const ag = item && model ? model.agentLabel(item.agent) : (pane.launcher || '셸');
        const name = pane.tab?.task?.name ?? pane.tab?.name ?? ag;
        const st = item?.state ?? 'idle';
        const busy = st === 'working' || st === 'running';
        targetBadge.textContent = `→ ${ag} · ${name}`;
        targetBadge.dataset.state = st;
        sendBtn.textContent = busy ? '대기열 추가 ↵' : '전송 ↵';
        sendBtn.disabled = !pane.running;
        queueBtn.disabled = !pane.running;
      }
      renderQueueBar();
    }

    function renderAttachBar() {
      if (!attachments.length) {
        attachBar.hidden = true;
        attachBar.replaceChildren();
        return;
      }
      attachBar.hidden = false;
      attachBar.replaceChildren(...attachments.map((att, idx) => {
        const chip = document.createElement('span');
        chip.className = 'composer-chip';
        chip.textContent = (att.kind === 'image' ? '🖼 ' : '📎 ') + att.name;
        chip.title = att.path;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'composer-chip-rm';
        rm.textContent = '×';
        rm.onclick = () => { attachments.splice(idx, 1); renderAttachBar(); };
        chip.append(rm);
        return chip;
      }));
    }

    function renderQueueBar() {
      const pane = activePane();
      const useTurns = pane && queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns;
      const taskId = useTurns ? pane.tab.task.id : null;
      const items = !pane ? [] : useTurns
        ? window.hermitAgentTurns.getQueue(taskId).map((text, index) => ({ id: String(index), index, text, attachments: [] }))
        : queue.list(pane.id);
      if (!items.length) {
        queueBar.hidden = true;
        queueBar.replaceChildren();
        queueBar.title = '';
        if (toggleBtn) toggleBtn.textContent = '컴포저';
        return;
      }
      if (toggleBtn) toggleBtn.textContent = `컴포저 (${items.length})`;
      queueBar.hidden = false;
      queueBar.title = useTurns ? '작업 세션 대기열(자동 저장)' : '앱을 다시 켜면 사라집니다';
      const paused = useTurns ? window.hermitAgentTurns.isPaused(taskId) : queue.isPaused(pane.id);
      const head = document.createElement('span');
      head.className = 'composer-queue-head';
      head.textContent = paused ? `대기열 ${items.length} (일시정지)` : `대기열 ${items.length}`;

      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'composer-mini-btn';
      pauseBtn.textContent = paused ? '재개' : '일시정지';
      pauseBtn.onclick = () => {
        if (useTurns) {
          window.hermitAgentTurns.setPaused(taskId, !paused);
          renderQueueBar();
          if (paused) {
            const st = paneStateOf(pane);
            if (st === 'done' || st === 'idle') window.hermitAgentTurns.dispatchNext(pane.tab.task, pane, 50);
          }
        } else {
          queue.setPaused(pane.id, !paused);
          renderQueueBar();
          if (paused) onStateChange(pane);
        }
      };

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'composer-mini-btn';
      clearBtn.textContent = '비우기';
      clearBtn.onclick = () => {
        if (useTurns) window.hermitAgentTurns.clearQueue(taskId);
        else queue.clear(pane.id);
        renderQueueBar();
      };

      const chips = document.createElement('div');
      chips.className = 'composer-queue-chips';
      for (const item of items) {
        const chip = document.createElement('span');
        chip.className = 'composer-chip queue';
        chip.textContent = item.text.split(/\r?\n/, 1)[0].slice(0, 34) + (item.attachments.length ? ` (+${item.attachments.length})` : '');
        chip.title = item.text;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'composer-chip-rm';
        rm.textContent = '×';
        rm.onclick = () => {
          if (useTurns) window.hermitAgentTurns.removeAt(taskId, item.index);
          else queue.remove(pane.id, item.id);
          renderQueueBar();
        };
        chip.append(rm);
        chips.append(chip);
      }
      queueBar.replaceChildren(head, chips, pauseBtn, clearBtn);
    }

    async function sendToPane(pane, payload) {
      if (!pane?.running || pane.exited || !payload) return false;
      const multi = payload.includes('\n');
      const wrapped = multi ? ('\x1b[200~' + payload + '\x1b[201~') : payload;
      try {
        await api.input(pane.id, wrapped);
        await new Promise(resolve => setTimeout(resolve, multi ? 70 : 25));
        if (!pane.running || pane.exited) return false;
        await api.input(pane.id, '\r');
        return true;
      } catch (error) {
        report(error);
        return false;
      }
    }

    function submit({ forceQueue = false } = {}) {
      const pane = activePane();
      if (!pane?.running) {
        toast('전송할 실행 중인 터미널이 없습니다.', { kind: 'warn', timeout: 2000 });
        return;
      }
      const raw = textarea.value.trim();
      if (!raw && !attachments.length) return;
      const st = paneStateOf(pane);
      const useTurns = queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns;
      const pendingCount = useTurns ? window.hermitAgentTurns.getQueue(pane.tab.task.id).length : queue.list(pane.id).length;
      const shouldQueue = forceQueue || st === 'working' || st === 'running' || pendingCount > 0;
      if (shouldQueue) {
        if (useTurns) {
          const payload = composePayload(raw, attachments);
          window.hermitAgentTurns.enqueuePrompt(pane.tab.task.id, payload);
        } else {
          queue.enqueue(pane.id, { text: raw, attachments: [...attachments] });
        }
        textarea.value = '';
        attachments.length = 0;
        renderAttachBar();
        renderQueueBar();
        hideSuggest();
        toast('프롬프트를 대기열에 추가했습니다.', { kind: 'info', timeout: 1800 });
        return;
      }
      const payload = composePayload(raw, attachments);
      sendToPane(pane, payload);
      textarea.value = '';
      attachments.length = 0;
      renderAttachBar();
      hideSuggest();
      pane.terminal?.focus?.();
    }

    sendBtn.onclick = () => submit({ forceQueue: false });
    queueBtn.onclick = () => submit({ forceQueue: true });

    // 패인 상태 전이 시 대기열 자동 전송 / 안전 일시정지(작업 세션 패인은 turns-queue가 전담한다)
    async function onStateChange(specificPane) {
      const list = specificPane ? [specificPane] : (typeof panes !== 'undefined' ? [...panes.values()] : []);
      for (const pane of list) {
        if (!pane?.running) continue;
        if (queueOwnerForPane(pane) === 'turns-queue') continue;
        if (!queue.list(pane.id).length) continue;
        const st = paneStateOf(pane);
        const decision = queue.nextReady(pane.id, st);
        if (decision.action === 'paused') {
          toast(`에이전트가 ${decision.reason === 'waiting' ? '입력 대기' : '실패'} 상태라 대기열을 일시정지했습니다.`, { kind: 'warn', timeout: 2600 });
          renderQueueBar();
        } else if (decision.action === 'dispatch' && decision.item) {
          const payload = composePayload(decision.item.text, decision.item.attachments);
          const sent = await sendToPane(pane, payload);
          if (sent) {
            queue.ack(pane.id, decision.item.id);
            toast('대기열의 다음 프롬프트를 자동 전송했습니다.', { kind: 'info', timeout: 2000 });
          } else {
            queue.fail(pane.id, decision.item.id, { pause: true });
            toast('대기열 전송에 실패해 항목을 남기고 일시정지했습니다.', { kind: 'warn', timeout: 3000 });
          }
          renderQueueBar();
        }
      }
      syncTarget();
    }

    // ── @멘션 & /슬래시 자동완성 ───────────────────────────────────────
    function hideSuggest() {
      suggestPop.hidden = true;
      suggestItems = [];
      activeTrigger = null;
    }

    async function loadProjectFiles(cwd) {
      if (!cwd || !api.gitListFiles) return [];
      const cached = fileCache.get(cwd);
      if (cached && Date.now() - cached.at < 15000) return cached.files;
      try {
        const res = await api.gitListFiles(cwd);
        const files = Array.isArray(res) ? res : (Array.isArray(res?.files) ? res.files : []);
        fileCache.set(cwd, { at: Date.now(), files });
        return files;
      } catch { return []; }
    }

    async function resolveDynamicMention(kind, meta) {
      const pane = activePane();
      if (kind === 'diff') {
        const cwd = pane?.promptDirectory || pane?.cwd;
        if (!cwd || !api.gitDiff) return '';
        try {
          const res = await api.gitDiff(cwd);
          const diffText = String(typeof res === 'string' ? res : (res?.diff ?? res?.text ?? '')).trim();
          if (!diffText) { toast('현재 Git 변경사항이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
          return '\n```diff\n' + diffText.slice(0, 4000) + (diffText.length > 4000 ? '\n... (truncated)' : '') + '\n```\n';
        } catch { return ''; }
      }
      if (kind === 'error') {
        const failed = (pane?.records ?? []).slice().reverse().find(r => r.ok === false && r.output);
        if (!failed) { toast('최근 실패한 명령 기록이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
        const summary = window.hermitResultUtils?.extractErrorSummary?.(failed.output) || failed.output.slice(-2000);
        return `\n\`\`\`text\n# ${failed.label}\n${summary.slice(0, 2500)}\n\`\`\`\n`;
      }
      if (kind === 'pane' && meta?.pane) {
        const buf = meta.pane.terminal?.buffer?.active;
        if (!buf) return '';
        const end = buf.baseY + buf.cursorY;
        const start = Math.max(0, end - 29);
        const lines = [];
        for (let i = start; i <= end; i++) {
          const l = buf.getLine(i);
          if (l) lines.push(l.translateToString(true));
        }
        return `\n\`\`\`text\n# pane: ${meta.label}\n${lines.join('\n').trim()}\n\`\`\`\n`;
      }
      return '';
    }

    async function applySuggestion(item) {
      if (!activeTrigger) return;
      const before = textarea.value.slice(0, activeTrigger.start);
      const after = textarea.value.slice(activeTrigger.end);
      let insert = item.insert ?? '';
      if (item.dynamic) {
        insert = await resolveDynamicMention(item.dynamic, item);
      }
      if (activeTrigger.kind === 'slash') {
        textarea.value = insert + (after ? ' ' + after : '');
        textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
      } else {
        textarea.value = before + insert + (insert && !insert.endsWith('\n') ? ' ' : '') + after;
        const nextPos = (before + insert).length + (insert && !insert.endsWith('\n') ? 1 : 0);
        textarea.selectionStart = textarea.selectionEnd = nextPos;
      }
      hideSuggest();
      textarea.focus();
    }

    function renderSuggest() {
      if (!suggestItems.length) { suggestPop.hidden = true; return; }
      suggestPop.hidden = false;
      suggestPop.replaceChildren(...suggestItems.map((item, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'composer-suggest-item';
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(idx === suggestIndex));
        const k = document.createElement('strong');
        k.textContent = item.title;
        const d = document.createElement('span');
        d.textContent = item.desc || '';
        row.append(k, d);
        row.onmousedown = e => { e.preventDefault(); applySuggestion(item); };
        return row;
      }));
    }

    async function updateSuggest() {
      const trig = detectTrigger(textarea.value, textarea.selectionStart);
      if (!trig) { hideSuggest(); return; }
      activeTrigger = trig;
      const q = trig.query.toLowerCase();
      if (trig.kind === 'slash') {
        suggestItems = defaultSlashPresets
          .filter(p => !q || p.command.toLowerCase().includes(q) || p.label.toLowerCase().includes(q))
          .map(p => ({ title: p.command, desc: p.label + ' — ' + p.desc, insert: p.prompt }));
      } else {
        const specials = [
          { title: '@diff', desc: '현재 Git 변경사항 첨부', dynamic: 'diff' },
          { title: '@error', desc: '최근 실패한 명령 에러 요약 첨부', dynamic: 'error' }
        ];
        const cur = activePane();
        const otherPanes = typeof panes !== 'undefined'
          ? [...panes.values()].filter(p => p !== cur && p.running).slice(0, 4).map(p => {
            const label = p.tab?.task?.name ?? p.tab?.name ?? '터미널';
            return { title: '@pane:' + label, desc: '다른 패인의 최근 30줄 출력 첨부', dynamic: 'pane', pane: p, label };
          })
          : [];
        const cwd = cur?.promptDirectory || cur?.cwd;
        const files = (await loadProjectFiles(cwd))
          .filter(f => !q || f.toLowerCase().includes(q))
          .slice(0, 8)
          .map(f => ({ title: '@' + f, desc: '프로젝트 파일 경로', insert: '@' + f }));
        suggestItems = [...specials, ...otherPanes].filter(s => !q || s.title.toLowerCase().includes(q)).concat(files).slice(0, 10);
      }
      suggestIndex = 0;
      renderSuggest();
    }

    textarea.addEventListener('input', () => { updateSuggest(); });
    textarea.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!suggestPop.hidden && suggestItems.length) {
        if (event.key === 'ArrowDown') { event.preventDefault(); suggestIndex = (suggestIndex + 1) % suggestItems.length; renderSuggest(); return; }
        if (event.key === 'ArrowUp') { event.preventDefault(); suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length; renderSuggest(); return; }
        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); applySuggestion(suggestItems[suggestIndex]); return; }
        if (event.key === 'Escape') { event.preventDefault(); hideSuggest(); return; }
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        submit({ forceQueue: false });
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        activePane()?.terminal?.focus?.();
      }
    });

    // Ctrl+V 스크린샷/이미지 붙여넣기 → main/attachments.cjs 저장 후 경로 칩 추가
    textarea.addEventListener('paste', async event => {
      const items = [...(event.clipboardData?.items ?? [])];
      const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
      if (!imgItem || !api.saveAttachment) return;
      event.preventDefault();
      try {
        const blob = imgItem.getAsFile();
        if (!blob) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const saved = await api.saveAttachment(bytes, blob.type || 'image/png');
        const filePath = typeof saved === 'string' ? saved : saved?.path;
        if (filePath) {
          const name = filePath.split(/[\\/]/).at(-1) || 'image.png';
          attachments.push({ name, path: filePath, kind: 'image' });
          renderAttachBar();
          toast('스크린샷을 첨부했습니다: ' + name, { kind: 'info', timeout: 2000 });
        }
      } catch (error) { report(error); }
    });

    function setOpen(open) {
      dock.hidden = !open;
      if (toggleBtn) toggleBtn.setAttribute('aria-pressed', String(open));
      try { localStorage.setItem(openKey, open ? '1' : '0'); } catch {}
      if (open) {
        syncTarget();
        requestAnimationFrame(() => textarea.focus());
      } else {
        hideSuggest();
      }
      if (typeof scheduleFit === 'function') scheduleFit();
    }

    function toggle() {
      setOpen(dock.hidden);
    }

    document.addEventListener('focusin', () => requestAnimationFrame(syncTarget));
    document.addEventListener('hermit-agent-hook', event => onStateChange(event.detail?.pane));
    document.addEventListener('hermit-turns-queue-changed', () => renderQueueBar());

    window.hermitComposerDock = {
      toggle,
      setOpen,
      isOpen: () => !dock.hidden,
      onStateChange,
      sync: syncTarget,
      queue
    };

    if (localStorage.getItem(openKey) === '1') setOpen(true);
    else syncTarget();
  }
}
