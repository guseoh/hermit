// 스크래치 창(설계 §3.4): 떠 있는 창은 끌어 옮기고 모서리로 크기를 바꾸며 그 위치·크기를 기억한다.
// 머리줄 단추로 아래쪽 패널(VS Code의 터미널 패널)로 붙이거나 다시 띄운다. 아래쪽 패널은 위쪽 가장자리를 끌어 높이를 바꾼다.
// 저장: localStorage 'hermit-scratch-window-v1' = { mode: 'float'|'bottom', rect: {left, top, width, height}, height }.
const key = 'hermit-scratch-window-v1';
const panel = document.getElementById('floating-terminal');
const header = panel.querySelector('#terminal-drawer > header');
const minHeight = 140;

function load() {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
    const rect = value.rect && ['left', 'top', 'width', 'height'].every(name => Number.isFinite(value.rect[name])) ? value.rect : null;
    return { mode: value.mode === 'float' ? 'float' : 'bottom', rect, height: Number.isFinite(value.height) ? value.height : Math.max(204,Math.round(innerHeight*.32)) };
  } catch { return { mode: 'bottom', rect: null, height: 300 }; }
}
let state = load();
const save = () => localStorage.setItem(key, JSON.stringify(state));
const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
const maxBottomHeight = () => Math.max(minHeight, (panel.parentElement?.getBoundingClientRect().height ?? innerHeight) - 200);

// 아래쪽 패널의 높이 손잡이(위쪽 가장자리).
const grip = document.createElement('div');
grip.className = 'scratch-resize';
grip.setAttribute('role', 'separator');
grip.setAttribute('aria-orientation', 'horizontal');
grip.setAttribute('aria-label', '스크래치 패널 높이 조절');
grip.tabIndex = 0;
panel.prepend(grip);

// 머리줄의 붙이기·띄우기 단추(작업 영역으로 옮기기 단추 앞).
const dock = document.createElement('button');
dock.type = 'button';
dock.id = 'scratch-dock-mode';
dock.className = 'icon-button';
header.querySelector('#expand-terminal')?.before(dock);
dock.onclick = () => setMode(state.mode === 'bottom' ? 'float' : 'bottom');

function apply() {
  panel.dataset.mode = state.mode;
  for (const name of ['left', 'top', 'width', 'height', 'right', 'bottom']) panel.style[name] = '';
  if (state.mode === 'bottom') {
    panel.style.height = clamp(state.height, minHeight, maxBottomHeight()) + 'px';
  } else if (state.rect) {
    const { left, top, width, height } = state.rect;
    panel.style.width = clamp(width, 320, innerWidth - 16) + 'px';
    panel.style.height = clamp(height, 200, innerHeight - 60) + 'px';
    panel.style.left = clamp(left, 0, innerWidth - Math.min(width,innerWidth-16)) + 'px';
    panel.style.top = clamp(top, 0, innerHeight - Math.min(height,innerHeight-60)) + 'px';
    panel.style.right = panel.style.bottom = 'auto';
  }
  const bottom = state.mode === 'bottom';
  dock.title = dock.ariaLabel = bottom ? '떠 있는 창으로' : '아래쪽 패널로 붙이기';
  setPanelIcon(dock, bottom ? 'float' : 'panel-bottom');
  grip.hidden = !bottom;
  scheduleFit();
}
function setMode(mode) {
  state = { ...state, mode };
  save();
  apply();
}

// 떠 있는 창: 머리줄의 빈 곳을 끌어 옮긴다(단추·셸 칩은 제외).
header.addEventListener('pointerdown', event => {
  if (state.mode !== 'float' || event.button !== 0 || event.target.closest('button, [role=tab], input')) return;
  const rect = panel.getBoundingClientRect();
  const dx = event.clientX - rect.left;
  const dy = event.clientY - rect.top;
  event.preventDefault();
  trackPointer(event, next => {
    panel.style.left = clamp(next.clientX - dx, 0, innerWidth - 120) + 'px';
    panel.style.top = clamp(next.clientY - dy, 0, innerHeight - 60) + 'px';
    panel.style.right = panel.style.bottom = 'auto';
  }, rememberRect);
});

