// U1·B1: 공용 상태 아이콘(12종, 16 viewBox)과 에이전트 타일 표식(agentTile).
// 순수 함수(stateIconNodes, glyphState, stateDisplayLabel)는 DOM 없이 node --test로 검증한다.
// 상태 바 사용량이 쓰는 agentMark(.agent-mark)와는 별개 모듈·클래스다.

import { stateName } from './state-names.mjs';
import { workState } from './work-state.mjs';

export const stateNames = Object.freeze([
  'starting', 'working', 'progress', 'running', 'waiting', 'question', 'approval', 'auth', 'confirm', 'failed', 'done', 'blocked', 'disconnected', 'unconfirmed', 'aborted', 'idle', 'exited'
]);

const CIRCUMFERENCE = 37.7; // 2 * pi * 6
const STROKE_CAPS = Object.freeze({ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });

// 이름은 state-names.mjs 하나에서 읽는다. 여기서는 아이콘 종류마다 붙일 이름만 고른다.
export const stateDisplayLabels = Object.freeze(Object.fromEntries(stateNames.map(state => [state, stateName(state)])));

export function stateDisplayLabel(displayState) {
  return stateDisplayLabels[displayState] ?? stateDisplayLabels.idle;
}

// 무엇을 그릴지는 대표 상태(work-state.mjs)가 정한다.
export const glyphState = item => workState(item).glyph;

