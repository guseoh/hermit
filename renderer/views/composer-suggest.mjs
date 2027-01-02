// 컴포저 @멘션·/슬래시 자동완성 컨트롤러.
import { defaultSlashPresets, detectTrigger } from '../core/composer-queue.mjs';

const fileCache = new Map(); // cwd -> { at, files }

async function loadProjectFiles(cwd) {
  if (!cwd || !window.workbench?.gitListFiles) return [];
  const cached = fileCache.get(cwd);
  if (cached && Date.now() - cached.at < 15000) return cached.files;
  try {
    const res = await window.workbench.gitListFiles(cwd);
    const files = Array.isArray(res) ? res : (Array.isArray(res?.files) ? res.files : []);
    fileCache.set(cwd, { at: Date.now(), files });
    return files;
  } catch { return []; }
}

export function createComposerSuggest({ textarea, suggestPop, getContext } = {}) {
  let suggestItems = [];
  let suggestIndex = 0;
  let activeTrigger = null;

  function hide() {
    if (!suggestPop.hidden) suggestPop.hidden = true;
    suggestItems = [];
    activeTrigger = null;
  }

  async function resolveDynamicMention(kind, meta) {
    const ctx = getContext?.() ?? {};
    const pane = ctx.pane;
    if (kind === 'diff') {
      const cwd = ctx.cwd || pane?.promptDirectory || pane?.cwd;
      if (!cwd || !window.workbench?.gitDiff) return '';
      try {
        const res = await window.workbench.gitDiff(cwd);
        const diffText = String(typeof res === 'string' ? res : (res?.diff ?? res?.text ?? '')).trim();
        if (!diffText) { window.toast?.('현재 Git 변경사항이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
        return '\n```diff\n' + diffText.slice(0, 4000) + (diffText.length > 4000 ? '\n... (truncated)' : '') + '\n```\n';
      } catch { return ''; }
    }
    if (kind === 'error') {
      const failed = (pane?.records ?? []).slice().reverse().find(r => r.ok === false && r.output);
      if (!failed) { window.toast?.('최근 실패한 명령 기록이 없습니다.', { kind: 'info', timeout: 1800 }); return ''; }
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
    if (item.dynamic) insert = await resolveDynamicMention(item.dynamic, item);
    if (activeTrigger.kind === 'slash') {
      textarea.value = insert + (after ? ' ' + after : '');
      textarea.selectionStart = textarea.selectionEnd = textarea.value.length;
    } else {
      textarea.value = before + insert + (insert && !insert.endsWith('\n') ? ' ' : '') + after;
      const nextPos = (before + insert).length + (insert && !insert.endsWith('\n') ? 1 : 0);
      textarea.selectionStart = textarea.selectionEnd = nextPos;
    }
    hide();
    textarea.focus();
  }

  function render() {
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

  async function update() {
    const trig = detectTrigger(textarea.value, textarea.selectionStart);
    if (!trig) { hide(); return; }
    activeTrigger = trig;
    const q = trig.query.toLowerCase();
    if (trig.kind === 'slash') {
      suggestItems = defaultSlashPresets
        .filter(p => !q || p.command.toLowerCase().includes(q) || p.label.toLowerCase().includes(q))
        .map(p => ({ title: p.command, desc: p.label + ' — ' + p.desc, insert: p.prompt }));
    } else {
      const ctx = getContext?.() ?? {};
      const specials = [
        { title: '@diff', desc: '현재 Git 변경사항 첨부', dynamic: 'diff' },
        { title: '@error', desc: '최근 실패한 명령 에러 요약 첨부', dynamic: 'error' }
      ];
      const cur = ctx.pane;
      const otherPanes = typeof panes !== 'undefined'
        ? [...panes.values()].filter(p => p !== cur && p.running).slice(0, 4).map(p => {
          const label = p.tab?.task?.name ?? p.tab?.name ?? '터미널';
          return { title: '@pane:' + label, desc: '다른 패인의 최근 30줄 출력 첨부', dynamic: 'pane', pane: p, label };
        })
        : [];
      const cwd = ctx.cwd || cur?.promptDirectory || cur?.cwd;
      const files = (await loadProjectFiles(cwd))
        .filter(f => !q || f.toLowerCase().includes(q))
        .slice(0, 8)
        .map(f => ({ title: '@' + f, desc: '프로젝트 파일 경로', insert: '@' + f }));
      suggestItems = [...specials, ...otherPanes].filter(s => !q || s.title.toLowerCase().includes(q)).concat(files).slice(0, 10);
    }
    suggestIndex = 0;
    render();
  }

  function handleKeydown(event) {
    if (suggestPop.hidden || !suggestItems.length) return false;
    if (event.key === 'ArrowDown') { event.preventDefault(); suggestIndex = (suggestIndex + 1) % suggestItems.length; render(); return true; }
    if (event.key === 'ArrowUp') { event.preventDefault(); suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length; render(); return true; }
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); applySuggestion(suggestItems[suggestIndex]); return true; }
    if (event.key === 'Escape') { event.preventDefault(); hide(); return true; }
    return false;
  }

  return { hide, update, resolveDynamicMention, handleKeydown };
}
