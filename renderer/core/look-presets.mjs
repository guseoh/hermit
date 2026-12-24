// 시작 룩 프리셋(꾸미기 2차 분석, C5 나머지): 색 세트·면 세트·터미널 스킴·프롬프트·배너·상태줄을 한 번에 바꾸는 카드.
// 터미널 스킴과 색 세트의 짝은 여기(프리셋)에서만 맞춘다. 색 세트만 바꿀 때는 스킴을 건드리지 않는다(축 분리, 사용자 결정).
// 순수 함수만 있다. 화면(카드·되돌리기)은 renderer/views/settings-hub.mjs.
import { normalizeRicing } from './ricing.mjs';
import { normalizeConfig } from './terminal-config.mjs';

export const lookPresets = Object.freeze([
  { id: 'nacre', name: '진주', hint: 'Hermit 기본 모양',
    ricing: { palette: 'nacre', surface: 'scheme', promptTheme: 'sora', bannerPreset: 'crab', statusbarStyle: 'pipe', emblem: 'pixel-crab' },
    terminal: { scheme: 'auto' } },
  { id: 'graphite', name: '그래파이트', hint: '무채색 · 깊은 검정 · 한 줄 프롬프트',
    ricing: { palette: 'graphite', surface: 'black', promptTheme: 'compact', bannerPreset: 'minimal', statusbarStyle: 'pipe', emblem: 'pixel-crab' },
    terminal: { scheme: 'vesper' } },
  { id: 'ocean', name: '오션 나이트', hint: '푸른 회색 면 · Tokyo Night',
    ricing: { palette: 'ocean', surface: 'slate', promptTheme: 'sora', bannerPreset: 'hermit-block', statusbarStyle: 'powerline', emblem: 'pixel-crab' },
    terminal: { scheme: 'tokyo-night' } },
  { id: 'forest', name: '포레스트', hint: '스킴 면 · Everforest',
    ricing: { palette: 'forest', surface: 'scheme', promptTheme: 'sora', bannerPreset: 'crab', statusbarStyle: 'capsule', emblem: 'pixel-crab' },
    terminal: { scheme: 'everforest-dark' } },
  { id: 'sunset', name: '선셋 레트로', hint: '따뜻한 면 · Gruvbox · 파워라인',
    ricing: { palette: 'sunset', surface: 'warm', promptTheme: 'powerline', bannerPreset: 'hermit-block', statusbarStyle: 'bracket', emblem: 'amber-crt' },
    terminal: { scheme: 'gruvbox-dark' } },
  { id: 'rose', name: '로즈', hint: '스킴 면 · Rosé Pine',
    ricing: { palette: 'rose', surface: 'scheme', promptTheme: 'sora', bannerPreset: 'crab', statusbarStyle: 'capsule', emblem: 'pixel-crab' },
    terminal: { scheme: 'rose-pine' } },
  { id: 'cockpit', name: '콕핏 TUI', hint: 'TUI 프레임 · Tokyo Night · 앰비언트 글로우',
    ricing: { palette: 'ocean', surface: 'charcoal', borderStyle: 'tui-frame', statusbarStyle: 'capsule', canvasTexture: 'ambient-glow', chromeFont: 'mono', promptTheme: 'sora', bannerPreset: 'hermit-block', emblem: 'pixel-crab' },
    terminal: { scheme: 'tokyo-night' } },
  { id: 'cyber-crt', name: '사이버 CRT', hint: '포스퍼 그린 · 주사선 · 브래킷 상태줄',
    ricing: { palette: 'forest', surface: 'black', borderStyle: 'box', statusbarStyle: 'bracket', canvasTexture: 'scanline', chromeFont: 'mono', promptTheme: 'compact', bannerPreset: 'crab', emblem: 'amber-crt' },
    terminal: { scheme: 'phosphor-green' } },
  { id: 'zen-mono', name: '젠 모노', hint: 'Vesper · 도트 그리드 · 고정폭 크롬',
    ricing: { palette: 'graphite', surface: 'black', borderStyle: 'box', statusbarStyle: 'pipe', canvasTexture: 'dot-grid', chromeFont: 'mono', promptTheme: 'compact', bannerPreset: 'minimal', emblem: 'pixel-crab' },
    terminal: { scheme: 'vesper' } }
]);

// 앞에 두는 룩. 나머지는 '다른 룩'으로 접어 둔다(v3 확정). 저장값은 그대로라 쓰던 룩이 바뀌지 않는다.
export const mainLookIds = Object.freeze(['nacre', 'graphite']);

export function findLookPreset(id) {
  return lookPresets.find(preset => preset.id === id) ?? null;
}

// 지금 꾸미기·터미널 설정에 프리셋을 얹은 다음 값. 프리셋에 없는 키(글꼴·크기·밀도 등)는 그대로 둔다.
export function applyLookPreset(id, { ricing, terminal } = {}) {
  const preset = findLookPreset(id);
  if (!preset) throw new Error('모르는 룩 프리셋: ' + id);
  return {
    preset,
    ricing: normalizeRicing({ ...normalizeRicing(ricing), ...preset.ricing }),
    terminal: normalizeConfig({ ...normalizeConfig(terminal), ...preset.terminal })
  };
}

// 지금 설정이 어느 프리셋과 같은지(카드에 '사용 중' 표시). 더 구체적인 프리셋(키가 많은 쪽)을 먼저 고른다.
export function matchLookPreset({ ricing, terminal } = {}) {
  const r = normalizeRicing(ricing);
  const t = normalizeConfig(terminal);
  const sorted = [...lookPresets].sort((a, b) => Object.keys(b.ricing).length - Object.keys(a.ricing).length);
  return sorted.find(preset => Object.entries(preset.ricing).every(([k, v]) => r[k] === v)
    && Object.entries(preset.terminal).every(([k, v]) => t[k] === v))?.id ?? null;
}

// Ctrl+K 프리셋 라이브 프리뷰 상태 머신(순수 함수): Enter는 확정, Esc/blur는 진입 직전 스냅샷으로 원복한다.
export function createPresetPreviewController({ getSnapshot, applyPreview, commitState } = {}) {
  let snapshot = null;
  let activePresetId = null;

  function preview(presetId) {
    const preset = findLookPreset(presetId);
    if (!preset) return null;
    if (!snapshot) snapshot = getSnapshot?.() ?? null;
    if (!snapshot) return null;
    activePresetId = preset.id;
    const next = applyLookPreset(preset.id, snapshot);
    applyPreview?.(next);
    return next;
  }

  function commit() {
    if (!snapshot || !activePresetId) return null;
    const next = applyLookPreset(activePresetId, snapshot);
    snapshot = null;
    activePresetId = null;
    commitState?.(next);
    return next;
  }

  function cancel() {
    if (!snapshot) return false;
    const prev = snapshot;
    snapshot = null;
    activePresetId = null;
    applyPreview?.(prev);
    return true;
  }

  return {
    preview,
    commit,
    cancel,
    isActive: () => snapshot !== null,
    activePresetId: () => activePresetId
  };
}

if (typeof window !== 'undefined') {
  window.hermitLookPresets = { lookPresets, findLookPreset, applyLookPreset, matchLookPreset, createPresetPreviewController };
}
