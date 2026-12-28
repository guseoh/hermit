// 터미널 WebGL 렌더러(@xterm/addon-webgl). 출력이 많은 에이전트 TUI에서 DOM 렌더러보다 가볍다.
// 애드온 파일이 없거나(설치 전), WebGL을 만들 수 없거나, 컨텍스트를 잃으면 그 터미널은 xterm 기본 DOM 렌더러로 남는다.
// 브라우저는 WebGL 컨텍스트 수를 제한하므로(약 16개) 터미널이 많으면 오래된 것부터 컨텍스트를 잃고 DOM으로 돌아간다.
const addonScript = 'node_modules/@xterm/addon-webgl/lib/addon-webgl.js';
let state = 'idle';   // idle → loading → ready | unavailable
let reason = '';
const waiting = new Set();

// 애드온을 버릴 때 WebGL 문맥도 바로 놓는다. addon.dispose()는 캔버스만 떼고 문맥을 GC에 맡겨서,
// 탭을 열고 닫거나 숨은 탭을 떼었다 붙이기를 반복하면 GPU 메모리가 쌓였다(기준선: 20회에 +290 MB).
// 문맥은 애드온 내부 속성(_renderer._gl)에서 꺼낸다. 공개 API가 없어서다. 버전은 package.json에 고정했지만,
// 애드온을 올렸을 때 이 경로가 바뀌면 문맥을 놓지 못해도 조용히 지나가므로 한 번 경고하고 상태에 남긴다
// (스모크 11-terminal-webgl이 이 값을 확인한다).
let contextPathMissing = false;
function contextOf(addon) {
  const renderer = addon?._renderer;
  if (!renderer) return null;   // 아직 그리기 전이면 렌더러가 없을 수 있다
  const gl = renderer._gl;
  if (!gl && !contextPathMissing) {
    contextPathMissing = true;
    console.warn('[hermit] @xterm/addon-webgl의 _renderer._gl을 찾지 못했습니다. 터미널을 닫아도 WebGL 문맥을 바로 놓지 못합니다.');
  }
  return gl ?? null;
}
function disposeAddon(addon) {
  const gl = contextOf(addon);
  try { addon?.dispose(); } catch {}
  try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
}

// xterm은 렌더러를 바꿀 때 포커스 표시를 이어 주지 않는다. 포커스가 있는 터미널이면 커서가 비활성 모양으로 멈추므로 여기서 잇는다.
function keepFocus(pane) {
  const element = pane.terminal?.element;
  if (element?.classList.contains('focus')) element.querySelector('.xterm-rows')?.classList.add('xterm-focus');
}

// xterm은 새 글자마다 숨은 span의 글을 바꾸고 즉시 폭을 읽는다.
// 이 네 개만 격리해 앱 전체의 관계 선택자를 다시 검사하지 않게 한다.
// 글꼴·굵기와 수명은 xterm이 원래 요소에서 계속 관리한다.
function isolateWidthCache(pane) {
  const box = pane.terminal?.element?.querySelector?.('.xterm-width-cache-measure-container');
  if (!box?.attachShadow || box.shadowRoot || box.tagName !== 'DIV') return;
  const spans = [...box.children];
  if (spans.length !== 4 || !spans.every(s => s.classList.contains('xterm-char-measure-element'))) return;
  const root = box.attachShadow({ mode: 'open' });
  for (const span of spans) {
    Object.assign(span.style, {
      display: 'inline-block', visibility: 'hidden', position: 'absolute',
      top: '0', left: '-9999em', lineHeight: 'normal'
    });
  }
  root.append(...spans);
}

function useDom(pane, why) {
  isolateWidthCache(pane);
  pane.webglParked = false;
  pane.renderer = 'dom';
  pane.rendererReason = why;
}

// T11: 렌더러가 바뀌면(DOM↔WebGL) 글자 칸 크기가 몇 픽셀 달라져 같은 패인 크기에서도 열·행 수가 바뀐다.
// 패인 크기는 그대로라 크기 관찰자가 알 수 없으므로 여기서 다시 맞춘다(PTY 크기도 함께).
function refit(pane) {
  requestAnimationFrame(() => {
    if (typeof panes === 'undefined' || panes.get(pane.id) !== pane || typeof fitPane !== 'function') return;
    pane.fittedBox = null;
    fitPane(pane);
  });
}

