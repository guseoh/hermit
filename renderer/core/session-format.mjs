// 세션의 컨텍스트·토큰·비용을 짧게 적는 규칙. 패널 머리, 왼쪽 목록, 시작 화면이 함께 쓴다. DOM 없이 시험한다.
import { formatShortTokens } from './composer-rules.mjs';

export function formatMiniGauge(pct, width = 5) {
  if (!Number.isFinite(pct)) return '';
  const w = Math.max(1, Math.round(width));
  const clamped = Math.max(0, Math.min(100, pct));
  const exact = (clamped / 100) * w;
  let full = Math.floor(exact);
  const rem = exact - full;
  let partial = '';
  if (full < w) {
    if (rem >= 0.75) full += 1;
    else if (rem >= 0.3) partial = '▓';
  }
  const empty = Math.max(0, w - full - (partial ? 1 : 0));
  return '█'.repeat(full) + partial + '░'.repeat(empty);
}

export function formatStripUsd(usd) {
  if (!Number.isFinite(usd) || usd < 0) return '';
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  return '$' + usd.toFixed(2);
}

export function formatStripContext(session) {
  if (!session || !Number.isFinite(session.contextTokens)) return null;
  const tokens = Math.max(0, Math.round(session.contextTokens));
  const win = Number.isFinite(session.contextWindow) && session.contextWindow > 0 ? Math.round(session.contextWindow) : null;
  const pct = win ? Math.min(100, Math.round((tokens / win) * 100)) : null;
  const level = pct != null ? (pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : 'ok') : 'ok';
  const shortLabel = pct != null ? `${pct}%` : formatShortTokens(tokens);
  const detailLabel = win ? `${formatShortTokens(tokens)}/${formatShortTokens(win)}` : '';
  const title = win
    ? `컨텍스트 ${pct}% (${tokens.toLocaleString()} / ${win.toLocaleString()}) · 클릭해 세션 정보 보기`
    : `컨텍스트 ${tokens.toLocaleString()} 토큰 · 클릭해 세션 정보 보기`;
  return { pct, gauge: formatMiniGauge(pct, 5), shortLabel, detailLabel, level, title };
}

export function formatStripUsage(provider, session) {
  if (provider === 'agy') {
    return {
      text: '세션 기록 미지원',
      muted: true,
      hidden: true,
      tooltip: 'agy는 로컬 세션 기록을 제공하지 않습니다'
    };
  }
  if (!session || session.modelSource === 'screen') {
    return { text: '', muted: true, tooltip: '' };
  }
  const parts = [];
  if (Number.isFinite(session.turns) && session.turns >= 0) parts.push(`${Math.round(session.turns)}턴`);
  if (Number.isFinite(session.input) && session.input >= 0) parts.push(`입력 ${formatShortTokens(session.input)}`);
  if (Number.isFinite(session.output) && session.output >= 0) parts.push(`출력 ${formatShortTokens(session.output)}`);
  const usd = formatStripUsd(session.estimatedCostUsd);
  if (usd) parts.push(`≈${usd} 어림값`);
  return {
    text: parts.join(' · '),
    muted: false,
    tooltip: '구독 요금제와 무관 · 클릭해 세션 정보 보기'
  };
}

if (typeof window !== 'undefined') window.hermitSessionFormat = { formatMiniGauge, formatStripContext };
