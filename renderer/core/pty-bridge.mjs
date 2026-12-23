// 패널 간 연동: diff 줄·파일 줄·리뷰 노트·명령 결과·PR 피드백 같은 글을 "활성 터미널"에 붙여 넣는다.
// xterm의 paste()를 써서 터미널 앱이 bracketed paste를 켰으면 \x1b[200~…\x1b[201~로 감싸 보낸다.
// 그래서 에이전트 TUI(Claude Code·Codex·agy)는 여러 줄을 한 번에 입력창으로 받고, Enter는 보내지 않는다.
// 붙여 넣을 터미널이 없으면 클립보드에 복사하고 알린다.
import { quotePath, dropPath } from './text-utils.mjs';
import { STATE_NAMES, waitName } from './state-names.mjs';


// 붙여 넣을 대상: 포커스된 패널의 터미널 탭 > 마지막으로 쓴 터미널 > 열린 터미널 중 하나. 끝난 터미널은 건너뛴다.
export function pickTarget({ focused, recent, all }) {
  const usable = pane => pane && pane.running && !pane.exited;
  if (usable(focused)) return focused;
  if (usable(recent)) return recent;
  return [...(all ?? [])].reverse().find(usable) ?? null;
}

// 붙여 넣는 글 끝의 줄바꿈은 없앤다(줄바꿈이 Enter로 바뀌어 바로 보내지는 것을 막는다).
export function pasteText(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
}

// 자동 제출(FN-01): 붙여 넣은 뒤 고정 지연으로 Enter를 보내지 않는다. 붙여 넣은 다음 터미널 출력(입력창 다시 그리기·에코)이
// 오고, 화면에 붙여 넣은 글이 다 들어간 표시(shown)가 새로 보이고, quietMs 동안 멈추면 들어갔다고 보고 Enter를 보낸다.
// 대상이 바뀌었거나 한글 조합 중이거나 timeoutMs 안에 확인되지 않으면 보내지 않고 사용자에게 맡긴다(불확실한 전송은 다시 보내지 않는다).
// 출력만으로는 모자라다: Codex(Windows)는 붙여 넣은 글을 한 글자씩 받으며 첫 글자만 바로 그리고 다 받은 뒤에야
// [Pasted Content N chars]로 묶는다(4,000자에 약 3.5초). 그 사이 Enter는 제출되지 않고 사라진다(2026-12-05 실제 확인).
// state: { pastedAt, now, outputAfterPaste(붙여 넣은 뒤 출력이 왔는가), shown, lastOutputAt, composing, sameTarget, timeoutMs, quietMs }
export function submitDecision({ pastedAt, now, outputAfterPaste, shown = true, lastOutputAt = 0, composing = false, sameTarget = true, timeoutMs = 4000, quietMs = 250 }) {
  if (!sameTarget) return 'manual';
  const late = now - pastedAt > timeoutMs;
  if (composing) return late ? 'manual' : 'wait';
  if (outputAfterPaste && shown && now - lastOutputAt >= quietMs) return 'submit';
  return late ? 'manual' : 'wait';
}

// 긴 글일수록 TUI가 받아 그리는 데 오래 걸린다(Codex는 1,000자에 약 0.9초). 3초 + 1,000자마다 1초, 최대 30초.
export function submitTimeout(length) {
  return Math.min(30000, 3000 + Math.ceil(Math.max(0, length) / 1000) * 1000);
}

// 다 들어갔는지 보는 표지: 글 끝 8자(공백·상자 테두리를 뺀 것)와 TUI의 붙여 넣기 자리표시([Pasted text …]·[Pasted Content …]).
// 화면 글에서 이 표지가 몇 번 보이는지 센다. 붙여 넣기 전보다 많아지면 다 들어간 것으로 본다(같은 글이 이미 화면에 있어도 헷갈리지 않게).
// 여러 줄 글을 Claude·Codex에 붙여 넣을 때는 bracketed paste 모드가 켜져 있어야 한다. 켜지기 전(막 시작해 TUI가
// 아직 모드를 켜지 않은 때)에 붙여 넣으면 줄바꿈이 Enter로 들어가 앞부분만 보내진다(2026-12-05 Codex 0.174 실제 확인).
export function needsBracketedPaste(launcher, text) {
  return (launcher === 'claude' || launcher === 'codex') && /[\r\n]/.test(String(text ?? ''));
}