function attach(pane) {
  if (!pane?.terminal || pane.webgl || pane.renderer === 'webgl') return pane?.renderer;
  // 터미널 설정에서 GPU 가속을 끄면 DOM 렌더러로 둔다.
  if (window.hermitTerminalConfig?.get().webgl === false) { useDom(pane, '설정에서 끔'); return 'dom'; }
  if (state === 'idle') load();
  if (state === 'loading') { waiting.add(pane); useDom(pane, '불러오는 중'); return 'dom'; }
  if (state !== 'ready') { useDom(pane, reason); return 'dom'; }
  if (!pane.terminal.element) { useDom(pane, '터미널이 아직 열리지 않음'); return 'dom'; }
  let addon;
  try {
    addon = new globalThis.WebglAddon.WebglAddon();
    pane.terminal.loadAddon(addon);
  } catch (error) {
    disposeAddon(addon);
    useDom(pane, 'WebGL을 시작하지 못함: ' + (error?.message ?? error));
    return 'dom';
  }
  pane.webgl = addon;
  pane.webglParked = false;
  pane.renderer = 'webgl';
  pane.rendererReason = '';
  refit(pane);
  addon.onContextLoss(() => {
    // 컨텍스트를 잃으면 애드온을 버린다. xterm이 DOM 렌더러로 다시 그린다.
    if (pane.webgl !== addon) return;
    pane.webgl = null;
    disposeAddon(addon);
    useDom(pane, 'WebGL 컨텍스트를 잃음');
    keepFocus(pane);
    try { pane.terminal.refresh(0, pane.terminal.rows - 1); } catch {}
    refit(pane);
  });
  return 'webgl';
}

function finish(next, why = '') {
  state = next;
  reason = why;
  for (const pane of waiting) if (typeof panes !== 'undefined' && panes.get(pane.id) === pane) attach(pane);
  waiting.clear();
}

function load() {
  if (state !== 'idle') return;
  state = 'loading';
  if (globalThis.WebglAddon?.WebglAddon) { finish('ready'); return; }
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) { finish('unavailable', '이 환경에서 WebGL2를 쓸 수 없음'); return; }
  probe.getExtension('WEBGL_lose_context')?.loseContext();   // 확인용 컨텍스트가 자리를 차지하지 않게
  const tag = document.createElement('script');
  tag.src = addonScript;
  tag.onload = () => globalThis.WebglAddon?.WebglAddon ? finish('ready') : finish('unavailable', '애드온을 읽지 못함');
  tag.onerror = () => finish('unavailable', '@xterm/addon-webgl이 설치되지 않음');
  document.head.append(tag);
}

// 이 모듈보다 먼저 열린 터미널(재시작 복원)에도 붙인다.
if (typeof panes !== 'undefined') for (const pane of panes.values()) attach(pane);
if (window.hermitTerminalConfig?.get().webgl) load();

// 설정에서 WebGL을 끄면 붙어 있던 애드온을 떼고 DOM 렌더러로 다시 그린다.
function detach(pane, why = '설정에서 끔') {
  const addon = pane?.webgl;
  if (!addon) { if (pane) useDom(pane, why); return; }
  pane.webgl = null;
  disposeAddon(addon);
  useDom(pane, why);
  keepFocus(pane);
  try { pane.terminal.refresh(0, pane.terminal.rows - 1); } catch {}
  refit(pane);
}

// 터미널을 닫기 직전(terminal.dispose 전): 다시 그리지 않고 문맥만 놓는다.
function release(pane) {
  waiting.delete(pane);
  const addon = pane?.webgl;
  if (!addon) return;
  pane.webgl = null;
  disposeAddon(addon);
}

// P4: 숨은 탭의 WebGL 컨텍스트는 떼고, 보이는 탭만 붙인다(컨텍스트 16개 한도 초과 방지).
let visibilityTimer;
function syncVisibility() {
  // During rapid switches xterm keeps drawing via DOM. Avoid creating a GPU
  // context for every intermediate selection. Recheck live panes at idle.
  clearTimeout(visibilityTimer);
  visibilityTimer = setTimeout(applyVisibility, 160);
}

function applyVisibility() {
  if (typeof panes === 'undefined' || state !== 'ready') return;
  if (window.hermitTerminalConfig?.get().webgl === false) return;
  const pending = [];
  for (const pane of panes.values()) {
    const visible = !pane.tab?.host?.hidden && pane.host?.getClientRects?.().length > 0;
    if (!visible && pane.webgl) {
      detach(pane, '숨은 탭 절약');
      // U3: 곧 다시 붙일 패인이다. 다시 보일 때 DOM 칸 폭으로 맞추면 열 수가 51→48로 줄었다가 WebGL이 붙은 뒤
      // 51로 돌아와 터미널·PTY 크기가 탭을 볼 때마다 두 번 바뀌었다. fitPane은 이 표시가 있으면 붙은 뒤로 미룬다.
      pane.webglParked = true;
    }
    else if (visible && !pane.webgl) pending.push(pane);
  }
  for (const pane of pending) {
    const parked = pane.webglParked;
    // 붙으면 attach가 다시 맞춘다. 못 붙이면(컨텍스트 한도 등) 미뤘던 맞춤을 DOM 칸 폭으로 한다.
    if (attach(pane) !== 'webgl' && parked) refit(pane);
  }
}

window.hermitTerminalRenderer = {
  load,
  attach,
  detach,
  release,
  syncVisibility,
  contextOf,
  get contextPathMissing() { return contextPathMissing; },
  get state() { return state; },
  get reason() { return reason; }
};