// 아래쪽 패널: 위쪽 가장자리를 끌거나 ↑↓(20px)로 높이를 바꾼다. 두 번 누르면 기본 높이.
const setHeight = height => {
  state = { ...state, height: clamp(Math.round(height), minHeight, maxBottomHeight()) };
  panel.style.height = state.height + 'px';
  scheduleFit();
};
grip.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  const bottomEdge = panel.getBoundingClientRect().bottom;
  trackPointer(event, next => setHeight(bottomEdge - next.clientY), save);
});
grip.addEventListener('keydown', event => {
  const step = { ArrowUp: 20, ArrowDown: -20 }[event.key];
  if (!step) return;
  event.preventDefault();
  setHeight(state.height + step);
  save();
});
grip.addEventListener('dblclick', () => { setHeight(300); save(); });

// 떠 있는 창의 크기(CSS resize 모서리)·위치를 기억한다. 숨겨졌을 때는 재지 않는다.
function rememberRect() {
  if (state.mode !== 'float' || panel.hidden) return;
  const r = panel.getBoundingClientRect();
  if (r.width < 320 || r.height < 200) return;
  state = { ...state, rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } };
  save();
}
let resizeTimer = 0;
new ResizeObserver(() => {
  scheduleFit();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(rememberRect, 200);
}).observe(panel);
addEventListener('resize', () => { if (!panel.hidden) apply(); });

apply();
// 알림이 입력 영역이나 서랍을 덮는 동안만 자리를 옮긴다.
const notices = document.getElementById('toasts');
const commitBox = document.getElementById('commit-box');
const composers = new Set();
const composerResize = new ResizeObserver(placeNotices);
let layoutFrame;
function placeNotices() {
  if (layoutFrame || !notices) return;
  layoutFrame = requestAnimationFrame(()=>{
    layoutFrame = 0;
    notices.style.removeProperty('inset');
    notices.classList.remove('scratch-summary');
    notices.classList.toggle('commit-offset', Boolean(notices.childElementCount && commitBox?.getClientRects().length));
    const visible = new Set();
    if (notices.childElementCount) {
      for (const box of document.querySelectorAll('.agent-chat-tab .chat-composer')) {
        if (box.getClientRects().length) visible.add(box);
      }
    }
    for (const box of composers) {
      if (!visible.has(box)) { composerResize.unobserve(box); composers.delete(box); }
    }
    for (const box of visible) {
      if (!composers.has(box)) { composerResize.observe(box); composers.add(box); }
    }
    if (!notices.childElementCount) return;
    const n = notices.getBoundingClientRect();
    const overlaps = r => r.right > n.left && r.left < n.right && r.top < n.bottom && r.bottom > n.top;
    const p = panel.hidden ? null : panel.getBoundingClientRect();
    if (!p || !overlaps(p)) {
      if ([...visible].some(box => overlaps(box.getBoundingClientRect()))) {
        notices.style.bottom = 'auto';
        notices.style.top = 'calc(var(--header-h) + 42px)';
      }
      return;
    }
    if (p.top >= n.height + 24) notices.style.inset = 'auto 16px '+(innerHeight-p.top+12)+'px auto';
    else if (p.left > n.width + 24) notices.style.inset = '12px auto auto 12px';
    else {
      notices.classList.add('scratch-summary');
      notices.style.inset = '4px 16px auto auto';
    }
  });
}
if (notices) {
  document.addEventListener('hermit-selection', () => { if (notices.childElementCount) placeNotices(); });
  addEventListener('resize', () => { if (notices.childElementCount) placeNotices(); });
  const observer = new ResizeObserver(placeNotices);
  observer.observe(panel);
  observer.observe(notices);
  if (commitBox) observer.observe(commitBox);
  new MutationObserver(placeNotices).observe(panel,{attributes:true,attributeFilter:['style','hidden','data-mode']});
  new MutationObserver(placeNotices).observe(notices,{childList:true});
}
window.hermitScratchWindow = { get: () => ({ ...state }), setMode, apply };