const frame = /[\s│┃|]+/g;
export function pasteMarker(text) {
  return String(text ?? '').replace(frame, '').slice(-8);
}
export function countPasteMarks(screenText, marker) {
  const flat = String(screenText ?? '').replace(frame, '');
  let count = (flat.match(/\[Pasted/gi) ?? []).length;
  if (marker) for (let at = flat.indexOf(marker); at >= 0; at = flat.indexOf(marker, at + marker.length)) count += 1;
  return count;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // 터미널 객체 대신 ID를 기억한다(닫은 터미널을 붙잡지 않게).
  let recentId = null;
  let lastSentId = null;
  document.addEventListener('focusin', event => {
    const id = event.target?.closest?.('.terminal-pane')?.dataset.paneId;
    const pane = id && typeof panes !== 'undefined' ? panes.get(id) : null;
    if (pane) recentId = pane.id;
    refreshTargetLabels();
  });
  // 단추에 마우스를 올리면 대상 이름을 다시 맞춘다(그 사이 터미널을 닫았을 수 있다).
  document.addEventListener('pointerover', event => { if (event.target?.closest?.('[data-paste-target]')) refreshTargetLabels(); });

  // 보낼 대상 표시(UI-R07): 붙여넣기 단추에 지금 붙여 넣을 터미널 이름을 보인다. 누르기 전에 어디로 가는지 안다.
  function targetName(pane) {
    if (!pane) return '';
    const kind = typeof launcherName === 'function' ? launcherName(pane.launcher, true) : '';
    const name = pane.tab?.task?.name ?? pane.tab?.name ?? '터미널';
    return kind && !name.includes(kind) ? name + ' · ' + kind : name;
  }
  function refreshTargetLabels() {
    if (typeof panes === 'undefined') return;
    const pane = activePane();
    const name = targetName(pane);
    for (const node of document.querySelectorAll('[data-paste-target]')) {
      const slot = node.querySelector('.paste-target');
      if (slot) slot.textContent = name ? ' → ' + name : '';
      node.dataset.targetPane = pane?.id ?? '';
      node.dataset.baseTitle ??= node.title;
      node.title = node.dataset.baseTitle + '\n' + (name ? '붙여 넣을 곳: ' + name : '열린 터미널이 없어 클립보드에 복사합니다');
    }
  }

  function listTargets() {
    if (typeof panes === 'undefined') return [];
    return [...panes.values()].filter(pane => pane && pane.running && !pane.exited);
  }

  function activePane() {
    const focused = typeof focusedPanel !== 'undefined' ? focusedPanel?.terminalTab?.activePane : null;
    if (!focused && ['document','chat'].includes(window.hermitSelection?.get()?.view?.kind)) return null;
    const lastSent = lastSentId ? panes.get(lastSentId) : null;
    const preferred = lastSent && lastSent.running && !lastSent.exited ? lastSent : null;
    const recent = recentId ? panes.get(recentId) : null;
    return pickTarget({ focused, recent: recent ?? preferred, all: panes.values() });
  }

  // 대상 확인(F04): 지금 열려 있는 그 터미널 객체이고 실행 중인지. 닫히고 같은 ID로 다시 열린 터미널에 보내지 않는다.
  const live = target => !!target && typeof panes !== 'undefined' && panes.get(target.id) === target && target.running && !target.exited;
  const composing = target => target.composing === true;

  // 지금 보이는 화면(뷰포트)의 글. 입력창은 늘 뷰포트 안에 있다.
  function viewportText(target) {
    const buffer = target.terminal?.buffer?.active;
    if (!buffer) return '';
    const rows = target.terminal.rows ?? 0;
    const lines = [];
    for (let row = buffer.viewportY; row < buffer.viewportY + rows; row += 1) lines.push(buffer.getLine(row)?.translateToString(true) ?? '');
    return lines.join('\n');
  }
  const marksNow = (target, marker) => { try { return countPasteMarks(viewportText(target), marker); } catch { return 0; } };

  // 붙여 넣은 글이 들어간 것을 확인한 뒤에만 Enter를 보낸다(submitDecision). 결과는 'submit' 또는 'manual'.
  // marksBefore: 붙여 넣기 전 화면의 표지 수(pasteToActiveTerminal이 붙여 넣기 직전에 센다).
  function confirmSubmit(target, value, label, marksBefore, guard, deliveryId = null) {
    const execution = target.runId;
    const launcher = target.launcher;
    const revision = target.inputRevision;
    const pastedAt = Date.now();
    const outputBefore = target.outputCount ?? 0;
    const timeoutMs = submitTimeout(value.length);
    const marker = pasteMarker(value);
    return new Promise(resolve => {
      const step = async () => {
        let decision = submitDecision({
          pastedAt, now: Date.now(), timeoutMs,
          outputAfterPaste: (target.outputCount ?? 0) > outputBefore,
          shown: marksNow(target, marker) > marksBefore,
          lastOutputAt: target.lastOutputAt ?? 0,
          composing: composing(target),
          sameTarget: live(target) && target.runId === execution && target.launcher === launcher &&
            target.inputRevision === revision && (!guard || guard())
        });
        if (decision === 'wait') { setTimeout(step, 100); return; }
        if (decision === 'submit') {
          try { await api.input(target.id, '\r'); }
          catch { decision = 'manual'; }
        }
        if (decision === 'submit' && live(target) && target.runId === execution && target.launcher === launcher) {
          // 사람이 친 Enter와 같게 알린다(Codex는 턴 시작 훅이 없어 이 Enter로 실행 기록에 턴 시작을 남긴다).
          document.dispatchEvent(new CustomEvent('workbench-terminal-input', { detail: { id: target.id, data: '\r', automated:true, deliveryId } }));
        }
        else if (decision !== 'submit' && live(target) && target.inputRevision === revision) toast(target.tab.name + ' 터미널에 붙여 넣었지만 들어간 것을 확인하지 못해 보내지 않았습니다 · ' + label + ' (확인한 뒤 Enter)', { kind: 'warn', timeout: 8000 });
        const result = { paneId: target.id, result: decision, at: Date.now() };
        window.ptyBridge.lastSubmit = result;
        resolve(decision);
      };
      setTimeout(step, 100);
    });
  }

  // bracketed paste 모드가 켜질 때까지 잠깐(기본 5초) 기다린다. 켜졌으면 true.
  async function bracketedReady(target, timeoutMs = 5000) {
    const start = Date.now();
    while (live(target)) {
      if (target.terminal?.modes?.bracketedPasteMode) return true;
      if (Date.now() - start >= timeoutMs) return false;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
  }

  // options.label: 알림에 쓸 이름("diff 줄" 등). options.submit: 붙여 넣은 뒤 Enter까지 보낼지(기본 아니오).
  // 붙여 넣었으면 true. submit이면 들어간 것을 확인한 뒤 Enter를 보내고, 확인하지 못하면 보내지 않고 알린다
  // (options.onSubmit(결과)로 'submit'·'manual'을 받는다).
  // deliveryId: 이 붙여넣기가 속한 인계·전달 ID(T04). 자동 Enter 사건에 실려 전달 기록이 제 단계만 넘긴다.
  async function pasteToActiveTerminal(text, { label = '내용', focus = true, submit = false, pane, onSubmit, onPasted, guard, waitForSubmit = false, deliveryId = null } = {}) {
    const value = pasteText(text);
    if (!value) return false;
    const target = pane ?? activePane();
    if (guard && !guard()) return false;
    if (!target) {
      await api.copy(value);
      toast('열린 터미널이 없어 클립보드에 복사했습니다 · ' + label, { kind: 'warn' });
      return false;
    }
    if (!live(target)) {
      await api.copy(value);
      toast('보낼 터미널이 닫혔거나 끝나 클립보드에 복사했습니다 · ' + label, { kind: 'warn' });
      return false;
    }
    if (needsBracketedPaste(target.launcher, value) && !(await bracketedReady(target))) {
      await api.copy(value);
      if (live(target)) toast(target.tab.name + ' 터미널이 여러 줄 붙여넣기를 받을 준비가 되지 않아 클립보드에 복사했습니다 · ' + label + ' (준비되면 붙여 넣으세요)', { kind: 'warn', timeout: 8000 });
      onSubmit?.('manual');
      return false;
    }
    if (guard && !guard()) return false;
    lastSentId = target.id;
    refreshTargetLabels();
    const marksBefore = submit ? marksNow(target, pasteMarker(value)) : 0;
    target.terminal.paste(value);
    // 붙여 넣은 뒤 Enter 확인이 안 돼도(manual) 글은 이미 입력 칸에 있다 → 부른 쪽이 다시 보내지 않게 알린다.
    onPasted?.();
    const submission = submit ? confirmSubmit(target, value, label, marksBefore, guard, deliveryId) : null;
    submission?.then(result => onSubmit?.(result), () => onSubmit?.('manual'));
    if (focus) {
      if (target.tab?.workArea) activateWorkAreaTab(target.tab);
      else selectTab(target.tab, false);
      target.terminal.focus();
    }
    toast(target.tab.name + ' 터미널에 붙여 넣었습니다 · ' + label + (submit ? '' : ' (Enter로 보내기)'), { kind: 'info', timeout: 2500 });
    return waitForSubmit && submission ? (await submission) === 'submit' : true;
  }

  // A5: 보낼 곳 고르기 — 열린 에이전트·셸 터미널 목록에서 대상을 골라 붙여 넣는다.
  function openTargetMenu(trigger, getText, options = {}) {
    const targets = listTargets();
    if (!targets.length) {
      window.toast?.('열린 터미널이 없습니다', { kind: 'warn' });
      return;
    }
    const sorted = [...targets].sort((a, b) => {
      const aAgent = globalThis.hermitAgents.isAgent(a.launcher) ? 0 : 1;
      const bAgent = globalThis.hermitAgents.isAgent(b.launcher) ? 0 : 1;
      return aAgent - bAgent;
    });
    const entries = sorted.map(pane => {
      const kind = typeof launcherName === 'function' ? launcherName(pane.launcher, true) : pane.launcher;
      const state = pane.hookState === 'working' ? ' · ' + STATE_NAMES.working : pane.hookState === 'waiting' ? ' · ' + waitName(pane.detectedWaitKind) : '';
      const mark = pane.id === lastSentId ? '✓ ' : '';
      return [`${mark}${pane.tab.name} (${kind}${state})`, async () => {
        const text = typeof getText === 'function' ? getText() : getText;
        await pasteToActiveTerminal(text, { ...options, pane });
      }];
    });
    const rect = trigger.getBoundingClientRect();
    window.showContextMenu?.(entries, rect.left, rect.top - 4, '보낼 터미널 선택');
  }

  // 터미널에 파일·폴더를 끌어 놓으면 인용한 경로를, 클립보드 이미지를 붙여 넣으면 PNG로 저장한 경로를 넣는다.
  // (Claude Code·Codex는 이미지 경로를 받아 그림으로 읽는다.) 글은 그대로 xterm의 붙여넣기에 맡긴다.
  const imageTypes = /^image\/(png|jpeg|gif|webp)$/;
  async function pasteImages(pane, files) {
    const paths = [];
    for (const file of files) {
      try {
        const saved = await api.saveAttachment(new Uint8Array(await file.arrayBuffer()), file.type);
        paths.push(quotePath(saved.path));
      } catch (error) { report(error); }
    }
    if (paths.length) await pasteToActiveTerminal(paths.join(' ') + ' ', { pane, label: '이미지 ' + paths.length + '개' });
  }

  function attach(pane) {
    if (pane.bridgeAttached) return;
    pane.bridgeAttached = true;
    const section = pane.section;
    // 한글 조합 중에는 자동 제출하지 않는다(조합 중 Enter는 글자를 확정하거나 잘못 보낸다).
    const textarea = pane.terminal?.textarea;
    textarea?.addEventListener('compositionstart', () => { pane.composing = true; });
    textarea?.addEventListener('compositionend', () => { pane.composing = false; });
    textarea?.addEventListener('blur', () => { pane.composing = false; });
    section.addEventListener('dragover', event => {
      if (![...(event.dataTransfer?.types ?? [])].includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      section.dataset.dropFiles = 'true';
    });
    section.addEventListener('dragleave', event => { if (!section.contains(event.relatedTarget)) delete section.dataset.dropFiles; });
    section.addEventListener('drop', event => {
      delete section.dataset.dropFiles;
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      const paths = files.map(file => api.pathForFile(file)).filter(Boolean);
      // C8: 셸 문법에 맞게 따옴표를 친 경로를 입력만 한다. 셸에서 에이전트 CLI가 돌고 있으면 에이전트 규칙을 따른다.
      const running = globalThis.hermitTerminalConfig?.runningAgent?.(pane);
      const syntax = globalThis.hermitAgents?.isAgent?.(running) ? running : pane.launcher;
      if (paths.length) pasteToActiveTerminal(paths.map(item => dropPath(item, syntax)).join(' ') + ' ', { pane, label: '경로 ' + paths.length + '개' }).catch(report);
      else pasteImages(pane, files.filter(file => imageTypes.test(file.type))).catch(report);
    });
    // xterm의 textarea에서 paste가 일어나기 전에(capture) 이미지만 가로챈다.
    section.addEventListener('paste', event => {
      const items = [...(event.clipboardData?.items ?? [])];
      if (items.some(item => item.kind === 'string' && item.type === 'text/plain')) return;
      const images = items.filter(item => item.kind === 'file' && imageTypes.test(item.type)).map(item => item.getAsFile()).filter(Boolean);
      if (!images.length) return;
      event.preventDefault();
      event.stopPropagation();
      pasteImages(pane, images).catch(report);
    }, true);
  }

  // A5: 붙여넣기 버튼에서 오른쪽 클릭으로 보낼 터미널 대상을 고를 수 있다.
  for (const [id, getPayload, label] of [
    ['attach-terminal-results', () => window.selectedText?.() ?? '', '터미널 결과'],
    ['attach-diff', () => window.chosenPatch ? [...window.chosenPatch.selected.values()].map(item => item.label).join('\n') : '', 'diff 줄']
  ]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.title = (btn.title || '') + ' (오른쪽 클릭: 보낼 터미널 선택)';
    btn.addEventListener('contextmenu', event => {
      if (btn.disabled) return;
      event.preventDefault();
      openTargetMenu(btn, getPayload, { label });
    });
  }

  window.ptyBridge = { activePane, listTargets, openTargetMenu, pasteToActiveTerminal, attach, targetName, refreshTargetLabels };
}