// 16x16 viewBox 상태 아이콘 요소 목록([[tag, attrs], ...]). 색은 currentColor 기준.
// 정제된 Line + Soft-Tint Ring/Dot 체계(1.5px~1.75px 통일, 투박한 신호등 원형 배지 제거).
export function stateIconNodes(state, { variant = 'solid', value = 0.5 } = {}) {
  const isLine = variant === 'line';
  const ring = isLine
    ? ['circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', class: 'status-badge-bg', ...STROKE_CAPS }]
    : ['circle', { cx: '8', cy: '8', r: '6.2', fill: 'currentColor', 'fill-opacity': '0.16', stroke: 'currentColor', 'stroke-opacity': '0.68', 'stroke-width': '1.35', class: 'status-badge-bg', ...STROKE_CAPS }];

  switch (state) {
    case 'working':
      // 정밀 회전 원호 + 은은한 트랙
      return [
        ['circle', { cx: '8', cy: '8', r: '5.6', fill: 'none', stroke: 'currentColor', 'stroke-opacity': isLine ? '0.15' : '0.2', 'stroke-width': '1.6', ...STROKE_CAPS }],
        ['path', { d: 'M13.6 8a5.6 5.6 0 1 1-3.8-5.3', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', ...STROKE_CAPS }]
      ];
    case 'progress': {
      const clamped = Number.isFinite(Number(value)) ? Math.max(0, Math.min(1, Number(value))) : 0.5;
      const dash = Number((CIRCUMFERENCE * clamped).toFixed(2));
      return [
        ['circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-opacity': '0.2', 'stroke-width': '1.75', ...STROKE_CAPS }],
        ['circle', {
          cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75',
          'stroke-dasharray': `${dash} ${CIRCUMFERENCE}`, transform: 'rotate(-90 8 8)', ...STROKE_CAPS
        }]
      ];
    }
    case 'running':
      // 활성 라이브 도트 + 은은한 헤일로(미디어 재생 삼각형 대신 세련된 라이브 인디케이터)
      return isLine
        ? [
          ['circle', { cx: '8', cy: '8', r: '5.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-opacity': '0.55', class: 'status-badge-bg' }],
          ['circle', { cx: '8', cy: '8', r: '2.3', fill: 'currentColor', class: 'status-badge-ink-fill' }]
        ]
        : [
          ['circle', { cx: '8', cy: '8', r: '6.2', fill: 'currentColor', 'fill-opacity': '0.18', stroke: 'currentColor', 'stroke-opacity': '0.5', 'stroke-width': '1.2', class: 'status-badge-bg' }],
          ['circle', { cx: '8', cy: '8', r: '2.7', fill: 'currentColor', class: 'status-badge-ink-fill' }]
        ];
    case 'waiting':
      return [
        ring,
        ['path', { d: 'M6.3 6.3a1.8 1.8 0 1 1 2.6 1.6c-.55.3-.9.7-.9 1.35', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', class: 'status-badge-ink-stroke', ...STROKE_CAPS }],
        ['circle', { cx: '8', cy: '11.4', r: '0.9', fill: 'currentColor', class: 'status-badge-ink-fill' }]
      ];
    case 'question':
      // Lucide message-circle-question (16x16)
      return [
        ['path', {
          d: 'M5.3 13.3A6 6 0 1 0 2.7 10.7L1.4 14.6Z',
          fill: 'currentColor', 'fill-opacity': isLine ? '0.06' : '0.15',
          stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS
        }],
        ['path', { d: 'M6.2 6.2a1.9 1.9 0 0 1 3.6.7c0 1.2-1.8 1.8-1.8 1.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', ...STROKE_CAPS }],
        ['circle', { cx: '8', cy: '11', r: '0.85', fill: 'currentColor' }]
      ];
    case 'approval':
      // Lucide shield-alert (16x16)
      return [
        ['path', {
          d: 'M13.3 8.7c0 3.3-2.3 4.9-5.1 5.9a.7.7 0 0 1-.4 0C5 13.6 2.7 12 2.7 8.7V4a.7.7 0 0 1 .7-.7c1.3 0 3-.8 4.1-1.8a.8.8 0 0 1 1 0c1.1 1 2.8 1.8 4.1 1.8a.7.7 0 0 1 .7.7z',
          fill: 'currentColor', 'fill-opacity': isLine ? '0.06' : '0.16',
          stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS
        }],
        ['path', { d: 'M8 5.2v3.1', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', ...STROKE_CAPS }],
        ['circle', { cx: '8', cy: '10.8', r: '0.85', fill: 'currentColor' }]
      ];
    case 'auth':
      // Lucide log-in (16x16)
      return [
        ['path', { d: 'M10 2h2.7A1.3 1.3 0 0 1 14 3.3v9.4a1.3 1.3 0 0 1-1.3 1.3H10', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS }],
        ['path', { d: 'M6.7 11.3 10 8 6.7 4.7M10 8H2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', ...STROKE_CAPS }]
      ];
    case 'confirm':
      // Lucide eye (16x16)
      return [
        ['path', {
          d: 'M1.4 8.2a.7.7 0 0 1 0-.4 7 7 0 0 1 13.2 0 .7.7 0 0 1 0 .4 7 7 0 0 1-13.2 0',
          fill: 'currentColor', 'fill-opacity': isLine ? '0.06' : '0.14',
          stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS
        }],
        ['circle', { cx: '8', cy: '8', r: '2.1', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }]
      ];
    case 'failed':
      return [
        ring,
        ['path', { d: 'M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', class: 'status-badge-ink-stroke', ...STROKE_CAPS }]
      ];
    case 'done':
      return [
        ring,
        ['path', { d: 'M5.2 8.2l1.9 1.9 3.8-4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', class: 'status-badge-ink-stroke', ...STROKE_CAPS }]
      ];
    case 'blocked':
      return [
        ring,
        ['path', { d: 'M5.2 8h5.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', class: 'status-badge-ink-stroke', ...STROKE_CAPS }]
      ];
    case 'disconnected':
      // 끊긴 선: 양쪽 고리와 가운데 틈
      return [
        ['path', { d: 'M6.2 4.9H4.7a3.1 3.1 0 0 0 0 6.2h1.5M9.8 4.9h1.5a3.1 3.1 0 0 1 0 6.2H9.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', ...STROKE_CAPS }],
        ['path', { d: 'M7.1 6.6 6.4 5M8.9 9.4l.7 1.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.2', ...STROKE_CAPS }]
      ];
    case 'unconfirmed':
      return [['circle', { cx: '8', cy: '8', r: '5.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-dasharray': '1.6 2.4', ...STROKE_CAPS }]];
    case 'aborted':
      return [
        ['circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS }],
        ['path', { d: 'M6.6 5.8v4.4M9.4 5.8v4.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', ...STROKE_CAPS }]
      ];
    case 'exited':
      return [
        ['circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', ...STROKE_CAPS }],
        ['rect', { x: '5.8', y: '5.8', width: '4.4', height: '4.4', rx: '0.9', fill: 'currentColor' }]
      ];
    case 'starting':
    case 'idle':
    default:
      return [
        ['circle', { cx: '8', cy: '8', r: '3.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', ...STROKE_CAPS }]
      ];
  }
}

export function normalizeAgentTileKey(provider) {
  if (provider === 'claude' || provider === 'codex' || provider === 'agy' || provider === 'shell') return provider;
  if (!provider || provider === 'pwsh' || provider === 'wsl' || provider === 'gitbash' || provider === 'cmd') return 'shell';
  return 'custom';
}

export function agentTileIconName(provider) {
  const key = normalizeAgentTileKey(provider);
  if (key === 'claude') return 'claude-logo';
  if (key === 'codex') return 'openai-logo';
  if (key === 'agy') return 'agy-mark';
  if (key === 'shell') return 'shell-mark';
  return 'code';
}

export function stateIconSvg(state, opts = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const normalized = stateNames.includes(state) ? state : 'idle';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('status-svg', 'status-svg-' + normalized);
  if (Number.isFinite(opts?.size) && opts.size > 0) {
    svg.style.width = opts.size + 'px';
    svg.style.height = opts.size + 'px';
  }
  for (const [tag, attrs] of stateIconNodes(normalized, opts)) {
    const el = document.createElementNS(ns, String(tag));
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

export function agentTile(provider, { size = 18, tile = true, chat = false } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const agent = normalizeAgentTileKey(provider);
  const wrap = document.createElement('span');
  wrap.className = 'agent-tile';
  wrap.dataset.agent = agent;
  wrap.dataset.tile = tile ? 'true' : 'false';
  wrap.setAttribute('aria-hidden', 'true');
  const px = Number.isFinite(size) && size > 0 ? size : 18;
  wrap.style.setProperty('--tile-size', px + 'px');

  const iconHost = document.createElement('span');
  iconHost.className = 'agent-tile-icon';
  const iconName = agentTileIconName(agent);
  if (typeof window !== 'undefined' && typeof window.setPanelIconSvg === 'function') {
    window.setPanelIconSvg(iconHost, iconName);
  }
  wrap.append(iconHost);

  if (chat) {
    const badge = document.createElement('span');
    badge.className = 'agent-tile-chat';
    const badgePx = Math.max(8, Math.round(px * 0.5));
    badge.style.width = badgePx + 'px';
    badge.style.height = badgePx + 'px';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M1.5 2h7v4.5H4L1.5 8.5z');
    path.setAttribute('fill', '#111111');
    svg.append(path);
    badge.append(svg);
    wrap.append(badge);
  }

  return wrap;
}

// U4-E: 도구 아이콘 10종 + 작업 블록 단계 아이콘 5종 매핑.
export const TOOL_ICON_MAP = Object.freeze({
  results: 'list-checks',
  결과: 'list-checks',
  changes: 'branch',
  변경: 'branch',
  files: 'folder',
  파일: 'folder',
  search: 'search',
  검색: 'search',
  pr: 'pull-request',
  github: 'pull-request',
  PR: 'pull-request',
  pipeline: 'workflow',
  파이프라인: 'workflow',
  worktree: 'worktree-shell',
  session: 'gauge',
  세션: 'gauge',
  composer: 'message-square',
  컴포저: 'message-square',
  pin: 'pin',
  고정: 'pin',
  // 작업 블록 단계 아이콘
  read: 'file-text',
  읽기: 'file-text',
  exec: 'square-terminal',
  실행: 'square-terminal',
  edit: 'file-pen',
  수정: 'file-pen',
  other: 'wrench',
  도구: 'wrench'
});

export function toolIconKey(name) {
  const key = String(name ?? '').trim();
  return TOOL_ICON_MAP[key] ?? TOOL_ICON_MAP[key.toLowerCase()] ?? 'wrench';
}

export function toolIcon(name, { size = 16 } = {}) {
  const iconName = toolIconKey(name);
  const span = document.createElement('span');
  span.className = 'tool-glyph';
  span.dataset.toolIcon = iconName;
  span.setAttribute('aria-hidden', 'true');
  const px = Number.isFinite(size) && size > 0 ? size : 16;
  span.style.width = px + 'px';
  span.style.height = px + 'px';
  if (typeof window !== 'undefined' && typeof window.setPanelIconSvg === 'function') {
    window.setPanelIconSvg(span, iconName);
    const svg = span.querySelector('svg');
    if (svg) {
      svg.style.width = px + 'px';
      svg.style.height = px + 'px';
      svg.setAttribute('stroke-width', '1.75');
    }
  }
  return span;
}

if (typeof window !== 'undefined') {
  window.hermitGlyphs = {
    stateNames,
    stateDisplayLabels,
    stateDisplayLabel,
    glyphState,
    stateIconNodes,
    stateIconSvg,
    agentTile,
    normalizeAgentTileKey,
    agentTileIconName,
    TOOL_ICON_MAP,
    toolIconKey,
    toolIcon
  };
}
