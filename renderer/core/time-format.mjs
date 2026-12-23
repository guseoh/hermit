// 시간 글은 이 파일에서만 만든다(S12). 화면마다 "106.5초"·"1m"·"1분 46초"로 달리 적던 것을 모은다.
//   걸린 시간·지난 시간: durationText(106500) → '1분 46초'
//   얼마 전:             agoText(at) → '22분 전'
//   분 단위로만 쓸 때:   minutesText(ms) → '1시간 5분'
//   목록 줄처럼 자주 다시 그리지 않을 때: spanText(ms) → '40초'(10초 단위) · '4분'
// 모르는 값은 빈 글이다. 0으로 바꾸지 않는다.
const known = ms => Number.isFinite(ms) && ms >= 0;

// precise면 10초 미만을 0.1초까지 적는다(끝난 명령처럼 값이 멈춘 곳에만 쓴다).
export function durationText(ms, { precise = false } = {}) {
  if (!known(ms)) return '';
  if (precise && ms < 10000) return Math.round(ms / 100) / 10 + '초';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return seconds + '초';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + '분' + (seconds % 60 ? ' ' + (seconds % 60) + '초' : '');
  return minutesText(ms);
}

export function minutesText(ms) {
  if (!known(ms)) return '';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '1분 미만';
  if (minutes < 60) return minutes + '분';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + '시간' + (minutes % 60 ? ' ' + (minutes % 60) + '분' : '');
  return Math.floor(hours / 24) + '일';
}

// 40초 · 4분 · 2시간 · 3일. ago면 '전'을 붙인다.
export function spanText(ms, { ago = false } = {}) {
  if (!known(ms)) return '';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return ago || seconds < 10 ? '방금' : Math.floor(seconds / 10) * 10 + '초';
  const minutes = Math.floor(seconds / 60);
  const text = minutes < 60 ? minutes + '분' : minutes < 1440 ? Math.floor(minutes / 60) + '시간' : Math.floor(minutes / 1440) + '일';
  return ago ? text + ' 전' : text;
}

// 시각(ms 또는 ISO 글) → 방금 · 5분 전 · 3시간 전 · 3일 전 · 2달 전. 시계가 조금 어긋나 앞선 시각은 방금으로 본다.
export function agoText(at, now = Date.now()) {
  const time = typeof at === 'number' ? at : Date.parse(String(at ?? ''));
  if (!Number.isFinite(time) || time <= 0) return '';
  const days = Math.floor(Math.max(0, now - time) / 86400000);
  if (days < 30) return spanText(Math.max(0, now - time), { ago: true });
  const months = Math.floor(days / 30);
  return months < 12 ? months + '달 전' : Math.floor(days / 365) + '년 전';
}

// 옛 화면의 아주 좁은 자리: 방금, 5m, 3h, 2d, 6w.
export function compactAge(at, now = Date.now()) {
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h';
  if (minutes < 1440 * 14) return Math.floor(minutes / 1440) + 'd';
  return Math.floor(minutes / 10080) + 'w';
}

if (typeof window !== 'undefined') window.hermitTime = { durationText, minutesText, spanText, agoText, compactAge };
