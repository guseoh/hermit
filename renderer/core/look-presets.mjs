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
    terminal: { scheme: 'rose-pine' } }
]);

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

// 지금 설정이 어느 프리셋과 같은지(카드에 '사용 중' 표시). 같은 것이 없으면 null.
export function matchLookPreset({ ricing, terminal } = {}) {
  const r = normalizeRicing(ricing);
  const t = normalizeConfig(terminal);
  return lookPresets.find(preset => Object.entries(preset.ricing).every(([k, v]) => r[k] === v)
    && Object.entries(preset.terminal).every(([k, v]) => t[k] === v))?.id ?? null;
}
