// 패널 간 연동: diff 줄·파일 줄·리뷰 노트·명령 결과·PR 피드백 같은 글을 "활성 터미널"에 붙여 넣는다.
// xterm의 paste()를 써서 터미널 앱이 bracketed paste를 켰으면 \x1b[200~…\x1b[201~로 감싸 보낸다.
// 그래서 에이전트 TUI(Claude Code·Codex·agy)는 여러 줄을 한 번에 입력창으로 받고, Enter는 보내지 않는다.
// 붙여 넣을 터미널이 없으면 클립보드에 복사하고 알린다.
import { quotePath } from './text-utils.mjs';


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

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // 터미널 객체 대신 ID를 기억한다(닫은 터미널을 붙잡지 않게).
  let recentId = null;
  let lastSentId = null;
  document.addEventListener('focusin', event => {
    const id = event.target?.closest?.('.terminal-pane')?.dataset.paneId;
    const pane = id && typeof panes !== 'undefined' ? panes.get(id) : null;
    if (pane) recentId = pane.id;
  });

  function listTargets() {
    if (typeof panes === 'undefined') return [];
    return [...panes.values()].filter(pane => pane && pane.running && !pane.exited);
  }

  function activePane() {
    const focused = typeof focusedPanel !== 'undefined' ? focusedPanel?.terminalTab?.activePane : null;
    const lastSent = lastSentId ? panes.get(lastSentId) : null;
    const preferred = lastSent && lastSent.running && !lastSent.exited ? lastSent : null;
    const recent = recentId ? panes.get(recentId) : null;
    return pickTarget({ focused, recent: recent ?? preferred, all: panes.values() });
  }

  // options.label: 알림에 쓸 이름("diff 줄" 등). options.submit: 붙여 넣은 뒤 Enter까지 보낼지(기본 아니오).
  async function pasteToActiveTerminal(text, { label = '내용', focus = true, submit = false, pane } = {}) {
    const value = pasteText(text);
    if (!value) return false;
    const target = pane ?? activePane();
    if (!target) {
      await api.copy(value);
      toast('열린 터미널이 없어 클립보드에 복사했습니다 · ' + label, { kind: 'warn' });
      return false;
    }
    lastSentId = target.id;
    target.terminal.paste(value);
    if (submit) setTimeout(() => api.input(target.id, '\r').catch(() => {}), 120);
    if (focus) {
      if (target.tab?.workArea) activateWorkAreaTab(target.tab);
      else selectTab(target.tab, false);
      target.terminal.focus();
    }
    toast(target.tab.name + ' 터미널에 붙여 넣었습니다 · ' + label + (submit ? '' : ' (Enter로 보내기)'), { kind: 'info', timeout: 2500 });
    return true;
  }

  // A5: 보낼 곳 고르기 — 열린 에이전트·셸 터미널 목록에서 대상을 골라 붙여 넣는다.
  function openTargetMenu(trigger, getText, options = {}) {
    const targets = listTargets();
    if (!targets.length) {
      window.toast?.('열린 터미널이 없습니다', { kind: 'warn' });
      return;
    }
    const sorted = [...targets].sort((a, b) => {
      const aAgent = ['claude', 'codex', 'agy'].includes(a.launcher) ? 0 : 1;
      const bAgent = ['claude', 'codex', 'agy'].includes(b.launcher) ? 0 : 1;
      return aAgent - bAgent;
    });
    const entries = sorted.map(pane => {
      const kind = typeof launcherName === 'function' ? launcherName(pane.launcher, true) : pane.launcher;
      const state = pane.hookState === 'working' ? ' · 작업 중' : pane.hookState === 'waiting' ? ' · 입력 대기' : '';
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
      if (paths.length) pasteToActiveTerminal(paths.map(quotePath).join(' ') + ' ', { pane, label: '경로 ' + paths.length + '개' }).catch(report);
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

  window.ptyBridge = { activePane, listTargets, openTargetMenu, pasteToActiveTerminal, attach };
}
